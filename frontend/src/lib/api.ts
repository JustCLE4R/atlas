import type { StatusResponse } from '@atlas/shared';
import { ATLAS_API_BASE_PATH } from '@atlas/shared/constants';

function isStatusResponse(value: unknown): value is StatusResponse {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.overall === 'string' &&
    typeof v.updatedAt === 'string' &&
    typeof v.showResponseTimes === 'boolean' &&
    Array.isArray(v.monitors) &&
    Array.isArray(v.recentIncidents)
  );
}

export async function fetchStatus(signal?: AbortSignal): Promise<StatusResponse> {
  const res = await fetch(`${ATLAS_API_BASE_PATH}/status`, {
    headers: { accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Status request failed (HTTP ${res.status})`);
  }
  const data: unknown = await res.json();
  if (!isStatusResponse(data)) {
    throw new Error('Unexpected status response format');
  }
  return data;
}
