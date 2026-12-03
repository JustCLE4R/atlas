# Architectural Decisions

## D1 — Node 24 built-in `node:sqlite` instead of Prisma 7 / `better-sqlite3`
- **Context:** The initial preference was Prisma 7 with a SQLite adapter to match Rhea, with a fallback to a direct SQLite driver if Prisma 7 proved awkward.
- **Observation:** `better-sqlite3@11.10.0` does not ship prebuilt win32 x64 binaries for Node 24.22, requiring Python + a C++ build toolchain (`node-gyp`) on Windows. Meanwhile, Node 24 includes `node:sqlite` (`DatabaseSync`) natively.
- **Decision:** Use Node 24's built-in `node:sqlite` in WAL mode with versioned SQL migrations (`backend/src/storage/migrations.ts`) and a typed repository (`backend/src/storage/repository.ts`).
- **Trade-offs:** Zero native addon compilation on Windows or Linux Docker, zero Prisma engine overhead (keeps idle RAM well under 100 MB), instant `:memory:` tests in Vitest, and clean `esbuild` bundling.

## D2 — `config/monitors.yaml` for declarative monitor definitions
- **Decision:** Store monitors in `config/monitors.yaml`, parsed with `js-yaml` and validated strictly with Zod at startup.
- **Why:** Adding a service takes <2 minutes without editing TypeScript or recompiling, and invalid fields fail fast at startup with exit code 1 naming the exact field path.

## D3 — Single container, single Fastify process
- **Decision:** Fastify serves `/api/v1/*`, `/badge/:id.svg`, and the built static `frontend/dist` (`@fastify/static`), and runs the in-process scheduler.
- **Why:** Fewer moving parts (no Nginx, Redis, or BullMQ) means fewer failure modes for a monitor whose job is to stay up when other things break.

## D4 — `@atlas/shared/constants` subpath export for the frontend bundle budget
- **Decision:** Export `ATLAS_API_BASE_PATH` from `@atlas/shared/constants` while importing DTO types (`import type { StatusResponse } from '@atlas/shared'`) as erased TypeScript types.
- **Why:** Importing from the barrel `@atlas/shared` pulled the Zod runtime (~25 kB gzip) into the browser bundle. Splitting constants keeps the initial frontend JS bundle at **~73.5 kB gzip**, well below the 100 kB budget.

## D5 — Host port `2424:3000`, reachable from the LAN
- **Original decision:** Bind host port `2424` strictly to `127.0.0.1`, since only the host `cloudflared` tunnel needed to reach Atlas.
- **Revised decision:** Publish `2424:3000` on all interfaces so the status page is reachable from the home LAN (`http://<server-lan-ip>:2424`). `cloudflared` still targets `127.0.0.1:2424`.
- **Why:** Direct LAN access to the status page, independent of Cloudflare. The API is public and read-only; the heartbeat endpoint requires a bearer token.
- **Trade-offs:** Docker-published ports bypass `ufw`, so the router's NAT is the only boundary: `2424` must never be port-forwarded. LAN clients bypass Cloudflare and can spoof `CF-Connecting-IP` to evade the per-IP rate limit (acceptable on a trusted home network). If the host is ever directly internet-facing, publish `127.0.0.1:2424:3000` plus `<lan-ip>:2424:3000` instead (see `docs/deployment.md`).

## D6 — No admin UI or login in v1
- **Decision:** Keep v1 read-only with config-as-code in `config/monitors.yaml`, matching Rhea's no-auth philosophy.

## D7 — Bind-mount `config/monitors.yaml` read-only in production
- **Context:** The Dockerfile copies `config/monitors.yaml` into the image and Atlas reads it once at startup, so every monitor change required a full `up -d --build` (dependency install + frontend and backend builds).
- **Decision:** `deploy/docker-compose.yml` bind-mounts `../config/monitors.yaml` from the server's repo checkout to `/app/config/monitors.yaml:ro`. The image keeps its baked-in copy as a fallback for running it without Compose.
- **Why:** Monitor changes become `git pull` + `docker compose restart atlas` (seconds, no build). Restarts are safe because state is restored from SQLite without false alerts, and the read-only mount fits the read-only container filesystem.
- **Trade-offs:** Config still needs a restart (no hot reload). Editing the file directly on the server lets it drift from git, so changes should go through the repo and `pnpm test`. A missing file on the host would make Docker create a directory in its place and Atlas would fail at startup.
- **Rejected:** Moving monitor definitions or storage to aaPanel MySQL (see golden rule 5 in `AGENTS.md`): it would make the monitor depend on infrastructure it should be able to report on.

## D8 — SQLite data on the host at `/mnt/data/atlas` (bind mount) instead of a named volume
- **Context:** The server keeps service data under `/mnt/data/<service name>`. The `atlas_data` named volume kept the database under `/var/lib/docker/volumes`, outside that convention.
- **Decision:** Bind-mount `${ATLAS_DATA_DIR:-/mnt/data/atlas}` to `/app/data` with `create_host_path: false`. The directory is created once and owned by UID/GID `1000` (the image's `node` user).
- **Why:** Data sits with the server's other service data, is easy to back up and inspect, and survives `docker volume prune`. Storage is still local SQLite in WAL mode, so golden rule 5 is unchanged.
- **Trade-offs:** One manual setup step (`mkdir` + `chown`). `/mnt/data` must be a local filesystem; WAL is unreliable on NFS/SMB. Compose fails fast if the directory is missing instead of Docker creating a root-owned one.

## D9 — `degradedThreshold`: confirm "degraded" before switching
- **Context:** `up` → `degraded` happened on a single check and sent a Discord alert, while `down` already required 3 consecutive failures. Charon reports `degraded` whenever its voice connection is reconnecting, so a few-second reconnect that landed on a check caused a "degraded" alert followed by a "recovered" one.
- **Decision:** Add `degradedThreshold` (default `2`; `DEGRADED_THRESHOLD` env, `defaults`, or per monitor). The streak counts degraded checks since the last OK check, persisted as `consecutive_degraded` (migration 2). A failed check does not reset it; only an OK check does.
- **Why:** Matches the existing hysteresis for `down`. Not resetting on failures means degraded/failed flapping (`degraded, fail, degraded`) still surfaces as `degraded`. Failed checks do not add to the streak, so a plain outage goes `up` → `down` with one alert instead of passing through `degraded` (which would send two alerts for one event).
- **Trade-offs:** A genuine degradation is reported one check later (~60 s). Uptime is unaffected because `degraded` counts as up. `degradedThreshold: 1` restores the old immediate behaviour.
- **Rejected:** An escalation ladder where failures pass through `degraded` before `down` (double alerts per outage, blurs what `degraded` means); hiding short reconnects inside Charon (fixes only one service and makes its health endpoint less honest).
