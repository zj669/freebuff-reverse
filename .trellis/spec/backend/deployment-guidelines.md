# Deployment Guidelines

> Docker and runtime deployment contracts for `freebuff-reverse`.

---

## Scenario: Dockerized Gateway Runtime

### 1. Scope / Trigger

- Trigger: changing `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `.env.example`, deployment docs, runtime env defaults, mounted data paths, or browser sidecar wiring.
- This is infra integration work. Treat image layout, env keys, mounted paths, and UID behavior as executable contracts.
- The default Docker image supports the admin UI's FreeBuff GitHub auto-login workflow; do not silently ship a runtime that lacks the Python/browser sidecar dependencies.

### 2. Signatures

Build commands:

```bash
docker build -t ghcr.io/zj669/freebuff-reverse:latest .
docker compose up -d
docker compose pull
docker compose down
```

Runtime entrypoint:

```text
/app/docker-entrypoint.sh -> gosu app /app/freebuff-reverse
```

Main app binary:

```text
/app/freebuff-reverse
```

Container HTTP contract:

```text
LISTEN_ADDR=:30080
GET / -> embedded admin UI
POST /api/admin/login -> admin password probe
```

### 3. Contracts

Image and file contracts:

| Path | Contract |
|---|---|
| `/app/freebuff-reverse` | Immutable Go gateway binary built from `cmd/gateway`. |
| `/app/scripts/freebuff_auto_login.py` | Sidecar script path exposed through `FREEBUFF_AUTO_LOGIN_SCRIPT`. |
| `/data/freebuff-reverse.db` | SQLite DB path inside the persistent data mount. |
| `/data/freebuff-login-profiles` | Persistent browser profile root for GitHub auto-login. |
| `/opt/playwright-browsers` | Browser binaries installed at image build time. |
| `/opt/browser-cache` | Runtime browser/cache directory writable by the app user. |

Environment contracts:

| Key | Required | Default / Example | Notes |
|---|---:|---|---|
| `LISTEN_ADDR` | No | `:30080` | App listen address inside the container. |
| `DB_PATH` | No | `/data/freebuff-reverse.db` | Must point under the persistent mount in Docker. |
| `ADMIN_PASSWORD` | Yes | operator-defined | Compose docs must not provide a real secret. |
| `FREEBUFF_AUTO_LOGIN_SCRIPT` | No | `/app/scripts/freebuff_auto_login.py` | Must point to the copied sidecar script. |
| `FREEBUFF_AUTO_LOGIN_PROFILE_ROOT` | No | `/data/freebuff-login-profiles` | Must be persistent and writable. |
| `PLAYWRIGHT_BROWSERS_PATH` | No | `/opt/playwright-browsers` | Build-time browser install location. |
| `XDG_CACHE_HOME` | No | `/opt/browser-cache` | Runtime browser cache location. |
| `FREEBUFF_REVERSE_PORT` | No | `30080` | Compose host-side variable only. |
| `FREEBUFF_REVERSE_DATA_DIR` | No | `./data` | Compose host-side bind mount directory only. |

Naming contracts:

- Product, module, binary, image, container, Compose project, env prefix, and default DB filename use `freebuff-reverse`.
- The default Compose image is `ghcr.io/zj669/freebuff-reverse:latest`; do not add an operator-facing image-name variable unless there is a concrete deployment requirement.
- GitNexus may still refer to the repository index as `any-reverse`; that is a tool index identifier, not the product/runtime name.

### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Host bind mount directory is created by Docker as root | Entrypoint creates required subdirectories, `chown`s `/data`, then drops to `app`. Browser and cache directories are already owned by `app` in the image. |
| Container starts without `ADMIN_PASSWORD` | App exits with a clear startup error; Compose docs require setting it. |
| `/data` is not writable after ownership repair | Container should fail fast instead of falling back to an in-image DB. |
| Browser dependency install changes | Validate Docker build and GitHub auto-login script import/runtime dependencies inside the image. |
| Local DB/HAR/log/build artifacts exist in checkout | `.dockerignore` excludes them from image layers. |
| Compose healthcheck runs | It checks HTTP readiness at `/`; do not treat it as a DB write-health guarantee. |
| Operator needs backup | Stop the container, or copy `freebuff-reverse.db`, `freebuff-reverse.db-wal`, and `freebuff-reverse.db-shm` together. |

### 5. Good / Base / Bad Cases

- Good: `FREEBUFF_REVERSE_DATA_DIR=/srv/freebuff-reverse/data docker compose up -d` starts healthy, writes `/srv/freebuff-reverse/data/freebuff-reverse.db`, and preserves it after `docker compose down`.
- Base: default `.env` values map host `./data` to container `/data` and run the app on host port `30080`.
- Bad: image runs as a non-root user without first fixing a Docker-created root-owned bind mount, causing SQLite `unable to open database file`.
- Bad: Python/browser dependencies are omitted from the default image while the admin UI still exposes auto-login controls.

### 6. Tests Required

- Local baseline: `go test ./...`, `go vet ./...`, `cd webui && npm run type-check`, `cd webui && npm run lint`, `cd webui && npm run build`, `git diff --check`.
- Compose config check with non-default host port and data dir.
- Docker build when changing image layout: `docker build -t ghcr.io/zj669/freebuff-reverse:latest .`.
- Compose smoke: `docker compose up -d`, `docker compose ps`, root HTTP request, admin login with configured `ADMIN_PASSWORD`, and `docker compose down`.
- Persistence smoke: verify the host data directory remains and contains `freebuff-reverse.db` after `down`.
- Service smoke when practical: `SERVICE_BASE=<compose-url> ADMIN_PASSWORD=<password> python3 scripts/verify_freebuff_service.py`.

### 7. Wrong vs Correct

#### Wrong

```dockerfile
USER app
CMD ["/app/freebuff-reverse"]
```

This fails when Docker creates the bind-mounted host data directory as root before the non-root app user can write SQLite files.

#### Correct

```dockerfile
ENTRYPOINT ["tini", "--", "/app/docker-entrypoint.sh"]
CMD ["/app/freebuff-reverse"]
```

```sh
mkdir -p /data/freebuff-login-profiles "$PLAYWRIGHT_BROWSERS_PATH" "$XDG_CACHE_HOME"
chown -R app:app /data
exec gosu app "$@"
```

The container starts as root only long enough to prepare mounted runtime paths, then runs the gateway as the non-root `app` user.
