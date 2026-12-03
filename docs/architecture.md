# Architecture

Atlas is intentionally built as **one container, one Node 24 process** with zero external runtime dependencies.

## Runtime topology

```text
Browser ──HTTPS──► Cloudflare Edge ──tunnel──► host cloudflared (http://127.0.0.1:2424)
                                                      │
                                                      ▼
                                        atlas (Node 24 + Fastify 5, :3000)
                                          ├── /                  Static React 19 SPA
                                          ├── /api/v1/status     Public status + 90d bars + 24h sparklines
                                          ├── /api/v1/monitors/:id/history
                                          ├── /api/v1/incidents
                                          ├── /api/v1/heartbeat/:id  (Bearer token push endpoint)
                                          ├── /api/v1/health     Liveness
                                          ├── /badge/:id.svg     Shields-style SVG badge (60s cache)
                                          ├── Scheduler          Per-monitor timers (±10% jitter, N=5 max)
                                          └── SQLite (WAL)       /app/data/atlas.db
```

## Pure domain logic (`backend/src/core/`)

All business rules live in pure functions with zero I/O:

- **`state-machine.ts`**: Hysteresis (3 consecutive failures → `down`, 2 consecutive successes → `up`, 2 degraded checks → `degraded`; only an OK check resets the degraded count, so degraded/failed flapping still surfaces while plain outages go straight to `down`), restart safety (restores state from SQLite without firing false alerts), reminder cadence, and heartbeat startup grace (one full period after boot before any heartbeat can go down).
- **`uptime.ts`**: Strictly time-weighted uptime computed from `state_spans` intervals. `degraded` counts as up for uptime %, while `unknown` and `paused` time are excluded from the denominator. Correctly splits outages across midnight UTC.
- **`rollup.ts`**: Daily UTC aggregation (`checks`, `failures`, `incidents`, `uptimePct`, `avgLatencyMs`, `p95LatencyMs`).
- **`overall.ts`**: Overall banner (`operational`, `partial_outage`, `major_outage`).
- **`sanitize.ts`**: Strips internal URLs, IPv4 addresses, Bearer tokens, and stack traces before storing or returning errors publicly.

## Storage & retention (`backend/src/storage/`)

- Uses Node 24's built-in `node:sqlite` (`DatabaseSync`) in **WAL mode** with versioned SQL migrations.
- **Retention**: raw `check_results` are kept for **30 days**; `daily_rollups` are kept for **400 days**. A daily maintenance job computes rollups and purges expired rows.

## Security model

- **No secret or internal topology leaks**: Public responses never include monitor target URLs (e.g., `http://charon:8080/health`), IPs, tokens, or stack traces. Logs never print `DISCORD_WEBHOOK_URL`, `ATLAS_EXTERNAL_HEARTBEAT_URL`, or heartbeat tokens.
- **HTTP checker SSRF / redirect safety**: Follows up to 5 same-host redirects; refuses any cross-host redirect.
- **Headers & rate limiting**: `@fastify/helmet` enforces a strict CSP pinning the inline Zero-FOUC theme script's SHA-256 hash; `@fastify/rate-limit` keys on `CF-Connecting-IP` and returns RFC 9457 `application/problem+json`.
