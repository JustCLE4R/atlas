import type { PublicMonitor, StatusResponse } from '@atlas/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { IncidentList } from './components/IncidentList';
import { MonitorGroup } from './components/MonitorGroup';
import { StatusBanner } from './components/StatusBanner';
import { fetchStatus } from './lib/api';
import { applyThemePreference, readThemePreference, type ThemePreference } from './lib/theme';

const AUTO_REFRESH_MS = 60_000;

export function App() {
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
  const [data, setData] = useState<StatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const handleThemeChange = useCallback((next: ThemePreference) => {
    setTheme(next);
    applyThemePreference(next);
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await fetchStatus();
      setData(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load status right now.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    const fetchAndApply = (signal?: AbortSignal) => {
      void fetchStatus(signal)
        .then((next) => {
          setData(next);
          setError(null);
        })
        .catch((err: unknown) => {
          if (signal?.aborted) return;
          setError(err instanceof Error ? err.message : 'Unable to load status right now.');
        });
    };

    fetchAndApply(controller.signal);

    const timer = window.setInterval(() => {
      fetchAndApply();
    }, AUTO_REFRESH_MS);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  // Listen for OS theme changes when in 'system' mode
  useEffect(() => {
    if (theme !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemePreference('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  const groupedMonitors = useMemo(() => {
    if (!data) return [];
    const groups = new Map<string, PublicMonitor[]>();
    for (const monitor of data.monitors) {
      const list = groups.get(monitor.group);
      if (list) list.push(monitor);
      else groups.set(monitor.group, [monitor]);
    }
    return [...groups.entries()];
  }, [data]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
      <Header
        theme={theme}
        onThemeChange={handleThemeChange}
        onRefresh={() => void handleRefresh()}
        refreshing={refreshing}
      />

      <main className="space-y-8">
        {error && !data ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)] p-6 text-center"
          >
            <p className="text-sm font-medium text-[var(--atlas-down)]">{error}</p>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="mt-3 rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-4 py-1.5 text-xs font-medium text-[var(--atlas-text)] hover:opacity-90"
            >
              Try again
            </button>
          </div>
        ) : null}

        {!data && !error ? (
          <div className="space-y-4" aria-busy="true" aria-label="Loading service status">
            <div className="h-28 animate-pulse rounded-2xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)]" />
            <div className="h-44 animate-pulse rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)]" />
            <div className="h-44 animate-pulse rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)]" />
          </div>
        ) : null}

        {data ? (
          <>
            <StatusBanner
              overall={data.overall}
              updatedAt={data.updatedAt}
              monitors={data.monitors}
            />

            {error ? (
              <p role="alert" className="text-xs text-[var(--atlas-degraded)]">
                Showing last loaded snapshot — refresh failed ({error}).
              </p>
            ) : null}

            <div className="space-y-7">
              {groupedMonitors.map(([groupName, monitors]) => (
                <MonitorGroup
                  key={groupName}
                  groupName={groupName}
                  monitors={monitors}
                  showResponseTimes={data.showResponseTimes}
                />
              ))}
            </div>

            <IncidentList incidents={data.recentIncidents} />
          </>
        ) : null}
      </main>

      <Footer />
    </div>
  );
}
