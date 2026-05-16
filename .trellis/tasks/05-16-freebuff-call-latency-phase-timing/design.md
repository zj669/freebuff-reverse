# Technical Design

## Scope

This task changes the FreeBuff request path and request observability. It spans:

- `internal/orchestration`
- `internal/channels/freebuff`
- `internal/transport`
- `internal/session`
- `internal/usage`
- `internal/logs`
- `internal/storage`
- `internal/api`
- possibly `webui` if phase timings are displayed in the admin UI

## Current Data Flow

```text
client
  -> internal/api.ProxyHandler
  -> orchestration.Runner.ExecuteStream
  -> session.Manager.Acquire
  -> freebuff.Adapter.PrepareStreamOutbound
     -> ADS
     -> run setup calls
     -> build /api/v1/chat/completions request
  -> transport.Client.DoStream
  -> freebuff stream rewriter
  -> freebuff.Adapter.Finalize
  -> usage.Recorder
  -> logs.Repo request_logs
```

The current path records one total latency and one upstream-header first-response latency. It does not distinguish control-plane overhead, meaningful content latency, stream rewrite/pump duration, or finalization tail latency.

## Proposed Data Model

Add a nullable request-log metadata column:

```sql
phase_timings_json TEXT
```

The JSON object should use stable snake_case keys and integer millisecond values:

```json
{
  "session_acquire_ms": 12,
  "prepare_total_ms": 822,
  "freebuff_ads_ms": 0,
  "freebuff_ads_async": true,
  "freebuff_run_setup_ms": 610,
  "transport_ttfb_ms": 3412,
  "first_content_ms": 3920,
  "stream_pump_ms": 18422,
  "stream_rewrite_ms": 71,
  "finalize_ms": 2,
  "finalize_async": true,
  "total_ms": 22910
}
```

Reasons to use one JSON column instead of many new columns:

- The phase set is provider-sensitive and may evolve.
- Old rows remain readable.
- Admin usage events can expose the metadata directly without changing every aggregate query.
- High-cardinality phase data is mostly diagnostic, not a core rollup dimension.

Keep existing `latency_ms` and `first_response_ms` columns unchanged for compatibility.

## Timing Capture

Add a lightweight timing trace helper owned by generic code, for example `internal/orchestration` or a small internal package. It should support:

- mark a named phase duration;
- mark a named timestamp relative to request start;
- export a copy as `map[string]any` or JSON-safe map;
- be safe for provider code and stream rewriters to update.

The runner owns generic phases:

- session acquisition;
- adapter prepare total;
- transport TTFB;
- stream pump total;
- finalize total;
- total latency.

The FreeBuff adapter owns provider phases:

- ADS enqueue/blocking duration;
- run setup duration;
- child-run setup duration if kept separate;
- healthz/finalization enqueue status;
- first real content for Anthropic stream conversion.

Avoid provider-specific branches in `internal/orchestration`. If provider code needs to write phase data, pass the trace through `context.Context` or a generic request-scoped field, not through concrete FreeBuff imports.

## First Content Timing

`first_response_ms` remains the time until upstream response headers are available.

Add `first_content_ms` in phase metadata:

- For Anthropic `/v1/messages` conversion, record it when the rewriter emits the first real `content_block_delta` for text, thinking, or tool input, not when it emits synthetic `message_start`.
- For OpenAI-compatible stream pass-through, record it on the first upstream `data:` chunk that contains a meaningful delta.
- If no content is emitted, omit the key or set it to `0` only if the API contract needs stable numeric fields.

## Async Side Effects

### ADS

Move FreeBuff ADS calls off the main path:

- `sendAdsBeforeSession` and `sendAdsWithMessage` become best-effort async.
- The main request path should only pay enqueue cost.
- ADS worker failures are process-logged with sanitized metadata.
- ADS queue saturation should drop or coalesce work rather than block model calls.

### Finalization

Make FreeBuff finalization non-blocking where possible:

- The runner still calls the generic finalizer contract.
- FreeBuff `Finalize` should copy all needed immutable data and enqueue remote run accounting.
- The finalizer returns after enqueue or bounded best-effort attempt.
- Lease release and request logging should not wait for remote `finishRun` unless the implementation explicitly keeps a short synchronous fallback.

Async finalization changes the meaning of request log errors:

