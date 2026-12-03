import { Monitor, Moon, RefreshCw, Sun } from 'lucide-react';
import type { ThemePreference } from '../lib/theme';

interface HeaderProps {
  theme: ThemePreference;
  onThemeChange: (next: ThemePreference) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

const THEME_CYCLE: ThemePreference[] = ['system', 'light', 'dark'];

export function Header({ theme, onThemeChange, onRefresh, refreshing }: HeaderProps) {
  const nextTheme = THEME_CYCLE[(THEME_CYCLE.indexOf(theme) + 1) % THEME_CYCLE.length] ?? 'system';
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  const themeLabel =
    theme === 'dark' ? 'Dark theme' : theme === 'light' ? 'Light theme' : 'System theme';

  return (
    <header className="flex flex-wrap items-center justify-between gap-4 pb-6">
      <div className="flex items-center gap-3">
        <span
          className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)] shadow-xs"
          aria-hidden="true"
        >
          <svg viewBox="0 0 40 40" className="h-7 w-7" fill="none">
            <ellipse
              cx="20"
              cy="21"
              rx="16"
              ry="5.5"
              transform="rotate(-20 20 21)"
              stroke="var(--atlas-accent)"
              strokeWidth="1.8"
              strokeOpacity="0.65"
            />
            <circle cx="20" cy="20" r="6.5" fill="var(--atlas-accent)" />
            <circle cx="31.5" cy="13.5" r="2.1" fill="var(--atlas-up-bar)" />
          </svg>
        </span>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight text-[var(--atlas-text)]">Atlas</h1>
            <span className="rounded-full border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--atlas-text-muted)]">
              status.yudistira.dev
            </span>
          </div>
          <p className="text-xs text-[var(--atlas-text-muted)]">
            Service health &amp; uptime observatory
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh status now"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface)] px-3 py-1.5 text-xs font-medium text-[var(--atlas-text)] transition-colors hover:bg-[var(--atlas-surface-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--atlas-accent)] disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>

        <button
          type="button"
          onClick={() => onThemeChange(nextTheme)}
          aria-label={`Switch theme (current: ${themeLabel})`}
          title={`Theme: ${themeLabel}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--atlas-text)] transition-colors hover:bg-[var(--atlas-surface-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--atlas-accent)]"
        >
          <ThemeIcon className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only capitalize">{theme}</span>
        </button>
      </div>
    </header>
  );
}
