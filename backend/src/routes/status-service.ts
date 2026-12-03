import type {
  DailyBar,
  HistoryRange,
  Incident,
  LatencyPoint,
  MonitorHistoryResponse,
  MonitorState,
  PublicMonitor,
  StatusResponse,
  UptimeWindows,
} from '@atlas/shared';
import type { ResolvedMonitor } from '../config/monitors';
import { computeOverallState } from '../core/overall';
import { computeDailyRollup } from '../core/rollup';
import { sanitizePublicError } from '../core/sanitize';
import {
  calculateTimeWeightedUptime,
  listLastNDaysUtc,
  MS_PER_DAY,
  utcDateString,
  utcDayBounds,
} from '../core/uptime';
import type { AtlasRepository, CheckResultRecord, DailyRollupRecord, IncidentRecord } from '../storage/repository';

export interface StatusServiceOptions {
  monitors: ResolvedMonitor[];
  repo: AtlasRepository;
  showResponseTimes: boolean;
  now?: () => number;
}

const SPARKLINE_MAX_POINTS = 48;

export class StatusService {
  private readonly publicMonitors: ResolvedMonitor[];
  private readonly publicById: Map<string, ResolvedMonitor>;
  private readonly repo: AtlasRepository;
  private readonly showResponseTimes: boolean;
  private readonly now: () => number;

  constructor(options: StatusServiceOptions) {
    this.publicMonitors = options.monitors.filter((m) => m.public);
    this.publicById = new Map(this.publicMonitors.map((m) => [m.id, m]));
    this.repo = options.repo;
    this.showResponseTimes = options.showResponseTimes;
    this.now = options.now ?? Date.now;
  }

  getPublicMonitorConfig(id: string): ResolvedMonitor | undefined {
    return this.publicById.get(id);
  }

  getStatus(): StatusResponse {
    const nowMs = this.now();
    const monitors = this.publicMonitors.map((m) => this.buildPublicMonitor(m, nowMs));
    const overall = computeOverallState(monitors.map((m) => m.state));
    const recentIncidents = this.getIncidents(30, nowMs);

    return {
      overall,
      updatedAt: new Date(nowMs).toISOString(),
      showResponseTimes: this.showResponseTimes,
      monitors,
      recentIncidents,
    };
  }

  getMonitorHistory(monitorId: string, range: HistoryRange): MonitorHistoryResponse | null {
    const monitor = this.publicById.get(monitorId);
    if (!monitor) return null;

    const nowMs = this.now();
    const days = range === '24h' ? 1 : range === '7d' ? 7 : range === '30d' ? 30 : 90;
    const bars = this.buildDailyBars(monitor.id, days, nowMs);

    const points =
      this.showResponseTimes && monitor.kind === 'http'
        ? this.buildLatencyPoints(monitor.id, nowMs - days * MS_PER_DAY, nowMs)
        : [];

    return {
      monitorId: monitor.id,
      range,
      bars,
      points,
    };
  }

  getIncidents(days: number, nowMs = this.now()): Incident[] {
    const allowedIds = new Set(this.publicMonitors.map((m) => m.id));
    const sinceMs = nowMs - days * MS_PER_DAY;
    const records = this.repo.listIncidentsSince(sinceMs, allowedIds);
    return records.map((rec) => this.mapIncident(rec, nowMs));
  }

  getBadgeData(monitorId: string): { name: string; state: MonitorState; uptime30d: number | null } | null {
    const monitor = this.publicById.get(monitorId);
    if (!monitor) return null;

    const nowMs = this.now();
    const persisted = this.repo.getMonitorState(monitor.id);
    const state: MonitorState = monitor.paused ? 'paused' : (persisted?.state ?? 'unknown');
    const spans = this.repo.getStateSpans(monitor.id, nowMs - 30 * MS_PER_DAY, nowMs);
    const uptime30d = calculateTimeWeightedUptime(spans, nowMs - 30 * MS_PER_DAY, nowMs);
    return { name: monitor.name, state, uptime30d };
  }

  private buildPublicMonitor(monitor: ResolvedMonitor, nowMs: number): PublicMonitor {
    const persisted = this.repo.getMonitorState(monitor.id);
    const state: MonitorState = monitor.paused ? 'paused' : (persisted?.state ?? 'unknown');
    const bars90d = this.buildDailyBars(monitor.id, 90, nowMs);
    const uptime = this.computeUptimeWindows(monitor.id, bars90d, nowMs);

    const sparkline24h =
      this.showResponseTimes && monitor.kind === 'http'
        ? this.buildLatencyPoints(monitor.id, nowMs - MS_PER_DAY, nowMs)
        : [];

    return {
      id: monitor.id,
      name: monitor.name,
      group: monitor.group,
      kind: monitor.kind,
      state,
      lastCheckedAt: persisted?.lastCheckedAt ? new Date(persisted.lastCheckedAt).toISOString() : null,
      lastChangedAt: persisted?.lastChangedAt ? new Date(persisted.lastChangedAt).toISOString() : null,
      latencyMs: this.showResponseTimes && monitor.kind === 'http' ? (persisted?.lastLatencyMs ?? null) : null,
      uptime,
      bars90d,
      sparkline24h,
    };
  }