- main request/stream errors remain in the request log;
- async finalization errors are process logs or separate phase metadata if they are known before the request log is appended;
- do not mutate request logs later unless a request ID is created before async dispatch and the update path is tested.

### Required Synchronous Work

Some work may stay synchronous if the main chat request depends on it:

- parent run creation may be required to obtain `run_id`;
- session join/release remains synchronous because it determines the upstream instance ID;
- any upstream call required to build accepted chat metadata remains synchronous until tested otherwise.

The implementation should first make clearly non-essential work async, then measure whether the remaining run setup is still material.

## Async Runner Shape

Async work must be bounded:

- Use a small queue/semaphore per adapter or a generic background worker with `Run(ctx)`.
- Use `context.WithoutCancel` plus a short timeout for detached post-response work when client cancellation should not abort accounting.
- Never capture mutable `Session.State` or request body slices without copying what is needed.
- Never log credentials or full request bodies.
- On queue full, prefer dropping non-essential ADS work; for finalization, process inline with a strict timeout or log a dropped-finalizer warning depending on risk.

## FreeBuff-Only Scheduler Direction

The project is now FreeBuff-only. Multi-channel abstractions no longer need to constrain scheduling design when they produce worse FreeBuff behavior.

Recommended direction:

- Keep compatibility fields such as `channel_id` until a later cleanup, because removing them does not directly improve latency.
- Introduce a FreeBuff-first scheduler/admission service that owns account lifecycle, model group classification, quota-aware selection, and premium/unlimited pool decisions.
- Allow `session.Manager` to become FreeBuff-aware or be replaced by a FreeBuff scheduler path if that produces cleaner logic than generic optional interfaces.
- Stage the rewrite: behavior first, de-channelization cleanup second.

## Session Selection Optimization

Current acquisition can wait on a saturated existing session when `wait_on_full` is enabled. FreeBuff also has provider-specific constraints:

- one account can hold only one upstream session at a time;
- one upstream session is bound to one model;
- premium models have scarce daily session-start quota;
- unlimited models can create/reclaim sessions freely;
- a premium session occupies an account for roughly one hour and should not be destroyed just to serve unlimited traffic.

The optimization should:

- first scan all healthy candidate sessions for immediate capacity;
- if none have capacity, consider creating/registering another eligible account session when the provider admission policy allows;
- only wait when there is no eligible capacity to create or use under the configured policy;
- preserve `MaxSessionsPerAccount` and quota checks.

This should improve throughput with multiple FreeBuff accounts and avoid serializing traffic behind one hot session.

## Logical Account Pools

Use two logical pools derived from account state rather than two static tables.

### Premium-Capable Pool

Contains accounts that can still be used for premium work:

- active matching premium session, even if the account's start quota is now exhausted;
- no active premium session and premium session-start quota remaining;
- no reliable quota snapshot yet, but not known exhausted.

Premium-capable accounts have sub-states:

- `premium_hot(model)`: active premium session exists and can serve the same model without spending another start.
- `premium_ready`: no active premium session, premium start quota appears available.
- `premium_unknown`: quota snapshot is missing or stale; allow a controlled optimistic attempt.

### Unlimited / Low-Tier Pool

Contains accounts that should be used first for unlimited models:

- `premium_depleted`: premium session-start quota exhausted until reset;
- `reserved_unlimited`: intentionally held back for low-tier cold starts even if premium quota remains;
- active unlimited sessions, which are cheap and reclaimable;
- accounts that are temporarily ineligible for premium due to provider response but still healthy for unlimited.

An account with an active premium session does not become usable for low-tier traffic until that premium session ends or expires, because FreeBuff allows only one active upstream session per account.

### Pool Transitions

```text
premium_ready
  -> premium_hot(model)       when a premium session is admitted and joined
  -> premium_depleted         when quota snapshot says all premium starts are consumed
  -> reserved_unlimited       when reserved by policy for low-tier cold start

premium_hot(model)
  -> premium_ready            when session expires and quota remains
  -> premium_depleted         when session expires and quota is exhausted
  -> cooldown/auth_failed     on rate/auth/fatal outcomes

premium_depleted
  -> premium_ready            when quota reset time passes or refresh shows availability
  -> unlimited_hot(model)     when used for unlimited work

unlimited_hot(model)
  -> premium_hot(model)       only if the account is premium-ready and a premium request is admitted; unlimited session is reclaimed first
  -> unlimited_hot(other)     unlimited model switch, reclaiming previous unlimited session
```

