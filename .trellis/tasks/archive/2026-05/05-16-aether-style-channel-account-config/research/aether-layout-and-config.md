# Aether layout and config research

## Source Files Reviewed

- `/home/zj669/repo/Aether/frontend/src/views/admin/ProviderManagement.vue`
- `/home/zj669/repo/Aether/frontend/src/views/admin/PoolManagement.vue`
- `/home/zj669/repo/Aether/frontend/src/features/pool/components/PoolAdvancedDialog.vue`
- `/home/zj669/repo/Aether/frontend/src/features/pool/components/PoolSchedulingDialog.vue`
- `/home/zj669/repo/Aether/frontend/src/features/pool/components/PoolAccountBatchDialog.vue`
- `/home/zj669/repo/Aether/frontend/src/api/endpoints/providers.ts`
- `/home/zj669/repo/Aether/frontend/src/api/endpoints/pool.ts`

## Observations

- Aether splits "Provider management" and "Pool management":
  - Provider management is a unified provider/channel table with provider metadata, resource stats, health, status, and row actions.
  - Pool management is account-centric, but anchored by a selected provider. The top toolbar includes provider selector, account search/status filters, scheduling, advanced settings, account batch operations, provider status, and refresh.
- Aether avoids putting every setting directly in the main table. It uses compact row/table/cards for scanning, and opens dialogs for advanced configuration:
  - `PoolSchedulingDialog` for scheduling strategy.
  - `PoolAdvancedDialog` for cooldown, health, cost limits, batch concurrency, and provider-specific settings.
  - `PoolAccountBatchDialog` for filtered account selection and batch actions.
- Aether supports both provider-level config and key/account-level config:
  - Provider config travels through `updateProvider(..., { pool_advanced, ... })`.
  - Key/account detail includes `rpm_limit`, `concurrent_limit`, `allowed_models`, `rate_multipliers`, status snapshots, quota, scheduling status, proxy, and metadata.
- Aether's batch/account UI emphasizes:
  - Search and status filters.
  - Quick selectors.
  - Selection counts.
  - Sticky action panel.
  - Progress display for long operations.
- Aether has explicit concurrent limit semantics in account-key forms:
  - `null` means inherit/default.
  - `0` can represent unlimited in Aether's API key context.
  - Positive numbers are serialized as numbers, not strings.

## Fit for any-reverse

- `any-reverse` should not copy Aether's entire provider model. It has a simpler `ChannelAdapter` + accounts + sessions model.
- The reusable layout concept is:
  - Keep Channels as unified channel/provider summary.
  - Add a channel config edit action/dialog for channel defaults.
  - Keep Accounts as the account pool surface.
  - Add per-account override fields and batch actions there.
- For FreeBuff, `0 = unlimited` is not appropriate. Based on upstream testing, positive bounded integers are safer.
- Aether's "advanced settings" dialog pattern maps well to FreeBuff channel defaults:
  - Session concurrency.
  - Queue when full.
  - Optional future cooldown/session TTL knobs.

## Candidate UX Shape

- Channels page:
  - Add columns/summary values: effective concurrency, queue behavior.
  - Add "配置" action per channel.
  - Dialog sections:
    - Session policy: max concurrent per session, wait on full.
    - Notes: active sessions are not killed; their local concurrency limiter updates in place.
- Accounts page:
  - Add account row/card display for concurrency override: inherit or numeric.
  - Account edit dialog field: max concurrent per session override.
  - Batch action: set concurrency override or clear override.
- Sessions page:
  - Existing `in_flight/max_concurrency` is enough for verification.

## Backend Fit

- Existing `channels` table can store channel `config_json`.
- Existing `accounts.metadata_json` can store per-account config override to avoid schema churn for a single channel-specific setting.
- If more account-level scheduling fields are expected soon, a real column may be cleaner than metadata. For this task, metadata is the least invasive storage path and matches current code patterns for provider-specific fields.
