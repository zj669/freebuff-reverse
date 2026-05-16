# FreeBuff proxy pool account binding implementation plan

## Pre-Implementation Gates

1. Confirm the one remaining product decision:
   - Confirmed: MVP proxy allocation policy is "one selected proxy applies to every account in the current import batch; individual bindings can be edited afterward."
2. Load required specs before code:
   - `.trellis/spec/guides/cross-layer-thinking-guide.md`
   - `.trellis/spec/guides/code-reuse-thinking-guide.md`
   - `.trellis/spec/backend/database-guidelines.md`
   - `.trellis/spec/backend/freebuffreverse-contracts.md`
   - `.trellis/spec/backend/provider-integration-boundaries.md`
   - `.trellis/spec/backend/aether-style-runtime-architecture.md`
   - `.trellis/spec/frontend/state-and-api.md`
   - `.trellis/spec/frontend/freebuffreverse-operations-console.md`
   - `.trellis/spec/frontend/component-conventions.md`
3. Run GitNexus impact before editing each target symbol:
   - `storage.Open` / additive migration helpers if touched
   - `accounts.Record` / `accountViewForRecord`
   - `AdminHandler.CreateAccount`
   - `AdminHandler.UpdateAccount`
   - `AdminHandler.FreeBuffGitHubAutoLogin`
   - FreeBuff adapter session/refresh/outbound/finalize profile helpers
   - `AccountFormDialog`
   - Settings page / Account Pools page

## Ordered Implementation Checklist

### Backend: proxy pool storage and domain

- [ ] Add `internal/proxypool` package with `Record`, repo CRUD, parser, URL normalization, and redaction helpers.
- [ ] Add `proxy_entries` table to `internal/storage/schema.sql`.
- [ ] Add additive migration and indexes in `internal/storage/sqlite.go`.
- [ ] Add backend tests for schema migration, proxy URL normalization, redaction, CRUD, and import parsing.

### Backend: admin API

- [ ] Wire `proxypool.Repo` in `cmd/gateway/main.go`.
- [ ] Add `api.WithProxyPoolRepo(...)` option to `AdminHandler`.
- [ ] Add route handlers:
  - `GET /api/admin/freebuff/proxies`
  - `POST /api/admin/freebuff/proxies`
  - `POST /api/admin/freebuff/proxies/import`
  - `PUT /api/admin/freebuff/proxies/{id}`
  - `DELETE /api/admin/freebuff/proxies/{id}`
- [ ] Add request validation and redacted response types.
- [ ] Add handler tests for auth, validation, redaction, duplicate handling, update, delete/disable semantics, and import failure reporting.

### Backend: account binding

- [ ] Extend account create/update request structs with `proxy_id` and `clear_proxy`.
- [ ] Add helper functions to validate proxy IDs and update account metadata.
- [ ] Extend account/freebuff account views with `proxy_binding` summary.
- [ ] Ensure raw metadata remains available only where already expected, but UI can use typed `proxy_binding`.
- [ ] Add tests for create/update binding, clearing, missing/disabled proxy behavior, and response redaction.

### Backend: GitHub auto-login binding

- [ ] Extend `freeBuffGitHubAutoLoginReq` with `proxy_id`.
- [ ] Resolve `proxy_id` to proxy URL server-side and pass `--proxy` plus `--proxy-id` to `scripts/freebuff_auto_login.py`.
- [ ] Extend sidecar script to persist `proxy_id` into account metadata on insert/update when supplied.
- [ ] Add handler/script tests that a selected proxy is passed to sidecar and imported account views return the binding.

### Backend: upstream proxy application

- [ ] Add a FreeBuff account proxy resolver boundary that turns `metadata.proxy_id` into `channels.TransportProfile.ProxyURL`.
- [ ] Merge the account proxy transport profile into all FreeBuff control-plane and data-plane requests:
  - account refresh
  - fetch active session
  - fetch me
  - ads before/with message
  - join/release session
  - healthz
  - create run / child run / run steps
  - chat and streaming outbound requests
  - finalize queue jobs
- [ ] Store the resolved proxy profile in runtime so a session keeps using the binding it was created with.
- [ ] Add adapter/session/orchestration tests proving bound proxy reaches outbound requests for session creation, refresh, chat, streaming, and finalization.

### Frontend: types, API, store

- [ ] Add proxy pool and binding types in `webui/src/types`.
- [ ] Add FreeBuff proxy API service methods.
- [ ] Add Zustand store or extend `useFreeBuffStore` for proxy pool list/import/update/delete.
- [ ] Keep pages talking to store/service layers, not `apiClient` directly.

### Frontend: Settings proxy pool UI

- [ ] Add Settings panel for proxy pool management:
  - paste/upload proxy text
  - create/edit name/url/notes/enabled
  - delete/disable
  - validation result list
- [ ] Add i18n strings under `zh-CN`.
- [ ] Keep UI dense and operational; do not add a new primary navigation item.

### Frontend: Account import/edit binding UI

- [ ] Load proxy pool before opening/importing account dialog.
- [ ] Add proxy selector for manual credential import.
- [ ] Add proxy selector for GitHub auto-login import.
- [ ] Add proxy selector to account edit flow, with clear binding option.
- [ ] Include selected proxy ID in `accountsApi.create`, `accountsApi.update`, and `freebuffApi.githubAutoLogin`.
- [ ] Show account proxy binding summary in Account Pools rows/details.

### Verification and smoke tests

- [ ] Update or extend `scripts/verify_freebuff_service.py` to cover proxy pool CRUD, account binding, scheduler/account visibility, and direct/no-proxy fallback.
- [ ] If real proxy connectivity is not available in smoke tests, use a syntactically valid local/non-routable proxy only for persistence and UI verification; rely on unit tests for transport profile application.
- [ ] Run browser verification against Settings and Account Pools with Chrome DevTools/CDP and save screenshot under `/tmp`.

## Validation Commands

Run before commit:

```bash
go test ./...
go vet ./...
cd webui && npm run type-check
cd webui && npm run lint
cd webui && npm run build
git diff --check
git diff --cached --check
```

Runtime validation:

```bash
rm -f /tmp/any-reverse-proxy-pool.db
LISTEN_ADDR=127.0.0.1:30081 DB_PATH=/tmp/any-reverse-proxy-pool.db ADMIN_PASSWORD=admin go run ./cmd/gateway
SERVICE_BASE=http://127.0.0.1:30081 ADMIN_PASSWORD=admin python3 scripts/verify_freebuff_service.py
```

GitNexus:

```bash
gitnexus detect_changes --scope all
node /home/zj669/.npm/_npx/5e786f48223a616c/node_modules/.bin/gitnexus analyze
```

## Risk Points / Rollback

- Proxy URL redaction is security-sensitive. If unsure, return less detail to the UI and keep full URL server-side.
- Applying a disabled/deleted proxy to upstream traffic would be worse than direct fallback. Prefer explicit direct fallback only when account has no binding; missing/disabled binding should surface in UI and tests.
- Active sessions may hold runtime state with the old proxy. If changing binding cannot safely mutate existing runtime, document "takes effect on next session" in UI.
- GitHub auto-login writes directly to SQLite, so schema/metadata conventions must stay synchronized between Go and Python.
- Do not hand-edit `web/index.html`; rebuild from `webui`.
