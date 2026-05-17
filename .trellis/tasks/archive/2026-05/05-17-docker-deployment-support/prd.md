# Add Docker deployment support

## Goal

Add a first-class Docker deployment path for `freebuff-reverse` so an operator can build and run the FreeBuffReverse gateway from a clean checkout with documented environment variables, persistent SQLite data, embedded web UI, and a repeatable Docker Compose command.

## User Value

- Operators can deploy the gateway without manually installing Go, Node, or frontend build tooling on the server.
- Runtime data such as SQLite DB, logs, and FreeBuff browser profiles can survive container recreation.
- Deployment instructions become explicit instead of inferred from local development commands.
- Future agents can test deployment changes through one stable Docker/Compose entry point.

## Confirmed Facts From Repository

- No `Dockerfile`, `docker-compose.yml`, `.dockerignore`, or deployment README exists today.
- The backend entrypoint is `cmd/gateway/main.go`.
- The frontend source lives in `webui/`; `npm run build` produces the embedded artifact `web/index.html`.
- `web/embed.go` embeds `web/index.html`, so the deployment artifact is a Go binary containing the admin UI.
- `go.mod` declares `go 1.24.1`.
- Runtime configuration currently comes from environment variables:
  - `LISTEN_ADDR`, default `:30080`.
  - `DB_PATH`, default `./freebuff-reverse.db`.
  - `SESSION_WAIT_ON_FULL`, default `false`.
  - `ADMIN_PASSWORD`, default `admin`.
  - `FREEBUFF_AUTO_LOGIN_PYTHON`, default `python3`.
  - `FREEBUFF_AUTO_LOGIN_SCRIPT`, default `./scripts/freebuff_auto_login.py`.
  - `FREEBUFF_AUTO_LOGIN_PROFILE_ROOT`, default `./data/freebuff-login-profiles`.
  - `TRANSPORT_REQUEST_REUSE`, `FREEBUFF_TRANSPORT_REUSE`, `FREEBUFF_TRANSPORT_REUSE_SCOPE`.
- SQLite DB path must come from `DB_PATH`; multi-process writes to the same DB file are not safe.
- GitHub auto-login uses `scripts/freebuff_auto_login.py` and `scripts/freebuff_auto_login_requirements.txt`.
- The auto-login Python requirements are `playwright>=1.44` and `camoufox[geoip]>=0.4`.
- There is no dedicated local app health endpoint today; only FreeBuff upstream healthz calls exist inside provider code.
- Current untracked paths `.agents/skills/claude-profile-setup/`, `data/`, and `gateway` are unrelated to this task and must not be included unless the user explicitly says so.

## Requirements

1. Add Docker image build support.
   - Build the React/Vite frontend first and include generated `web/index.html` in the Go binary.
   - Build the Go gateway binary from `cmd/gateway`.
   - Use a multi-stage Dockerfile so Go/Node build tooling is not present in the minimal runtime layer unless required by FreeBuff auto-login.
   - Add `.dockerignore` to keep local DBs, build outputs, logs, node modules, Trellis runtime files, and unrelated local artifacts out of Docker build context.

2. Add Docker Compose deployment support.
   - Provide a root-level `docker-compose.yml` or clearly documented compose file.
   - Expose gateway port `30080` by default.
   - Persist runtime state under a host-mounted directory such as `./data`.
   - Set container env defaults for `LISTEN_ADDR=:30080`, `DB_PATH=/data/freebuff-reverse.db`, and `FREEBUFF_AUTO_LOGIN_PROFILE_ROOT=/data/freebuff-login-profiles`.
   - Require operators to override `ADMIN_PASSWORD`; do not normalize the insecure `admin` default as a production recommendation.

3. Document runtime configuration.
   - Add a deployment README under `docs/` or an equivalent project-level location.
   - Document build, start, stop, logs, upgrade, backup, and reset commands.
   - Document every Docker-relevant environment variable and expected mounted path.
   - Include a minimal smoke check after startup.

4. Handle FreeBuff GitHub auto-login explicitly.
   - The default Docker Compose image must support auto-login browser flows.
   - The container must include Python runtime, scripts, browser dependencies, Playwright/Camoufox setup, and a persistent browser profile directory.

5. Preserve local development behavior.
   - Existing `go test ./...`, `go vet ./...`, and frontend build commands keep working outside Docker.
   - Do not move `webui/` under `web/`.
   - Do not hand-edit generated `web/index.html`; rebuild through `webui`.

6. Add validation hooks.
   - Docker build must be runnable from a clean checkout.
   - Compose startup must reach an HTTP-ready state.
   - Smoke verification should use existing `scripts/verify_freebuff_service.py` where practical.

## Acceptance Criteria

- [x] A Dockerfile builds the frontend and gateway binary in reproducible stages.
- [x] A Docker Compose file runs the gateway on host port `30080`.
- [x] Runtime data persists through container recreation via a documented host mount.
- [x] The deployment path documents secure `ADMIN_PASSWORD` configuration and does not recommend the default `admin` password for production.
- [x] Docker docs list all relevant env variables and volume paths.
- [x] The default Docker Compose image includes FreeBuff GitHub auto-login browser dependencies intentionally.
- [x] The container can start with a fresh persistent data directory.
- [x] The service responds to an HTTP smoke check after Compose startup.
- [x] `SERVICE_BASE=http://127.0.0.1:30080 ADMIN_PASSWORD=<password> python3 scripts/verify_freebuff_service.py` works against the Compose service, or the docs clearly state why a reduced smoke check is used.
- [x] `go test ./...` passes.
- [x] `go vet ./...` passes.
- [x] `cd webui && npm run type-check` passes.
- [x] `cd webui && npm run lint` passes.
- [x] `cd webui && npm run build` passes and regenerates `web/index.html` if frontend source changed.
- [x] `docker build .` passes.
- [x] `docker compose up -d` passes.
- [x] `docker compose logs` shows the gateway listening on `:30080`.
- [x] `docker compose down` stops the service without deleting persisted data by default.

## Out Of Scope

- Kubernetes manifests, Helm charts, systemd units, or cloud-specific deployment pipelines.
- Multi-node SQLite sharing or external database migration.
- TLS certificate management or reverse proxy configuration beyond a short note that operators can place Nginx/Caddy/Cloudflare in front.
- Publishing images to a registry.
- CI/CD automation unless implementation discovers an existing CI system to extend.

## Product Decisions

- The default Docker Compose image must include FreeBuff GitHub auto-login browser dependencies: Python runtime, Playwright, Camoufox, browser/system packages, and the `freebuff_auto_login.py` sidecar script.
- Rationale: the admin UI exposes GitHub auto-login as a normal FreeBuffReverse workflow. A Docker deployment where that workflow is unavailable would be surprising and incomplete.
- Accepted trade-off: the image will be larger and builds will take longer. A later optimization can add a slim image target if operational needs require it.
