# Deployment Guide (`status.yudistira.dev`)

Atlas runs as a single hardened Docker container (`node:24-slim`) backed by a local SQLite database stored on the host at `/mnt/data/atlas` (bind-mounted to `/app/data`). It does **not** use aaPanel's MySQL, Redis, or Nginx. Monitor definitions are read from the repo checkout on the server (`config/monitors.yaml`, bind-mounted read-only), so they can change without rebuilding the image.

## 1. One-time server setup

Create the shared internal Docker network so Atlas can reach Charon (`http://charon:8080/health`) without exposing Charon to the host:

```bash
docker network create atlas_net
```

Create the data directory for the SQLite database. The container runs as the `node` user (UID/GID `1000`), so it must own the directory:

```bash
sudo mkdir -p /mnt/data/atlas
sudo chown 1000:1000 /mnt/data/atlas
```

- `/mnt/data` must be a **local** filesystem (ext4, xfs, btrfs). SQLite's WAL mode does not work reliably on NFS or SMB/CIFS shares. Check with `findmnt -T /mnt/data`.
- Compose refuses to start if the directory is missing (`create_host_path: false`), rather than letting Docker create a root-owned directory Atlas cannot write to.
- To use a different path, set `ATLAS_DATA_DIR` in the shell before running Compose, e.g. `ATLAS_DATA_DIR=/srv/atlas docker compose -f deploy/docker-compose.yml up -d`.

Clone the repo on the server and create your `.env` from `.env.example`:

```bash
cp .env.example .env
```

Review `.env`:
- Leave `ATLAS_ALERTS_ENABLED=false` until you are ready to wire up a Discord webhook (TODO for later).
- When you later want Discord alerts, set:
  ```env
  ATLAS_ALERTS_ENABLED=true
  DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
  # Optional, pings on down alerts only: <@USER_ID>, <@&ROLE_ID> or @here
  # DISCORD_MENTION=<@123456789012345678>
  ```
- Set `ATLAS_EXTERNAL_HEARTBEAT_URL` (see section 4 below).

## 2. Build and start Atlas

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

Verify locally on the server:

```bash
docker compose -f deploy/docker-compose.yml ps                 # STATUS: Up ... (healthy)
ss -tlnp | grep 2424                                           # 0.0.0.0:2424 (LAN access, see below)
curl -s http://127.0.0.1:2424/api/v1/health                    # {"status":"ok","service":"atlas",...}
curl -s http://127.0.0.1:2424/api/v1/status | head -c 300
curl -I http://127.0.0.1:2424/badge/rhea-api.svg               # 200 image/svg+xml, max-age=60
```

### LAN access

Port `2424` is published on all interfaces, so any device on the home network can open `http://<server-lan-ip>:2424` (find the IP with `hostname -I`). Cloudflare Tunnel still targets `127.0.0.1:2424`.

- **Never port-forward `2424` on the router.** Docker inserts its own iptables rules for published ports, which bypass `ufw`, so the router's NAT is what keeps the port off the internet. Check from outside your network (e.g. phone on mobile data) that `http://<public-ip>:2424` does not load.
- If the server ever gets a public IP directly, or sits on an untrusted network, bind to the LAN address only. `cloudflared` then needs that address too, so publish both:
  ```yaml
  ports:
    - "127.0.0.1:2424:3000"
    - "192.168.1.10:2424:3000"   # the server's LAN IP
  ```
- Direct LAN requests skip Cloudflare, so a client could send its own `CF-Connecting-IP` header and dodge the per-IP rate limit. That is acceptable on a trusted home network.

### Updating

| What changed | Command |
| --- | --- |
| `config/monitors.yaml` only | `git pull && docker compose -f deploy/docker-compose.yml restart atlas` |
| `.env` (with or without monitors) | `docker compose -f deploy/docker-compose.yml up -d` |
| Code, `Dockerfile` or dependencies | `git pull && docker compose -f deploy/docker-compose.yml up -d --build` |

`deploy/docker-compose.yml` mounts `../config/monitors.yaml`, which Compose resolves relative to the `deploy/` folder, i.e. `config/monitors.yaml` in this checkout. The file must exist and be readable by the container's `node` user (a normal `git clone` is fine). After a monitor change, check `docker logs --tail 20 atlas`: an invalid file makes Atlas exit with a field-level error, and the restart policy keeps retrying until the file is fixed.

### Moving existing data from the old `atlas_data` volume

Earlier versions stored the database in a Docker named volume (`atlas_atlas_data`). If Atlas already ran that way, copy the data once before starting the new setup:

```bash
docker compose -f deploy/docker-compose.yml down        # stops Atlas; does not delete volumes
sudo mkdir -p /mnt/data/atlas
docker run --rm -v atlas_atlas_data:/from:ro -v /mnt/data/atlas:/to alpine sh -c 'cp -a /from/. /to/'
sudo chown -R 1000:1000 /mnt/data/atlas
ls -la /mnt/data/atlas                                  # atlas.db (plus -wal/-shm if present)
docker compose -f deploy/docker-compose.yml up -d
curl -s http://127.0.0.1:2424/api/v1/status | head -c 300   # history should still be there
```

Once you have confirmed the history survived, remove the old volume with `docker volume rm atlas_atlas_data`.

### Backups

The database lives in `/mnt/data/atlas/atlas.db`. Copy it with SQLite's online backup so you never capture a half-written WAL state (needs the `sqlite3` package on the host):

```bash
sqlite3 /mnt/data/atlas/atlas.db ".backup '/mnt/data/backups/atlas-$(date +%F).db'"
```

Expect the database to stay small (tens of MB): raw checks are kept for 30 days and daily rollups for 400 days.

## 3. Cloudflare Tunnel route

In the Cloudflare Dashboard → **Zero Trust → Networks → Tunnels → Routes → Published application**:

- **Subdomain:** `status`
- **Domain:** `yudistira.dev`
- **Service Type:** `HTTP`
- **URL:** `127.0.0.1:2424` *(explicit IPv4, never `localhost`)*

Verify externally:

```bash
curl -I https://status.yudistira.dev
```

## 4. Watching the watcher (healthchecks.io)

Because Atlas runs on the same home server as the services it monitors, a power cut, ISP outage, or `cloudflared` failure will take Atlas offline too.

1. Create a free check on [healthchecks.io](https://healthchecks.io) with **Period: 1 minute** and **Grace Time: 3 minutes**.
2. Connect healthchecks.io's Discord integration (or email) so it notifies you if pings stop.
3. Copy the ping URL (`https://hc-ping.com/<uuid>`) into `.env`:
   ```env
   ATLAS_EXTERNAL_HEARTBEAT_URL=https://hc-ping.com/<uuid>
   ```
4. Recreate Atlas:
   ```bash
   docker compose -f deploy/docker-compose.yml up -d
   ```

Atlas will ping that URL every 60 seconds while its scheduler loop is healthy.

## 5. Redeploy Charon on `atlas_net`

After merging Charon's `feat/health-endpoint` branch:

```bash
cd /path/to/charon
git pull
docker compose up -d --build
```

Charon joins `atlas_net` without publishing any host port and exposes `http://charon:8080/health` internally for Atlas.
