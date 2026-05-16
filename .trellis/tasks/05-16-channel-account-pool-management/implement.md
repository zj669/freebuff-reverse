# Implementation Plan

## Phase 0 - Planning

- [x] Create Trellis task.
- [x] Inspect current channel and account UI/backend.
- [x] Inspect Aether pool-management reference.
- [x] Write PRD, design, and implementation plan.

## Phase 1 - Backend Contracts

- [x] Refresh GitNexus index if needed.
- [x] Run impact analysis before editing:
  - `AdminHandler.ListChannels`
  - `AdminHandler.CreateAccount`
  - `AdminHandler.UpdateAccount`
  - `accounts.Repo.Update`
  - `logs.Repo` usage aggregation symbols if changed.
- [x] Add channel usage/account aggregation helpers.
- [x] Change `channelView` to operational fields.
- [x] Add `POST /api/admin/accounts/batch`.
- [x] Add backend tests for channel stats and batch update validation.

## Phase 2 - Frontend Account Pool UI

- [x] Update `Channel` type and `ChannelsPage` columns.
- [x] Update account create dialog so create mode only onboards accounts.
- [x] Add account batch selection/actions on `AccountsPage`.
- [x] Add account service/store batch update method.
- [x] Update i18n and styles.

## Phase 3 - Verification

- [x] `go test ./...`
- [x] `cd webui && npm run type-check`
- [x] `cd webui && npm run lint`
- [x] `cd webui && npm run build`
- [x] Confirm generated `web/` remains single-file.
- [x] Browser screenshot checks for `/channels` and `/accounts`.
- [x] `gitnexus detect_changes`.
- [x] Update code-spec if new API contracts should persist.
- [x] Commit, archive task, record journal.
