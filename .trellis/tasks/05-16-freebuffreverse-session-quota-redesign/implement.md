# Implementation Plan

## Phase 0: Review Gate

- Confirm the premium model set:
  - Option A: only `moonshotai/kimi-k2.6` and `deepseek/deepseek-v4-pro` are client-supported premium models.
  - Option B: include `z-ai/glm-5.1` as a legacy/deployment-hours premium model using the FreeBuff CLI fallback agent id `base2-free`.
- Current live-test result: `z-ai/glm-5.1` was not assigned by upstream under the tested conditions; upstream substituted `deepseek/deepseek-v4-flash`. Decide whether to retry during the GLM deployment-hours window or keep GLM parse-only until production evidence exists.
- Confirm upstream session reclaim policy:
  - Conservative default: never `DELETE` mismatched active upstream sessions automatically.
  - Aggressive/service-owned mode: allow `DELETE` when no local in-flight request exists.
- After confirmation, run `python3 ./.trellis/scripts/task.py start .trellis/tasks/05-16-freebuffreverse-session-quota-redesign` before code edits.

## Phase 1: FreeBuff Contract And Model Catalog

- Add typed upstream session/rate-limit structs and tests using minimized HAR-derived fixtures.
- Add model catalog with canonical ids, aliases, quota groups, and model-specific agent ids.
- Extend aliases for `deepseek/deepseek-v4-flash`; include or parse-only `z-ai/glm-5.1` based on Phase 0 decision.
- Change `createRun` to accept model and use catalog agent id.
- Add a guard that verifies the upstream session response `model` equals the requested canonical model; if upstream substitutes a model, return a retryable/clear error rather than sending chat with a mismatched model.
- Validation:
  - `go test ./internal/channels/freebuff`
  - Tests prove selected model uses the expected `x-freebuff-model` and `agentId`.

## Phase 2: Session Expiry And Reuse

- Make local FreeBuff sessions expire at or before upstream `expiresAt`.
- Add optional session-policy expiry interface or equivalent local-safe mechanism.
- Update `Heartbeat` to query upstream session state where useful.
- Ensure existing compatible sessions are reused and mismatched sessions are not accidentally used.
- Validation:
  - `go test ./internal/session ./internal/channels/freebuff`
  - Tests prove one-hour upstream expiry beats default TTL.

## Phase 3: Premium Shared Session Quota

- Add FreeBuff quota snapshot persistence.
- Parse `rateLimit` and `rateLimitsByModel` from both `GET` and `POST /freebuff/session`.
- Track premium shared group by upstream `resetAt` / `resetTimeZone`.
- Move premium quota charging from request completion to successful premium session creation/reconciliation.
- Preserve generic request-log quota behavior only where it still represents local request budgets.
- Validation:
  - `go test ./internal/accounts ./internal/quota ./internal/channels/freebuff`
  - Tests prove premium exhaustion blocks new premium sessions but not unlimited models.

## Phase 4: Account Selection And Reconciliation

- Introduce FreeBuff-aware account eligibility:
  - active account
  - no incompatible live local/upstream session, unless reclaim mode is enabled
  - premium shared quota available for premium models
  - cooldown/auth state healthy
- Add startup or first-use refresh that calls `/api/v1/me` and `/api/v1/freebuff/session` per account.
- Add manual/batch refresh APIs.
- Validation:
  - `go test ./internal/orchestration ./internal/api ./internal/accounts ./internal/session`
  - Tests cover multiple accounts, model-specific reuse, stale upstream state, quota exhaustion, and fallback to another account.

## Phase 5: Admin API

- Add `/api/admin/freebuff/models`.
- Add `/api/admin/freebuff/accounts`.
- Add account refresh and optional end-session endpoints.
- Ensure all responses redact credentials/tokens.
- Keep old generic endpoints working until frontend migration is complete.
- Validation:
  - Admin handler tests for response shape, redaction, refresh errors, and missing accounts.

## Phase 6: Frontend

- Add FreeBuff-specific API service and types.
- Replace channel-first admin workflow with FreeBuffReverse dashboard/accounts/sessions views.
- Show:
  - supported models and tier
  - per-account active model/session/expiry
  - premium limit/recent count/reset
  - stale snapshot warnings
  - refresh and optional end-session controls
