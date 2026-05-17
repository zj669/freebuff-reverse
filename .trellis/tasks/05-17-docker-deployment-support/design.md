# Docker deployment support design

## Scope

This task adds deployment artifacts and documentation for running `freebuff-reverse` as a Dockerized FreeBuffReverse gateway. It should not redesign the application architecture. The image should continue to serve a single Go binary with the embedded `web/index.html` admin UI.

## Proposed Files

```text
Dockerfile
.dockerignore
docker-compose.yml
docs/deployment/docker.md
.env.example or docs/deployment/docker.env.example
```

Exact names may change during implementation if existing project conventions are discovered.

## Image Architecture

Use a multi-stage Dockerfile:

1. `web-build`
   - Base: Node LTS image compatible with Vite 8 and TypeScript 5.9.
   - Workdir: `/src/webui`.
   - Install with `npm ci`.
   - Run `npm run build`.
   - Output: repository-level `web/index.html`.

2. `go-build`
   - Base: `golang:1.24.1-*`.
   - Copy Go module files first for dependency caching.
   - Copy generated `web/index.html` from `web-build`.
   - Build `cmd/gateway` into `/out/freebuff-reverse`.
   - Use `CGO_ENABLED=0` only if all dependencies remain compatible. `modernc.org/sqlite` is CGo-free, so static build should be viable; verify in Docker build.

3. `runtime`
   - Base should include CA certificates and timezone data.
   - Default image supports GitHub auto-login, so it must include Python, Playwright/Camoufox dependencies, browser/system packages, and the `scripts/` files.
   - Run as a non-root user where possible.
   - Use `/app` for immutable app files and `/data` for runtime state.
   - Entrypoint: `/app/freebuff-reverse`.

Product decision: one full runtime image supports the UI-exposed FreeBuff GitHub auto-login workflow by default. A later task can add a slim target if image size becomes a problem.

## Runtime Paths

```text
/app/freebuff-reverse                         # binary
/app/scripts/freebuff_auto_login.py      # sidecar script
/app/scripts/freebuff_auto_login_requirements.txt
/data/freebuff-reverse.db                     # SQLite DB
/data/freebuff-login-profiles            # browser profiles
/data/logs                               # optional operator logs if compose redirects
```

Container env defaults:

```text
LISTEN_ADDR=:30080
DB_PATH=/data/freebuff-reverse.db
FREEBUFF_AUTO_LOGIN_SCRIPT=/app/scripts/freebuff_auto_login.py
FREEBUFF_AUTO_LOGIN_PROFILE_ROOT=/data/freebuff-login-profiles
ADMIN_PASSWORD=<required override>
```

## Compose Design

Single-service Compose is enough for the MVP because the app uses embedded SQLite and no external Redis/MySQL dependency.

Recommended service:

```text
service: freebuff-reverse
ports: "30080:30080"
volumes: "./data:/data"
env_file: ".env"
restart: unless-stopped
healthcheck: HTTP check against local gateway
```

Healthcheck options:

- Preferred if implementation adds a small unauthenticated app health endpoint: `GET /healthz`.
- Otherwise use the static root `/` as a process-level readiness check. It proves HTTP serving and embedded UI, but not DB write health.

Adding `/healthz` is acceptable only if impact analysis is run before touching route symbols and tests cover it.

## Data Flow

Build:

```text
webui source -> npm run build -> web/index.html
web/index.html + Go source -> go build ./cmd/gateway -> runtime image
```

Run:

```text
docker compose -> container env + /data mount -> cmd/gateway
cmd/gateway -> SQLite at /data/freebuff-reverse.db
admin UI/API -> embedded web + API handlers
GitHub auto-login -> /app/scripts/freebuff_auto_login.py -> /data/freebuff-login-profiles
```

## Security And Operational Constraints

- Never bake `ADMIN_PASSWORD`, accounts, proxies, DB files, HAR captures, logs, or local profile data into the image.
- `.dockerignore` must exclude local SQLite files (`*.db`, `*.db-wal`, `*.db-shm`), `data/`, built binaries, HAR captures, `node_modules`, and Trellis runtime noise where appropriate.
- Compose docs must tell users to set a non-default admin password.
- Do not expose proxy credentials in Docker logs beyond what the application already redacts.
- Persistent data backup is file-level: stop the container or ensure SQLite consistency before copying `/data/freebuff-reverse.db*`.

## Compatibility

- Existing local development commands remain unchanged.
- Existing app env defaults remain unchanged for non-Docker runs unless implementation deliberately adds Docker-specific docs/env examples.
- Docker deployment should work on a fresh checkout with Docker BuildKit/Compose installed.
- The Go binary remains the deployable artifact outside Docker.

## Rollback

- Removing Docker deployment support should only remove Docker/docs/env files and any health endpoint if added.
- No data migration is required.
- Existing local `freebuff-reverse.db` files must not be renamed, deleted, or committed.
