# Technical Design

## Scheduler Boundary

Add `internal/freebuffscheduler` or an equivalent FreeBuff-owned scheduler path. The generic account pool may remain as storage/runtime support, but model group, quota-window, and premium admission rules should live in FreeBuff-owned code.

## Logical Pools

Derive pools dynamically:

- `premium_capable`: active matching premium session, premium start quota remaining, or controlled unknown quota.
- `low_tier`: premium depleted, reserved unlimited, active unlimited, or otherwise not eligible for new premium starts but healthy for unlimited.

## States

- `premium_hot(model)`
- `premium_ready`
- `premium_unknown`
- `premium_depleted`
- `reserved_unlimited`
- `unlimited_hot(model)`
- `borrowed_unlimited(model)`
- `cooldown`
- `auth_failed`

## Admission

```text
premium_active_accounts < core
  -> create immediately if no matching session has capacity

core <= premium_active_accounts < max
  -> queue/reuse first
  -> create burst session after queue threshold

premium_active_accounts >= max
  -> wait within timeout
  -> reject as 429 premium_capacity_limited
```

## Account Selection

Premium selector:

```text
active same-model premium session
  -> current-window premium history + smallest positive remaining quota
  -> current-window premium history + unknown/stale quota
  -> fresh premium-ready account
```

Unlimited overflow selector:

```text
low-tier pool
  -> premium-capable with no current-window premium history
  -> premium-capable with no all-time premium history as secondary tie-break
  -> largest remaining premium quota
  -> partially spent premium account as last resort
```

## Observability

Each decision should have a reason code and sanitized state snapshot. Do not log credentials, prompts, bearer tokens, or raw upstream payloads.

## Reset And TTL

- Refresh quota snapshots near and after reset boundaries.
- Promote depleted accounts after confirmed reset.
- Expose session expiry and remaining lifetime in scheduler state for diagnostics.
- Do not reject or deprioritize active matching premium session reuse solely because remaining lifetime is low; upstream is expected to finish the last accepted request.

## Small Account Pools

- One active account: premium may use the only account when premium is enabled, but scheduler/admin state must warn `no_unlimited_reserve`.
- Two active accounts: default to at most one premium-active account and one unlimited fallback.
- Three or more active accounts: apply ratio-based core/max/reserve calculations while preserving `unlimited_min_reserve_accounts`.
