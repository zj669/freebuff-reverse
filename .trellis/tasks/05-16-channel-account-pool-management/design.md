# Design

## Boundaries

- Backend source of truth stays in existing packages:
  - `internal/accounts`: account records and quota fields.
  - `internal/logs`: request/token aggregation.
  - `internal/session`: active session counts.
  - `internal/api`: admin response shaping and validation.
- Frontend follows existing layering:
  - page -> Zustand store -> service object -> `apiClient`.
- No provider-specific code is introduced for this task.

## Channel Stats Contract

`GET /api/admin/channels` changes to operational channel fields:

```json
{
  "id": "freebuff",
  "inbound_path": "/channels/freebuff",
  "has_auth_flow": true,
  "session_ttl_secs": 3600,
  "active_sessions": 2,
  "account_count": 12,
  "active_account_count": 10,
  "request_count": 348,
  "total_tokens": 872103,
  "auth_methods": []
}
```

Removed from frontend contract:

- `max_per_account`
- `max_concurrent_per_session`

The backend may still call `SessionPolicy` internally because session scheduling requires it, but
these fields are not part of the admin channel-management surface.

## Batch Account Update Contract

New endpoint:

```text
POST /api/admin/accounts/batch
```

Request:

```json
{
  "account_ids": ["acc-a", "acc-b"],
  "patch": {
    "priority": 50,
    "rpm_limit": 0,
    "quota_total": 100000,
    "quota_period": "day",
    "reset_quota_used": true,
    "is_active": true
  }
}
```

Response:

```json
{ "affected": 2 }
```

Validation:

- `account_ids` must be non-empty.
- Unknown account IDs are ignored only if no update is possible? No: fail fast with 404 for the first
  missing account so operators know the selection is stale.
- At least one patch field must be set.
- `quota_total <= 0` clears quota policy and quota usage.
- `quota_total > 0` requires `quota_period` in `day|week|month`.
- `reset_quota_used` sets `quota_used = 0` and rolls `quota_period_start` to the current period
  start when quota policy is configured.

## Account Creation Contract

Create mode sends only onboarding data:

- `channel_id`
- `credential`
- auth method fields for external login where applicable

Optional backend defaults:

- `priority = 50` when omitted/zero.
- `rpm_limit = 0`.
- `quota_total = 0`, `quota_period = ""`.
- `is_active = true`.
- `metadata` derives from importer when available.

Edit mode may keep individual detailed fields because it is no longer the account-onboarding
surface.

## Frontend UX

- Channels page becomes a simple operational overview with table/card style:
  - channel
  - inbound path
  - account count
  - active sessions
  - request count
  - tokens
  - auth method availability
- Accounts page gains row selection and a compact batch panel:
  - selected count
  - action selector
  - fields shown per action
  - apply button
  - clear selection button
- Account create dialog hides advanced fields unconditionally in create mode.

## Compatibility

No dual UI paths. The frontend types and rendered columns are changed to the new contract. Existing
database fields remain because quota and scheduling still exist; only their management surface
changes.

## Rollback

- Backend batch endpoint is additive; reverting frontend leaves existing single-account edit intact.
- Channel field removal from frontend is isolated to `Channel` type and `ChannelsPage`.
