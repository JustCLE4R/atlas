# Deployment Guide (`status.yudistira.dev`)

Atlas runs as a single hardened Docker container (`node:24-slim`) backed by a local SQLite volume (`atlas_data`). It does **not** use aaPanel's MySQL, Redis, or Nginx. Monitor definitions are read from the repo checkout on the server (`config/monitors.yaml`, bind-mounted read-only), so they can change without rebuilding the image.

## 1. One-time server setup

Create the shared internal Docker network so Atlas can reach Charon (`http://charon:8080/health`) without exposing Charon to the host:

```bash
docker network create atlas_net
```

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
  # Optional: DISCORD_MENTION=@here
  ```
- Set `ATLAS_EXTERNAL_HEARTBEAT_URL` (see section 4 below).

## 2. Build and start Atlas

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

Verify locally on the server:

```bash
docker compose -f deploy/docker-compose.yml ps                 # STATUS: Up ... (healthy)
ss -tlnp | grep 2424                                           # 127.0.0.1:2424 only
curl -s http://127.0.0.1:2424/api/v1/health                    # {"status":"ok","service":"atlas",...}
curl -s http://127.0.0.1:2424/api/v1/status | head -c 300
curl -I http://127.0.0.1:2424/badge/rhea-api.svg               # 200 image/svg+xml, max-age=60
```

### Updating

| What changed | Command |
| --- | --- |
| `config/monitors.yaml` only | `git pull && docker compose -f deploy/docker-compose.yml restart atlas` |
| `.env` (with or without monitors) | `docker compose -f deploy/docker-compose.yml up -d` |
| Code, `Dockerfile` or dependencies | `git pull && docker compose -f deploy/docker-compose.yml up -d --build` |

`deploy/docker-compose.yml` mounts `../config/monitors.yaml`, which Compose resolves relative to the `deploy/` folder, i.e. `config/monitors.yaml` in this checkout. The file must exist and be readable by the container's `node` user (a normal `git clone` is fine). After a monitor change, check `docker logs --tail 20 atlas`: an invalid file makes Atlas exit with a field-level error, and the restart policy keeps retrying until the file is fixed.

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
