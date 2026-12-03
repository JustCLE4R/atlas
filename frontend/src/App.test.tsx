import type { StatusResponse } from '@atlas/shared';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

const mockPayload: StatusResponse = {
  overall: 'operational',
  updatedAt: '2026-12-03T10:00:00.000Z',
  showResponseTimes: true,
  monitors: [
    {
      id: 'rhea-api',
      name: 'API',
      group: 'Rhea',
      kind: 'http',
      state: 'up',
      lastCheckedAt: '2026-12-03T09:59:30.000Z',
      lastChangedAt: '2026-12-01T00:00:00.000Z',
      latencyMs: 32,
      uptime: { h24: 100, d7: 99.98, d30: 99.95, d90: 99.92 },
      bars90d: [
        {
          date: '2026-12-03',
          state: 'up',
          uptimePct: 100,
          checks: 100,
          failures: 0,
          incidents: 0,
          avgLatencyMs: 32,
          p95LatencyMs: 65,
        },
      ],
      sparkline24h: [
        { timestamp: '2026-12-03T08:00:00.000Z', latencyMs: 28, state: 'up' },
        { timestamp: '2026-12-03T09:00:00.000Z', latencyMs: 36, state: 'up' },
      ],
    },
  ],
  recentIncidents: [],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('App', () => {
  it('loads /api/v1/status and renders monitors, uptime, and footer links', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(mockPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('All systems operational')).toBeInTheDocument();
    });
    expect(screen.getByText('API')).toBeInTheDocument();
    expect(screen.getByText('99.98%')).toBeInTheDocument();
    expect(screen.getByText(/No incidents recorded/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rhea' })).toHaveAttribute('href', 'https://tools.yudistira.dev');
    expect(screen.getByRole('link', { name: 'Charon' })).toHaveAttribute(
      'href',
      'https://github.com/JustCLE4R/charon',
    );
  });
});
