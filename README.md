<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/atlas-hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/atlas-hero-light.svg">
  <img alt="Atlas: Self-hosted uptime monitor, Discord alerter, and public status page for yudistira.dev" src="docs/assets/atlas-hero-dark.svg" width="100%">
</picture>

<br>

**[Features](#-features) · [Architecture](#-architecture) · [Quick Start](#-quick-start) · [Adding a Service](#-how-to-add-a-service) · [Deploy](#-docker--deploy) · [Limits](#-limits--future-work)**

<br>

[![CI](https://img.shields.io/github/actions/workflow/status/JustCLE4R/atlas/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white&labelColor=18181b)](.github/workflows/ci.yml)
![Node 24](https://img.shields.io/badge/Node-24-10b981?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=18181b)
![TypeScript 6](https://img.shields.io/badge/TypeScript-6-334155?style=flat-square&logo=typescript&logoColor=3178C6&labelColor=18181b)
![Fastify 5](https://img.shields.io/badge/Fastify-5-334155?style=flat-square&logo=fastify&logoColor=white&labelColor=18181b)
![React 19](https://img.shields.io/badge/React-19-334155?style=flat-square&logo=react&logoColor=61DAFB&labelColor=18181b)
![Docker](https://img.shields.io/badge/Docker-single--container-7c3aed?style=flat-square&logo=docker&logoColor=white&labelColor=18181b)

<br>

A self-hosted uptime monitor, Discord webhook alerter, and public status page at **`status.yudistira.dev`**.<br>
Named after Saturn's ring-shepherd moon, Atlas watches every service on the home server from a **single Node 24 container** backed by **SQLite (WAL mode)** — with zero dependency on MySQL, Redis, or Nginx.

</div>

> [!TIP]
> Working on this repo with an AI agent? Start with [`AGENTS.md`](AGENTS.md).

<img src="docs/assets/divider.svg" width="100%" alt="">

## 📸 Preview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/status-desktop-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/status-desktop-light.png">
  <img alt="Atlas public status page showing grouped monitors, 90-day uptime bars, and 24-hour response-time sparklines" src="docs/assets/status-desktop-dark.png" width="100%">
</picture>

<img src="docs/assets/divider.svg" width="100%" alt="">

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### 🛰️ HTTP & Heartbeat Monitors
Pull-based HTTP checks (custom status lists, `bodyContains`, `jsonStatusField` for `ok`/`degraded`/`down`, cross-host redirect protection) plus push-based heartbeat endpoints with constant-time Bearer token verification.

</td>
<td width="50%" valign="top">

### 🔕 Zero False Alerts
Persists state in SQLite WAL. Requires **3 consecutive failures** to mark `down` and **2 consecutive successes** to recover (configurable). Restarts restore state cleanly and grant heartbeat monitors one full startup grace period.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 📊 Time-Weighted Uptime & Badges
Calculates 24h / 7d / 30d / 90d uptime from exact state durations (not check counts), with 90-day interactive bars, 24h response-time sparklines, 30-day raw retention, 400-day daily rollups, and live shields-style `/badge/:id.svg` SVGs.

</td>
<td width="50%" valign="top">

### 🛡️ Independent & Hardened
One Fastify 5 process serves the SPA, JSON API (RFC 9457 errors, `@fastify/rate-limit` on `CF-Connecting-IP`), and SVG badges behind `@fastify/helmet` CSP. Never exposes internal URLs, IPs, tokens, or stack traces.

</td>
</tr>
</table>

<img src="docs/assets/divider.svg" width="100%" alt="">

## 🏗️ Architecture

```mermaid
flowchart LR
  user(["🌐 Visitor"]) -->|HTTPS| cf["Cloudflare Tunnel<br/>status.yudistira.dev"]
  cf -->|"127.0.0.1:2424"| atlas

  subgraph container["atlas · Single Node 24 Container"]
    atlas["Fastify 5 (:3000)<br/>SPA + /api/v1/* + /badge/*.svg"]
    sched["Scheduler<br/>±10% jitter · max 5 concurrent"]
    db[("SQLite WAL<br/>/mnt/data/atlas")]
    alerts["Discord Webhook<br/>& External Heartbeat"]
  end

  atlas --> db
  sched --> db
  sched --> alerts
  sched -->|"public HTTPS"| pub["Rhea · Portfolio · Apps"]
  sched -->|"atlas_net internal"| charon["Charon :8080/health"]
  alerts -.->|"60s dead-man's switch"| hc["healthchecks.io"]
```

<img src="docs/assets/divider.svg" width="100%" alt="">

## 🚀 Quick Start

Requires **Node ≥ 22** (24 LTS recommended) and **pnpm 12** (`corepack enable`).

```bash
cp .env.example .env
pnpm install
pnpm check       # typecheck + lint (--max-warnings 0) + test + build
pnpm dev         # backend (:3000) + frontend (:5173)
```

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run backend (`tsx watch`) and frontend (`vite`) in parallel |
| `pnpm typecheck` | Type-check `shared/`, `backend/`, and `frontend/` |
| `pnpm lint` | `eslint . --max-warnings 0` across the monorepo |
| `pnpm test` | Run Vitest suites in `backend/` and `frontend/` |
| `pnpm build` | Build backend (`esbuild`) and frontend (`vite build` + <100 kB gzip budget check) |
| **`pnpm check`** | **Full quality gate: typecheck + lint + test + build** |

<img src="docs/assets/divider.svg" width="100%" alt="">

## ➕ How to Add a Service

Monitors are declared in [`config/monitors.yaml`](config/monitors.yaml) and validated with Zod at startup. The file is bind-mounted in production, so add an entry, `git pull` on the server, and run `docker compose -f deploy/docker-compose.yml restart atlas` (no rebuild):

```yaml
  # HTTP check (pull)
  - id: my-service
    name: My Service
    group: Apps
    kind: http
    url: https://app.yudistira.dev/health
    intervalSeconds: 60
    timeoutMs: 10000
    public: true

  # Heartbeat check (push — set ATLAS_HB_BACKUP_TOKEN in .env)
  - id: nightly-backup
    name: Nightly Backup
    group: Jobs
    kind: heartbeat
    periodSeconds: 86400
    graceSeconds: 1800
    tokenEnv: ATLAS_HB_BACKUP_TOKEN
    public: true
```

Full copy-paste guide and "Watched by Atlas" README badge snippets: [`docs/adding-a-monitor.md`](docs/adding-a-monitor.md).

<img src="docs/assets/divider.svg" width="100%" alt="">

## 🐳 Docker & Deploy

```bash
docker network create atlas_net          # one-time shared network for Charon
cp .env.example .env                     # configure optional alerts & heartbeat URL
docker compose -f deploy/docker-compose.yml up -d --build
```

Route `status.yudistira.dev` in Cloudflare Tunnel to `http://127.0.0.1:2424`. See [`docs/deployment.md`](docs/deployment.md) for full server setup, healthchecks.io configuration, and Charon integration.

<img src="docs/assets/divider.svg" width="100%" alt="">

## ⚙️ Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | Fastify bind address and port |
| `DATABASE_PATH` | `./data/atlas.db` | SQLite WAL database path |
| `MONITORS_CONFIG_PATH` | `./config/monitors.yaml` | Path to declarative monitor YAML |
| `PUBLIC_URL` | `https://status.yudistira.dev` | Public URL used in alert links & User-Agent |
| `SHOW_RESPONSE_TIMES` | `true` | Show 24h response-time sparklines publicly |
| `CHECK_CONCURRENCY` | `5` | Max concurrent checks |
| `FAILURE_THRESHOLD` / `RECOVERY_THRESHOLD` | `3` / `2` | Hysteresis thresholds |
| `DEGRADED_THRESHOLD` | `2` | "Degraded" checks since the last OK check before marking a monitor degraded |
| `ATLAS_ALERTS_ENABLED` | `false` | Set `true` to send Discord webhook alerts (TODO when ready) |
| `DISCORD_WEBHOOK_URL` | *(empty)* | Secret Discord webhook URL (never logged) |
| `DISCORD_MENTION` | *(empty)* | Optional mention on `down` alerts only: `<@USER_ID>`, `<@&ROLE_ID>` or `@here` |
| `ALERT_DEGRADED_ENABLED` | `true` | Send alerts on `degraded` transitions |
| `ALERT_REMINDER_HOURS` | `6` | Re-notify while down (`0` disables) |
| `ATLAS_EXTERNAL_HEARTBEAT_URL` | *(empty)* | External dead-man's-switch URL (e.g. healthchecks.io) |

<img src="docs/assets/divider.svg" width="100%" alt="">

## ⚠️ Limits & Future Work

- **Watching the watcher:** Atlas runs on the same home server as the services it monitors. If power, internet, or `cloudflared` drops, Atlas goes offline too. Pair it with `ATLAS_EXTERNAL_HEARTBEAT_URL` pointed at a free external dead-man's switch such as [healthchecks.io](https://healthchecks.io) (setup in [`docs/deployment.md`](docs/deployment.md)).
- **v1 Non-goals (possible future work):** admin UI or authentication, multi-user accounts, email/SMS/Telegram alerts from Atlas, TCP/ICMP/DNS/TLS certificate checks, maintenance windows, multi-region probes, status-page email/RSS subscriptions.

<img src="docs/assets/divider.svg" width="100%" alt="">

## 🔗 Related Projects

- **[Rhea](https://github.com/JustCLE4R/rhea)** (`tools.yudistira.dev`) — 87 self-hosted private web utilities.
- **[Charon](https://github.com/JustCLE4R/charon)** — 24/7 Discord voice standby bot (watched internally by Atlas over `atlas_net`).

<div align="center">
  <sub><b>Atlas</b> · <code>status.yudistira.dev</code> · part of <a href="https://yudistira.dev">yudistira.dev</a></sub>
</div>
