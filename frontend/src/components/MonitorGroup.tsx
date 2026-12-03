import type { PublicMonitor } from '@atlas/shared';
import { MonitorCard } from './MonitorCard';

interface MonitorGroupProps {
  groupName: string;
  monitors: readonly PublicMonitor[];
  showResponseTimes: boolean;
}

export function MonitorGroup({ groupName, monitors, showResponseTimes }: MonitorGroupProps) {
  const allUp = monitors.every((m) => m.state === 'up' || m.state === 'paused' || m.state === 'unknown');

  return (
    <section aria-labelledby={`group-${groupName}`} className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h3
          id={`group-${groupName}`}
          className="text-xs font-semibold uppercase tracking-widest text-[var(--atlas-text-muted)]"
        >
          {groupName}
        </h3>
        <span className="text-xs text-[var(--atlas-text-muted)]">
          {allUp ? 'All operational' : 'Attention needed'}
        </span>
      </div>

      <div className="grid gap-3">
        {monitors.map((monitor) => (
          <MonitorCard
            key={monitor.id}
            monitor={monitor}
            showResponseTimes={showResponseTimes}
          />
        ))}
      </div>
    </section>
  );
}
