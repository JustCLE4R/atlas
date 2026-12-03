# Atlas

A self-hosted uptime monitor, Discord webhook alerter, and public status page at [status.yudistira.dev](https://status.yudistira.dev). Built as a single Node 24 container backed by SQLite in WAL mode, it watches Rhea, Charon, and other `*.yudistira.dev` services with hysteresis to prevent false alarms, 90-day time-weighted uptime bars, 24-hour response-time sparklines, and live SVG status badges. [Repository](https://github.com/JustCLE4R/atlas)

## status-desktop-dark.png

The desktop status page in dark mode: the overall operational banner with Saturn-ring orbital accents, grouped service cards (Rhea, Charon, Portfolio, Apps, Media & Files, MineStatus), 24h/7d/30d/90d uptime percentages, 90-day interactive uptime bars, and 24-hour response-time sparklines. Nothing is blurred.

## status-desktop-light.png

The desktop status page in light mode, following the system color scheme with no flash on load and WCAG 2.1 AA contrast across status badges, uptime bars, and sparklines. Nothing is blurred.

## status-mobile-dark.png

The mobile layout at 390px width in dark mode: stacked header controls, compact operational banner, responsive 4-column uptime summary grid, and full-width 90-day uptime bars. Nothing is blurred.

## status-mobile-light.png

The mobile layout at 390px width in light mode, preserving legibility, keyboard focus targets, and non-color-only status labels on narrow screens. Nothing is blurred.
