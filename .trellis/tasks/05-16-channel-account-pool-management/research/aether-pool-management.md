# Aether Pool Management Reference

Source inspected: `/home/zj669/repo/Aether`.

## Relevant Files

- `frontend/src/views/admin/PoolManagement.vue`
- `frontend/src/features/pool/components/PoolAccountBatchDialog.vue`
- `frontend/src/api/endpoints/pool.ts`

## Observed UX Pattern

- Pool management is a standalone admin workflow, not a simple provider/channel metadata table.
- Header combines:
  - provider selection with account count
  - search
  - scheduling button
  - add-account button
  - batch-account button
  - refresh button
- Add account is an import/onboarding action. Policy-like details are managed later in the pool.
- The account table focuses on operational facts:
  - name
  - quota/status
  - stats
  - import time
  - last used
  - scheduling/status
  - row actions
- Batch dialog supports:
  - filtering/searching accounts
  - selecting current page or all filtered results
  - actions such as refresh quota, enable/disable, proxy changes, export, delete
  - progress and result feedback

## Applicable To `any-reverse`

- Keep account creation simple: channel + auth method + credential/external login only.
- Move priority/RPM/quota/active state to account-pool management controls after import.
- Replace channel internal policy columns with operational stats:
  - account count
  - active account count
  - active sessions
  - requests
  - tokens
- Implement a smaller batch update scope first:
  - enable/disable
  - priority
  - RPM
  - quota total/period
  - reset quota usage

## Not Applicable Yet

- Provider proxy selection.
- OAuth refresh/export.
- Provider quota refresh against external APIs.
- Full scheduling preset configuration.