## Quota Burn-Down Strategy

For new premium session starts, prefer accounts that are already partially spent before touching fresh premium-ready accounts.

Selection order for new premium sessions:

1. Reuse an existing active matching premium session with free concurrency.
2. If creating a new premium session is allowed, choose an account with the smallest positive remaining premium start quota.
3. Prefer accounts with stale/unknown quota only after known-available accounts, unless there are no known candidates.
4. Preserve untouched/fresh accounts as future premium reserve.
5. Once an account reaches premium quota exhaustion, move it to the low-tier pool after its active premium session ends.

This intentionally concentrates premium quota burn on fewer accounts. The trade-off is that a small set of accounts may churn earlier, but it preserves a cleaner reserve of premium-ready accounts and grows the low-tier pool naturally as premium quota is consumed.

## Opposing Selection Gradients

Premium and unlimited overflow selection should intentionally move in opposite directions.

Premium selector:

```text
active same-model premium session
  -> account with current-window premium history and smallest positive remaining quota
  -> account with current-window premium history and unknown/stale quota
  -> fresh premium-ready account
```

Unlimited overflow selector, used only when the unlimited/low-tier pool lacks capacity:

```text
premium-capable account with no current-window premium history
  -> premium-capable account with no ever-seen premium history
  -> premium-capable account with the largest remaining premium quota
  -> partially spent premium account only as last resort
```

Decision: use the current premium quota window, not all-time history, as the primary definition of "created premium before". A premium session from a previous reset window must not permanently downgrade the account's freshness. All-time premium history may only be used as a secondary tie-break when current-window data is missing.

This gives the two workloads complementary behavior:

- premium calls concentrate scarce session starts on already-used accounts;
- unlimited calls consume cheap sessions on accounts that premium has not yet started using in the current window;
- fresh premium capacity stays visible instead of every account being partially premium-spent;
- once an account's premium quota is exhausted, it naturally migrates to the low-tier pool.

The scheduler can derive current-window premium history from `freebuff_upstream_sessions` joined with quota reset data:

- `quota_group = "premium_shared"`;
- `admitted_at` or `updated_at` falls inside the current quota window when reset/window data is available;
- if reset/window data is unavailable, use recent upstream session history as best-effort and mark the decision confidence in debug logs.

## FreeBuff Premium Admission Policy

Use a provider-owned premium admission policy rather than adding FreeBuff-specific rules directly to the generic account pool.

The policy should treat premium sessions like a bounded thread pool:

```text
premium_active_accounts < core_premium_accounts
  -> create premium session immediately when no matching session has capacity

core_premium_accounts <= premium_active_accounts < max_premium_accounts
  -> queue on existing matching premium sessions first
  -> create another premium session only when queue pressure crosses threshold

premium_active_accounts >= max_premium_accounts
  -> wait only within configured queue limit
  -> then reject as 429/capacity-limited
```

Recommended config shape:

```json
{
  "freebuff": {
    "premium_core_account_ratio": 0.25,
    "premium_max_account_ratio": 0.60,
    "premium_queue_create_threshold": 2,
    "premium_queue_timeout_ms": 30000,
    "unlimited_reserve_account_ratio": 0.25,
    "unlimited_min_reserve_accounts": 1
  }
}
```

Effective limits:

- `active_accounts` counts enabled FreeBuff accounts not on cooldown.
- `core_premium_accounts = max(1, floor(active_accounts * premium_core_account_ratio))` when premium is enabled.
- `reserve_accounts = max(unlimited_min_reserve_accounts, ceil(active_accounts * unlimited_reserve_account_ratio))`.
- `max_premium_accounts = min(floor(active_accounts * premium_max_account_ratio), active_accounts - reserve_accounts)`.
- For a one-account pool, premium may use the only account when premium is enabled, but the scheduler must expose a `no_unlimited_reserve` warning because no low-tier fallback remains.
- For a two-account pool, default to at most one premium-active account and one unlimited fallback.
- For pools with three or more active accounts, apply ratios while preserving `unlimited_min_reserve_accounts`.

Counting rules:

