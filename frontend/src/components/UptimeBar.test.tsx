import type { DailyBar } from '@atlas/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UptimeBar } from './UptimeBar';

const sampleBars: DailyBar[] = [
  {
    date: '2026-12-01',
    state: 'up',
    uptimePct: 100,
    checks: 1440,
    failures: 0,
    incidents: 0,
    avgLatencyMs: 28,
    p95LatencyMs: 64,
  },
  {
    date: '2026-12-02',
    state: 'down',
    uptimePct: 98.5,
    checks: 1440,
    failures: 12,
    incidents: 2,
    avgLatencyMs: 42,
    p95LatencyMs: 110,
  },
  {
    date: '2026-12-03',
    state: 'degraded',
    uptimePct: 100,
    checks: 720,
    failures: 0,
    incidents: 0,
    avgLatencyMs: 85,
    p95LatencyMs: 150,
  },
];

describe('UptimeBar', () => {
  it('renders accessible day items and shows details on focus or hover', () => {
    render(<UptimeBar monitorName="API" bars={sampleBars} />);

    const list = screen.getByRole('list', { name: /API 90-day uptime history/i });
    expect(list).toBeInTheDocument();

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveAttribute('aria-label', expect.stringContaining('Outage'));
    expect(items[1]).toHaveAttribute('aria-label', expect.stringContaining('98.50%'));
    expect(items[1]).toHaveAttribute('aria-label', expect.stringContaining('2 incidents'));

    // Focus reveals detailed readout
    fireEvent.focus(items[1] as HTMLElement);
    expect(screen.getByText(/Uptime: 98\.50%/)).toBeInTheDocument();
    expect(screen.getByText(/2 incidents/)).toBeInTheDocument();
  });
});
