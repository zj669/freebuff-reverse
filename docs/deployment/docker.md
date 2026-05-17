# Docker Deployment

This guide runs `freebuff-reverse` as a Dockerized FreeBuffReverse gateway. The image builds the React admin UI, embeds it into the Go gateway binary, and includes the Python/browser dependencies required by FreeBuff GitHub auto-login.

## Prerequisites

- Docker Engine with the Docker Compose plugin.
- A checkout of this repository.
- Enough disk space for browser-enabled image layers. Playwright and Camoufox download browser binaries during image build.

## Files

| File | Purpose |
|---|---|
| `Dockerfile` | Multi-stage build: `webui` build, Go gateway build, Python/browser-enabled runtime. |
| `docker-entrypoint.sh` | Fixes mounted `/data` ownership on startup, then drops privileges before running the gateway. |
| `docker-compose.yml` | Single-service deployment on host port `30080` by default. |
| `.env.example` | Copy to `.env` and set deployment values. |
| `.dockerignore` | Prevents local DBs, logs, HAR captures, profiles, and build artifacts from entering image layers. |
| `${FREEBUFF_REVERSE_DATA_DIR:-./data}/` | Host-mounted persistent runtime data. The default `./data` path is ignored by Git. |

## First Run

From the repository root:

```bash
cp .env.example .env
```

Edit `.env` and set a strong `ADMIN_PASSWORD`. If `FREEBUFF_REVERSE_DATA_DIR` is owned by a non-default Linux user, also set `APP_UID` and `APP_GID` to match that directory owner.

```bash
docker compose build
docker compose up -d
docker compose ps
docker compose logs --tail=100 freebuff-reverse
```

Open the admin UI:

```text
http://127.0.0.1:30080/
```

Login with the `ADMIN_PASSWORD` from `.env`.

## Runtime Configuration

The Compose file sets Docker-specific paths so container recreation does not lose state.

| Variable | Default in Compose | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | required from `.env` | Admin UI login password. Do not use `admin` in production. |
| `FREEBUFF_REVERSE_PORT` | `30080` | Host port mapped to container port `30080`. |
| `FREEBUFF_REVERSE_DATA_DIR` | `./data` | Host directory mounted to `/data` inside the container. |
| `APP_UID` | `1000` | Runtime Linux UID used inside the container. Match this to the data directory owner. |
| `APP_GID` | `1000` | Runtime Linux GID used inside the container. Match this to the data directory owner. |
| `LISTEN_ADDR` | `:30080` | Gateway listen address inside the container. |
| `DB_PATH` | `/data/freebuff-reverse.db` | SQLite database path inside the mounted `/data` volume. |
| `SESSION_WAIT_ON_FULL` | `false` | Whether session acquisition waits when capacity is full. |
| `FREEBUFF_AUTO_LOGIN_PYTHON` | `python` | Python executable used by the backend for GitHub auto-login. |
| `FREEBUFF_AUTO_LOGIN_SCRIPT` | `/app/scripts/freebuff_auto_login.py` | Sidecar script path inside the image. |
| `FREEBUFF_AUTO_LOGIN_PROFILE_ROOT` | `/data/freebuff-login-profiles` | Persistent browser profile directory. |
| `TRANSPORT_REQUEST_REUSE` | `false` | Enables request-scoped transport reuse when set true. |
| `FREEBUFF_TRANSPORT_REUSE` | `false` | FreeBuff-specific alias for request-scoped transport reuse. |
| `FREEBUFF_TRANSPORT_REUSE_SCOPE` | empty | Set to `request` to enable request-scoped reuse. |
| `FREEBUFF_RUN_SETUP_MODE` | `session_reuse` | Controls FreeBuff run setup. `session_reuse` creates one real parent run id for each FreeBuff upstream session and reuses it until session cleanup; `parent_sync_async_tree` keeps per-request parent creation but backgrounds the child tree; `sync_parallel` keeps parent/child setup on the request path with independent calls parallelized. |
| `FREEBUFF_SESSION_RUN_MAX_AGE_MS` | `3600000` | Maximum age for a session-level FreeBuff parent run id before the adapter creates a replacement. |
| `TZ` | `Asia/Shanghai` | Container timezone. |

