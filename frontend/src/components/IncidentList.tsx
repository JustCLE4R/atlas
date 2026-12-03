import type { Incident } from '@atlas/shared';
import { CheckCircle2, Flame } from 'lucide-react';
import { formatDurationSeconds, formatLocalTime } from '../lib/format';

interface IncidentListProps {
  incidents: readonly Incident[];
}

export function IncidentList({ incidents }: IncidentListProps) {
  return (
    <section aria-labelledby="incidents-heading" className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h3
          id="incidents-heading"
          className="text-xs font-semibold uppercase tracking-widest text-[var(--atlas-text-muted)]"
        >
          Recent Incidents · Last 30 days
        </h3>
        <span className="tabular-nums text-xs text-[var(--atlas-text-muted)]">
          {incidents.length} recorded
        </span>
      </div>

      {incidents.length === 0 ? (
        <div className="flex items-center gap-3 rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)] p-5 text-sm text-[var(--atlas-text-muted)]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--atlas-up)]" aria-hidden="true" />
          <span>No incidents recorded in the past 30 days.</span>
        </div>
      ) : (
        <ol className="space-y-2.5">
          {incidents.map((inc) => (
            <li
              key={inc.id}
              className="rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {inc.ongoing ? (
                    <Flame className="h-4 w-4 text-[var(--atlas-down)]" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-[var(--atlas-up)]" aria-hidden="true" />
                  )}
                  <span className="text-sm font-semibold text-[var(--atlas-text)]">
                    {inc.monitorGroup} · {inc.monitorName}
                  </span>
                </div>

                <span
                  className="rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums"
                  style={{
                    color: inc.ongoing ? 'var(--atlas-down)' : 'var(--atlas-up)',
                    backgroundColor: inc.ongoing ? 'var(--atlas-down-bg)' : 'var(--atlas-up-bg)',
                  }}
                >
                  {inc.ongoing ? 'Ongoing' : `Resolved · ${formatDurationSeconds(inc.durationSeconds)}`}
                </span>
              </div>

              <p className="mt-1.5 text-sm text-[var(--atlas-text-muted)]">{inc.initialError}</p>

              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--atlas-text-muted)] tabular-nums">
                <span>
                  Started <time dateTime={inc.startedAt}>{formatLocalTime(inc.startedAt)}</time>
                </span>
                {inc.endedAt ? (
                  <span>
                    Ended <time dateTime={inc.endedAt}>{formatLocalTime(inc.endedAt)}</time>
                  </span>
                ) : (
                  <span>Duration so far: {formatDurationSeconds(inc.durationSeconds)}</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
