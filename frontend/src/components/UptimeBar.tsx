import type { DailyBar, MonitorState } from '@atlas/shared';
import { useState } from 'react';
import { formatUptime, formatUtcDayLabel } from '../lib/format';

interface UptimeBarProps {
  monitorName: string;
  bars: readonly DailyBar[];
}

const BAR_COLORS: Record<MonitorState, string> = {
  up: 'var(--atlas-up-bar)',
  degraded: 'var(--atlas-degraded-bar)',
  down: 'var(--atlas-down-bar)',
  unknown: 'var(--atlas-unknown-bar)',
  paused: 'var(--atlas-unknown-bar)',
};

const STATE_WORDS: Record<MonitorState, string> = {
  up: 'Operational',
  degraded: 'Degraded',
  down: 'Outage',
  unknown: 'No data',
  paused: 'Paused',
};

export function UptimeBar({ monitorName, bars }: UptimeBarProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const activeBar = activeIndex !== null ? (bars[activeIndex] ?? null) : null;

  return (
    <div className="space-y-1.5">
      <div
        role="list"
        aria-label={`${monitorName} 90-day uptime history`}
        className="grid gap-[2px]"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, bars.length)}, minmax(0, 1fr))` }}
        onMouseLeave={() => setActiveIndex(null)}
      >
        {bars.map((bar, index) => {
          const isSelected = activeIndex === index;
          const incidentText =
            bar.incidents === 0
              ? 'no incidents'
              : `${bar.incidents} incident${bar.incidents === 1 ? '' : 's'}`;
          const label = `${formatUtcDayLabel(bar.date)}: ${STATE_WORDS[bar.state]}, uptime ${formatUptime(bar.uptimePct)}, ${incidentText}`;

          return (
            <button
              key={bar.date}
              type="button"
              role="listitem"
              aria-label={label}
              onMouseEnter={() => setActiveIndex(index)}
              onFocus={() => setActiveIndex(index)}
              onBlur={() => setActiveIndex((prev) => (prev === index ? null : prev))}
              className={`h-7 w-full rounded-[2px] transition-transform focus-visible:z-10 focus-visible:scale-y-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--atlas-accent)] ${
                isSelected ? 'scale-y-110 opacity-100' : 'opacity-90 hover:opacity-100'
              }`}
              style={{ backgroundColor: BAR_COLORS[bar.state] }}
            />
          );
        })}
      </div>

      <div className="flex min-h-5 flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--atlas-text-muted)]">
        {activeBar ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums text-[var(--atlas-text)]">
            <span className="font-medium">{formatUtcDayLabel(activeBar.date)} (UTC)</span>
            <span>{STATE_WORDS[activeBar.state]}</span>
            <span>Uptime: {formatUptime(activeBar.uptimePct)}</span>
            <span>
              {activeBar.incidents} incident{activeBar.incidents === 1 ? '' : 's'}
            </span>
            {activeBar.avgLatencyMs !== null ? (
              <span>Avg {Math.round(activeBar.avgLatencyMs)} ms</span>
            ) : null}
          </div>
        ) : (
          <>
            <span>90 days ago</span>
            <span>Hover or focus a day for details</span>
            <span>Today</span>
          </>
        )}
      </div>
    </div>
  );
}
