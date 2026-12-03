# Adding a Monitor

Monitors live in [`config/monitors.yaml`](../config/monitors.yaml). Atlas validates the file with Zod at startup and exits with a clear field-level error if anything is invalid.

Adding a new service takes under 2 minutes, with no image rebuild. See [Applying a change](#applying-a-change) below.

## Applying a change

In production, `deploy/docker-compose.yml` bind-mounts the server's checkout of `config/monitors.yaml` into the container (read-only). Atlas reads the file once at startup, so any add, edit or removal takes effect after a restart:

```bash
# 1. Locally: edit config/monitors.yaml, then validate it (the test suite loads the real file)
pnpm test

# 2. Commit and push, then on the server:
git pull
docker compose -f deploy/docker-compose.yml restart atlas

# 3. Confirm it started cleanly (an invalid file makes Atlas exit with a field-level error)
docker logs --tail 20 atlas
```

If you also changed `.env` (for example a new heartbeat token), run `docker compose -f deploy/docker-compose.yml up -d` instead of `restart`: `restart` does not reload environment variables.

Keep the `id` stable when editing a monitor. History, uptime and the badge URL are keyed by it; changing the `id` starts the monitor from scratch.

## HTTP monitor (pull)

```yaml
  - id: my-app
    name: My App
    group: Apps
    kind: http
    url: https://myapp.yudistira.dev/health
    method: GET              # optional (default: GET)
    intervalSeconds: 60      # optional (default: 60)
    timeoutMs: 10000         # optional (default: 10000)
    expectedStatus: [200]    # optional (default: any 2xx)
    # bodyContains: ok       # optional substring check
    # jsonStatusField: status # optional: "ok"=up, "degraded"=degraded, other=down
    # degradedThreshold: 2   # optional: "degraded" checks before marking degraded (default: 2)
    public: true             # optional (default: true; URL is NEVER shown publicly)
```

## Heartbeat monitor (push)

For cron jobs, backup scripts, or internal tasks that cannot be probed over HTTP:

1. Add the monitor to `config/monitors.yaml`:

```yaml
  - id: nightly-backup
    name: Nightly Backup
    group: Jobs
    kind: heartbeat
    periodSeconds: 86400     # expected ping interval (24h)
    graceSeconds: 1800       # extra grace window (30m) before marking down
    tokenEnv: ATLAS_HB_BACKUP_TOKEN
    public: true
```

2. Add the secret token to `.env` on the server:

```env
ATLAS_HB_BACKUP_TOKEN=generate-a-long-random-secret
```

3. Apply both changes with `docker compose -f deploy/docker-compose.yml up -d` (not `restart`, so the new token is loaded).

4. Call Atlas at the end of your job:

```bash
# On success:
curl -fsS -X POST https://status.yudistira.dev/api/v1/heartbeat/nightly-backup \
  -H "Authorization: Bearer $ATLAS_HB_BACKUP_TOKEN"

# On failure (optional immediate alert):
curl -fsS -X POST "https://status.yudistira.dev/api/v1/heartbeat/nightly-backup?status=fail&msg=Backup+script+exited+1" \
  -H "Authorization: Bearer $ATLAS_HB_BACKUP_TOKEN"
```

## Removing a monitor

| Goal | Change |
| --- | --- |
| Stop checking and hide it, but keep the entry for later | `enabled: false` |
| Keep it on the page but stop checks and alerts (e.g. maintenance) | `paused: true`. Paused time is excluded from uptime. |
| Remove it for good | Delete the entry |

Then restart Atlas (see [Applying a change](#applying-a-change)). The monitor disappears from the public status page after the restart; its historical records stay in SQLite.

## "Watched by Atlas" README badges

Every public monitor automatically gets a live SVG badge cached for 60 seconds at:

```markdown
[![Status](https://status.yudistira.dev/badge/<id>.svg)](https://status.yudistira.dev)
```

For **Rhea** (`README.md`):

```markdown
[![Rhea Status](https://status.yudistira.dev/badge/rhea-api.svg)](https://status.yudistira.dev)
```

For **Charon** (`README.md`):

```markdown
[![Charon Status](https://status.yudistira.dev/badge/charon.svg)](https://status.yudistira.dev)
```
