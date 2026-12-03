import type { OverallState, PublicMonitor } from '@atlas/shared';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { formatLocalClock } from '../lib/format';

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
      {/* Subtle Saturn-ring celestial backdrop */}
      <svg
        aria-hidden="true"
        viewBox="0 0 600 180"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-75"
      >
        <ellipse
          cx="470"
          cy="95"
          rx="220"
          ry="46"
          transform="rotate(-11 470 95)"
          fill="none"
          stroke="var(--atlas-ring-stroke)"
          strokeWidth="1.5"
        />
        <ellipse
          cx="470"
          cy="95"
          rx="165"
          ry="32"
          transform="rotate(-11 470 95)"
          fill="none"
          stroke="var(--atlas-ring-stroke)"
          strokeWidth="1"
          strokeDasharray="4 6"
        />
      </svg>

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
