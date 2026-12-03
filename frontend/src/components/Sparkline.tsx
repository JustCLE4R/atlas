import type { LatencyPoint } from '@atlas/shared';

interface SparklineProps {
  monitorName: string;
  points: readonly LatencyPoint[];
}

export function Sparkline({ monitorName, points }: SparklineProps) {
  const valid = points.filter((p): p is LatencyPoint & { latencyMs: number } => p.latencyMs !== null);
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

  const width = 240;
  const height = 36;
  const padY = 4;

  const coords = valid.map((p, i) => {
    const x = (i / (valid.length - 1)) * width;
    const y = height - padY - ((p.latencyMs - min) / span) * (height - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');
  const areaPath = `${linePath} L${width},${height} L0,${height} Z`;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-[var(--atlas-text-muted)] tabular-nums">
        <span>24h response time</span>
        <span>
          avg <strong className="font-medium text-[var(--atlas-text)]">{avg} ms</strong> · max{' '}
          {Math.round(max)} ms
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${monitorName} 24-hour response time sparkline, average ${avg} milliseconds`}
        className="h-9 w-full overflow-visible"
      >
        <path d={areaPath} fill="var(--atlas-accent)" fillOpacity="0.12" />
        <path
          d={linePath}
          fill="none"
          stroke="var(--atlas-accent)"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
