# Remove Camoufox Browser Login Implementation Plan

## Pre-Implementation Gates

- API compatibility decision is confirmed: delete old `github-auto-login` routes and `github_auto` method outright.
- Before editing each backend symbol, run GitNexus impact analysis as required by project rules.
- Load relevant spec docs before code edits:
  - `.trellis/spec/backend/deployment-guidelines.md`
  - `.trellis/spec/backend/freebuffreverse-contracts.md`
  - `.trellis/spec/backend/error-handling.md`
  - `.trellis/spec/backend/logging-guidelines.md`
  - `.trellis/spec/frontend/state-and-api.md`
  - `.trellis/spec/frontend/freebuffreverse-operations-console.md`
  - `.trellis/spec/frontend/tech-stack.md`

## Implementation Checklist

1. Backend route and handler surface
   - Remove `FreeBuffGitHubAutoLogin` and `GetFreeBuffGitHubAutoLogin`.
   - Remove `github-auto-login` route registration from `internal/api/router.go`.
   - Remove sidecar execution path: `runFreeBuffGitHubAutoLogin`, browser normalization, `exec` imports, sidecar-only constants and config.
   - Keep protocol login job execution, status polling, account upsert, refresh, proxy binding, and redaction.
   - Make protocol login the only automated credential method.

2. Gateway config
   - Remove `FreeBuffAutoLoginPython`, `FreeBuffAutoLoginScript`, and `FreeBuffAutoLoginProfileRoot` config fields if no longer used.
   - Remove `WithFreeBuffAutoLoginConfig(...)` wiring unless retained only for tests.

3. Channel auth methods
   - Remove `github_auto` from `AccountAuthMethods()`.
   - Remove `AccountCredentialInputModeGitHubAuto` if no references remain.
   - Update adapter tests to expect the new method list.

4. Frontend
   - Remove `githubAutoLogin` and `githubAutoLoginStatus` service/store calls if the API route is removed.
   - Remove `github_auto` from TS literal types and UI labels.
   - Ensure `github_protocol` submission does not require `proxy_id`.
   - Send optional `proxy_id` only when selected.
   - Rebuild `web/index.html`.

5. Docker and deployment
   - Change runtime base away from `python:3.12-slim-bookworm`.
   - Remove `scripts/freebuff_auto_login_requirements.txt` copy/install.
   - Remove Playwright and Camoufox install/fetch commands.
   - Stop copying `scripts/freebuff_auto_login.py` into the image.
   - Remove browser env vars from Dockerfile and Compose.
   - Update healthcheck if it relies on Python.
   - Update `docker-entrypoint.sh` to prepare only `/data`.

6. Documentation
   - Update README requirements, persistent data list, project layout, security notes, and troubleshooting where browser sidecar is mentioned.
   - Update `docs/deployment/docker.md`.
   - Update `.trellis/spec/backend/deployment-guidelines.md` if the deployment contract changes from browser sidecar support to protocol-only login.

7. Tests
   - Remove or rewrite sidecar-specific tests:
     - sidecar stdin execution
     - missing proxy requirement for `github_auto`
     - browser selection validation
   - Keep and strengthen protocol login tests:
     - succeeds without proxy
     - optional proxy is passed
     - failure status is sanitized
     - no credential/token leakage
   - Update frontend type-check/build.

## Validation Commands

```bash
go test ./...
cd webui && npm run type-check
cd webui && npm run build
git diff --check
docker compose config
docker build -t freebuff-reverse:protocol-only .
```

If Docker is unavailable or build time is prohibitive in this environment, record the exact failure and still verify that the final `Dockerfile` no longer references browser automation dependencies.

## Risky Files

- `internal/api/freebuff_auto_login_handler.go`
- `internal/api/router.go`
- `cmd/gateway/main.go`
- `internal/channels/freebuff/account_login.go`
- `webui/src/features/accounts/AccountFormDialog.tsx`
- `webui/src/services/api/freebuff.ts`
- `webui/src/stores/useAccountsStore.ts`
- `Dockerfile`
- `docker-compose.yml`
- `docker-entrypoint.sh`
- `README.md`
- `docs/deployment/docker.md`
- `.trellis/spec/backend/deployment-guidelines.md`

## Rollback Points

- After backend route/handler cleanup passes `go test ./internal/api ./internal/channels/freebuff`.
- After frontend cleanup passes `npm run type-check`.
- After Docker cleanup passes `docker compose config` and, ideally, `docker build`.
