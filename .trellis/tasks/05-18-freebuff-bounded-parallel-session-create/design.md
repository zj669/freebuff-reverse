# Bounded parallel FreeBuff session creation design

## Current Architecture

`internal/session.Manager.Acquire` follows this high-level flow:

1. find a reusable healthy session by `channelID + selectionKey`;
2. reclaim idle provider sessions if the new request needs a different FreeBuff model;
3. ask the adapter scheduler whether to create, wait, or reject;
4. create/register a new session under `singleflight` keyed by `channelID|selectionKey`;
5. acquire the newly created session and return a lease.

The `singleflight` step prevents duplicate create storms, but also serializes same-model cold-start creation. For a model that needs 250 sessions during a burst, the manager ramps one provider create at a time.

FreeBuff scheduler currently sees:

- account candidates from `accounts.Pool.SlotCandidates`;
- existing local sessions from `Manager.SchedulingCandidates`;
- FreeBuff quota/history facts.

It does not see creates already admitted but not yet registered.

## Proposed Architecture

Introduce a bounded create-admission path inside `internal/session` and expose pending-create facts to channel schedulers.

```
Acquire
  -> try existing session
  -> reclaim idle provider session if needed
  -> scheduler decision using existing sessions + pending creates
  -> createGate.Acquire(admission key)
  -> try existing session again
  -> createAndRegister
  -> createGate.Release
```

This replaces same-model `singleflight` with bounded parallelism. The create gate is the local concurrency and fairness boundary; the provider create remains outside manager/session mutexes.

Background prewarming is intentionally out of scope for this task. All new session creation remains request-driven.

## Create Admission Model

Add an internal session create gate owned by `Manager`.

Suggested internal types:

```go
type CreateLimitConfig struct {
    MaxParallelGlobal   int
    MaxParallelPerKey   int
    MaxParallelPerModel int
    MaxParallelPerGroup int
}

type PendingCreate struct {
    ChannelID    string
    SelectionKey string
    Model        string
    QuotaGroup   string
    AccountID    string
    StartedAt    time.Time
}
```

The gate should support:

- `TryAcquire(ctx, facts) (permit, bool, reason)`;
- bounded waiting when `WaitOnFull` is enabled;
- release exactly once;
- snapshots for scheduler/admin diagnostics.

Initial defaults should be conservative:

- global create parallel: 64 or 128;
- per model/key create parallel: 16 or 32;
- per quota group create parallel: derived from global unless configured;
- zero or negative config normalizes to safe defaults.

The exact defaults can be adjusted during implementation after tests quantify current behavior.

## Scheduler Contract Changes

Extend `channels.SessionScheduleRequest` with pending-create facts:

```go
type SessionScheduleRequest struct {
    ChannelID      string
    SelectionKey   string
    Inbound        *InboundRequest
    Accounts       []AccountCandidate
    Sessions       []SessionCandidate
    PendingCreates []SessionCreateCandidate
    Now            time.Time
}
```

Add a lightweight cross-channel shape:

```go
type SessionCreateCandidate struct {
    ChannelID    string
    AccountID    string
    Key          string
    Model        string
    QuotaGroup   string
    StartedAtUnix int64
}
```

For non-FreeBuff adapters, pending facts can be ignored. FreeBuff scheduler should count pending creates as active future account usage when enforcing:

- premium core/max account limits;
- unlimited reserve;
- per-model fair-share and burst limits.

## FreeBuff Fairness Rules

Keep existing group rules:

- premium max: `floor(active_accounts * premium_max_ratio)`, bounded by unlimited reserve;
- unlimited reserve: `ceil(active_accounts * unlimited_reserve_ratio)`, at least configured minimum when possible.

Add model-level rules inside each quota group:

- `model_active = active_sessions_for_model + pending_creates_for_model`;
- `group_usable_accounts = accounts available to that quota group`;
- `model_soft_cap = ceil(group_usable_accounts / enabled_models_in_group)`;
- `model_hard_cap = ceil(total_active_accounts * model_max_account_ratio)`;
- `model_burst_cap = model_hard_cap + ceil(total_active_accounts * model_burst_account_ratio)`.

Scheduling behavior:

- below soft cap: create normally;
- between soft and burst cap: create only if other models in the same group are not queued or under pressure;
- at burst cap: wait or reject;
- at group cap: wait or reject;
- never let premium violate unlimited reserve.

Use conservative defaults if model ratios are not configured:

- `model_max_account_ratio`: `0.35`;
- `model_burst_account_ratio`: `0.10`.

These ratios are intentionally lower than the premium group cap so one model cannot consume the full group.

## Waiting and Wakeups

Current waiting is partly timeout-based. For high bursts, waiting requests should be awakened by relevant state changes:

- session released;
- session created and registered;
- create permit released;
- session expired/reclaimed.

Implementation options:

1. Add a manager-level condition / generation channel and notify on the above events.
2. Keep existing per-session waiters for session-full reuse, but add manager-level wakeups when no concrete fallback session exists yet.

The manager-level wakeup is safer for cold-start waiters because they may be waiting for a session that does not exist yet.

## Observability

Expose enough state to explain scheduler decisions:

- pending creates by model;
- pending creates by quota group;
- create gate in-flight counts and configured limits;
- model active/pending counts;
- model cap state: below soft cap, burst, capped;
- scheduler reason strings for waits/rejections.

Prefer adding fields to existing scheduler snapshots over creating a new endpoint.

## Compatibility

- Existing `SessionScheduler` implementations should compile after the request struct is extended.
- Existing admin consumers should tolerate additional JSON fields.
- Existing per-account metadata overrides for `max_concurrent_per_session` and `wait_on_full` must continue to work.
- Existing FreeBuff session reclaim behavior must remain intact.

## Rollback Strategy

Keep configuration defaults conservative and allow disabling the new path if needed:

- set per-model/global create limits to `1` to approximate current same-model serialized create behavior;
- preserve request waiting behavior controlled by `SESSION_WAIT_ON_FULL`;
- avoid schema migrations unless required for durable metrics.

## Risks

- Provider-side create/session endpoints may throttle if limits are too high.
- Pending-create accounting can leak if any error path misses release.
- Fairness rules can be too strict and underutilize accounts if model distribution is skewed.
- Wakeup logic can cause thundering-herd retries if not generation-based or bounded.
- Request-driven creation still has cold-start cost. This task improves ramp-up parallelism and fairness, but does not pre-create idle capacity before traffic arrives.
