import type { OverallState, PublicMonitor } from '@atlas/shared';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { formatLocalClock } from '../lib/format';
import { usePrefersReducedMotion } from '../lib/usePrefersReducedMotion';

interface StatusBannerProps {
  overall: OverallState;
  updatedAt: string;
  monitors: readonly PublicMonitor[];
}

const BANNER_COPY: Record<
  OverallState,
  {
    headline: string;
    subtitle: string;
    toneColor: string;
    bgColor: string;
    dotColor: string;
    Icon: typeof CheckCircle2;
  }
> = {
  operational: {
    headline: 'All systems operational',
    subtitle: 'Every monitored service is responding normally.',
    toneColor: 'var(--atlas-up)',
    bgColor: 'var(--atlas-up-bg)',
    dotColor: 'var(--atlas-up-bar)',
    Icon: CheckCircle2,
  },
  partial_outage: {
    headline: 'Partial outage',
    subtitle: 'One or more services are experiencing degraded performance or downtime.',
    toneColor: 'var(--atlas-degraded)',
    bgColor: 'var(--atlas-degraded-bg)',
    dotColor: 'var(--atlas-degraded-bar)',
    Icon: AlertTriangle,
  },
  major_outage: {
    headline: 'Major outage',
    subtitle: 'Multiple core services are currently unreachable.',
    toneColor: 'var(--atlas-down)',
    bgColor: 'var(--atlas-down-bg)',
    dotColor: 'var(--atlas-down-bar)',
    Icon: XCircle,
  },
};

// Original large ring geometry in a 600x180 viewBox, scaled to cover the banner
// (`slice`), so the rings overflow for the "big" feel. Everything shares the same tilt.
const RING = { cx: 470, cy: 95, rx: 220, ry: 46, tilt: -11 };
const INNER_RING = { rx: 165, ry: 32 };
const ORBIT_PATH_ID = 'atlas-banner-orbit';
// Full ellipse as a path (clockwise from the leftmost point) for the moon to follow.
const ORBIT_PATH = `M${RING.cx - RING.rx},${RING.cy} a${RING.rx},${RING.ry} 0 1 1 ${RING.rx * 2},0 a${RING.rx},${RING.ry} 0 1 1 ${-RING.rx * 2},0`;
const ORBIT_SECONDS = 48;
const ORBIT_LENGTH = 1000; // pathLength units for the refresh sweep
// Comet trail: a stream of tiny dots riding the same orbit, each a little further behind
// the moon, smaller and fainter. Overlapping and blurred together they read as one
// continuous light streak with a smooth gradient, and they bend with the curve because
// every dot follows the orbit path itself.
const TRAIL_PARTICLES = 32;
const TRAIL_GAP_SECONDS = 0.11; // time between dots; x count = tail length (~70 viewBox units)
const TRAIL_HEAD_RADIUS = 2.8;
const TRAIL_HEAD_OPACITY = 0.42;
const TRAIL = Array.from({ length: TRAIL_PARTICLES }, (_, i) => {
  const fade = 1 - (i + 1) / (TRAIL_PARTICLES + 1); // 1 near the moon -> 0 at the tip
  return {
    // Start one orbit-minus-delay ahead: same position as "delay seconds behind", but
    // already running at load, so no dot ever waits at the path origin.
    begin: `-${(ORBIT_SECONDS - (i + 1) * TRAIL_GAP_SECONDS).toFixed(2)}s`,
    r: Number((0.25 + (TRAIL_HEAD_RADIUS - 0.25) * fade).toFixed(2)),
    opacity: Number((TRAIL_HEAD_OPACITY * fade * fade).toFixed(3)),
  };
});
const STARS = [
  { x: 330, y: 28, r: 1.1, delay: '0s' },
  { x: 402, y: 150, r: 0.9, delay: '1.4s' },
  { x: 540, y: 22, r: 1.3, delay: '2.6s' },
  { x: 585, y: 140, r: 1, delay: '0.8s' },
  { x: 262, y: 160, r: 0.8, delay: '3.3s' },
  { x: 470, y: 50, r: 0.9, delay: '2s' },
];

