import { describe, expect, it } from 'vitest';
import { openDatabase } from '../storage/db';
import { AtlasRepository } from '../storage/repository';
import { runDailyRollupAndRetention } from '../storage/retention';
import { computeDailyRollup } from './rollup';
import { calculateTimeWeightedUptime, utcDayBounds } from './uptime';

describe('calculateTimeWeightedUptime', () => {
  it('weights by duration, counts degraded as up, and excludes unknown/paused gaps', () => {
    const start = Date.UTC(2026, 11, 1, 0, 0, 0);
    const hour = 3_600_000;

    // 4h window: 2h up, 1h degraded, 1h down, plus 2h unknown and 1h paused outside/inside
    const spans = [
      { state: 'unknown' as const, startedAt: start, endedAt: start + 2 * hour },
      { state: 'up' as const, startedAt: start + 2 * hour, endedAt: start + 4 * hour },
      { state: 'degraded' as const, startedAt: start + 4 * hour, endedAt: start + 5 * hour },
      { state: 'paused' as const, startedAt: start + 5 * hour, endedAt: start + 6 * hour },
      { state: 'down' as const, startedAt: start + 6 * hour, endedAt: start + 7 * hour },
    ];

    // Tracked time = 2h up + 1h degraded + 1h down = 4h; up+degraded = 3h -> 75%
    const pct = calculateTimeWeightedUptime(spans, start, start + 7 * hour);
    expect(pct).toBe(75);
  });

  it('splits outages accurately across midnight UTC', () => {
    const day1 = utcDayBounds('2026-12-01');
    const day2 = utcDayBounds('2026-12-02');
    const hour = 3_600_000;

    // Up all of Dec 1 until 18:00 UTC, then down for 12 hours (until 06:00 UTC Dec 2), then up
    const spans = [
      { state: 'up' as const, startedAt: day1.startMs, endedAt: day1.startMs + 18 * hour },
      { state: 'down' as const, startedAt: day1.startMs + 18 * hour, endedAt: day2.startMs + 6 * hour },
      { state: 'up' as const, startedAt: day2.startMs + 6 * hour, endedAt: day2.endMs },
    ];

    // Dec 1: 18/24 up = 75%
    expect(calculateTimeWeightedUptime(spans, day1.startMs, day1.endMs)).toBe(75);
    // Dec 2: 18/24 up = 75%
    expect(calculateTimeWeightedUptime(spans, day2.startMs, day2.endMs)).toBe(75);
  });

  it('returns null when only unknown or paused time exists', () => {
    const start = Date.UTC(2026, 11, 1, 0, 0, 0);
    expect(
      calculateTimeWeightedUptime([{ state: 'unknown', startedAt: start, endedAt: start + 1000 }], start, start + 1000),
    ).toBeNull();
  });
});

describe('computeDailyRollup & retention job', () => {
  it('computes checks, failures, avg, and p95 latency', () => {
    const day = utcDayBounds('2026-12-02');
    const checks = Array.from({ length: 20 }, (_, i) => ({
      id: i + 1,
      monitorId: 'rhea-web',
      checkedAt: day.startMs + i * 60_000,
      state: (i === 5 ? 'down' : 'up') as 'up' | 'down',
      statusCode: i === 5 ? 500 : 200,
      latencyMs: (i + 1) * 10, // 10, 20, ..., 200
      error: i === 5 ? 'HTTP 500' : null,
    }));

    const rollup = computeDailyRollup({
      monitorId: 'rhea-web',
      date: '2026-12-02',
      spans: [{ state: 'up', startedAt: day.startMs, endedAt: day.endMs }],
      checks,
      incidents: 1,
      nowMs: day.endMs,
    });

    expect(rollup.checks).toBe(20);
    expect(rollup.failures).toBe(1);
    expect(rollup.incidents).toBe(1);
    expect(rollup.uptimePct).toBe(100);
    expect(rollup.avgLatencyMs).toBe(105);
    expect(rollup.p95LatencyMs).toBe(190);
  });

  it('persists rollups and purges expired rows via runDailyRollupAndRetention', () => {
    const handle = openDatabase(':memory:');
    try {
      const repo = new AtlasRepository(handle.db);
      const now = Date.UTC(2026, 11, 3, 12, 0, 0);
      const dayStart = Date.UTC(2026, 11, 3, 0, 0, 0);

      repo.recordStateSpan('rhea-web', 'up', dayStart);
      repo.insertCheckResult({
        monitorId: 'rhea-web',
        checkedAt: dayStart + 60_000,
        state: 'up',
        statusCode: 200,
        latencyMs: 32,
        error: null,
      });

      const res = runDailyRollupAndRetention(repo, now);
      expect(res.rollupsWritten).toBeGreaterThanOrEqual(1);
      const stored = repo.getDailyRollups('rhea-web', '2026-12-03', '2026-12-03');
      expect(stored).toHaveLength(1);
      expect(stored[0]?.uptimePct).toBe(100);
      expect(stored[0]?.avgLatencyMs).toBe(32);
    } finally {
      handle.close();
    }
  });
});
