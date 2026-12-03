import type { PublicMonitor } from '@atlas/shared';
import { useEffect, useRef } from 'react';
import { isUnhealthy, lapSecondsFor, planetColorFor } from '../lib/orbit';
import { usePrefersReducedMotion } from '../lib/usePrefersReducedMotion';

// Large ring geometry in a 600x180 viewBox, scaled to cover the banner (`slice`), so the
// rings overflow for the "big" feel. Everything shares the same tilt.
const RING = { cx: 470, cy: 95, rx: 220, ry: 46, tilt: -11 };
const INNER_RING = { rx: 165, ry: 32 };
// Full ellipse as a path (clockwise from the leftmost point) for the planets to follow.
const ORBIT_PATH = `M${RING.cx - RING.rx},${RING.cy} a${RING.rx},${RING.ry} 0 1 1 ${RING.rx * 2},0 a${RING.rx},${RING.ry} 0 1 1 ${-RING.rx * 2},0`;
const SWEEP_LENGTH = 1000; // pathLength units for the refresh sweep

/** How long a planet takes to ease to a new speed after a refresh. */
const SPEED_EASE_SECONDS = 1.5;
const PLANET_RADIUS = 3;
const UNHEALTHY_RADIUS = 3.8;

// Comet trail on every planet (same look as the original moon's tail): dots at fixed
// arc-length steps behind the planet, smaller and fainter further back, blurred together
// into one smooth light streak that bends with the ring.
const TRAIL_PARTICLES = 32;
const TRAIL_LENGTH = 70; // viewBox units of arc
const TRAIL_HEAD_RADIUS = 2.8;
const TRAIL_HEAD_OPACITY = 0.42;
const TRAIL = Array.from({ length: TRAIL_PARTICLES }, (_, i) => {
  const fade = 1 - (i + 1) / (TRAIL_PARTICLES + 1); // 1 near the planet -> 0 at the tip
  return {
    offset: ((i + 1) / TRAIL_PARTICLES) * TRAIL_LENGTH,
    r: Number((0.25 + (TRAIL_HEAD_RADIUS - 0.25) * fade).toFixed(2)),
    opacity: Number((TRAIL_HEAD_OPACITY * fade * fade).toFixed(3)),
  };
});
/** Ring sampling step for the precomputed point table (viewBox units). */
const LUT_STEP = 0.5;

const STARS = [
  { x: 330, y: 28, r: 1.1, delay: '0s' },
  { x: 402, y: 150, r: 0.9, delay: '1.4s' },
  { x: 540, y: 22, r: 1.3, delay: '2.6s' },
  { x: 585, y: 140, r: 1, delay: '0.8s' },
  { x: 262, y: 160, r: 0.8, delay: '3.3s' },
  { x: 470, y: 50, r: 0.9, delay: '2s' },
];

interface PlanetMotion {
  /** Position along the orbit, 0..1. */
  progress: number;
  /** Current speed in laps per second (eases toward the target). */
  speed: number;
}

interface PlanetTarget {
  speed: number;
}

interface PlanetElements {
  root: SVGGElement;
  body: SVGGElement | null;
  trail: SVGCircleElement[];
}

interface OrbitBackdropProps {
  monitors: readonly PublicMonitor[];
  /** Overall status colour, used for the refresh sweep. */
  toneColor: string;
  /** Changes on every data refresh; replays the sweep. */
  refreshKey: string;
}

/**
 * Saturn-ring backdrop for the status banner. Each service is a planet on the outer ring:
 * coloured by status, orbiting faster when its latency is lower (see lib/orbit.ts).
 * Positions are driven by requestAnimationFrame so speed changes ease in smoothly instead
 * of jumping, and planets keep their place across refreshes.
 */