- Remove or hide generic channel configuration UI that no longer maps to FreeBuffReverse.
- Validation:
  - `cd webui && npm run lint`
  - `cd webui && npm run build`
  - Verify generated `web/index.html` if the build updates the embedded artifact.

## Phase 7: End-To-End Verification

- Run full backend tests: `go test ./...`.
- Run frontend build/lint.
- Start local gateway and verify:
  - `/api/admin/freebuff/models`
  - `/api/admin/freebuff/accounts`
  - OpenAI-compatible request using unlimited model
  - OpenAI-compatible request using premium model with quota snapshot update
  - session reuse within one hour
  - session expiry/reap after upstream expiry
- Run `gitnexus_detect_changes(scope="all")` before commit to verify affected execution flows.

## Phase 8: Batch Account Onboarding Sidecar

- Add `scripts/freebuff_auto_login.py`.
- Add a small Python requirements file for Camoufox/Playwright dependencies.
- Keep GitHub password and TOTP secret in process memory only; never write them to SQLite, logs, JSON summaries, or task artifacts.
- Use the official FreeBuff CLI login endpoints already implemented by the Go adapter.
- Insert or update `accounts` rows for `channel_id = freebuff` and seed FreeBuff-specific state tables after import.
- Treat GitHub device verification/CAPTCHA/passkey as explicit user-action states rather than trying to bypass them.
- Validation:
  - `python3 -m py_compile scripts/freebuff_auto_login.py`
  - `python3 scripts/freebuff_auto_login.py --dry-run --json --text 'demo----password----JBSWY3DPEHPK3PXP'`
  - `go test ./...`

## Phase 9: Admin And Client Authentication

- Add `auth_keys` persistence storing only key hashes and redacted prefixes.
- Add admin password login with HttpOnly session cookie:
  - `POST /api/admin/login`
  - `POST /api/admin/logout`
  - `GET /api/admin/me`
- Protect `/api/admin/*` with the admin session except login/logout/me.
- Add admin key management:
  - `GET /api/admin/auth-keys`
  - `POST /api/admin/auth-keys`
  - `DELETE /api/admin/auth-keys/{id}`
- Protect client-facing proxy/model endpoints with `sk-...` keys accepted through `Authorization: Bearer` or `x-api-key`.
- Add Anthropic-compatible model listing:
  - `GET /v1/models`
  - `GET /v1/models/`
  - `GET /v1/models/{model_id}`
- Add frontend login and API key management pages.
- Validation:
  - `go test ./...`
  - `cd webui && npm run lint`
  - `cd webui && npm run build`
  - HTTP smoke for login, create/delete key, `/v1/models`, trailing-slash `/v1/models/`, and slash-containing model ids.

## Risk Files

- `internal/channels/freebuff/adapter.go`
- `internal/channels/freebuff/http.go`
- `internal/channels/freebuff/model.go`
- `internal/session/manager.go`
- `internal/session/session.go`
- `internal/accounts/pool.go`
- `internal/storage/schema.sql`
- `internal/api/admin_handler.go`
- `internal/api/router.go`
- `webui/src/services/api/*`
- `webui/src/types/*`
- `webui/src/pages/*`
- `web/index.html`

Before editing functions/classes in these files, run GitNexus impact analysis for the target symbol and report any HIGH/CRITICAL risk.

## Rollback Points

- After Phase 1: model catalog and adapter-only changes can be reverted without database impact.
- After Phase 3: additive DB tables can remain unused if quota parsing needs revision.
- After Phase 5: FreeBuff-specific endpoints can coexist with old generic endpoints.
- After Phase 6: frontend can temporarily keep old pages behind routes until backend behavior is validated.

## Execution Progress 2026-05-16

- Completed Phase 1/2 backend runtime core:
  - FreeBuff model catalog, aliases, quota groups, and model-specific `agentId`.
  - One-hour upstream expiry drives local session expiry through optional provider expiry policy.
  - FreeBuff default per-session concurrency is 2.
  - Finalizer extracts `run_id` from outbound request body so concurrent calls in one session do not race on shared runtime state.
  - `free_mode_rate_limited` is classified as rate limited.
