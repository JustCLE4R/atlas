import type { MonitorState, PublicMonitor } from '@atlas/shared';

/**
 * Status-banner planets: how fast each service's planet orbits and what colour it is.
 * Pure functions so the mapping is testable without a browser.
 */

/** Fastest and slowest lap for a healthy service, in seconds. */
export const LAP_FAST_SECONDS = 30;
export const LAP_SLOW_SECONDS = 120;
/** Latency range mapped onto that band (log scale); values outside are clamped. */
export const LATENCY_FAST_MS = 5;
export const LATENCY_SLOW_MS = 1000;
/** A down service "lost power": nearly stalled. */
export const LAP_DOWN_SECONDS = 600;
/** No data yet or paused. */
export const LAP_IDLE_SECONDS = 150;
/** Up but no latency to go on (heartbeat monitors, or response times hidden). */
export const LAP_NEUTRAL_SECONDS = 75;

/** Lower latency -> faster orbit, on a log scale clamped to [LAP_FAST, LAP_SLOW]. */
export function lapSecondsForLatency(latencyMs: number): number {
  const clamped = Math.min(LATENCY_SLOW_MS, Math.max(LATENCY_FAST_MS, latencyMs));
  const t =
    (Math.log(clamped) - Math.log(LATENCY_FAST_MS)) /
    (Math.log(LATENCY_SLOW_MS) - Math.log(LATENCY_FAST_MS));
  return LAP_FAST_SECONDS + t * (LAP_SLOW_SECONDS - LAP_FAST_SECONDS);
}

export function lapSecondsFor(monitor: Pick<PublicMonitor, 'state' | 'latencyMs'>): number {
  switch (monitor.state) {
    case 'down':
      return LAP_DOWN_SECONDS;
    case 'unknown':
    case 'paused':
      return LAP_IDLE_SECONDS;
    default:
      return monitor.latencyMs === null ? LAP_NEUTRAL_SECONDS : lapSecondsForLatency(monitor.latencyMs);
  }
}

const PLANET_COLORS: Record<MonitorState, string> = {
  up: 'var(--atlas-up-bar)',
  degraded: 'var(--atlas-degraded-bar)',
  down: 'var(--atlas-down-bar)',
  unknown: 'var(--atlas-unknown)',
  paused: 'var(--atlas-unknown)',
};

export function planetColorFor(state: MonitorState): string {
  return PLANET_COLORS[state];
}

/** Unhealthy planets are drawn slightly larger so problems stand out. */
export function isUnhealthy(state: MonitorState): boolean {
  return state === 'degraded' || state === 'down';
}
