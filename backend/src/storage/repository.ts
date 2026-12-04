import type { DatabaseSync } from 'node:sqlite';
import type { MonitorState } from '@atlas/shared';

export interface PersistedMonitorState {
  monitorId: string;
  state: MonitorState;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  /** "Degraded" checks since the last OK check (failed checks do not reset it). */
  consecutiveDegraded: number;
  lastCheckedAt: number | null;
  lastChangedAt: number | null;
  lastHeartbeatAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  lastAlertAt: number | null;
}

export interface StateSpanRecord {
  id: number;
  monitorId: string;
  state: MonitorState;
  startedAt: number;
  endedAt: number | null;
}

export interface CheckResultInput {
  monitorId: string;
  checkedAt: number;
  state: 'up' | 'degraded' | 'down';
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
}

export interface CheckResultRecord extends CheckResultInput {
  id: number;
}

export interface IncidentRecord {
  id: number;
  monitorId: string;
  monitorName: string;
  monitorGroup: string;
  startedAt: number;
  endedAt: number | null;
  initialError: string;
}

export interface DailyRollupRecord {
  monitorId: string;
  date: string;
  state: MonitorState;
  uptimePct: number | null;
  checks: number;
  failures: number;
  incidents: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface RetentionResult {
  deletedChecks: number;
  deletedRollups: number;
  deletedSpans: number;
}

const RAW_RETENTION_DAYS = 30;
const ROLLUP_RETENTION_DAYS = 400;
const MS_PER_DAY = 86_400_000;

export class AtlasRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getMonitorState(monitorId: string): PersistedMonitorState | null {
    const row = this.db
      .prepare(
        `SELECT monitor_id, state, consecutive_failures, consecutive_successes, consecutive_degraded,
                last_checked_at, last_changed_at, last_heartbeat_at,
                last_latency_ms, last_error, last_alert_at
         FROM monitor_states WHERE monitor_id = ?`,
      )
      .get(monitorId) as Record<string, unknown> | undefined;

    if (!row) return null;
    return mapMonitorStateRow(row);
  }

  listMonitorStates(): PersistedMonitorState[] {
    const rows = this.db
      .prepare(
        `SELECT monitor_id, state, consecutive_failures, consecutive_successes, consecutive_degraded,
                last_checked_at, last_changed_at, last_heartbeat_at,
                last_latency_ms, last_error, last_alert_at
         FROM monitor_states`,
      )
      .all() as Record<string, unknown>[];
    return rows.map(mapMonitorStateRow);
  }

  upsertMonitorState(state: PersistedMonitorState): void {
    this.db
      .prepare(
        `INSERT INTO monitor_states (
          monitor_id, state, consecutive_failures, consecutive_successes, consecutive_degraded,
          last_checked_at, last_changed_at, last_heartbeat_at,
          last_latency_ms, last_error, last_alert_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(monitor_id) DO UPDATE SET
          state = excluded.state,
          consecutive_failures = excluded.consecutive_failures,
          consecutive_successes = excluded.consecutive_successes,
          consecutive_degraded = excluded.consecutive_degraded,
          last_checked_at = excluded.last_checked_at,
          last_changed_at = excluded.last_changed_at,
          last_heartbeat_at = excluded.last_heartbeat_at,
          last_latency_ms = excluded.last_latency_ms,
          last_error = excluded.last_error,
          last_alert_at = excluded.last_alert_at`,
      )
      .run(
        state.monitorId,
        state.state,
        state.consecutiveFailures,
        state.consecutiveSuccesses,
        state.consecutiveDegraded,
        state.lastCheckedAt,
        state.lastChangedAt,
        state.lastHeartbeatAt,
        state.lastLatencyMs,
        state.lastError,
        state.lastAlertAt,
      );
  }

