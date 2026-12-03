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

## D5 — Strict localhost port `127.0.0.1:2424:3000`
- **Decision:** Bind host port `2424` strictly to `127.0.0.1` in `deploy/docker-compose.yml`.
- **Why:** Confirmed free on the server; only the host `cloudflared` tunnel needs to reach Atlas.

## D6 — No admin UI or login in v1
- **Decision:** Keep v1 read-only with config-as-code in `config/monitors.yaml`, matching Rhea's no-auth philosophy.
