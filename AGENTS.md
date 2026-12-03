# AGENTS.md — Atlas, uptime & status page (`status.yudistira.dev`)

A self-hosted uptime monitor, Discord alerter, and public status page for `*.yudistira.dev`.
Single-container, single-process Node 24 service backed by SQLite (WAL mode) with zero external
runtime dependencies (no MySQL, no Redis, no Nginx). **Read this file fully before planning or editing.**

---

## 1. Current state (keep this section up to date)

| Area | Status |
| --- | --- |
| **Active phase** | **v1 Complete** (Phases 1–10 implemented; E2E verified) |
| Shared (`shared/`) | Zod contracts (`api.ts`, `status.ts`, `config.ts`, `constants.ts`) consumed by backend & frontend |
| Backend (`backend/`) | Fastify 5 API, `node:sqlite` WAL storage + 30d/400d retention, pure domain logic, HTTP/heartbeat checker & scheduler, Discord webhook + external heartbeat, SVG badges |
| Frontend (`frontend/`) | Celestial status page (Vite 8 + React 19 + Tailwind v4, Zero-FOUC dark/light, 90d bar, 24h sparklines, ~73.5 kB gzip JS) |
| Deployment (`deploy/`) | Multi-stage `node:24-slim` Dockerfile + `deploy/docker-compose.yml` (`2424:3000`, LAN-reachable, SQLite on host `/mnt/data/atlas`, external `atlas_net`) |
| Quality gate | `pnpm check` green (45 backend tests, 4 frontend tests, 0 lint warnings) |

**Out of scope for v1:** admin UI or login, multi-user accounts, email/SMS/Telegram alerts from Atlas,
TCP/ping/DNS/TLS checks, maintenance windows, multi-region probes, status-page subscriptions.

---

## 2. Golden rules (non-negotiable)

1. **Monorepo boundaries.** `frontend/` and `backend/` never import each other. Cross-package types and
   Zod schemas live in `@atlas/shared`, which must stay framework-agnostic (no React, no Node-only APIs).
   Enforced by ESLint (`no-restricted-imports`).
2. **Pure domain logic.** State transitions (hysteresis, restart safety, heartbeat grace), time-weighted
   uptime math, daily rollups, overall status, and error sanitization live in pure functions under
   `backend/src/core/` with comprehensive Vitest coverage.
3. **Never leak internals.** Public API responses (`/api/v1/status`, `/history`, `/incidents`, `/badge/*`)
   and the status page must NEVER expose internal URLs (e.g. `http://charon:8080/health`), IPs, tokens,
   webhook URLs, or stack traces. Logs must NEVER print `DISCORD_WEBHOOK_URL` or heartbeat tokens.
4. **Zero false alerts.** Single-check blips and Atlas restarts must never trigger alerts. Persist state
   in SQLite and require 3 consecutive failures for `down`, 2 consecutive successes for `up`, and 2 degraded
   checks (since the last OK check) for `degraded` (all configurable).
5. **Independent storage.** Use local SQLite (WAL mode) on the host data disk (`/mnt/data/atlas`, bind-mounted to `/app/data`). Never depend on aaPanel MySQL
   (and never touch the host's `minecraft` database) or Redis.
6. **Single origin & single container.** Fastify serves `/api/v1/*`, `/badge/:id.svg`, and the built static
   frontend on one port (`2424:3000`, published for LAN access; Cloudflare Tunnel targets `127.0.0.1:2424`; never port-forward it on the router). Never create a two-level subdomain (`api.status.yudistira.dev`).
7. **Bundle & memory budgets.** Keep initial frontend JS under **100 kB gzip** (no third-party scripts,
   fonts, or CDNs) and backend idle memory under **~100 MB RAM**.
8. **Verify before claiming done.** `pnpm check` (typecheck + lint `--max-warnings 0` + test + build)
   must pass from the repo root with zero errors and zero warnings.

---

## 3. Repository map

```text
.
├── AGENTS.md                   # ← you are here (universal agent entry point)
├── CLAUDE.md                   # Pointer → AGENTS.md
├── README.md                   # Project overview, badges, quick start, deploy
├── LICENSE                     # MIT
├── package.json                # Root scripts (pnpm -r) + TypeScript & ESLint devDeps
├── pnpm-workspace.yaml         # Packages: shared, backend, frontend
├── tsconfig.base.json          # Strict TS 6 base extended by every package
├── eslint.config.js            # Root flat ESLint config + workspace boundary rules
├── Dockerfile                  # Multi-stage node:24-slim (builds frontend + backend)
├── .env.example                # Documented environment variables
├── .github/workflows/ci.yml    # GitHub Actions CI (`pnpm check` + Compose + Docker build)
├── config/
│   └── monitors.yaml           # Declarative monitor definitions (validated with Zod at startup)
├── deploy/
│   └── docker-compose.yml      # Production compose (2424:3000 LAN, /mnt/data/atlas, atlas_net)
├── docs/
│   ├── plan.md                 # Implementation plan
│   ├── architecture.md         # Runtime architecture, scheduler, storage, security
│   ├── deployment.md           # Server setup, atlas_net, Cloudflare Tunnel, healthchecks.io
│   ├── decisions.md            # Architectural decision log
│   ├── adding-a-monitor.md     # Copy-paste guide for HTTP & heartbeat monitors
│   ├── portfolio/SUMMARY.md    # Portfolio write-up
│   └── assets/                 # Hero SVGs (dark/light), divider SVG, screenshots
├── shared/                     # @atlas/shared: Zod contracts (TS source, no build)
├── backend/                    # @atlas/backend: Fastify 5 API, scheduler, checks, alerts, SQLite
└── frontend/                   # @atlas/frontend: Vite 8 + React 19 + Tailwind CSS v4 SPA
```

---

## 4. Commands (always run from the repo root)

Toolchain: **Node ≥ 22** (24 LTS recommended), **pnpm 12** (`corepack enable`). Never use `npm` or `yarn`
in this repo.

| Command | What it does |
| --- | --- |
| `pnpm install` | Install all workspace packages |
| `pnpm dev` | Run backend (`tsx watch`) and frontend (`vite`) in parallel |
| `pnpm typecheck` | Type-check every workspace package |
| `pnpm lint` | `eslint . --max-warnings 0` across the whole repo |
| `pnpm lint:fix` | ESLint autofix |
| `pnpm test` | Run Vitest in every package that has tests |
| `pnpm build` | Build backend (`esbuild`) and frontend (`vite build`) |
| **`pnpm check`** | **typecheck + lint + test + build. Must pass before finishing any task.** |

---

## 5. Task router

| If you are… | Read first | You will touch |
| --- | --- | --- |
| Adding or editing a monitor | `docs/adding-a-monitor.md` | `config/monitors.yaml` |
| Changing API schemas or types | `shared/src/` | `shared/src/`, `backend/src/routes/`, `frontend/src/` |
| Changing state machine / uptime / rollup math | `docs/architecture.md` | `backend/src/core/` + tests |
| Changing HTTP checks, heartbeats, or scheduler | `docs/architecture.md` | `backend/src/checker/`, `backend/src/routes/heartbeat.ts` |
| Changing Discord alerts or external heartbeat | `docs/architecture.md` | `backend/src/alerts/` |
| Changing the status page UI or theme | `frontend/index.html`, `frontend/src/index.css` | `frontend/src/` (+ update CSP script hash if inline script changes) |
| Changing Docker / Compose / Cloudflare docs | `docs/deployment.md` | `Dockerfile`, `deploy/docker-compose.yml`, `docs/deployment.md` |
| Unsure why a choice was made | `docs/decisions.md` | Nothing without discussing first |
