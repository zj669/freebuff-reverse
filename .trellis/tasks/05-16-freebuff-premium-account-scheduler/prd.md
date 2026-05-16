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
- Requests rejected by local premium capacity policy must return HTTP `429`, not generic `502`.
- Scheduler decisions must emit sanitized reason codes and state data.
- Quota reset must promote depleted accounts when refreshed capacity is available.
- Near-expiry premium sessions should not accept new long-running work below configured remaining-lifetime floor.

## Acceptance Criteria

- [ ] Premium session creation below core happens immediately when no matching session has capacity.
- [ ] Between core and max, premium requests queue/reuse first and create burst sessions only after queue pressure threshold.
- [ ] At max, premium requests wait only within configured limit and then return `429`.
- [ ] Premium account selection burns down current-window touched accounts before fresh accounts.
- [ ] Unlimited selection uses low-tier pool first and borrows fresh premium-capable accounts before touched premium accounts.
- [ ] Borrowed unlimited sessions can be reclaimed by admitted premium requests.
- [ ] Active premium sessions are never reclaimed for unlimited requests.
- [ ] Quota exhaustion demotes accounts and quota reset can promote them back.
- [ ] Scheduler state/reason codes explain reuse, creation, queueing, burst, borrow, reclaim, and reject decisions.
- [ ] Tests cover core, burst, max rejection, low-tier reserve, current-window history, reset, TTL gate, and failure classification.

## Notes

- This phase is the largest behavior change and should start after phase timing and the smaller full-session acquisition fix are in place.