- Count distinct accounts with active `premium_shared` upstream sessions toward the premium account cap.
- Keep a global account-bound premium cap across all premium models; the cap is tied to accounts, not individual model names.
- Use per-selection-key or per-model queue pressure to decide which premium model receives the next burst session, because sessions are model-bound.
- Reuse active matching premium sessions regardless of daily premium start quota exhaustion.
- Before creating a new premium session, prefer accounts whose latest quota snapshot indicates premium start capacity remains.
- If quota information is missing, one optimistic create attempt is acceptable, but the result must update quota/session state so later decisions improve.

Unlimited model handling:

- Unlimited requests bypass the premium admission gate.
- Unlimited requests should first use the unlimited/low-tier pool.
- If the unlimited/low-tier pool is insufficient, unlimited requests may borrow idle or unlimited-active premium-capable accounts.
- Unlimited sessions may be reclaimed/destroyed freely when switching unlimited models or when a premium request is admitted.
- Unlimited requests must never reclaim active premium sessions.
- The reserved account slice exists so unlimited requests still have capacity when premium demand is high.

Rejection behavior:

- Premium requests rejected by the admission policy should produce HTTP `429`, not `502`.
- Request logs should classify this separately, for example `premium_capacity_limited`.
- Process logs should include sanitized fields such as model, active premium count, core/max counts, queue length, and oldest wait time.

## Additional Scheduler Optimizations

### Explainable Scheduler State

The scheduler should be explainable under load. Add either an in-memory state snapshot that can be reconstructed from SQLite, or a small persisted scheduler-state table if reconstruction becomes too expensive.

The state view should expose sanitized fields:

- account ID;
- derived pool: `premium_capable`, `low_tier`, `borrowed_unlimited`, `cooldown`;
- derived state: `premium_hot`, `premium_ready`, `premium_unknown`, `premium_depleted`, `reserved_unlimited`, `unlimited_hot`;
- active session model and quota group;
- session expiry or remaining lifetime;
- current-window premium history flag;
- premium remaining/limit/reset data when known;
- last selection/rejection reason.

Every scheduler decision should have a compact reason code, for example `reuse_premium_hot`, `premium_core_create`, `premium_queue_wait`, `premium_burst_create`, `premium_max_reject`, `unlimited_low_pool`, `unlimited_borrow_fresh`, or `reclaim_borrowed_unlimited`.

### Scored Selection

Use deterministic scoring after hard eligibility filters, instead of spreading selection logic through nested conditionals.

Premium creation score should favor:

- active same-model premium session before any new creation;
- current-window premium history;
- smallest positive remaining premium quota;
- known quota snapshots over unknown quota snapshots;
- lower recent failure/cooldown pressure;
- session reset proximity when two accounts are otherwise equivalent.

Unlimited overflow score should favor:

- low-tier pool capacity first;
- premium-capable accounts with no current-window premium history;
- accounts with no all-time premium history as a secondary tie-break only;
- largest remaining premium quota;
- no active premium session;
- reclaimable unlimited-active sessions over fresh premium-active accounts.

The score formula should be logged in debug/trace form only; normal process logs should keep compact reason codes to avoid noise.

### Queue Fairness

Premium capacity is global by account, but sessions are model-bound. The burst decision should consider queue pressure per premium model while preventing starvation:

- use oldest-wait age as a tie-break between premium model queues;
- prefer a queued request that can reuse an active matching premium session before creating a different model session;
- keep session remaining lifetime and expiry visible for diagnostics, but do not use near-expiry state as an admission gate.

This prevents one premium model from consuming every burst slot while preserving reuse of active matching premium sessions. Upstream is expected to finish the last accepted request even when the session expires during that request, so the scheduler should not reject matching-session reuse solely because remaining lifetime is low.

### Small Account Pool Overrides

Ratio-only policy is unstable when account count is small. Support explicit minimum/maximum overrides:

- `premium_core_min_accounts`;
- `premium_max_min_accounts`;
- `unlimited_min_reserve_accounts`;
- optional `premium_max_accounts_override` for emergency manual operation.

For one or two accounts, the default policy should be conservative: keep at least one unlimited-capable account when possible, but avoid making premium capacity zero if the operator intentionally enables premium traffic.

### Quota Window Refresh

