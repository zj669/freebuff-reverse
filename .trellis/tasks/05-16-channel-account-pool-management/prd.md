# Channel Account Pool Management

## Goal

Refactor channel/account admin management toward the Aether pool-management model:
channel management should show operational pool facts, not internal session-policy limits; account
creation should only add/import accounts; scheduling, quota, RPM, priority, and active state should
be managed after import through account-pool batch operations.

## User Value

- Operators can understand each channel by account count, active account count, active sessions,
  request count, and token usage.
- New account creation becomes a simple onboarding action instead of mixing import with scheduling
  and quota policy.
- Pool policy changes can be applied to many accounts in one operation instead of editing accounts
  one by one.

## Confirmed Facts

- Current channel page displays `max_per_account` and `max_concurrent_per_session`; the user rejects
  exposing these internal scheduling-policy values in channel management.
- Current account create dialog can show priority, RPM, active flag, quota fields, and metadata.
- Existing specs already say credential import create mode must not ask for account name, priority,
  RPM, active toggle, or quota.
- Aether's `PoolManagement.vue` separates add-account from pool operations and exposes provider
  selection, account search/status filters, stats, quota, scheduling status, and batch actions.
- Aether's `PoolAccountBatchDialog.vue` supports quick selection and batch actions such as refresh
  quota, enable/disable, delete, proxy changes, and export.

## Requirements

- Channel management page must remove visible account-limit and concurrent-limit columns.
- `GET /api/admin/channels` must expose channel operational stats:
  - total account count
  - active account count
  - active session count
  - total request count
  - total token usage
- Channel page must display those operational stats in a compact admin-table/card style.
- Account creation mode must only cover onboarding:
  - channel selection
  - auth method selection when applicable
  - credential import/manual credential or external login
  - no visible priority, RPM, quota, active toggle, or metadata fields in create mode
- Editing an existing single account may continue to expose detailed fields.
- Account page must support selecting accounts and applying batch updates:
  - enable / disable
  - priority
  - RPM limit
  - quota total + quota period
  - quota reset / clear quota policy when explicitly selected
- Batch updates must validate inputs server-side and return affected count.
- Do not keep old/new UI compatibility branches. The new account-pool management contract owns the
  operator workflow.

## Acceptance Criteria

- [ ] Channels page no longer contains "账号上限" or "并发上限".
- [ ] Channels page shows account count, active account count, active sessions, request count, and
      token usage per channel.
- [ ] New account create dialog does not show priority, RPM, quota, active toggle, or metadata.
- [ ] Existing account edit still allows detailed per-account editing.
- [ ] Account list supports row selection and a batch-management panel/dialog.
- [ ] Batch update endpoint updates selected accounts and returns `{ "affected": n }`.
- [ ] Tests cover channel stats, account create defaults, and batch update validation.
- [ ] `go test ./...`, `npm run type-check`, `npm run lint`, and `npm run build` pass.
- [ ] `web/index.html` is regenerated as the single embedded frontend artifact.

## Out Of Scope

- Full Aether scheduling preset system.
- Provider proxy assignment, OAuth refresh, quota refresh from third-party APIs, or credential export.
- New provider-specific quota snapshots beyond the existing generic quota fields.
