# Docker deployment support implementation plan

## Pre-Implementation Gates

1. Product decision resolved:
   - Default Docker Compose image includes FreeBuff GitHub auto-login browser dependencies.
   - Include Python runtime, Playwright, Camoufox, required browser/system packages, sidecar scripts, and persistent profile storage.
2. Load relevant specs:
   - `.trellis/spec/backend/index.md`
   - `.trellis/spec/backend/directory-structure.md`
   - `.trellis/spec/backend/database-guidelines.md`
   - `.trellis/spec/backend/error-handling.md` if adding `/healthz`.
   - `.trellis/spec/frontend/index.md`
   - `.trellis/spec/frontend/tech-stack.md`
   - `.trellis/spec/guides/code-reuse-thinking-guide.md`
   - `.trellis/spec/guides/cross-layer-thinking-guide.md`
3. Run code search before editing:
   - Existing build scripts or docs.
   - Existing env var references.
   - Existing health/check endpoints.
4. If touching any Go function/class/symbol, run GitNexus impact before editing that symbol.

## Ordered Implementation Checklist

### Deployment artifacts

- [x] Add `.dockerignore`.
- [x] Add `Dockerfile` with frontend build, Go build, and runtime stages.
- [x] Ensure Docker build does not copy local DBs, logs, HAR files, generated local binaries, or `data/`.
- [x] Copy `scripts/freebuff_auto_login.py` and `scripts/freebuff_auto_login_requirements.txt` into `/app/scripts`.
- [x] Install Python dependencies from `scripts/freebuff_auto_login_requirements.txt`.
- [x] Install/fetch Playwright/Camoufox browser runtime dependencies during image build.
- [x] Install runtime CA certificates/timezone data.
- [x] Create a writable `/data` directory and run as a non-root user if practical.

### Compose and env

- [x] Add `docker-compose.yml`.
- [x] Add `.env.example` or `docs/deployment/docker.env.example`.
- [x] Wire env defaults:
  - `LISTEN_ADDR=:30080`
  - `DB_PATH=/data/freebuff-reverse.db`
  - `FREEBUFF_AUTO_LOGIN_SCRIPT=/app/scripts/freebuff_auto_login.py`
  - `FREEBUFF_AUTO_LOGIN_PROFILE_ROOT=/data/freebuff-login-profiles`
  - `ADMIN_PASSWORD` as required operator override
- [x] Mount `./data:/data`.
- [x] Add a healthcheck using `/healthz` if added, otherwise root `/`.

### Optional backend health endpoint

- [x] Decide whether to add `GET /healthz`. Not added; Compose healthcheck uses root `/`.
- [ ] If added:
  - Run GitNexus impact for `BuildRouter` before editing.
  - Add route in `internal/api/router.go`.
  - Keep response credential-free, such as `{"status":"ok"}`.
  - Add API/router test.

### Documentation

- [x] Add `docs/deployment/docker.md`.
- [x] Document prerequisites: Docker Engine and Docker Compose plugin.
- [x] Document build/start/stop/restart/logs/status commands.
- [x] Document upgrade flow:
  - pull/build new image
  - stop old container
  - start new container
  - preserve `./data`
- [x] Document backup/restore for SQLite DB files.
- [x] Document env variables and defaults.
- [x] Document FreeBuff GitHub auto-login support/limitations.
- [x] Document production notes: set strong `ADMIN_PASSWORD`, bind behind TLS reverse proxy if exposed publicly, preserve `/data`.

### Validation

- [x] Run local baseline checks:
  - `go test ./...`
  - `go vet ./...`
  - `cd webui && npm run type-check`
  - `cd webui && npm run lint`
  - `cd webui && npm run build`
  - `git diff --check`
- [x] Run Docker build:
  - `docker build -t freebuff-reverse:local .`
- [x] Run Compose:
  - copy/example env with a non-default `ADMIN_PASSWORD`
  - `docker compose up -d --build`
  - `docker compose ps`
  - `docker compose logs --tail=100 freebuff-reverse`
- [x] Run HTTP smoke:
  - root or `/healthz` returns success
  - admin login works with configured `ADMIN_PASSWORD`
- [x] Run service smoke where practical:
  - `SERVICE_BASE=http://127.0.0.1:30080 ADMIN_PASSWORD=<password> python3 scripts/verify_freebuff_service.py`
- [x] Stop service:
  - `docker compose down`
  - verify `./data` remains.

## Risk Points

- Browser-enabled images can be large and slow to build because Playwright/Camoufox dependencies install browsers and system libraries.
- `camoufox` setup may need a fetch/install step beyond Python package install; validate inside Docker instead of assuming import success.
- A Docker healthcheck against `/` only proves HTTP/static serving, not SQLite write health.
- Mapping host `./data` into a non-root container can cause UID/GID permission issues. Prefer documented ownership or a runtime user strategy that works on Linux servers.
- Do not include local `freebuff-reverse.db`, `data/`, `gateway`, HAR captures, or account/proxy secrets in image layers.

## Rollback Points

- Docker/docs files can be removed without touching runtime code if the task avoids `/healthz`.
- If `/healthz` is added and causes issues, remove the route and healthcheck can fall back to `/`.
- If browser dependencies make image build unreliable, split into slim and browser-enabled targets in the same Dockerfile.
