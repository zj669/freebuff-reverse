# Implementation Plan

## Preparation

- [ ] Load `trellis-before-dev` before editing code.
- [ ] Run GitNexus impact on each symbol before modifying it:
  - `ListChannels`
  - `UpdateAccount`
  - `BatchUpdateAccounts`
  - `Acquire`
  - `createAndRegister`
  - `takeSlot`
  - `tryAcquire`
  - `acquireCtx`
  - `releaseSem`
  - `snapshot`
  - `MaxConcurrentPerSession`
  - affected frontend page/store symbols when possible
- [ ] Read backend specs:
  - `.trellis/spec/backend/database-guidelines.md`
  - `.trellis/spec/backend/error-handling.md`
  - `.trellis/spec/backend/quality-guidelines.md`
  - `.trellis/spec/backend/aether-style-runtime-architecture.md`
- [ ] Read frontend specs:
  - `.trellis/spec/frontend/directory-structure.md`
  - `.trellis/spec/frontend/state-and-api.md`
  - `.trellis/spec/frontend/component-conventions.md`
  - `.trellis/spec/frontend/styling-and-theming.md`
  - `.trellis/spec/frontend/quality-guidelines.md`

## Backend

- [ ] Add a small channel config repository or functions over the existing `channels` table.
- [ ] Ensure built-in channel rows can be created or upserted without breaking registry-driven channels.
- [ ] Extend admin channel view with config/effective session policy fields.
- [ ] Add route and handler for `PUT /api/admin/channels/{id}/config`.
- [ ] Add config validation helpers for session concurrency.
- [ ] Add account metadata helper for per-account session concurrency override.
- [ ] Extend account update request and batch patch to set/clear override.
- [ ] Replace the fixed buffered-channel session semaphore with a dynamic limiter that can resize active sessions.
- [ ] Add session limiter tests for:
  - raising concurrency on an active session
  - lowering concurrency without canceling in-flight leases
  - lowering below current in-flight and rejecting/waiting for new leases
- [ ] Change session creation and acquisition flow so effective concurrency is computed after account selection and can refresh existing sessions:
  - account override
  - channel config
  - adapter fallback
- [ ] Add a session manager refresh method for channel/account config changes.
- [ ] Call the refresh method after successful channel config updates, account updates, and batch account updates.
- [ ] Resolve `wait_on_full` at acquisition time so future requests honor channel-level config without a process restart.
- [ ] Add tests for channel config API and effective concurrency.
- [ ] Add tests for account override update/batch behavior.

## Frontend

- [ ] Extend `Channel` and `Account` types.
- [ ] Add channel config API service and store method.
- [ ] Add `ChannelConfigDialog` or equivalent under `webui/src/features/channels/`.
- [ ] Update `ChannelsPage` to show Aether-style config status and per-row config action.
- [ ] Update `AccountFormDialog` and `useAccountForm` with inherit/custom concurrency override.
- [ ] Update `AccountsPage` table/cards and batch controls for concurrency override.
- [ ] Add i18n strings in `zh-CN.json`.
- [ ] Build the frontend to regenerate `web/index.html`.

## Validation Commands

- [ ] `go test ./...`
- [ ] `cd webui && npm run lint`
- [ ] `cd webui && npm run build`
- [ ] Start gateway with preview DB and verify:
  - `GET /api/admin/channels` shows FreeBuff concurrency config.
  - UI can save channel concurrency `2`.
  - UI can set account override or inherit.
  - New session shows `max_concurrency=2` in `/api/admin/sessions`.
  - Updating channel/account concurrency changes existing session `max_concurrency` in `/api/admin/sessions` without deleting the session.

## Rollback Points

- If dynamic limiter changes become too risky, stop and ask before falling back to "new sessions only"; real-time behavior is now part of the accepted target.
- If account metadata override is brittle, switch to an additive `accounts.session_config_json` column before implementation proceeds further.
