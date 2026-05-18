# Bounded parallel FreeBuff session creation

## Goal

Allow FreeBuff to create multiple sessions for the same model concurrently under high burst traffic, while preserving account-pool fairness so one model cannot consume all accounts or starve other model groups.

The immediate driver is the projected 2000-concurrency scenario where requests randomly use the enabled FreeBuff models. The current same-model `singleflight` path protects the provider from create storms but serializes cold-start session creation for each model. The new behavior must improve cold-start ramp-up without turning session creation into an unbounded provider flood.

## User Value

- High burst traffic can ramp available session capacity quickly instead of waiting for one same-model session creation at a time.
- Hot models can burst above their normal fair share, but cannot monopolize the whole FreeBuff account pool.
- Premium and unlimited traffic keep their existing group isolation guarantees.
- Operators get enough scheduler visibility to explain why a request waited, created, or was capacity-limited.

## Confirmed Facts

- FreeBuff currently allows `1` session per account and `2` concurrent requests per session.
- `Manager.Acquire` currently uses `singleflight` keyed by `channelID|selectionKey`, which serializes same-model session creation.
- FreeBuff scheduler already protects premium-vs-unlimited capacity with default `premium_max_ratio=0.70`, `unlimited_reserve_ratio=0.25`, and `unlimited_min_reserve_accounts=1`.
- Scheduler inputs include accounts and existing sessions, but not pending session creations.
- Current scheduler queue depth is tracked per premium model, but pending creates are not counted as future account/session occupancy.
- Recent fixes already made session reclaim non-racy and enabled `SESSION_WAIT_ON_FULL=true`.

## Requirements

- Replace same-model singleflight serialization with bounded parallel session creation.
- Add global, per-model, and per-quota-group create concurrency limits.
- Pending session creations must be visible to scheduling decisions before provider I/O starts.
- A model must not be able to consume the full account pool when other models or quota groups need capacity.
- Preserve FreeBuff premium/unlimited group rules:
  - premium cannot exceed the configured premium account ceiling;
  - unlimited reserve must remain protected when possible.
- Re-check existing sessions after obtaining create permission and before starting provider creation, so requests reuse capacity that appeared while waiting.
- Failed session creation must release all local reservations, account slots, and pending-create counters.
- Existing request execution, lease release, reclaim, finalize, retry, request logs, and channel policy behavior must remain compatible.
- Add observability for create limits and fairness state in scheduler/admin snapshots or request phase metadata.
- Keep defaults conservative enough for current small-account deployments.

## Acceptance Criteria

- [ ] Same-model concurrent cold start can create more than one session at a time when accounts are available.
- [ ] Same-model concurrent cold start never exceeds the configured per-model create limit.
- [ ] Cross-model concurrent cold start never exceeds the configured global create limit.
- [ ] Premium create decisions count pending creates toward premium active account limits.
- [ ] Unlimited reserve remains protected when premium traffic is bursting.
- [ ] A single model is capped by model-level fair-share / burst rules and cannot reserve every account.
- [ ] Pending-create counters are released on provider create success, provider create failure, account-unavailable retry exhaustion, metadata failure, auth failure, context cancellation, and state-record failure.
- [ ] Requests waiting on full capacity are awakened by session creation or release rather than relying only on fixed sleeps.
- [ ] Existing session reclaim regression tests continue to pass.
- [ ] New unit tests cover create gate limits, pending-aware scheduling, model starvation prevention, and rollback paths.
- [ ] `go test ./internal/session ./internal/channels/freebuff ./internal/runtimeconfig ./internal/api` passes.
- [ ] `go test ./...` passes before delivery.
- [ ] GitNexus change detection shows expected impact concentrated in session acquisition, FreeBuff scheduler, and admin snapshot surfaces.

## Out of Scope

- Increasing FreeBuff provider limits beyond what the upstream service allows.
- Guaranteeing 2000 cold-start requests complete instantly without prewarmed sessions.
- Rewriting the full account scheduler as a new subsystem.
- Frontend dashboard redesign, except for minimal compatibility if backend snapshot fields are added.
- Changing provider quota accounting semantics.
- Background session warmup. The first implementation is request-driven only.

## Product Decision

- Background session warmup is explicitly excluded from this task. Implement bounded request-driven creation, pending-aware scheduling, model fairness, and observability only.
