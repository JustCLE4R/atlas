import type { LatencyPoint } from '@atlas/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatLocalHourMinute } from '../lib/format';
import { Sparkline } from './Sparkline';

const points: LatencyPoint[] = [
  { timestamp: '2026-12-03T01:00:00Z', latencyMs: 120, state: 'up' },
  { timestamp: '2026-12-03T01:30:00Z', latencyMs: null, state: 'down' },
  { timestamp: '2026-12-03T02:00:00Z', latencyMs: 561, state: 'degraded' },
  { timestamp: '2026-12-03T02:30:00Z', latencyMs: 98, state: 'up' },
];

describe('Sparkline', () => {
  afterEach(cleanup);

  it('shows the latest check on focus and steps through checks with arrow keys', () => {
    render(<Sparkline monitorName="Website" points={points} />);
    const chart = screen.getByRole('group', { name: /Website 24-hour response time/ });

    fireEvent.focus(chart);
    expect(screen.getByText('98 ms')).toBeInTheDocument();

    // Null-latency checks are skipped, so one step left lands on the degraded check.
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(screen.getByText('561 ms').parentElement).toHaveTextContent(
      `561 ms · ${formatLocalHourMinute('2026-12-03T02:00:00Z')} · Degraded`,
    );
    // The summary is replaced by the readout while a check is selected.
    expect(screen.queryByText(/^avg/)).not.toBeInTheDocument();

    fireEvent.keyDown(chart, { key: 'Home' });
    expect(screen.getByText('120 ms')).toBeInTheDocument();

    fireEvent.keyDown(chart, { key: 'Escape' });
    expect(screen.queryByText('120 ms')).not.toBeInTheDocument();
    expect(screen.getByText(/^avg/)).toBeInTheDocument();
  });

  it('shows a placeholder until there are at least two samples', () => {
    render(<Sparkline monitorName="Website" points={points.slice(0, 1)} />);
    expect(screen.getByText('Collecting samples…')).toBeInTheDocument();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });
});
