// Same drawing as public/favicon.svg (same 64x64 coordinates), without the background tile and
// coloured with theme tokens so it works on light and dark surfaces. Keep the two in sync.
const FRONT_ARC = 'M8.82 41.37A25 8 -22 0 0 55.18 22.63';

export function AtlasLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="5 3.5 54 54" className={className} fill="none" aria-hidden="true">
      <defs>
        <radialGradient
          id="atlas-logo-planet"
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(27.5 26.5) rotate(45) scale(19)"
        >
          <stop offset="0" stopColor="#e0e7ff" />
          <stop offset="0.5" style={{ stopColor: 'var(--atlas-accent)' }} />
          <stop offset="1" stopColor="#3730a3" />
        </radialGradient>
        <clipPath id="atlas-logo-over-planet">
          <circle cx="32" cy="32" r="13.5" />
        </clipPath>
        {/* Bright front fades out toward both ends so it blends into the back ring. */}
        <linearGradient
          id="atlas-logo-ring-front"
          gradientUnits="userSpaceOnUse"
          x1="8.82"
          y1="41.37"
          x2="55.18"
          y2="22.63"
        >
          <stop offset="0" style={{ stopColor: 'var(--atlas-logo-ring-front)', stopOpacity: 0 }} />
          <stop offset="0.32" style={{ stopColor: 'var(--atlas-logo-ring-front)' }} />
          <stop offset="0.68" style={{ stopColor: 'var(--atlas-logo-ring-front)' }} />
          <stop offset="1" style={{ stopColor: 'var(--atlas-logo-ring-front)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>

      {/* Back of the ring; the planet covers its middle. */}
      <ellipse
        cx="32"
        cy="32"
        rx="25"
        ry="8"
        transform="rotate(-22 32 32)"
        stroke="var(--atlas-accent)"
        strokeWidth="3"
        strokeOpacity="0.6"
      />
      <circle cx="32" cy="32" r="12" fill="url(#atlas-logo-planet)" />
      {/* Front of the ring, with a surface-coloured gap where it crosses the planet. */}
      <path d={FRONT_ARC} stroke="var(--atlas-surface)" strokeWidth="6" clipPath="url(#atlas-logo-over-planet)" />
      <path d={FRONT_ARC} stroke="url(#atlas-logo-ring-front)" strokeWidth="3" />
      {/* Moon on the ring, in the "up" colour. */}
      <circle
        cx="51.74"
        cy="20.38"
        r="3.8"
        fill="var(--atlas-up-bar)"
        stroke="var(--atlas-surface)"
        strokeWidth="1.6"
      />
    </svg>
  );
}
