import type { MonitorState, OverallState } from '@atlas/shared';

/**
 * Computes the overall status banner from public monitor states.
 * - `operational`: no active monitor is degraded or down
 * - `major_outage`: half or more of active monitors are down (and at least one is down)
 * - `partial_outage`: any monitor is degraded or some (less than half) are down
 */
export function computeOverallState(states: readonly MonitorState[]): OverallState {
  const active = states.filter((s) => s !== 'paused' && s !== 'unknown');
  if (active.length === 0) return 'operational';

  let downCount = 0;
  let degradedCount = 0;
  for (const state of active) {
    if (state === 'down') downCount++;
    else if (state === 'degraded') degradedCount++;
  }

  if (downCount === 0 && degradedCount === 0) return 'operational';
  if (downCount > 0 && downCount >= Math.ceil(active.length / 2)) return 'major_outage';
  return 'partial_outage';
}
