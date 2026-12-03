# Adding a Monitor

Monitors live in [`config/monitors.yaml`](../config/monitors.yaml). Atlas validates the file with Zod at startup and exits with a clear field-level error if anything is invalid.

Adding a new service takes under 2 minutes: edit `config/monitors.yaml`, commit, and redeploy.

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

3. Call Atlas at the end of your job:

```bash
# On success:
curl -fsS -X POST https://status.yudistira.dev/api/v1/heartbeat/nightly-backup \
  -H "Authorization: Bearer $ATLAS_HB_BACKUP_TOKEN"

# On failure (optional immediate alert):
curl -fsS -X POST "https://status.yudistira.dev/api/v1/heartbeat/nightly-backup?status=fail&msg=Backup+script+exited+1" \
  -H "Authorization: Bearer $ATLAS_HB_BACKUP_TOKEN"
```

## Removing a monitor

Delete the entry from `config/monitors.yaml` (or set `enabled: false`). It disappears from the public status page immediately, while its historical records remain intact in SQLite.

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
