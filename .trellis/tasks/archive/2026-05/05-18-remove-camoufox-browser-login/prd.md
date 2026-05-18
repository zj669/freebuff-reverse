# Remove Camoufox browser login

## Goal

Remove the browser-simulated GitHub login path from the product and Docker image, so the default deployable artifact no longer carries Camoufox, Playwright, browser binaries, Python browser automation dependencies, or persistent browser profiles. FreeBuff GitHub credential import should use the existing protocol login implementation as the only maintained automated login path.

User value:

- Docker builds and pushes should no longer be blocked by the large Camoufox / Playwright runtime payload.
- Operators should have one clear FreeBuff GitHub credential login path: protocol login.
- Existing account-pool behavior, token storage, proxy binding, refresh behavior, and log redaction should remain intact.

## Confirmed Facts

- `Dockerfile` currently uses `python:3.12-slim-bookworm` as the runtime base, installs `scripts/freebuff_auto_login_requirements.txt`, runs `python -m playwright install --with-deps chromium`, and runs `python -m camoufox fetch`.
- `scripts/freebuff_auto_login_requirements.txt` currently pulls `playwright`, `camoufox[geoip]`, and `pproxy`.
- `Dockerfile` copies `scripts/freebuff_auto_login.py` into `/app/scripts/freebuff_auto_login.py` and exports `FREEBUFF_AUTO_LOGIN_*`, `PLAYWRIGHT_BROWSERS_PATH`, and `XDG_CACHE_HOME`.
- `docker-entrypoint.sh` creates `/data/freebuff-login-profiles`, `PLAYWRIGHT_BROWSERS_PATH`, and `XDG_CACHE_HOME`.
- `cmd/gateway/main.go` wires `WithFreeBuffAutoLoginConfig(...)` for the sidecar path.
- `internal/api/freebuff_auto_login_handler.go` still contains both paths:
  - `github_auto`: invokes the Python sidecar through `exec.CommandContext`.
  - `github_protocol`: invokes the Go protocol login implementation through the FreeBuff adapter.
- `internal/api/router.go` exposes both `/api/admin/freebuff/accounts/github-auto-login` and `/api/admin/freebuff/accounts/github-protocol-login`.
- `internal/channels/freebuff/account_login.go` exposes both `github_auto` and `github_protocol` account auth methods.
- The React UI can choose both `github_auto` and `github_protocol`, but currently validates proxy selection before submitting either path.
- README and deployment docs still describe browser profiles, Python/browser runtime requirements, and the browser sidecar.
- Existing protocol login has already been live-verified around 11.5 seconds per account with `skip_refresh=true`.
- Product decision: remove the old `/api/admin/freebuff/accounts/github-auto-login` routes and `github_auto` auth method outright. Do not keep a compatibility alias.

## Requirements

- Docker runtime must not install or fetch Camoufox, Playwright, Chromium browser binaries, or the sidecar requirements file.
- Runtime image should be simplified to the Go gateway runtime plus only OS packages required by the gateway and entrypoint.
- Protocol login must remain available from the admin API and UI.
- Browser-simulated `github_auto` must be removed from operator-facing flows.
- The old `github-auto-login` admin API routes must be removed outright, not retained as aliases to protocol login.
- The old `github_auto` account auth method and credential input mode must be removed from channel metadata and UI types.
- Frontend account import should present protocol login as the GitHub credential login path.
- Protocol login should not require a proxy in the frontend; proxy remains optional and should still be passed when selected.
- System logs should continue to expose long-running login job progress without leaking credentials, tokens, TOTP seeds, OAuth codes, cookies, or proxy passwords.
- Existing direct FreeBuff credential import must remain supported.
- Existing manual GitHub external-link auth flow is not part of this task unless it depends on the browser sidecar.
- Deployment docs must no longer tell operators to preserve browser profiles or install Python/browser dependencies for the default Docker image.
- Tests must cover the removal or absence of the browser-sidecar path and the continued behavior of protocol login.
- The task must not reintroduce fallback to browser login.

## Acceptance Criteria

- [ ] `Dockerfile` no longer references `python`, `pip`, `playwright`, `camoufox`, `FREEBUFF_AUTO_LOGIN_SCRIPT`, `FREEBUFF_AUTO_LOGIN_PROFILE_ROOT`, `PLAYWRIGHT_BROWSERS_PATH`, `XDG_CACHE_HOME`, or `scripts/freebuff_auto_login_requirements.txt`.
- [ ] Docker runtime no longer copies `scripts/freebuff_auto_login.py` or installs `scripts/freebuff_auto_login_requirements.txt`.
- [ ] `docker-entrypoint.sh` no longer prepares browser profile or browser cache directories.
- [ ] `docker-compose.yml`, `.env.example`, README, and deployment docs no longer document browser sidecar runtime configuration or browser profile persistence.
- [ ] Admin API continues to support `POST /api/admin/freebuff/accounts/github-protocol-login` and `GET /api/admin/freebuff/accounts/github-protocol-login/{jobID}`.
- [ ] Admin API no longer registers `POST /api/admin/freebuff/accounts/github-auto-login` or `GET /api/admin/freebuff/accounts/github-auto-login/{jobID}`.
- [ ] Admin UI uses protocol login for GitHub credential import and no longer exposes `GitHub Auto` / `github_auto` as a selectable method.
- [ ] Channel auth method metadata no longer returns `github_auto`.
- [ ] Protocol login submission succeeds without selecting a proxy.
- [ ] Optional proxy selection for protocol login still works when a proxy is selected.
- [ ] Tests for removed `github_auto` behavior are deleted or rewritten to assert the new protocol-only contract.
- [ ] `go test ./...` passes.
- [ ] `cd webui && npm run type-check` passes.
- [ ] `cd webui && npm run build` passes and updates `web/index.html`.
- [ ] `git diff --check` passes.
- [ ] Docker build validation is attempted; if unavailable due local environment limitations, the exact blocker is recorded.

## Out Of Scope

- Reworking the protocol login fingerprint model beyond what is necessary to keep it as the only automated login path.
- Adding warmup behavior.
- Adding a browser fallback.
- Changing FreeBuff session scheduling, account quotas, or concurrency settings.
- Removing the manual external-link GitHub auth flow unless code inspection proves it is tied to the browser sidecar.

## Open Questions

- None.
