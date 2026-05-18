# Docker Deployment

This project ships a ready-to-run Docker image:

```text
ghcr.io/zj669/freebuff-reverse:latest
```

The default `docker-compose.yml` uses that image directly. You do not need to
configure an image name or build the image before starting the service.

## Quick Start

From the repository root:

```bash
cp .env.example .env
```

Edit `.env` and set `ADMIN_PASSWORD` to a strong password.

Start the service:

```bash
docker compose up -d
docker compose ps
```

Open the admin UI:

```text
http://127.0.0.1:30080/
```

Log in with the `ADMIN_PASSWORD` from `.env`.

## Pull-Only Deployment

Use this path on a server that only needs to run the published image and does
not need the source checkout.

Create a deployment directory:

```bash
mkdir -p /opt/freebuff-reverse
cd /opt/freebuff-reverse
```

Create `.env`:

```bash
cat > .env <<'EOF'
ADMIN_PASSWORD=change-me-use-a-long-random-password
FREEBUFF_REVERSE_PORT=30080
FREEBUFF_REVERSE_DATA_DIR=./data
TZ=Asia/Shanghai
EOF
```

Create `docker-compose.yml`:

```bash
cat > docker-compose.yml <<'EOF'
name: freebuff-reverse

services:
  freebuff-reverse:
    image: ghcr.io/zj669/freebuff-reverse:latest
    container_name: freebuff-reverse
    restart: unless-stopped
    environment:
      LISTEN_ADDR: ":30080"
      DB_PATH: "/data/freebuff-reverse.db"
      ADMIN_PASSWORD: "${ADMIN_PASSWORD:?Set ADMIN_PASSWORD in .env before starting}"
      SESSION_WAIT_ON_FULL: "${SESSION_WAIT_ON_FULL:-true}"
      SESSION_CREATE_MAX_PARALLEL_GLOBAL: "${SESSION_CREATE_MAX_PARALLEL_GLOBAL:-128}"
      SESSION_CREATE_MAX_PARALLEL_PER_KEY: "${SESSION_CREATE_MAX_PARALLEL_PER_KEY:-32}"
      SESSION_CREATE_MAX_PARALLEL_PER_MODEL: "${SESSION_CREATE_MAX_PARALLEL_PER_MODEL:-32}"
      SESSION_CREATE_MAX_PARALLEL_PER_GROUP: "${SESSION_CREATE_MAX_PARALLEL_PER_GROUP:-96}"
      FREEBUFF_MODEL_MAX_ACCOUNT_RATIO: "${FREEBUFF_MODEL_MAX_ACCOUNT_RATIO:-0.35}"
      FREEBUFF_MODEL_BURST_ACCOUNT_RATIO: "${FREEBUFF_MODEL_BURST_ACCOUNT_RATIO:-0.10}"
      TRANSPORT_REQUEST_REUSE: "${TRANSPORT_REQUEST_REUSE:-false}"
      FREEBUFF_TRANSPORT_REUSE: "${FREEBUFF_TRANSPORT_REUSE:-false}"
      FREEBUFF_TRANSPORT_REUSE_SCOPE: "${FREEBUFF_TRANSPORT_REUSE_SCOPE:-}"
      FREEBUFF_RUN_SETUP_MODE: "${FREEBUFF_RUN_SETUP_MODE:-session_reuse}"
      FREEBUFF_SESSION_RUN_MAX_AGE_MS: "${FREEBUFF_SESSION_RUN_MAX_AGE_MS:-3600000}"
      TZ: "${TZ:-Asia/Shanghai}"
    ports:
      - "${FREEBUFF_REVERSE_PORT:-30080}:30080"
    volumes:
      - "${FREEBUFF_REVERSE_DATA_DIR:-./data}:/data"
    healthcheck:
      test: ["CMD-SHELL", "wget -q -O /dev/null http://127.0.0.1:30080/"]
      interval: 30s
      timeout: 10s
      retries: 5
      start_period: 20s
EOF
```

Pull and start:

```bash
docker compose pull
docker compose up -d
docker compose ps
```

The image currently published as `latest` is:

```text
ghcr.io/zj669/freebuff-reverse@sha256:63f7c7b2a2a9f737e604e9f5e6d2208b48dd4a4eeb5888c760fcb5130968a5f2
```

Pin the digest instead of `latest` in production if you want repeatable
deployments.

## Upgrade

```bash
docker compose pull
docker compose up -d
```

The mounted data directory is preserved.

## Runtime Configuration