  /**
   * Transitions the open `state_spans` row for a monitor when its state changes.
   * No-op if the currently open span already has the same state.
   */
  recordStateSpan(monitorId: string, newState: MonitorState, atMs: number): void {
    const current = this.db
      .prepare(
        `SELECT id, state FROM state_spans
         WHERE monitor_id = ? AND ended_at IS NULL
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(monitorId) as { id: number; state: MonitorState } | undefined;

    if (current && current.state === newState) return;

    this.db.exec('BEGIN');
    try {
      if (current) {
        this.db.prepare('UPDATE state_spans SET ended_at = ? WHERE id = ?').run(atMs, current.id);
      }
      this.db
        .prepare('INSERT INTO state_spans (monitor_id, state, started_at, ended_at) VALUES (?, ?, ?, NULL)')
        .run(monitorId, newState, atMs);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getStateSpans(monitorId: string, fromMs: number, toMs: number): StateSpanRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, monitor_id, state, started_at, ended_at
         FROM state_spans
         WHERE monitor_id = ?
           AND started_at <= ?
           AND (ended_at IS NULL OR ended_at >= ?)
         ORDER BY started_at ASC`,
      )
      .all(monitorId, toMs, fromMs) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: Number(r.id),
      monitorId: String(r.monitor_id),
      state: r.state as MonitorState,
      startedAt: Number(r.started_at),
      endedAt: r.ended_at === null ? null : Number(r.ended_at),
    }));
  }

  insertCheckResult(input: CheckResultInput): void {
    this.db
      .prepare(
        `INSERT INTO check_results (monitor_id, checked_at, state, status_code, latency_ms, error)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.monitorId,
        input.checkedAt,
        input.state,
        input.statusCode,
        input.latencyMs,
        input.error,
      );
  }

  getCheckResults(monitorId: string, fromMs: number, toMs: number): CheckResultRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, monitor_id, checked_at, state, status_code, latency_ms, error
         FROM check_results
         WHERE monitor_id = ? AND checked_at >= ? AND checked_at <= ?
         ORDER BY checked_at ASC`,
      )
      .all(monitorId, fromMs, toMs) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: Number(r.id),
      monitorId: String(r.monitor_id),
      checkedAt: Number(r.checked_at),
      state: r.state as 'up' | 'degraded' | 'down',
      statusCode: r.status_code === null ? null : Number(r.status_code),
      latencyMs: r.latency_ms === null ? null : Number(r.latency_ms),
      error: r.error === null ? null : String(r.error),
    }));
  }

  openIncident(input: {
    monitorId: string;
    monitorName: string;
    monitorGroup: string;
    startedAt: number;
    initialError: string;
  }): IncidentRecord {
    const existing = this.getOngoingIncident(input.monitorId);
    if (existing) return existing;

    const result = this.db
      .prepare(
        `INSERT INTO incidents (monitor_id, monitor_name, monitor_group, started_at, ended_at, initial_error)
         VALUES (?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        input.monitorId,
        input.monitorName,
        input.monitorGroup,
        input.startedAt,
        input.initialError,
      );

    return {
      id: Number(result.lastInsertRowid),
      monitorId: input.monitorId,
      monitorName: input.monitorName,
      monitorGroup: input.monitorGroup,
      startedAt: input.startedAt,
      endedAt: null,
      initialError: input.initialError,
    };
  }

  closeIncident(monitorId: string, endedAt: number): IncidentRecord | null {
    const existing = this.getOngoingIncident(monitorId);
    if (!existing) return null;

    this.db.prepare('UPDATE incidents SET ended_at = ? WHERE id = ?').run(endedAt, existing.id);
    return { ...existing, endedAt };
  }

  getOngoingIncident(monitorId: string): IncidentRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, monitor_id, monitor_name, monitor_group, started_at, ended_at, initial_error
         FROM incidents
         WHERE monitor_id = ? AND ended_at IS NULL
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(monitorId) as Record<string, unknown> | undefined;

    return row ? mapIncidentRow(row) : null;
  }

  /** Ongoing incidents first, then the rest; newest first within each. */
  listIncidentsSince(sinceMs: number, allowedMonitorIds?: Set<string>): IncidentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, monitor_id, monitor_name, monitor_group, started_at, ended_at, initial_error
         FROM incidents
         WHERE started_at >= ? OR ended_at IS NULL OR ended_at >= ?
         ORDER BY (ended_at IS NULL) DESC, started_at DESC`,
      )
      .all(sinceMs, sinceMs) as Record<string, unknown>[];

    const mapped = rows.map(mapIncidentRow);
    if (!allowedMonitorIds) return mapped;
    return mapped.filter((inc) => allowedMonitorIds.has(inc.monitorId));
  }

  countIncidentsInRange(monitorId: string, fromMs: number, toMs: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM incidents
         WHERE monitor_id = ?
           AND started_at < ?
           AND (ended_at IS NULL OR ended_at >= ?)`,
      )
      .get(monitorId, toMs, fromMs) as { cnt: number };
    return Number(row.cnt);
  }

  upsertDailyRollup(rollup: DailyRollupRecord): void {
    this.db
      .prepare(
        `INSERT INTO daily_rollups (
          monitor_id, date, state, uptime_pct, checks, failures, incidents, avg_latency_ms, p95_latency_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(monitor_id, date) DO UPDATE SET
          state = excluded.state,
          uptime_pct = excluded.uptime_pct,
          checks = excluded.checks,
          failures = excluded.failures,
          incidents = excluded.incidents,
          avg_latency_ms = excluded.avg_latency_ms,
          p95_latency_ms = excluded.p95_latency_ms`,
      )
      .run(
        rollup.monitorId,
        rollup.date,
        rollup.state,
        rollup.uptimePct,
        rollup.checks,
        rollup.failures,
        rollup.incidents,
        rollup.avgLatencyMs,
        rollup.p95LatencyMs,
      );
  }

  getDailyRollups(monitorId: string, fromDateUtc: string, toDateUtc: string): DailyRollupRecord[] {
    const rows = this.db
      .prepare(
        `SELECT monitor_id, date, state, uptime_pct, checks, failures, incidents, avg_latency_ms, p95_latency_ms
         FROM daily_rollups
         WHERE monitor_id = ? AND date >= ? AND date <= ?
         ORDER BY date ASC`,
      )
      .all(monitorId, fromDateUtc, toDateUtc) as Record<string, unknown>[];

    return rows.map((r) => ({
      monitorId: String(r.monitor_id),
      date: String(r.date),
      state: r.state as MonitorState,
      uptimePct: r.uptime_pct === null ? null : Number(r.uptime_pct),
      checks: Number(r.checks),
      failures: Number(r.failures),
      incidents: Number(r.incidents),
      avgLatencyMs: r.avg_latency_ms === null ? null : Number(r.avg_latency_ms),
      p95LatencyMs: r.p95_latency_ms === null ? null : Number(r.p95_latency_ms),
    }));
  }

  listDistinctMonitorIds(): string[] {
    const rows = this.db
      .prepare(
        `SELECT monitor_id FROM monitor_states
         UNION
         SELECT DISTINCT monitor_id FROM check_results
         UNION
         SELECT DISTINCT monitor_id FROM state_spans`,
      )
      .all() as { monitor_id: string }[];
    return rows.map((r) => r.monitor_id);
  }

  /**
   * Prunes raw checks older than 30 days, closed state spans older than 120 days,
   * and daily rollups older than 400 days.
   */
  runRetentionCleanup(
    nowMs: number,
    rawRetentionDays = RAW_RETENTION_DAYS,
    rollupRetentionDays = ROLLUP_RETENTION_DAYS,
  ): RetentionResult {
    const rawCutoffMs = nowMs - rawRetentionDays * MS_PER_DAY;
    const spanCutoffMs = nowMs - Math.max(120, rawRetentionDays) * MS_PER_DAY;
    const rollupCutoffDate = new Date(nowMs - rollupRetentionDays * MS_PER_DAY)
      .toISOString()
      .slice(0, 10);

    const checksRes = this.db.prepare('DELETE FROM check_results WHERE checked_at < ?').run(rawCutoffMs);
    const spansRes = this.db
      .prepare('DELETE FROM state_spans WHERE ended_at IS NOT NULL AND ended_at < ?')
      .run(spanCutoffMs);
    const rollupsRes = this.db.prepare('DELETE FROM daily_rollups WHERE date < ?').run(rollupCutoffDate);

    return {
      deletedChecks: Number(checksRes.changes),
      deletedSpans: Number(spansRes.changes),
      deletedRollups: Number(rollupsRes.changes),
    };
  }
}

function mapMonitorStateRow(r: Record<string, unknown>): PersistedMonitorState {
  return {
    monitorId: String(r.monitor_id),
    state: r.state as MonitorState,
    consecutiveFailures: Number(r.consecutive_failures),
    consecutiveSuccesses: Number(r.consecutive_successes),
    consecutiveDegraded: Number(r.consecutive_degraded ?? 0),
    lastCheckedAt: r.last_checked_at === null ? null : Number(r.last_checked_at),
    lastChangedAt: r.last_changed_at === null ? null : Number(r.last_changed_at),
    lastHeartbeatAt: r.last_heartbeat_at === null ? null : Number(r.last_heartbeat_at),
    lastLatencyMs: r.last_latency_ms === null ? null : Number(r.last_latency_ms),
    lastError: r.last_error === null ? null : String(r.last_error),
    lastAlertAt: r.last_alert_at === null ? null : Number(r.last_alert_at),
  };
}

function mapIncidentRow(r: Record<string, unknown>): IncidentRecord {
  return {
    id: Number(r.id),
    monitorId: String(r.monitor_id),
    monitorName: String(r.monitor_name),
    monitorGroup: String(r.monitor_group),
    startedAt: Number(r.started_at),
    endedAt: r.ended_at === null ? null : Number(r.ended_at),
    initialError: String(r.initial_error),
  };
}