- Completed initial Phase 3 persistence:
  - Added `freebuff_account_state`, `freebuff_quota_snapshots`, and `freebuff_upstream_sessions`.
  - Added `freebuffstate.Repo` and `session.StateRecorder` integration for session creation snapshots.
  - Persisted `rateLimit` / `rateLimitsByModel` without overloading generic `accounts.quota_*`.
- Completed Phase 3/4 scheduling protection:
  - Added `channels.ErrAccountUnavailable` so providers can reject only the selected account while allowing the manager to try another account.
  - Added account-pool exclusion retry in `session.Manager.createAndRegister`.
  - FreeBuff now skips accounts with incompatible active upstream sessions, model substitution/model-locked responses, or exhausted premium shared start quota.
  - Existing compatible premium sessions are still reused even when the shared start quota is exhausted.
  - Unlimited models are not blocked by exhausted premium snapshots.
- Completed Phase 5 admin API:
  - `GET /api/admin/freebuff/models`.
  - `GET /api/admin/freebuff/accounts`.
  - `POST /api/admin/freebuff/accounts/{id}/refresh`.
  - `POST /api/admin/freebuff/accounts/refresh`.
  - Responses redact credentials and raw upstream JSON.
- Completed first Phase 6 frontend slice:
  - Added FreeBuff-specific API service, Zustand store, types, and `/freebuff` page.
  - Default route now opens FreeBuffReverse dashboard.
  - Embedded `web/index.html` regenerated by Vite single-file build.
- Completed Phase 8 account onboarding sidecar:
  - Added a Camoufox-first Python importer for `github_user----github_password----totp_secret` triples.
  - Importer drives the normal FreeBuff GitHub OAuth login, polls the CLI status endpoint, and writes only the FreeBuff token plus non-secret metadata into SQLite.
  - Importer can run headless for server use, supports persistent browser profiles, optional proxy, stdin/file/batch input, and direct FreeBuff state refresh after import.
  - Live-tested 4 supplied GitHub accounts through headless Camoufox and imported all 4 into `./any-reverse.db`.
  - Live OAuth variation found: some fresh GitHub accounts show a one-time "Verify your two-factor authentication settings" prompt on the OAuth authorize URL. The importer now clicks `skip 2FA verification` before continuing to the normal `Authorize CodebuffAI` page.
  - Live initial refresh finding: newly imported accounts returned `accessTier: "full"` and `status: "none"` without `rateLimitsByModel`; quota snapshots appeared after an actual FreeBuff session was started through the gateway.
  - Live gateway smoke: `POST /channels/freebuff/v1/chat/completions` with `deepseek/deepseek-v4-flash` returned HTTP 200 using an imported account. The test upstream session was cleaned up with `DELETE /api/v1/freebuff/session`.
- Completed Phase 9 admin/client authentication:
  - Added an admin password login page backed by HttpOnly session cookies.
  - Added SQLite-backed `sk-...` auth keys with hash-only persistence and one-time full-secret display.
  - Protected admin routes, channel proxy routes, root `/v1/chat/completions`, root `/v1/messages`, and model-list routes.
  - Added Anthropic-compatible `GET /v1/models`, `GET /v1/models/`, and `GET /v1/models/{model_id}`. Enabled client model count is 4; disabled GLM remains visible only in admin catalog.
  - Added `/api-keys` frontend page and regenerated the embedded `web/index.html`.
  - Verified with backend tests, frontend lint/build, browser render check, and live HTTP smoke against `127.0.0.1:18080`.
- Completed Anthropic thinking stream compatibility fix:
  - Preserved `http.Flusher` through the gateway request logger so streaming handlers no longer fail with `streaming not supported`.
  - Mapped upstream OpenAI/DeepSeek `reasoning_content` deltas to Anthropic `thinking_delta` blocks, including dynamic content-block indexes and a compatibility `signature_delta`.
  - Mapped client-supplied prior assistant `thinking` blocks back to upstream `reasoning_content` so multi-turn thinking requests do not fail with upstream `invalid_request_error`.
  - Captured non-2xx stream error-body previews in request logs so future `fatal` stream failures include the upstream reason.
  - Verified with `go test ./...` and live two-turn `/v1/messages` smoke against `127.0.0.1:18080`.
- Deferred:
  - Automatic startup refresh for all accounts.
  - Optional upstream `DELETE /api/v1/freebuff/session` reclaim endpoint.
