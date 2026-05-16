# Design: Aether-style channel and account configuration

## Architecture

This task introduces a small persisted configuration layer without changing the adapter contract shape broadly.

```
SQLite channels.config_json
        ↓
channel config repo / admin handler
        ↓
GET/PUT /api/admin/channels/{id}/config
        ↓
webui channel settings dialog

accounts.metadata_json
        ↓
account update / batch update
        ↓
account.ToChannel().Metadata
        ↓
session.Manager effective policy resolution
        ↓
dynamic session limiter refresh
```

## Backend Contracts

### Channel Config

Channel config JSON should be intentionally small and typed at the boundary:

```json
{
  "max_concurrent_per_session": 2,
  "wait_on_full": true
}
```

Rules:

- `max_concurrent_per_session` must be `1..16` initially.
- Missing config falls back to adapter default (`1` for FreeBuff).
- `wait_on_full` can override the process-level default for channel-specific behavior if the session manager is taught to resolve it by channel; if channel-specific wait is too invasive for the first implementation, expose it as global read-only or delay it.

### Account Override

Store an optional account override under metadata to avoid a column migration for one provider-specific setting:

```json
{
  "session": {
    "max_concurrent_per_session": 2
  }
}
```

Rules:

- `null` or missing means inherit channel default.
- Positive integer means override.
- Invalid metadata must not crash scheduling; validation at API entry should prevent bad writes.

### Effective Resolution

For every acquisition and refresh:

1. Account metadata override if present.
2. Channel persisted config if present.
3. Adapter fallback (`FreeBuff = 1`).

The effective value is used when a session is created and is also pushed into matching active sessions after a channel/account config save.

### Dynamic Session Limiter

The current `Session` implementation uses a buffered channel as a semaphore, so its capacity cannot be changed safely after creation. Replace that fixed semaphore with a small dynamic limiter owned by `Session`.

Expected behavior:

- `tryAcquire` locks session state and increments `inFlight` only when `inFlight < maxConcurrency`.
- `acquireCtx` waits until either capacity is available or the request context is canceled.
- `release` decrements `inFlight` and wakes waiters.
- `setMaxConcurrency(n)` validates/clamps `n >= 1`, updates the limit, and wakes waiters.
- `snapshot` reads `inFlight` and `maxConcurrency` from the same protected state.

Implementation shape:

```go
type Session struct {
    limitMu        sync.Mutex
    limitChanged   chan struct{}
    inFlight       int
    maxConcurrency int
}
```

The `limitChanged` channel can be closed/replaced on every release or limit change so context-aware waiters can use `select` without relying on a context-unaware `sync.Cond`.

Real-time semantics:

- Raising the limit allows waiting or future acquisitions immediately.
- Lowering the limit does not cancel active leases.
- If `inFlight` is already above the new limit, the session remains healthy but admits no new leases until releases bring `inFlight` below the limit.

## Backend Implementation Options

### Option A: Keep Adapter Policy Static, Resolve in Session Manager

Add a config resolver dependency to `session.Manager`. `Acquire` currently gets `maxConc := policy.MaxConcurrentPerSession()` before reserving an account. For account overrides, resolution needs the selected account, so the final `maxConc` should be computed inside `createAndRegister` after `ReserveSlot`.

Pros:

- Supports account-specific overrides.
- Keeps `ChannelAdapter` contract stable.
- Centralizes precedence rules in session/config code.
- Supports real-time refresh by walking active sessions and applying the newly resolved effective limit.

Cons:

- `session.Manager` gains knowledge of persisted channel/account config semantics.

### Option B: Inject Config into FreeBuff Adapter Only

Add `WithMaxConcurrentPerSession` to FreeBuff and update the adapter from config.

Pros:

- Very small for channel-level defaults.

Cons:

- Does not support per-account override cleanly.
- Runtime updates require mutating adapter state and still do not resize existing sessions.

Chosen approach: Option A, because the user explicitly requires both unified channel config and single-account config.

### Runtime Refresh Flow

The admin write path should refresh active sessions after persistence succeeds:

1. Channel config update persists `channels.config_json`.
2. Handler calls a session manager refresh method for the channel.
3. Session manager walks active sessions for that channel, resolves each session's effective account/channel policy, and calls `setMaxConcurrency`.

Account update and account batch update follow the same pattern, scoped to the affected account IDs when possible.

`wait_on_full` is acquisition-time behavior, so it should be resolved when `takeSlot` runs. Updating it affects future acquisition attempts. Already waiting requests may continue following the behavior that was active when they entered the wait path; this avoids forcefully failing in-progress gateway requests.

## Frontend Design

### Channels Page

Use an Aether ProviderManagement-inspired summary:

- Keep KPI band.
- Add settings-oriented channel table columns:
  - accounts active/total
  - active sessions
  - session TTL
  - session concurrency default
  - queue behavior
  - actions
- Add a compact `配置` button opening a modal.
- Modal layout should mirror Aether's `PoolAdvancedDialog` style:
  - Section: `会话策略`
  - Numeric input for `单 Session 并发`
  - Toggle for `满载等待`
  - Short runtime note: raising the limit takes effect immediately; lowering waits for active requests to drain.

### Accounts Page

Use an Aether PoolManagement-inspired account pool layout:

- Keep channel filter and search.
- Add a row/card field for `并发`.
- Add account edit field:
  - Select/segmented behavior: inherit vs custom.
  - Numeric input when custom.
- Add batch action:
  - `sessionConcurrency`
  - `clearSessionConcurrency`

## Compatibility

- Existing databases already have `channels.config_json`, but may not have rows for built-in channels. `ListChannels` can synthesize defaults from registry and persisted rows.
- Existing accounts with no metadata override inherit default behavior.
- Existing active sessions are not killed, but their local concurrency limiter is refreshed in place.
- `web/index.html` remains generated output from `webui`.

## Validation

Backend:

- Config decode/encode round-trip.
- `GET /api/admin/channels` exposes defaults.
- `PUT /api/admin/channels/{id}/config` validates positive bounded concurrency.
- Account update/batch update validates override or clear.
- Session manager uses account override > channel default > adapter default.
- Session limiter resize behavior covers raise, lower, and lower-below-current-in-flight cases.

Frontend:

- TypeScript types match API shape.
- Channel dialog serializes numeric values.
- Account dialog and batch action serialize `null`/clear separately from numeric override.
- Build emits single `web/index.html`.

## Operational Notes

- Recommended FreeBuff setting after direct upstream test: `2`.
- Avoid recommending `3+` because same-session `N=3` produced upstream `429 free_mode_rate_limited`.
- Do not expire or recreate active upstream sessions when saving config. Real-time application means resizing the local limiter, not destroying upstream state.
