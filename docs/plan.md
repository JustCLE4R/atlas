# Atlas — Implementation Plan

This plan covers building **Atlas** (`status.yudistira.dev`) in `C:\Project\atlas\` and adding the internal health endpoint to **Charon** (`C:\Project\charon\`, branch `feat/health-endpoint`).

Nothing will be coded, committed, pushed, or deployed until you review this plan and answer the open questions below.

---

## 1. Decisions Made

| Topic | Decision | Why |
| --- | --- | --- |
| **Monitor config format** | `config/monitors.yaml` (parsed with `js-yaml`, validated with Zod at startup) | Human-friendly, copy-pasteable for adding a service in <2 minutes, and decoupled from the compiled JS bundle. Invalid fields print a clear error naming the path and exit with code 1. |
| **Database & ORM** | Prisma 7 + `@prisma/adapter-better-sqlite3` with SQLite WAL mode (fallback: `better-sqlite3` + numbered SQL migrations if Prisma 7 proves awkward with `esbuild` or the <100 MB idle RAM goal — recorded in `docs/decisions.md`) | Matches Rhea's Prisma 7 convention while keeping Atlas 100% independent of aaPanel MySQL. |
| **Docker base image** | `node:24-slim` (multi-stage, non-root `node` user, `init: true` in Compose) | Prebuilt native binaries for `better-sqlite3` work out of the box on glibc without compiling C++ on Alpine; matches Charon's base image. |
| **Single-container architecture** | One Fastify 5 process serving `/api/v1/*`, `/badge/:id.svg`, and built static `frontend/dist` (`@fastify/static`), plus the in-process check scheduler | Fewer moving parts, zero Nginx/Redis/worker overhead, stays well under 100 MB RAM. |
| **Frontend stack & styling** | React 19, Vite 8, Tailwind CSS v4, shadcn/ui primitives (minimal), `lucide-react`, no external fonts/CDNs, inline Zero-FOUC theme script with CSP SHA-256 hash | Matches Rhea's stack, meets WCAG 2.1 AA, and keeps initial JS well under the 100 kB gzip budget. Custom "Saturn ring-shepherd / celestial observatory" aesthetic (calm, legible, distinct from generic status templates). |
| **Security headers & rate limiting** | `@fastify/helmet` with strict CSP (pinning the inline theme script's SHA-256 hash) + `@fastify/rate-limit` keyed on `CF-Connecting-IP` (when behind loopback/tunnel) with RFC 9457 `application/problem+json` error responses | Matches Rhea's security posture without needing a separate Nginx container. |
| **Port binding** | `127.0.0.1:2323:3000` in `deploy/docker-compose.yml` | Keeps Atlas reachable only from the host `cloudflared` tunnel. (Note: Rhea's compose currently binds `0.0.0.0:2222:80`; Atlas will use the tighter `127.0.0.1` binding as specified.) |
| **Prompt file** | Exclude `atlas-agent-prompt.md` via `.gitignore` (not committed to the repo) | Keeps the public portfolio repository clean. |

---

## 2. Repository Layout (`C:\Project\atlas\`)

```text
atlas/
├── AGENTS.md                        # AI agent entry point (Rhea format)
├── CLAUDE.md                        # One-line pointer to AGENTS.md
├── LICENSE                          # MIT
├── README.md                        # Rhea-style README + dark/light hero SVG + badges
├── package.json                     # pnpm@12.23.0 workspace scripts + root TS/ESLint
├── pnpm-workspace.yaml              # shared, backend, frontend
├── tsconfig.base.json               # Strict TS 6 base (copied from Rhea)
├── eslint.config.js                 # Root flat ESLint config with workspace boundary rules
├── Dockerfile                       # Multi-stage node:24-slim (builds frontend + backend)
├── .dockerignore
├── .env.example                     # Every env var documented
├── .github/workflows/ci.yml         # pnpm check + compose config + Docker image build
├── config/
│   └── monitors.yaml                # Initial monitors (rhea-web, rhea-api, charon, portfolio, telehook[disabled])
├── deploy/
│   └── docker-compose.yml           # atlas container, 127.0.0.1:2323:3000, atlas_data volume, atlas_net
├── docs/
│   ├── plan.md                      # This plan
│   ├── architecture.md              # Runtime flow, scheduler, DB retention, security model
│   ├── deployment.md                # Server setup, atlas_net, Cloudflare route, healthchecks.io, Charon redeploy
│   ├── decisions.md                 # Non-obvious choices and rationales
│   ├── adding-a-monitor.md          # Copy-paste HTTP & heartbeat examples + badge snippet
│   ├── portfolio/SUMMARY.md         # Portfolio summary matching Rhea's format
│   └── assets/                      # Hero SVGs (dark/light), divider SVG, E2E screenshots
├── shared/                          # @atlas/shared: framework-agnostic Zod contracts
│   └── src/
│       ├── index.ts
│       ├── api.ts                   # ProblemDetails (RFC 9457), HealthResponse
│       ├── status.ts                # MonitorStatus, MonitorSummary, HistoryPoint, DailyBar, Incident, StatusResponse
│       └── config.ts                # Monitor config Zod schemas (HTTP + heartbeat)
├── backend/                         # @atlas/backend: Fastify 5 + scheduler + checks + alerts + SQLite
│   ├── prisma/                      # Prisma 7 schema & migrations (SQLite)
│   ├── scripts/build.mjs            # esbuild bundler (inlines @atlas/shared)
│   └── src/
│       ├── server.ts                # Entrypoint, startup, graceful SIGTERM shutdown
│       ├── app.ts                   # Fastify setup, helmet/CSP, rate-limit, static SPA, routes
│       ├── config/
│       │   ├── env.ts               # Zod env validation (Charon-style clear errors, no secret logging)
│       │   └── monitors.ts          # YAML loader + Zod validation
│       ├── core/                    # Pure functions (zero I/O, heavily unit-tested)
│       │   ├── state-machine.ts     # Thresholds (3 fails -> down, 2 ok -> up), degraded, heartbeat grace, restart safety
│       │   ├── uptime.ts            # Time-weighted uptime % over ranges, midnight UTC splits, unknown/paused exclusion
│       │   ├── rollup.ts            # Daily aggregation (checks, failures, uptime %, avg & p95 latency)
│       │   ├── overall.ts           # Overall banner state (operational / partial / major)
│       │   └── sanitize.ts          # Public error sanitization (strips URLs, IPs, tokens, stack traces)
│       ├── storage/
│       │   ├── db.ts                # SQLite WAL setup + Prisma client
│       │   ├── repository.ts        # Monitors state, checks, daily rollups, incidents, retention cleanup
│       │   └── retention.ts         # Daily rollup + 30d raw / 400d rollup purge job
│       ├── checker/
│       │   ├── http.ts              # HTTP check (AbortController timeout, redirect host guard, bodyContains, jsonStatusField)
│       │   └── scheduler.ts         # Per-monitor timers, 10% jitter, concurrency limit (N=5), heartbeat watchdog, shutdown drain
│       ├── alerts/
│       │   ├── discord.ts           # Webhook embeds, 429 retry_after, 3x backoff, reminder cadence, startup notice, never logs URL
│       │   └── external-heartbeat.ts # Optional 60s dead-man's-switch ping
│       ├── routes/
│       │   ├── health.ts            # GET /api/v1/health
│       │   ├── status.ts            # GET /api/v1/status, /monitors/:id/history, /incidents
│       │   ├── heartbeat.ts         # GET|POST /api/v1/heartbeat/:id (constant-time Bearer token check)
│       │   └── badge.ts             # GET /badge/:id.svg (shields-style SVG, 60s cache)
│       └── plugins/
│           └── error-handler.ts     # RFC 9457 problem details handler
└── frontend/                        # @atlas/frontend: Vite 8 + React 19 + Tailwind v4
    ├── index.html                   # Zero-FOUC system theme script
    └── src/
        ├── main.tsx
        ├── App.tsx                  # Status page shell, 60s auto-refresh, error/loading states
        ├── index.css                # Tailwind v4 + celestial/ring design tokens (light & dark)
        ├── lib/                     # api.ts, format.ts (local time, durations), theme.ts
        └── components/
            ├── Header.tsx           # Atlas emblem (Saturn ring motif), theme toggle, last updated
            ├── StatusBanner.tsx     # Overall operational / partial / major outage banner
            ├── MonitorGroup.tsx     # Grouped service cards
            ├── MonitorCard.tsx      # Status dot+text, uptime % (24h/7d/30d/90d), 90d bar, 24h sparkline
            ├── UptimeBar.tsx        # 90-day interactive bar with hover/focus tooltip & ARIA labels
            ├── Sparkline.tsx        # Lightweight inline SVG 24h response-time sparkline
            ├── IncidentList.tsx     # Last 30 days incidents, newest first, plain-word errors
            └── Footer.tsx           # "Atlas · part of yudistira.dev" + links to GitHub, Rhea, Charon
```

---

## 3. Execution Phases

After approval, we will run `git init` on `main` in `C:\Project\atlas\` and execute in 10 commits (running `pnpm check` before every commit), followed by the Charon branch, local E2E verification, and portfolio/naming updates:

1. **Phase 1 — Workspace scaffold:** `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.gitignore`, `.github/workflows/ci.yml`, `AGENTS.md`, `CLAUDE.md`, `LICENSE`.
2. **Phase 2 — Shared contracts & config validation:** `@atlas/shared` Zod schemas, `backend/src/config/env.ts`, `backend/src/config/monitors.ts`, `config/monitors.yaml`, `.env.example`, and validation unit tests.
3. **Phase 3 — Storage, rollups & retention:** SQLite schema (WAL mode), migrations, repository layer, daily rollup + 30d/400d retention cleanup, and SQLite tests.
4. **Phase 4 — Pure domain logic:** State machine (hysteresis, degraded, restart safety, heartbeat grace), time-weighted uptime calculation, rollup math, overall status, error sanitizer, and thorough Vitest suites.
5. **Phase 5 — HTTP checker, heartbeat endpoint & scheduler:** HTTP checker (tested against local `node:http` test server covering 2xx, wrong status, timeout, refused, `bodyContains`, `jsonStatusField`, cross-host redirect block), heartbeat route (constant-time auth, `status=fail`), and scheduler with jitter/concurrency/graceful shutdown.
6. **Phase 6 — Discord alerts & external heartbeat:** Discord webhook client (embeds, 429 `retry_after`, retries, reminder cadence, startup notice, never-log-URL test) and 60s external dead-man's-switch ping.
7. **Phase 7 — Public API & SVG badges:** `/api/v1/status`, `/api/v1/monitors/:id/history`, `/api/v1/incidents`, `/api/v1/health`, `/badge/:id.svg`, RFC 9457 errors, `@fastify/rate-limit`, `@fastify/helmet`, and explicit no-leak tests (internal URLs/tokens/stack traces).
8. **Phase 8 — Frontend status page:** Distinct celestial/Saturn-ring UI, Zero-FOUC light/dark mode, 90-day uptime bar, 24h sparkline, incident feed, 60s auto-refresh, WCAG 2.1 AA, component tests (banner + uptime bar), and bundle size verification (<100 kB gzip).
9. **Phase 9 — Docker, Compose & deploy docs:** Multi-stage `Dockerfile`, `deploy/docker-compose.yml`, `.dockerignore`, `docs/deployment.md`, `docs/architecture.md`, `docs/decisions.md`, `docs/adding-a-monitor.md`.
10. **Phase 10 — README, hero SVGs & final docs:** Dark/light Atlas hero SVGs, divider SVG, Rhea-style `README.md`, `AGENTS.md` state update.
11. **Charon change (`C:\Project\charon\`, branch `feat/health-endpoint`):**
    - `src/health/evaluate.ts` (pure function reading `VoiceManager.status()` + gateway readiness)
    - `src/health/server.ts` (`node:http`, `GET /health` only, 404 elsewhere, clean close)
    - `src/config.ts` & `.env.example` (`HEALTH_PORT=8080`, `HEALTH_HOST=0.0.0.0`, `0` disables)
    - `src/index.ts` (start server + close in `shutdown()`)
    - `docker-compose.yml` (join external `atlas_net`, no published port, Node `fetch` healthcheck)
    - `test/health.test.ts` (evaluation + HTTP server tests), `README.md` update, commit on branch.
12. **End-to-end verification & portfolio extras:**
    - Run Atlas locally against a controllable fake HTTP target: verify `up → 3 failures → down alert → restart (no alert) → 2 successes → recovered alert with duration`.
    - Capture desktop & mobile screenshots in dark and light mode into `docs/assets/`.
    - Add the Atlas row to `C:\Project\brainstorming\solar-system-moons-names.md`.
    - Write `C:\Project\atlas\docs\portfolio\SUMMARY.md`.

---

## 4. Open Questions (before coding)

Defaults will be used for any question you skip:

1. Is port **2323** free on the server? *(default: `2323`)*
2. Is **teleHook** deployed at `telehook.yudistira.dev`, and which HTTP status code means "up"? *(default: leave the monitor disabled in `config/monitors.yaml`)*
3. Which Discord channel gets alerts, and should down alerts mention a role or `@here`? *(default: no mention)*
4. Should the public status page show **response times** (24h sparklines)? *(default: yes)*
5. Are there any other `*.yudistira.dev` services running right now that should be added? *(default: only the ones listed in section 4)*
