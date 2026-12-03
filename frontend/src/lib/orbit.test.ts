import { describe, expect, it } from 'vitest';
import {
  LAP_DOWN_SECONDS,
  LAP_FAST_SECONDS,
  LAP_IDLE_SECONDS,
  LAP_NEUTRAL_SECONDS,
  LAP_SLOW_SECONDS,
  isUnhealthy,
  lapSecondsFor,
  lapSecondsForLatency,
  planetColorFor,
} from './orbit';

describe('orbit speed mapping', () => {
  it('maps lower latency to a faster lap, clamped to the band', () => {
    expect(lapSecondsForLatency(5)).toBeCloseTo(LAP_FAST_SECONDS);
    expect(lapSecondsForLatency(1000)).toBeCloseTo(LAP_SLOW_SECONDS);
    expect(lapSecondsForLatency(1)).toBeCloseTo(LAP_FAST_SECONDS);
    expect(lapSecondsForLatency(30_000)).toBeCloseTo(LAP_SLOW_SECONDS);
    expect(lapSecondsForLatency(50)).toBeLessThan(lapSecondsForLatency(500));
  });

  it('uses a log scale so typical latencies stay distinguishable', () => {
    // 5 ms -> 1000 ms spans the band; ~70 ms (geometric midpoint) lands near the middle.
    const mid = lapSecondsForLatency(Math.sqrt(5 * 1000));
    expect(mid).toBeCloseTo((LAP_FAST_SECONDS + LAP_SLOW_SECONDS) / 2);
  });

  it('handles states without a usable latency', () => {
    expect(lapSecondsFor({ state: 'down', latencyMs: 20 })).toBe(LAP_DOWN_SECONDS);
    expect(lapSecondsFor({ state: 'unknown', latencyMs: null })).toBe(LAP_IDLE_SECONDS);
    expect(lapSecondsFor({ state: 'paused', latencyMs: 40 })).toBe(LAP_IDLE_SECONDS);
    expect(lapSecondsFor({ state: 'up', latencyMs: null })).toBe(LAP_NEUTRAL_SECONDS);
    expect(lapSecondsFor({ state: 'degraded', latencyMs: 5 })).toBeCloseTo(LAP_FAST_SECONDS);
  });

  it('colours by status and flags unhealthy planets', () => {
    expect(planetColorFor('up')).toBe('var(--atlas-up-bar)');
    expect(planetColorFor('down')).toBe('var(--atlas-down-bar)');
    expect(planetColorFor('paused')).toBe(planetColorFor('unknown'));
    expect(isUnhealthy('up')).toBe(false);
    expect(isUnhealthy('degraded')).toBe(true);
    expect(isUnhealthy('down')).toBe(true);
  });
});