export function OrbitBackdrop({ monitors, toneColor, refreshKey }: OrbitBackdropProps) {
  const reducedMotion = usePrefersReducedMotion();
  const pathRef = useRef<SVGPathElement>(null);
  const elements = useRef(new Map<string, PlanetElements>());
  const motion = useRef(new Map<string, PlanetMotion>());
  const targets = useRef(new Map<string, PlanetTarget>());

  // New data: update each planet's target speed; seed new planets evenly around the ring.
  useEffect(() => {
    const ids = new Set(monitors.map((m) => m.id));
    monitors.forEach((m, index) => {
      const speed = 1 / lapSecondsFor(m);
      targets.current.set(m.id, { speed });
      if (!motion.current.has(m.id)) {
        motion.current.set(m.id, { progress: index / monitors.length, speed });
      }
    });
    for (const id of [...motion.current.keys()]) {
      if (!ids.has(id)) {
        motion.current.delete(id);
        targets.current.delete(id);
      }
    }
  }, [monitors]);

  useEffect(() => {
    const path = pathRef.current;
    // SVG geometry is unavailable in non-browser environments (e.g. jsdom in tests).
    if (!path || typeof path.getTotalLength !== 'function') return;
    let total = 0;
    try {
      total = path.getTotalLength();
    } catch {
      return;
    }
    if (!total) return;

    // Sample the ring once; ~290 trail dots per frame then cost a table lookup each.
    const samples = Math.max(2, Math.ceil(total / LUT_STEP));
    const lutX = new Float32Array(samples);
    const lutY = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const p = path.getPointAtLength((i / samples) * total);
      lutX[i] = p.x;
      lutY[i] = p.y;
    }
    const pointAt = (distance: number) => {
      const i = Math.floor(((((distance % total) + total) % total) / total) * samples) % samples;
      return { x: lutX[i] ?? 0, y: lutY[i] ?? 0 };
    };

    const place = () => {
      for (const [id, els] of elements.current) {
        const m = motion.current.get(id);
        if (!m) continue;
        const head = pointAt(m.progress * total);
        els.body?.setAttribute('transform', `translate(${head.x.toFixed(2)} ${head.y.toFixed(2)})`);
        // Depth: dimmer on the far (top) side of the ring.
        const depth = Math.min(1, Math.max(0, (head.y - (RING.cy - RING.ry)) / (2 * RING.ry)));
        els.root.style.opacity = (0.5 + 0.5 * depth).toFixed(2);

        els.trail.forEach((dot, i) => {
          const p = pointAt(m.progress * total - (TRAIL[i]?.offset ?? 0));
          dot.setAttribute('cx', p.x.toFixed(2));
          dot.setAttribute('cy', p.y.toFixed(2));
        });
      }
    };

    if (reducedMotion || typeof requestAnimationFrame !== 'function') {
      place();
      return;
    }

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // Clamp the step so returning to a hidden tab doesn't fling planets around.
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const ease = Math.min(1, dt / SPEED_EASE_SECONDS);
      for (const [id, m] of motion.current) {
        const target = targets.current.get(id)?.speed ?? m.speed;
        m.speed += (target - m.speed) * ease;
        m.progress = (m.progress + m.speed * dt) % 1;
      }
      place();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reducedMotion, monitors]);

  const registerPlanet = (id: string) => (root: SVGGElement | null) => {
    if (!root) {
      elements.current.delete(id);
      return;
    }
    elements.current.set(id, {
      root,
      body: root.querySelector<SVGGElement>('[data-planet-body]'),
      trail: [...root.querySelectorAll<SVGCircleElement>('[data-planet-trail] circle')],
    });
  };

  const ringTransform = `rotate(${RING.tilt} ${RING.cx} ${RING.cy})`;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 180"
      preserveAspectRatio="xMidYMid slice"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-75"
    >
      <defs>
        <filter id="atlas-trail-glow" filterUnits="userSpaceOnUse" x="-200" y="-200" width="1000" height="600">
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
        <path ref={pathRef} d={ORBIT_PATH} fill="none" stroke="var(--atlas-ring-stroke)" strokeWidth="1.5" />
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
            pathLength={SWEEP_LENGTH}
            fill="none"
            stroke={toneColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray="140 860"
          />
        )}

        {monitors.map((m) => {
          const color = planetColorFor(m.state);
          const r = isUnhealthy(m.state) ? UNHEALTHY_RADIUS : PLANET_RADIUS;
          return (
            // Hidden until the first frame positions it, so nothing flashes at the origin.
            <g key={m.id} ref={registerPlanet(m.id)} opacity={0} data-planet={m.id}>
              <g data-planet-trail filter="url(#atlas-trail-glow)" fill={color}>
                {TRAIL.map((t) => (
                  <circle key={t.offset} r={t.r} fillOpacity={t.opacity} />
                ))}
              </g>
              <g data-planet-body>
                <circle r={r * 2.4} fill={color} fillOpacity="0.16" />
                <circle r={r} fill={color} />
              </g>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
