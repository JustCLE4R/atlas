import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type AtlasDatabase } from './db';
import { runMigrations } from './migrations';
import { AtlasRepository } from './repository';

const dbsToClose: AtlasDatabase[] = [];

afterEach(() => {
  while (dbsToClose.length > 0) {
    dbsToClose.pop()?.close();
  }
});

describe('SQLite storage & repository', () => {
  it('upgrades a v1 database: adds consecutive_degraded = 0 and keeps existing state', () => {
    // A database created before migration 2 (as on an existing server).
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL);
      INSERT INTO schema_migrations VALUES (1, 'initial_schema', 0);
      CREATE TABLE monitor_states (
        monitor_id TEXT PRIMARY KEY, state TEXT NOT NULL,
        consecutive_failures INTEGER NOT NULL DEFAULT 0, consecutive_successes INTEGER NOT NULL DEFAULT 0,
        last_checked_at INTEGER, last_changed_at INTEGER, last_heartbeat_at INTEGER,
        last_latency_ms INTEGER, last_error TEXT, last_alert_at INTEGER
      );
      INSERT INTO monitor_states (monitor_id, state, consecutive_successes, last_changed_at)
        VALUES ('charon', 'up', 7, 1000);
    `);

    runMigrations(db);

    const state = new AtlasRepository(db).getMonitorState('charon');
    expect(state).toMatchObject({ state: 'up', consecutiveSuccesses: 7, consecutiveDegraded: 0, lastChangedAt: 1000 });
    db.close();
  });

  it('opens a file database in WAL mode and runs idempotent migrations', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-db-'));
    const dbPath = path.join(tmpDir, 'atlas.db');
    const handle = openDatabase(dbPath);
    dbsToClose.push(handle);

    const mode = handle.db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(mode.journal_mode.toLowerCase()).toBe('wal');

    handle.close();
    dbsToClose.pop();

    // Reopening runs migrations idempotently
    const reopened = openDatabase(dbPath);
    dbsToClose.push(reopened);
    const migrations = reopened.db
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all() as { version: number }[];
    expect(migrations.map((m) => m.version)).toEqual([1, 2]);
    reopened.close();
    dbsToClose.pop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists monitor state, state spans, incidents, and daily rollups', () => {
    const handle = openDatabase(':memory:');
    dbsToClose.push(handle);
    const repo = new AtlasRepository(handle.db);

    repo.upsertMonitorState({
      monitorId: 'rhea-api',
      state: 'up',
      consecutiveFailures: 0,
      consecutiveSuccesses: 2,
      consecutiveDegraded: 0,
      lastCheckedAt: 1000,
      lastChangedAt: 1000,
      lastHeartbeatAt: null,
      lastLatencyMs: 42,
      lastError: null,
      lastAlertAt: null,
    });

    const loaded = repo.getMonitorState('rhea-api');
    expect(loaded?.state).toBe('up');
    expect(loaded?.lastLatencyMs).toBe(42);

    // State spans
    repo.recordStateSpan('rhea-api', 'up', 1000);
    repo.recordStateSpan('rhea-api', 'up', 2000); // duplicate state ignored
    repo.recordStateSpan('rhea-api', 'down', 5000);
    repo.recordStateSpan('rhea-api', 'up', 8000);

    const spans = repo.getStateSpans('rhea-api', 0, 10_000);
    expect(spans).toHaveLength(3);
    expect(spans[0]).toMatchObject({ state: 'up', startedAt: 1000, endedAt: 5000 });
    expect(spans[1]).toMatchObject({ state: 'down', startedAt: 5000, endedAt: 8000 });
    expect(spans[2]).toMatchObject({ state: 'up', startedAt: 8000, endedAt: null });

    // Incidents
    const opened = repo.openIncident({
      monitorId: 'rhea-api',
      monitorName: 'API',
      monitorGroup: 'Rhea',
      startedAt: 5000,
      initialError: 'HTTP 503',
    });
    expect(opened.endedAt).toBeNull();
    const closed = repo.closeIncident('rhea-api', 8000);
    expect(closed?.endedAt).toBe(8000);
    expect(repo.getOngoingIncident('rhea-api')).toBeNull();
    expect(repo.countIncidentsInRange('rhea-api', 0, 10_000)).toBe(1);

    // Daily rollups
    repo.upsertDailyRollup({
      monitorId: 'rhea-api',
      date: '2026-12-01',
      state: 'up',
      uptimePct: 99.95,
      checks: 1440,
      failures: 1,
      incidents: 0,
      avgLatencyMs: 38.4,
      p95LatencyMs: 91.2,
    });
    const rollups = repo.getDailyRollups('rhea-api', '2026-12-01', '2026-12-03');
    expect(rollups).toHaveLength(1);
    expect(rollups[0]?.p95LatencyMs).toBe(91.2);
  });

  it('lists ongoing incidents first, then newest first', () => {
    const handle = openDatabase(':memory:');
    dbsToClose.push(handle);
    const repo = new AtlasRepository(handle.db);
    const open = (monitorId: string, startedAt: number) =>
      repo.openIncident({ monitorId, monitorName: monitorId, monitorGroup: 'Test', startedAt, initialError: 'x' });

    open('old-ongoing', 1000); // started first, still ongoing
    open('resolved-a', 2000);
    repo.closeIncident('resolved-a', 2500);
    open('newer-ongoing', 3000);
    open('resolved-b', 4000);
    repo.closeIncident('resolved-b', 4500);

    expect(repo.listIncidentsSince(0).map((i) => i.monitorId)).toEqual([
      'newer-ongoing',
      'old-ongoing',
      'resolved-b',
      'resolved-a',
    ]);
  });

  it('prunes raw checks older than 30 days and daily rollups older than 400 days', () => {
    const handle = openDatabase(':memory:');
    dbsToClose.push(handle);
    const repo = new AtlasRepository(handle.db);

    const now = Date.UTC(2026, 11, 3, 12, 0, 0);
    const day = 86_400_000;

    // 31 days old (should be deleted) and 10 days old (should stay)
    repo.insertCheckResult({
      monitorId: 'rhea-web',
      checkedAt: now - 31 * day,
      state: 'up',
      statusCode: 200,
      latencyMs: 25,
      error: null,
    });
    repo.insertCheckResult({
      monitorId: 'rhea-web',
      checkedAt: now - 10 * day,
      state: 'up',
      statusCode: 200,
      latencyMs: 30,
      error: null,
    });

    // 405 days old rollup (should be deleted) and 100 days old rollup (should stay)
    const oldDate = new Date(now - 405 * day).toISOString().slice(0, 10);
    const recentDate = new Date(now - 100 * day).toISOString().slice(0, 10);
    repo.upsertDailyRollup({
      monitorId: 'rhea-web',
      date: oldDate,
      state: 'up',
      uptimePct: 100,
      checks: 100,
      failures: 0,
      incidents: 0,
      avgLatencyMs: 20,
      p95LatencyMs: 40,
    });
    repo.upsertDailyRollup({
      monitorId: 'rhea-web',
      date: recentDate,
      state: 'up',
      uptimePct: 100,
      checks: 100,
      failures: 0,
      incidents: 0,
      avgLatencyMs: 22,
      p95LatencyMs: 45,
    });

    const result = repo.runRetentionCleanup(now);
    expect(result.deletedChecks).toBe(1);
    expect(result.deletedRollups).toBe(1);

    expect(repo.getCheckResults('rhea-web', 0, now)).toHaveLength(1);
    expect(repo.getDailyRollups('rhea-web', '2020-01-01', '2030-01-01')).toHaveLength(1);
  });
});
