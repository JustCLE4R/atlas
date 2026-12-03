import type { LatencyPoint, MonitorState } from '@atlas/shared';
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatLocalHourMinute } from '../lib/format';

interface SparklineProps {
  monitorName: string;
  points: readonly LatencyPoint[];
}

type ValidPoint = LatencyPoint & { latencyMs: number };

const STATE_WORDS: Partial<Record<MonitorState, string>> = {
  degraded: 'Degraded',
  down: 'Outage',
};

const WIDTH = 240;
const HEIGHT = 36;
const PAD_Y = 4;

export function Sparkline({ monitorName, points }: SparklineProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const valid = points.filter((p): p is ValidPoint => p.latencyMs !== null);
  if (valid.length < 2) {
    return (
      <div className="flex items-center justify-between text-[11px] text-[var(--atlas-text-muted)]">
        <span>24h response time</span>
        <span>Collecting samples…</span>
      </div>
    );
  }

  const values = valid.map((p) => p.latencyMs);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const avg = Math.round(values.reduce((s, v) => s + v, 0) / values.length);
  const span = Math.max(1, max - min);
  const last = valid.length - 1;

  const coords = valid.map((p, i) => {
    const x = (i / last) * WIDTH;
    const y = HEIGHT - PAD_Y - ((p.latencyMs - min) / span) * (HEIGHT - PAD_Y * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');
  const areaPath = `${linePath} L${WIDTH},${HEIGHT} L0,${HEIGHT} Z`;

  const active = activeIndex !== null ? valid[activeIndex] : undefined;
  const activeCoord = activeIndex !== null ? coords[activeIndex] : undefined;
  const leftPct = activeCoord ? (activeCoord.x / WIDTH) * 100 : 0;
  const topPct = activeCoord ? (activeCoord.y / HEIGHT) * 100 : 0;

  // The crosshair snaps to the nearest check, so the pointer never has to hit the line.
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setActiveIndex(Math.round(fraction * last));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = activeIndex ?? last;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = Math.max(0, current - 1);
    else if (event.key === 'ArrowRight') next = Math.min(last, current + 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') {
      setActiveIndex(null);
      return;
    }
    if (next !== null) {
      event.preventDefault();
      setActiveIndex(next);
    }
  };

  const stateWord = active ? STATE_WORDS[active.state] : undefined;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-[var(--atlas-text-muted)] tabular-nums">
        <span>24h response time</span>
        {active ? (
          // Readout of the hovered/focused check replaces the summary (same pattern as the 90-day bar).
          <span>
            <strong className="font-semibold text-[var(--atlas-text)]">
              {Math.round(active.latencyMs)} ms
            </strong>
            {` · ${formatLocalHourMinute(active.timestamp)}${stateWord ? ` · ${stateWord}` : ''}`}
          </span>
        ) : (
          <span>
            avg <strong className="font-medium text-[var(--atlas-text)]">{avg} ms</strong> · max{' '}
            {Math.round(max)} ms
          </span>
        )}
      </div>

      <div
        role="group"
        tabIndex={0}
        aria-label={`${monitorName} 24-hour response time, average ${avg} milliseconds. Use left and right arrow keys to read individual checks.`}
        className="relative -my-1 cursor-crosshair touch-none rounded-sm py-1 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--atlas-accent)]"
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerMove}
        onPointerLeave={() => setActiveIndex(null)}
        onFocus={() => setActiveIndex((prev) => prev ?? last)}
        onBlur={() => setActiveIndex(null)}
        onKeyDown={handleKeyDown}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="block h-9 w-full overflow-visible"
        >
          <path d={areaPath} fill="var(--atlas-accent)" fillOpacity="0.12" />
          <path
            d={linePath}
            fill="none"
            stroke="var(--atlas-accent)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {active && activeCoord ? (
          // HTML overlay (not SVG) so the dot stays round despite preserveAspectRatio="none".
          <div className="pointer-events-none absolute inset-x-0 top-1 h-9" aria-hidden="true">
            <div
              className="absolute inset-y-0 w-px bg-[var(--atlas-text-muted)] opacity-50"
              style={{ left: `${leftPct}%` }}
            />
            <div
              className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--atlas-accent)] ring-2 ring-[var(--atlas-surface)]"
              style={{ left: `${leftPct}%`, top: `${topPct}%` }}
            />
          </div>
        ) : null}

        {/* Screen-reader readout of the selected check */}
        <span className="sr-only" aria-live="polite">
          {active
            ? `${formatLocalHourMinute(active.timestamp)}: ${Math.round(active.latencyMs)} milliseconds${stateWord ? `, ${stateWord}` : ''}`
            : ''}
        </span>
      </div>
    </div>
  );
}