The defaults are intentionally small. In most local deployments you only need
to set `ADMIN_PASSWORD`.

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | required | Admin UI login password. Do not use `admin` in production. |
| `FREEBUFF_REVERSE_PORT` | `30080` | Host port mapped to container port `30080`. |
| `FREEBUFF_REVERSE_DATA_DIR` | `./data` | Host directory mounted to `/data` inside the container. |
| `SESSION_WAIT_ON_FULL` | `true` | Whether session acquisition waits when capacity is full. |
| `SESSION_CREATE_MAX_PARALLEL_GLOBAL` | `128` | Maximum concurrent provider session creations across all models. |
| `SESSION_CREATE_MAX_PARALLEL_PER_KEY` | `32` | Maximum concurrent provider session creations for one selection key. |
| `SESSION_CREATE_MAX_PARALLEL_PER_MODEL` | `32` | Maximum concurrent provider session creations for one model label. |
| `SESSION_CREATE_MAX_PARALLEL_PER_GROUP` | `96` | Maximum concurrent provider session creations for one quota group label. |
| `FREEBUFF_MODEL_MAX_ACCOUNT_RATIO` | `0.35` | Per-model account fair-share cap before burst allowance. |
| `FREEBUFF_MODEL_BURST_ACCOUNT_RATIO` | `0.10` | Extra per-model burst allowance when other models are not pressuring the queue. |
| `TRANSPORT_REQUEST_REUSE` | `false` | Enables request-scoped transport reuse when set true. |
| `FREEBUFF_TRANSPORT_REUSE` | `false` | FreeBuff-specific alias for request-scoped transport reuse. |
| `FREEBUFF_TRANSPORT_REUSE_SCOPE` | empty | Set to `request` to enable request-scoped reuse. |
| `FREEBUFF_RUN_SETUP_MODE` | `session_reuse` | Reuses one FreeBuff parent run id per upstream session. |
| `FREEBUFF_SESSION_RUN_MAX_AGE_MS` | `3600000` | Maximum run id reuse age. Default is one hour. |
| `TZ` | `Asia/Shanghai` | Container timezone. |

Docker-specific paths are already set in `docker-compose.yml`:

```text
LISTEN_ADDR=:30080
DB_PATH=/data/freebuff-reverse.db
```

## Persistent Data

Compose mounts the host data directory to `/data`:

```text
${FREEBUFF_REVERSE_DATA_DIR:-./data}:/data
```

Important files:

| Path | Purpose |
|---|---|
| `./data/freebuff-reverse.db` | SQLite database. |
| `./data/freebuff-reverse.db-wal` | SQLite WAL file while the DB is active. |
| `./data/freebuff-reverse.db-shm` | SQLite shared-memory file while the DB is active. |

Do not run multiple containers against the same SQLite DB path.

## Logs And Status

```bash
docker compose ps
docker compose logs -f freebuff-reverse
docker compose logs --tail=200 freebuff-reverse
```

The container healthcheck requests `http://127.0.0.1:30080/` from inside the
container.

## Restart, Stop, And Reset

Restart:

```bash
docker compose restart freebuff-reverse
```

Stop:

```bash
docker compose down
```

Delete all runtime data:

```bash
docker compose down
rm -rf "${FREEBUFF_REVERSE_DATA_DIR:-./data}"
```

Only run the reset command when you intentionally want to delete accounts,
proxies, logs, auth keys, and sessions.

## Backup And Restore

Safest backup flow:

```bash
docker compose down
tar -czf freebuff-reverse-data-$(date +%Y%m%d-%H%M%S).tgz "${FREEBUFF_REVERSE_DATA_DIR:-./data}"
docker compose up -d
```

Restore:

```bash
docker compose down
rm -rf "${FREEBUFF_REVERSE_DATA_DIR:-./data}"
tar -xzf freebuff-reverse-data-YYYYMMDD-HHMMSS.tgz
docker compose up -d
```

If you back up while the container is running, include
`freebuff-reverse.db`, `freebuff-reverse.db-wal`, and
`freebuff-reverse.db-shm` together.

## Local Source Run

For development without Docker:

```bash
npm --prefix webui ci
npm --prefix webui run build
ADMIN_PASSWORD=admin DB_PATH=./data/freebuff-reverse.db LISTEN_ADDR=:30080 go run ./cmd/gateway
```

Then open:

```text
http://127.0.0.1:30080/
```

For frontend development:

```bash
cd webui
npm ci
npm run dev
```

The Vite dev server proxies API calls to the Go gateway on port `30080`.

## Local Image Build

Only maintainers need this path:

```bash
docker build -t ghcr.io/zj669/freebuff-reverse:latest .
```

## Production Notes

- Put the service behind TLS if exposing it beyond localhost.
- Use a strong `ADMIN_PASSWORD`.
- Keep `.env` private.
- Keep the data directory private. It contains account credentials, request
  logs, auth keys, and proxy bindings.
- Do not share one data directory across multiple running gateway containers.
