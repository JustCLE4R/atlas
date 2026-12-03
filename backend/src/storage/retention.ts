import { computeDailyRollup } from '../core/rollup';
import { listLastNDaysUtc, utcDayBounds } from '../core/uptime';
import type { AtlasRepository, RetentionResult } from './repository';

/**
 * Computes and upserts daily rollups for yesterday and today (UTC) for all known monitors,
 * then purges raw checks older than 30 days and daily rollups older than 400 days.
 */
export function runDailyRollupAndRetention(
  repo: AtlasRepository,
  nowMs: number,
): { rollupsWritten: number; retention: RetentionResult } {
  const dates = listLastNDaysUtc(nowMs, 2); // yesterday + today UTC
  const monitorIds = repo.listDistinctMonitorIds();
  let rollupsWritten = 0;

  for (const monitorId of monitorIds) {
    for (const date of dates) {
      const { startMs, endMs } = utcDayBounds(date);
      const effectiveEnd = Math.min(endMs, nowMs);
      const spans = repo.getStateSpans(monitorId, startMs, effectiveEnd);
      const checks = repo.getCheckResults(monitorId, startMs, effectiveEnd);
      const incidents = repo.countIncidentsInRange(monitorId, startMs, effectiveEnd);

      if (spans.length === 0 && checks.length === 0 && incidents === 0) continue;

      const rollup = computeDailyRollup({
        monitorId,
        date,
        spans,
        checks,
        incidents,
        nowMs,
      });
      repo.upsertDailyRollup(rollup);
      rollupsWritten++;
    }
  }

  const retention = repo.runRetentionCleanup(nowMs);
  return { rollupsWritten, retention };
}
