import type { MonitorState } from '@atlas/shared';

export interface TimeSpan {
  state: MonitorState;
  startedAt: number;
  endedAt: number | null;
}

export const MS_PER_DAY = 86_400_000;

/**
 * Computes time-weighted uptime percentage over `[fromMs, toMs]`.
 * - `up` and `degraded` count as uptime.
 * - `down` counts as downtime.
 * - `unknown` and `paused` are excluded from the denominator.
 * Returns `null` if there was no tracked (`up` / `degraded` / `down`) time in the range.
 */
export function calculateTimeWeightedUptime(
  spans: readonly TimeSpan[],
  fromMs: number,
  toMs: number,
): number | null {
  if (toMs <= fromMs) return null;

  let upMs = 0;
  let downMs = 0;

  for (const span of spans) {
    const start = Math.max(span.startedAt, fromMs);
    const end = Math.min(span.endedAt ?? toMs, toMs);
    if (end <= start) continue;

    const duration = end - start;
    if (span.state === 'up' || span.state === 'degraded') {
      upMs += duration;
    } else if (span.state === 'down') {
      downMs += duration;
    }
    // `unknown` and `paused` are intentionally excluded.
  }

  const totalMs = upMs + downMs;
  if (totalMs <= 0) return null;

  return Math.round((upMs / totalMs) * 10_000) / 100;
}

export function utcDateString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function utcDayBounds(dateUtc: string): { startMs: number; endMs: number } {
  const startMs = Date.parse(`${dateUtc}T00:00:00.000Z`);
  return { startMs, endMs: startMs + MS_PER_DAY };
}

/**
 * Returns `days` UTC date strings (`YYYY-MM-DD`) in chronological order ending on `nowMs`'s UTC day.
 */
export function listLastNDaysUtc(nowMs: number, days: number): string[] {
  const todayStr = utcDateString(nowMs);
  const { startMs: todayStart } = utcDayBounds(todayStr);
  const result: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    result.push(utcDateString(todayStart - i * MS_PER_DAY));
  }
  return result;
}
