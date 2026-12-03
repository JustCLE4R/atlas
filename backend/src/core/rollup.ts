import type { MonitorState } from '@atlas/shared';
import type { CheckResultRecord, DailyRollupRecord } from '../storage/repository';
import { calculateTimeWeightedUptime, utcDayBounds, type TimeSpan } from './uptime';

export interface DailyRollupInput {
  monitorId: string;
  date: string;
  spans: readonly TimeSpan[];
  checks: readonly CheckResultRecord[];
  incidents: number;
  nowMs: number;
}

export function computePercentile(sortedValues: readonly number[], percentile: number): number | null {
  if (sortedValues.length === 0) return null;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1),
  );
  const val = sortedValues[idx];
  return val === undefined ? null : Math.round(val * 100) / 100;
}

/**
 * Pure daily rollup calculation for one monitor on one UTC calendar day.
 */
export function computeDailyRollup(input: DailyRollupInput): DailyRollupRecord {
  const { startMs, endMs } = utcDayBounds(input.date);
  const effectiveEnd = Math.min(endMs, input.nowMs);

  const uptimePct = calculateTimeWeightedUptime(input.spans, startMs, effectiveEnd);

  let failures = 0;
  const latencies: number[] = [];
  let hasDegradedCheck = false;

  for (const check of input.checks) {
    if (check.state === 'down') failures++;
    if (check.state === 'degraded') hasDegradedCheck = true;
    if (check.latencyMs !== null && Number.isFinite(check.latencyMs)) {
      latencies.push(check.latencyMs);
    }
  }

  latencies.sort((a, b) => a - b);
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round((latencies.reduce((sum, v) => sum + v, 0) / latencies.length) * 100) / 100
      : null;
  const p95LatencyMs = computePercentile(latencies, 95);

  const dayState = deriveDayState(input.spans, startMs, effectiveEnd, uptimePct, hasDegradedCheck);

  return {
    monitorId: input.monitorId,
    date: input.date,
    state: dayState,
    uptimePct,
    checks: input.checks.length,
    failures,
    incidents: input.incidents,
    avgLatencyMs,
    p95LatencyMs,
  };
}

function deriveDayState(
  spans: readonly TimeSpan[],
  startMs: number,
  endMs: number,
  uptimePct: number | null,
  hasDegradedCheck: boolean,
): MonitorState {
  let sawDown = false;
  let sawDegraded = hasDegradedCheck;
  let sawUp = false;
  let sawPaused = false;

  for (const span of spans) {
    const s = Math.max(span.startedAt, startMs);
    const e = Math.min(span.endedAt ?? endMs, endMs);
    if (e <= s) continue;
    if (span.state === 'down') sawDown = true;
    else if (span.state === 'degraded') sawDegraded = true;
    else if (span.state === 'up') sawUp = true;
    else if (span.state === 'paused') sawPaused = true;
  }

  if (sawDown) return 'down';
  if (sawDegraded) return 'degraded';
  if (sawUp || uptimePct !== null) return 'up';
  if (sawPaused) return 'paused';
  return 'unknown';
}
