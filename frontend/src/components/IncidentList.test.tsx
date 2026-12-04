import type { Incident } from '@atlas/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { INCIDENTS_COLLAPSED_COUNT, IncidentList } from './IncidentList';

function makeIncidents(count: number, ongoingIndexes: number[] = []): Incident[] {
  return Array.from({ length: count }, (_, i) => {
    const ongoing = ongoingIndexes.includes(i);
    return {
      id: i + 1,
      monitorId: `svc-${i}`,
      monitorName: `Service ${i}`,
      monitorGroup: 'Test',
      startedAt: new Date(Date.UTC(2026, 11, 3) - i * 3_600_000).toISOString(),
      endedAt: ongoing ? null : new Date(Date.UTC(2026, 11, 3) - i * 3_600_000 + 60_000).toISOString(),
      durationSeconds: 60,
      ongoing,
      initialError: 'Request timed out',
    };
  });
}

const items = () => screen.getAllByRole('listitem');

describe('IncidentList', () => {
  afterEach(cleanup);

  it('shows everything without a toggle when there are few incidents', () => {
    render(<IncidentList incidents={makeIncidents(INCIDENTS_COLLAPSED_COUNT)} />);
    expect(items()).toHaveLength(INCIDENTS_COLLAPSED_COUNT);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('collapses to the most recent ones and expands on demand', () => {
    render(<IncidentList incidents={makeIncidents(60)} />);
    expect(screen.getByText('60 recorded')).toBeInTheDocument();
    expect(items()).toHaveLength(INCIDENTS_COLLAPSED_COUNT);

    const toggle = screen.getByRole('button', { name: 'Show 50 more' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(items()).toHaveLength(60);
    expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(items()).toHaveLength(INCIDENTS_COLLAPSED_COUNT);
  });

  it('never hides an ongoing incident, even an old one', () => {
    render(<IncidentList incidents={makeIncidents(30, [25])} />);
    expect(items()).toHaveLength(INCIDENTS_COLLAPSED_COUNT + 1);
    expect(screen.getByText('Test · Service 25')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show 19 more' })).toBeInTheDocument();
  });
});
