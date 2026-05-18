# Remove Camoufox Browser Login Design

## Architecture Boundary

The target state is protocol-only automated FreeBuff GitHub credential login:

- Browser sidecar code is removed from the default product path.
- Go protocol login remains in `internal/channels/freebuff/github_protocol_login.go`.
- Admin API and UI expose protocol login as the single GitHub credential import flow.
- Direct FreeBuff credential import remains unchanged.
- Manual external-link GitHub auth remains unchanged unless it is found to share browser sidecar runtime.

## Current Dependency Chain To Remove

Docker/runtime:

- `Dockerfile` runtime stage is based on `python:3.12-slim-bookworm`.
- It installs Python browser automation dependencies from `scripts/freebuff_auto_login_requirements.txt`.
- It runs Playwright browser install and Camoufox fetch.
- It copies `scripts/freebuff_auto_login.py`.
- It exports sidecar/browser environment variables.

Entrypoint/deployment:

- `docker-entrypoint.sh` prepares `/data/freebuff-login-profiles`, `PLAYWRIGHT_BROWSERS_PATH`, and `XDG_CACHE_HOME`.
- `docker-compose.yml` passes `FREEBUFF_AUTO_LOGIN_*` env values.
- README and deployment docs describe browser profiles and Python/browser runtime requirements.

Backend:

- `cmd/gateway/main.go` loads `FREEBUFF_AUTO_LOGIN_*` config and passes sidecar configuration into `api.NewAdminHandler`.
- `internal/api/freebuff_auto_login_handler.go` contains:
  - sidecar request normalization and browser selection;
  - `exec.CommandContext` sidecar execution;
  - route handlers for `github_auto`;
  - shared job bookkeeping used by both sidecar and protocol login.
- `internal/api/router.go` exposes sidecar routes.
- Tests assert sidecar stdin execution and missing-proxy behavior.

Frontend:

- `internal/channels/freebuff/account_login.go` returns both `github_auto` and `github_protocol`.
- UI service/store/types include both API paths.
- `AccountFormDialog` handles both modes and currently requires proxy selection even for protocol login.

## Target Contracts

### Backend API

Keep:

- `POST /api/admin/freebuff/accounts/github-protocol-login`
- `GET /api/admin/freebuff/accounts/github-protocol-login/{jobID}`

Remove:

- `POST /api/admin/freebuff/accounts/github-auto-login`
- `GET /api/admin/freebuff/accounts/github-auto-login/{jobID}`

Decision:

- Remove the old `github_auto` endpoints outright. Do not keep compatibility aliases. This matches "only keep protocol login" and prevents old clients from accidentally depending on removed browser-login semantics.

### Channel Auth Methods

`AccountAuthMethods()` should expose:

- `credential`
- manual external-link `github`
- `github_protocol`

It should not expose `github_auto`.

`AccountCredentialInputModeGitHubAuto` should be removed once no code references remain.

### Job Model

The existing job structs can be renamed from "AutoLogin" to a neutral "CredentialLogin" naming if the diff remains manageable. The requirement is behavior, not perfect naming. To reduce risk:

- First remove the sidecar execution path.
- Keep shared job response structs if renaming would create unnecessary churn.
- Ensure public JSON shape remains stable for protocol login.

### Docker Runtime

Use a minimal Alpine runtime without Python browser automation:

- Keep `su-exec`, `ca-certificates`, and `tzdata` as needed by entrypoint privilege drop, TLS, and timezone behavior. Use BusyBox `wget` from Alpine for health checks.
- Do not install Python, pip, Playwright, Camoufox, Chromium, or sidecar requirements.
- Do not copy sidecar scripts into the image.
- Keep `/data` as the only persistent runtime directory contract.

Possible runtime base choices:

- `alpine:3.22`: small enough to reduce registry upload size while preserving shell entrypoint, `su-exec`, CA certificates, BusyBox `wget`, and timezone support.
- Distroless / scratch: smaller, but more operational change because the current entrypoint uses shell, privilege drop, and compose healthcheck shell commands.

Recommended: `alpine:3.22` for this task. It removes the browser payload and avoids pushing a larger Debian runtime layer while preserving current startup behavior.

### Frontend

Protocol login should be the only GitHub credential login option:

- Remove `github_auto` API service/store methods and type literal.
- Keep protocol service/store methods.
- Do not require `proxy_id` for protocol login.
- Send `proxy_id` only when selected.
- Update zh-CN text to remove the browser-style `GitHub 自动登录` label and notifications if unused.
- Rebuild `web/index.html` from `webui`.

## Compatibility And Migration

Existing data:

- Accounts imported by the old sidecar may have metadata `auth_method=github_auto`.
- Runtime account use depends on stored FreeBuff credential tokens, not on the old login method.
- Existing accounts should continue to work without migration.

API compatibility:

- Removing `github_auto` is an intentional breaking API change for clients directly calling the sidecar route.
- The admin UI will use protocol login only.
- No compatibility alias will be shipped.

Docker data:

- Existing host directories such as `./data/freebuff-login-profiles` can remain on disk; the new container should no longer create or use them.
- Documentation should say browser profile data is no longer required after this change.

## Risks

- Removing sidecar code from `internal/api/freebuff_auto_login_handler.go` may touch a large test surface.
- Protocol login path currently reuses response names with "AutoLogin"; avoid excessive renames unless tests make it safe.
- Docker build may still be large from Go/Node build stages, but final runtime image should lose the browser payload.
- Local compose healthcheck previously used Python in the container. The protocol-only runtime uses Alpine BusyBox `wget` instead of adding `curl`.

## Rollback

- Revert the task commit to restore sidecar route, Docker Python runtime, and browser dependencies.
- No database migration is planned, so rollback should not require DB repair.
