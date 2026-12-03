import type { PublicMonitor } from '@atlas/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBanner } from './StatusBanner';

function makeMonitor(id: string, state: PublicMonitor['state']): PublicMonitor {
  return {
    id,
    name: id,
    group: 'Test',
    kind: 'http',
    state,
    lastCheckedAt: '2026-12-03T10:00:00.000Z',
    lastChangedAt: '2026-12-03T09:00:00.000Z',
    latencyMs: 25,
    uptime: { h24: 100, d7: 100, d30: 100, d90: 100 },
    bars90d: [],
    sparkline24h: [],
  };
}

describe('StatusBanner', () => {
  it('renders operational banner with accessible status role', () => {
    render(
      <StatusBanner
        overall="operational"
        updatedAt="2026-12-03T10:00:00.000Z"
        monitors={[makeMonitor('rhea', 'up'), makeMonitor('charon', 'up')]}
      />,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('All systems operational')).toBeInTheDocument();
    expect(screen.getByText(/2\/2 operational/)).toBeInTheDocument();
  });

  it('renders partial outage and major outage headlines', () => {
    const { rerender } = render(
      <StatusBanner
        overall="partial_outage"
        updatedAt="2026-12-03T10:00:00.000Z"
        monitors={[makeMonitor('rhea', 'up'), makeMonitor('charon', 'degraded')]}
      />,
    );
    expect(screen.getByText('Partial outage')).toBeInTheDocument();
    expect(screen.getByText(/1 degraded/)).toBeInTheDocument();

    rerender(
      <StatusBanner
        overall="major_outage"
        updatedAt="2026-12-03T10:00:00.000Z"
        monitors={[makeMonitor('rhea', 'down'), makeMonitor('charon', 'down')]}
      />,
    );
    expect(screen.getByText('Major outage')).toBeInTheDocument();
    expect(screen.getByText(/2 down/)).toBeInTheDocument();
  });

  it('draws one planet per service, coloured by status, each with a trail', () => {
    const { container } = render(
      <StatusBanner
        overall="partial_outage"
        updatedAt="2026-12-03T10:00:00.000Z"
        monitors={[makeMonitor('rhea', 'up'), makeMonitor('charon', 'degraded'), makeMonitor('web', 'down')]}
      />,
    );
    const planets = [...container.querySelectorAll('[data-planet]')];
    expect(planets.map((p) => p.getAttribute('data-planet'))).toEqual(['rhea', 'charon', 'web']);

    const colorOf = (id: string) =>
      container.querySelector(`[data-planet="${id}"] [data-planet-body] circle:last-child`)?.getAttribute('fill');
    expect(colorOf('rhea')).toBe('var(--atlas-up-bar)');
    expect(colorOf('charon')).toBe('var(--atlas-degraded-bar)');
    expect(colorOf('web')).toBe('var(--atlas-down-bar)');

    const trailDots = (id: string) =>
      container.querySelectorAll(`[data-planet="${id}"] [data-planet-trail] circle`).length;
    expect(trailDots('rhea')).toBeGreaterThan(0);
    expect(trailDots('charon')).toBe(trailDots('rhea'));
  });
});
