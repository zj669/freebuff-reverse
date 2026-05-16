# FreeBuff premium account scheduler

## Goal

Introduce a FreeBuff-first account/session scheduler that balances premium model performance against scarce account-bound premium session starts, while preserving low-tier/unlimited model availability.

This is phase 4 of `05-16-freebuff-call-latency-phase-timing`.

## Scope

- FreeBuff-specific scheduler/admission policy.
- Dynamic premium-capable and unlimited/low-tier logical pools.
- Current premium quota window history.
- Premium core/max account ratio behavior.
- Premium queueing, burst expansion, and `429` capacity rejection.
- Unlimited fallback reserve and borrowed unlimited reclaim.
- Scheduler state/reason-code observability.

Out of scope:

- Removing legacy channel fields.
- Replacing FreeBuff upstream APIs.
- Transport reuse.

## Requirements

- Premium quota is account-bound and shared across premium models.
- One account may hold only one upstream session, and one upstream session is bound to one model.
- Active same-model premium sessions should be reused even if daily premium start quota is exhausted.
- New premium session creation should prefer accounts that already created a premium session inside the current premium quota window.
- Fresh premium-ready accounts should be preserved until demand requires them.
- Unlimited scheduling should use the low-tier pool first.
- When low-tier capacity is insufficient, unlimited scheduling may borrow premium-capable accounts that have no current-window premium history first.
- Borrowed unlimited sessions must be reclaimable by admitted premium requests.
- Active premium sessions must never be reclaimed for unlimited requests.
- Admission must support:
  - core premium account ratio;
  - max premium account ratio;
  - unlimited reserve ratio/minimum;
  - queue threshold for burst creation;
  - queue timeout;
  - small account pool overrides.
- Small account pool defaults:
  - a one-account pool may use the only account for premium when premium is enabled, but must expose a `no_unlimited_reserve` warning;
  - a two-account pool should default to at most one premium-active account and one unlimited fallback;
  - pools with three or more active accounts should apply configured ratios while preserving the minimum unlimited reserve.
- Requests rejected by local premium capacity policy must return HTTP `429`, not generic `502`.
- Scheduler decisions must emit sanitized reason codes and state data.
- Quota reset must promote depleted accounts when refreshed capacity is available.
- Session remaining lifetime should be exposed for diagnostics, but should not block or deprioritize reuse of an active matching premium session. Upstream is expected to finish the last accepted request even if the session expires during that request.

## Acceptance Criteria

- [x] Premium session creation below core happens immediately when no matching session has capacity.
- [x] Between core and max, premium requests queue/reuse first and create burst sessions only after queue pressure threshold.
- [x] At max, premium requests wait only within configured limit and then return `429`.
- [x] Premium account selection burns down current-window touched accounts before fresh accounts.
- [x] Unlimited selection uses low-tier pool first and borrows fresh premium-capable accounts before touched premium accounts.
- [x] Borrowed unlimited sessions can be reclaimed by admitted premium requests.
- [x] Active premium sessions are never reclaimed for unlimited requests.
- [x] Quota exhaustion demotes accounts and quota reset can promote them back.
- [x] One-account and two-account pools follow the default reserve/warning behavior.
- [x] Session remaining lifetime is visible in scheduler state but is not an admission gate.
- [x] Scheduler state/reason codes explain reuse, creation, queueing, burst, borrow, reclaim, and reject decisions.
- [x] Tests cover core, burst, max rejection, low-tier reserve, current-window history, reset, small-pool defaults, and failure classification.

## Notes

- This phase is the largest behavior change and should start after phase timing and the smaller full-session acquisition fix are in place.
- Implemented a provider-owned FreeBuff scheduler behind a generic `channels.SessionScheduler` interface. Generic session/account layers only pass candidate accounts/sessions and preferred account IDs; FreeBuff owns premium/unlimited policy.
- Added configurable scheduler defaults through `SchedulerConfig` and env keys: `FREEBUFF_PREMIUM_CORE_RATIO`, `FREEBUFF_PREMIUM_MAX_RATIO`, `FREEBUFF_UNLIMITED_RESERVE_RATIO`, `FREEBUFF_UNLIMITED_MIN_RESERVE_ACCOUNTS`, `FREEBUFF_PREMIUM_BURST_QUEUE_THRESHOLD`, `FREEBUFF_PREMIUM_QUEUE_TIMEOUT_MS`.
- Added `/api/admin/freebuff/scheduler` for account pool/state, core/max/reserve limits, queue pressure, warnings, reason codes, and session remaining lifetime.
- Added local capacity sentinel `channels.ErrCapacityLimited`; proxy handlers translate it to HTTP `429`.
- Verified targeted packages with `go test ./internal/channels/freebuff ./internal/session ./internal/accounts ./internal/api -count=1`.
- Verified repository checks with `go test ./...`, `go vet ./...`, and `git diff --check`.