/** Saturn-ring backdrop: status-coloured moon in orbit, refresh sweep, drifting inner ring, stars. */
function OrbitBackdrop({ toneColor, refreshKey }: { toneColor: string; refreshKey: string }) {
  const reducedMotion = usePrefersReducedMotion();
  const ringTransform = `rotate(${RING.tilt} ${RING.cx} ${RING.cy})`;
  const orbitDur = `${ORBIT_SECONDS}s`;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 180"
      preserveAspectRatio="xMidYMid slice"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-75"
    >
      <defs>
        <filter
          id="atlas-trail-glow"
          filterUnits="userSpaceOnUse"
          x="-200"
          y="-200"
          width="1000"
          height="600"
        >
          <feGaussianBlur stdDeviation="1.1" />
        </filter>
      </defs>

      <g fill="var(--atlas-accent)">
        {STARS.map((s) => (
          <circle
            key={`${s.x}-${s.y}`}
            className="atlas-twinkle"
            cx={s.x}
            cy={s.y}
            r={s.r}
            style={{ animationDelay: s.delay }}
          />
        ))}
      </g>

      <g transform={ringTransform}>
        <path id={ORBIT_PATH_ID} d={ORBIT_PATH} fill="none" stroke="var(--atlas-ring-stroke)" strokeWidth="1.5" />
        <ellipse
          className="atlas-ring-drift"
          cx={RING.cx}
          cy={RING.cy}
          rx={INNER_RING.rx}
          ry={INNER_RING.ry}
          fill="none"
          stroke="var(--atlas-ring-stroke)"
          strokeWidth="1"
          strokeDasharray="4 6"
        />

        {/* One bright sweep around the ring each time the data refreshes (remounted by key). */}
        {reducedMotion ? null : (
          <ellipse
            key={refreshKey}
            className="atlas-ring-sweep"
            cx={RING.cx}
            cy={RING.cy}
            rx={RING.rx}
            ry={RING.ry}
            pathLength={ORBIT_LENGTH}
            fill="none"
            stroke={toneColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray="140 860"
          />
        )}

        {/* Shepherd moon on the outer ring, dimmer on the far (top) side for depth. */}
        {reducedMotion ? (
          <g transform={`translate(${RING.cx + RING.rx * 0.6} ${RING.cy + RING.ry * 0.8})`}>
            <circle r="8" fill={toneColor} fillOpacity="0.18" />
            <circle r="3.6" fill={toneColor} />
          </g>
        ) : (
          <g>
            <animate
              attributeName="opacity"
              dur={orbitDur}
              repeatCount="indefinite"
              values="0.8;0.45;0.8;1;0.8"
              keyTimes="0;0.25;0.5;0.75;1"
            />
            <g filter="url(#atlas-trail-glow)" fill={toneColor}>
              {TRAIL.map((p) => (
                <circle key={p.begin} r={p.r} fillOpacity={p.opacity}>
                  <animateMotion dur={orbitDur} begin={p.begin} repeatCount="indefinite">
                    <mpath href={`#${ORBIT_PATH_ID}`} />
                  </animateMotion>
                </circle>
              ))}
            </g>
            <g>
              <animateMotion dur={orbitDur} repeatCount="indefinite">
                <mpath href={`#${ORBIT_PATH_ID}`} />
              </animateMotion>
              <circle r="8" fill={toneColor} fillOpacity="0.18" />
              <circle r="3.6" fill={toneColor} />
            </g>
          </g>
        )}
      </g>
    </svg>
  );
}

export function StatusBanner({ overall, updatedAt, monitors }: StatusBannerProps) {
  const copy = BANNER_COPY[overall];
  const Icon = copy.Icon;
  const upCount = monitors.filter((m) => m.state === 'up').length;
  const degradedCount = monitors.filter((m) => m.state === 'degraded').length;
  const downCount = monitors.filter((m) => m.state === 'down').length;

  return (
    <section
      role="status"
      aria-live="polite"
      className="relative overflow-hidden rounded-2xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)] p-5 shadow-xs sm:p-6"
    >
      <OrbitBackdrop toneColor={copy.dotColor} refreshKey={updatedAt} />


      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div
            className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{ backgroundColor: copy.bgColor, color: copy.toneColor }}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                <span
                  className="atlas-pulse absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
                  style={{ backgroundColor: copy.dotColor }}
                />
                <span
                  className="relative inline-flex h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: copy.dotColor }}
                />
              </span>
              <h2 className="text-xl font-semibold tracking-tight text-[var(--atlas-text)] sm:text-2xl">
                {copy.headline}
              </h2>
            </div>
            <p className="mt-1 text-sm text-[var(--atlas-text-muted)]">{copy.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--atlas-text-muted)] sm:flex-col sm:items-end">
          <div className="tabular-nums font-medium text-[var(--atlas-text)]">
            {upCount}/{monitors.length} operational
            {degradedCount > 0 ? ` · ${degradedCount} degraded` : ''}
            {downCount > 0 ? ` · ${downCount} down` : ''}
          </div>
          <div className="tabular-nums">
            Last updated{' '}
            <time dateTime={updatedAt} className="font-medium text-[var(--atlas-text)]">
              {formatLocalClock(updatedAt)}
            </time>
            {' · auto-refreshes every 60s'}
          </div>
        </div>
      </div>
    </section>
  );
}