  private computeUptimeWindows(monitorId: string, bars90d: readonly DailyBar[], nowMs: number): UptimeWindows {
    const spans30d = this.repo.getStateSpans(monitorId, nowMs - 30 * MS_PER_DAY, nowMs);
    const h24 = calculateTimeWeightedUptime(spans30d, nowMs - MS_PER_DAY, nowMs);
    const d7 = calculateTimeWeightedUptime(spans30d, nowMs - 7 * MS_PER_DAY, nowMs);
    const d30 = calculateTimeWeightedUptime(spans30d, nowMs - 30 * MS_PER_DAY, nowMs);

    // 90-day uptime: prefer spans if available for the whole range, or average tracked daily bars.
    const spans90d = this.repo.getStateSpans(monitorId, nowMs - 90 * MS_PER_DAY, nowMs);
    const fromSpans90 = calculateTimeWeightedUptime(spans90d, nowMs - 90 * MS_PER_DAY, nowMs);
    const trackedBars = bars90d.filter((b) => b.uptimePct !== null);
    const d90 =
      fromSpans90 !== null
        ? fromSpans90
        : trackedBars.length > 0
          ? Math.round(
              (trackedBars.reduce((sum, b) => sum + (b.uptimePct ?? 0), 0) / trackedBars.length) * 100,
            ) / 100
          : null;

    return { h24, d7, d30, d90 };
  }

  private buildDailyBars(monitorId: string, days: number, nowMs: number): DailyBar[] {
    const dates = listLastNDaysUtc(nowMs, days);
    const firstDate = dates[0] ?? utcDateString(nowMs);
    const lastDate = dates[dates.length - 1] ?? utcDateString(nowMs);
    const todayUtc = utcDateString(nowMs);

    const rollups = this.repo.getDailyRollups(monitorId, firstDate, lastDate);
    const rollupByDate = new Map<string, DailyRollupRecord>(rollups.map((r) => [r.date, r]));

    // Fetch spans covering the requested window so recent days without rollups yet compute live.
    const { startMs: windowStart } = utcDayBounds(firstDate);
    const spans = this.repo.getStateSpans(monitorId, windowStart, nowMs);

    return dates.map((date) => {
      const existing = rollupByDate.get(date);
      if (existing && date !== todayUtc) {
        return {
          date: existing.date,
          state: existing.state,
          uptimePct: existing.uptimePct,
          checks: existing.checks,
          failures: existing.failures,
          incidents: existing.incidents,
          avgLatencyMs: this.showResponseTimes ? existing.avgLatencyMs : null,
          p95LatencyMs: this.showResponseTimes ? existing.p95LatencyMs : null,
        };
      }

      const { startMs, endMs } = utcDayBounds(date);
      const effectiveEnd = Math.min(endMs, nowMs);
      const daySpans = spans.filter((s) => s.startedAt <= effectiveEnd && (s.endedAt === null || s.endedAt >= startMs));
      const dayChecks =
        date === todayUtc || daySpans.length > 0
          ? this.repo.getCheckResults(monitorId, startMs, effectiveEnd)
          : [];
      const dayIncidents =
        date === todayUtc || daySpans.length > 0
          ? this.repo.countIncidentsInRange(monitorId, startMs, effectiveEnd)
          : 0;

      if (daySpans.length === 0 && dayChecks.length === 0 && dayIncidents === 0) {
        return {
          date,
          state: 'unknown',
          uptimePct: null,
          checks: 0,
          failures: 0,
          incidents: 0,
          avgLatencyMs: null,
          p95LatencyMs: null,
        };
      }

      const computed = computeDailyRollup({
        monitorId,
        date,
        spans: daySpans,
        checks: dayChecks,
        incidents: dayIncidents,
        nowMs,
      });

      return {
        date: computed.date,
        state: computed.state,
        uptimePct: computed.uptimePct,
        checks: computed.checks,
        failures: computed.failures,
        incidents: computed.incidents,
        avgLatencyMs: this.showResponseTimes ? computed.avgLatencyMs : null,
        p95LatencyMs: this.showResponseTimes ? computed.p95LatencyMs : null,
      };
    });
  }

  private buildLatencyPoints(monitorId: string, fromMs: number, toMs: number): LatencyPoint[] {
    const raw = this.repo.getCheckResults(monitorId, fromMs, toMs);
    if (raw.length === 0) return [];
    const sampled = downsampleChecks(raw, SPARKLINE_MAX_POINTS);
    return sampled.map((c) => ({
      timestamp: new Date(c.checkedAt).toISOString(),
      latencyMs: c.latencyMs,
      state: c.state,
    }));
  }

  private mapIncident(rec: IncidentRecord, nowMs: number): Incident {
    const endMs = rec.endedAt ?? nowMs;
    const durationSeconds = Math.max(0, Math.floor((endMs - rec.startedAt) / 1000));
    return {
      id: rec.id,
      monitorId: rec.monitorId,
      monitorName: rec.monitorName,
      monitorGroup: rec.monitorGroup,
      startedAt: new Date(rec.startedAt).toISOString(),
      endedAt: rec.endedAt !== null ? new Date(rec.endedAt).toISOString() : null,
      durationSeconds,
      ongoing: rec.endedAt === null,
      initialError: sanitizePublicError(rec.initialError),
    };
  }
}

function downsampleChecks(checks: readonly CheckResultRecord[], maxPoints: number): CheckResultRecord[] {
  if (checks.length <= maxPoints) return [...checks];
  const step = checks.length / maxPoints;
  const result: CheckResultRecord[] = [];
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.min(checks.length - 1, Math.floor(i * step));
    const item = checks[idx];
    if (item) result.push(item);
  }
  return result;
}