## Persistent Data

Compose mounts:

```text
${FREEBUFF_REVERSE_DATA_DIR:-./data}:/data
```

Important files under the configured data directory:

| Path | Purpose |
|---|---|
| `${FREEBUFF_REVERSE_DATA_DIR}/freebuff-reverse.db` | SQLite database. |
| `${FREEBUFF_REVERSE_DATA_DIR}/freebuff-reverse.db-wal` | SQLite WAL file while the DB is active. |
| `${FREEBUFF_REVERSE_DATA_DIR}/freebuff-reverse.db-shm` | SQLite shared-memory file while the DB is active. |
| `${FREEBUFF_REVERSE_DATA_DIR}/freebuff-login-profiles/` | Persistent browser profiles used by GitHub auto-login. |

Do not run multiple containers against the same SQLite DB path. SQLite WAL supports concurrent readers, not multiple independent application writers.

If you are moving data from an older local run that used `any-reverse.db`, stop the application first and move the DB triplet together:

```bash
mv any-reverse.db freebuff-reverse.db
mv any-reverse.db-wal freebuff-reverse.db-wal 2>/dev/null || true
mv any-reverse.db-shm freebuff-reverse.db-shm 2>/dev/null || true
```

## FreeBuff GitHub Auto-Login

The default Docker image intentionally includes browser automation dependencies:

- Python runtime.
- `scripts/freebuff_auto_login.py`.
- Python packages from `scripts/freebuff_auto_login_requirements.txt`.
- Playwright Chromium browser/runtime dependencies.
- Camoufox package and fetched browser binary.

The backend calls the sidecar through:

```text
FREEBUFF_AUTO_LOGIN_PYTHON=python
FREEBUFF_AUTO_LOGIN_SCRIPT=/app/scripts/freebuff_auto_login.py
FREEBUFF_AUTO_LOGIN_PROFILE_ROOT=/data/freebuff-login-profiles
```

Browser profiles persist in `${FREEBUFF_REVERSE_DATA_DIR:-./data}/freebuff-login-profiles` across container recreation.

## Smoke Check

Check the UI root:

```bash
curl -fsS http://127.0.0.1:30080/ >/dev/null
```

Run the service smoke script from the host:

```bash
SERVICE_BASE=http://127.0.0.1:30080 \
ADMIN_PASSWORD="$(grep '^ADMIN_PASSWORD=' .env | cut -d= -f2-)" \
python3 scripts/verify_freebuff_service.py
```

The smoke script creates test configuration in the mounted SQLite DB. Use a disposable data directory if you do not want that state in your main deployment.

## Logs And Status

```bash
docker compose ps
docker compose logs -f freebuff-reverse
docker compose logs --tail=200 freebuff-reverse
```

The container healthcheck requests `http://127.0.0.1:30080/` from inside the container. It verifies that the process is serving HTTP and the embedded UI is reachable.

## Restart, Stop, And Reset

Restart without deleting data:

```bash
docker compose restart freebuff-reverse
```

Stop without deleting data:

```bash
docker compose down
```

Reset all runtime data:

```bash
docker compose down
rm -rf "${FREEBUFF_REVERSE_DATA_DIR:-./data}"
```

Only run the reset command when you intentionally want to delete accounts, proxies, logs, auth keys, sessions, and browser profiles.

## Upgrade

For a source checkout deployment:

```bash
git pull
docker compose build --pull
docker compose up -d
docker compose logs --tail=100 freebuff-reverse
```

The configured data mount is preserved. Schema changes are applied by the application on startup through the existing additive SQLite schema path.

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

If you back up while the container is running, include `freebuff-reverse.db`, `freebuff-reverse.db-wal`, and `freebuff-reverse.db-shm` together.

## Production Notes

- Put the service behind a TLS reverse proxy such as Nginx, Caddy, Cloudflare Tunnel, or a load balancer if exposing it beyond localhost.
- Use a strong `ADMIN_PASSWORD`.
- Keep `.env` private. It is ignored by Git and excluded from Docker build context.
- Keep the configured data directory private. It contains account credentials, proxy bindings, request logs, auth keys, and browser profiles.
- Do not share one data directory across multiple running gateway containers.
