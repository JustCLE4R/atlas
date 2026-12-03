import type { MonitorState, PublicMonitor } from '@atlas/shared';
import { formatUptime } from '../lib/format';
import { Sparkline } from './Sparkline';
import { UptimeBar } from './UptimeBar';

interface MonitorCardProps {
  monitor: PublicMonitor;
  showResponseTimes: boolean;
}

const STATE_BADGE: Record<MonitorState, { label: string; color: string; bg: string; dot: string }> = {
  up: {
    label: 'Operational',
    color: 'var(--atlas-up)',
    bg: 'var(--atlas-up-bg)',
    dot: 'var(--atlas-up-bar)',
  },
  degraded: {
    label: 'Degraded',
    color: 'var(--atlas-degraded)',
    bg: 'var(--atlas-degraded-bg)',
    dot: 'var(--atlas-degraded-bar)',
  },
  down: {
    label: 'Down',
    color: 'var(--atlas-down)',
    bg: 'var(--atlas-down-bg)',
    dot: 'var(--atlas-down-bar)',
  },
  unknown: {
    label: 'Pending',
    color: 'var(--atlas-unknown)',
    bg: 'var(--atlas-surface-subtle)',
    dot: 'var(--atlas-unknown-bar)',
  },
  paused: {
    label: 'Paused',
    color: 'var(--atlas-unknown)',
    bg: 'var(--atlas-surface-subtle)',
    dot: 'var(--atlas-unknown-bar)',
  },
};

export function MonitorCard({ monitor, showResponseTimes }: MonitorCardProps) {
  const badge = STATE_BADGE[monitor.state];

  return (
    <article className="rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)] p-4 transition-colors sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h4 className="text-base font-semibold text-[var(--atlas-text)]">{monitor.name}</h4>
          {monitor.kind === 'heartbeat' ? (
            <span className="rounded-md bg-[var(--atlas-surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--atlas-text-muted)]">
              Heartbeat
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2.5">
          {showResponseTimes && monitor.latencyMs !== null ? (
            <span className="tabular-nums text-xs text-[var(--atlas-text-muted)]">
              {Math.round(monitor.latencyMs)} ms
            </span>
          ) : null}
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium"
            style={{ color: badge.color, backgroundColor: badge.bg }}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: badge.dot }}
              aria-hidden="true"
            />
            <span>{badge.label}</span>
          </span>
        </div>
      </div>

      {/* Uptime windows: 24h, 7d, 30d, 90d */}
      <dl className="mt-3 grid grid-cols-4 gap-2 rounded-lg bg-[var(--atlas-surface-subtle)] px-3 py-2 text-center tabular-nums">
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-[var(--atlas-text-muted)]">24h</dt>
          <dd className="mt-0.5 text-xs font-semibold text-[var(--atlas-text)]">
            {formatUptime(monitor.uptime.h24)}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-[var(--atlas-text-muted)]">7d</dt>
          <dd className="mt-0.5 text-xs font-semibold text-[var(--atlas-text)]">
            {formatUptime(monitor.uptime.d7)}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-[var(--atlas-text-muted)]">30d</dt>
          <dd className="mt-0.5 text-xs font-semibold text-[var(--atlas-text)]">
            {formatUptime(monitor.uptime.d30)}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-[var(--atlas-text-muted)]">90d</dt>
          <dd className="mt-0.5 text-xs font-semibold text-[var(--atlas-text)]">
            {formatUptime(monitor.uptime.d90)}
          </dd>
        </div>
      </dl>

      {/* 90-day uptime bar */}
      <div className="mt-3.5">
        <UptimeBar monitorName={monitor.name} bars={monitor.bars90d} />
      </div>

      {/* 24-hour response-time sparkline for HTTP monitors */}
      {showResponseTimes && monitor.kind === 'http' ? (
        <div className="mt-3 border-t border-[var(--atlas-border)] pt-3">
          <Sparkline monitorName={monitor.name} points={monitor.sparkline24h} />
        </div>
      ) : null}
    </article>
  );
}