Quota state must not get stuck across reset boundaries.

- Refresh stale premium quota snapshots before classifying an account as permanently depleted.
- Promote `premium_depleted` back to `premium_ready` when `reset_at` has passed and a refresh confirms capacity.
- If reset time is unknown, schedule periodic low-rate probe/refresh rather than attempting premium creation on every request.
- Record the decision confidence when current-window premium history is inferred from incomplete reset data.

### Borrowed Unlimited Reclaim

When unlimited borrows from the premium-capable pool, mark the account/session as borrowed. A later admitted premium request may reclaim this borrowed unlimited session, but only after normal cancellation/lease safety checks.

Rules:

- active premium sessions are never reclaimed for unlimited requests;
- borrowed unlimited sessions are reclaimable for premium requests admitted by core/burst policy;
- reclaim should produce a reason code and phase timing entry so operators can see if low-tier borrowing caused premium delay;
- low-tier requests should prefer non-borrowed low-tier capacity before occupying premium-capable accounts.

### Failure Classification

Treat provider failures as state updates, not just request errors.

Recommended categories:

- auth/account invalid: long account cooldown or disabled state;
- premium quota exhausted: demote to `premium_depleted` until reset;
- premium capacity limited locally: return `429` without marking provider unhealthy;
- upstream busy/rate limited: short cooldown with jitter;
- model/session mismatch: force session refresh for that account/model only;
- network/transport timeout: retry eligibility depends on phase and idempotency.

This prevents a quota miss from poisoning the whole account and prevents a transient upstream error from looking like local premium capacity exhaustion.

### Timeout Partitioning

Use separate timeouts for independent phases:

- premium queue wait;
- session create/join;
- FreeBuff run setup;
- ADS enqueue;
- main upstream TTFB;
- stream idle timeout;
- async finalization timeout.

One large request timeout hides the real bottleneck and can keep scarce session/account capacity occupied after the useful wait has already expired.

### Async Reliability

ADS can be lossy, but finalization/accounting work should be more reliable.

- ADS queue full: drop or coalesce and log a sanitized low-severity event.
- Finalization queue full: fall back to a short inline attempt or record a high-signal dropped-finalizer log.
- Background queues should expose depth, dropped count, retry count, and oldest item age.
- Retry only side effects that are idempotent or have a provider-safe idempotency key.

### Simulation Before Aggressive Defaults

Before choosing production defaults for premium ratios, add a small scheduler simulation or offline replay harness fed by historical request logs and synthetic account/quota states.

Useful outputs:

- premium request wait percentiles;
- premium 429 count;
- unlimited starvation count;
- account premium quota consumption distribution;
- number of fresh premium accounts preserved;
- reclaim count for borrowed unlimited sessions.

This gives a safer basis for defaults than intuition, especially because premium sessions are scarce and one bad policy can burn every account's daily premium window.

Implementation boundary options:

- Preferred now that the project is FreeBuff-only: add `internal/freebuffscheduler` or equivalent, with a direct FreeBuff account/session view.
- Keep FreeBuff model classification and ratio math in FreeBuff-owned code.
- Keep DB persistence in existing account/freebuffstate repositories at first.
- Avoid putting model-specific quota rules into the generic `accounts.Pool` if the pool remains; it should become a storage/runtime helper, not the scheduling brain.

## Transport Reuse Evaluation

Repeated FreeBuff control-plane calls currently create a TLS client per request. Evaluate one of:

- profile-keyed client reuse with safe close/shutdown behavior;
- request-scoped client reuse across the control-plane chain;
- leaving no reuse with documented evidence that reuse breaks provider acceptance or TLS fingerprint behavior.

The first implementation may keep this behind configuration if anti-detection risk is unclear.

## Compatibility

- Existing rows with no `phase_timings_json` must return empty metadata.
- Existing UI and admin API consumers must not break.
- Existing `latency_ms`, `first_response_ms`, token fields, and response class fields remain stable.
- Storage migration is additive only.

## Rollback

- Async ADS can be disabled by restoring synchronous calls or gating with a config flag if provider acceptance drops.
- Async finalization can fall back to the current synchronous `Finalize` behavior.
- Phase timing storage is additive and can remain harmless even if optimization changes are rolled back.
- Session selection changes should be isolated and covered by tests so they can be reverted independently.
