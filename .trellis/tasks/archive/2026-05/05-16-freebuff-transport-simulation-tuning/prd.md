# FreeBuff transport simulation tuning

## Goal

Reduce residual FreeBuff control-plane latency and make scheduler defaults evidence-based through transport reuse evaluation and offline tuning.

This is phase 5 of `05-16-freebuff-call-latency-phase-timing`.

## Scope

- Request-scoped or profile-keyed transport reuse evaluation.
- Scheduler simulation/offline replay.
- Default ratio tuning.
- Optional admin/debug display improvements for scheduler state and phase timing.

Out of scope:

- Initial phase timing storage.
- Core premium scheduler implementation.
- Provider replacement.

## Requirements

- Evaluate whether repeated FreeBuff control-plane calls can safely reuse a TLS client/profile inside one inbound request or across compatible profiles.
- If reuse is implemented, it must preserve timeout and close behavior and be configurable if anti-detection risk is uncertain.
- If reuse is rejected, document measured evidence and reason.
- Add a scheduler simulation/offline replay harness using historical request logs and synthetic account/quota states.
- Simulation should compare premium ratio/default choices before aggressive production defaults.
- Useful simulation outputs:
  - premium wait percentiles;
  - premium `429` count;
  - unlimited starvation count;
  - account premium quota burn distribution;
  - fresh premium account preservation;
  - borrowed unlimited reclaim count.
- Optional admin UI/API improvements should expose scheduler state and phase timing without large frontend redesign.

## Acceptance Criteria

- [x] Transport reuse is implemented behind a safe boundary or explicitly rejected with measured findings.
- [x] Simulation can run locally against sample/historical inputs.
- [x] Simulation compares at least two premium ratio configurations.
- [x] Defaults are documented based on observed trade-offs.
- [x] Optional admin/debug display does not expose credentials or raw prompts.

## Notes

- This phase should not block the first scheduler implementation, but it should happen before relying on aggressive defaults in production.
- Implemented request-scoped transport reuse behind `TRANSPORT_REQUEST_REUSE=true`, legacy alias `FREEBUFF_TRANSPORT_REUSE=true`, or `FREEBUFF_TRANSPORT_REUSE_SCOPE=request`. Reuse is disabled by default; only profiles with provider-owned `ReuseKey` participate.
- FreeBuff control-plane reuse keys are credential-hash scoped and redacted, so a scoped TLS client cannot cross accounts inside a request.
- Added `cmd/freebuff-scheduler-sim`, a built-in deterministic sample, and `scripts/freebuff_scheduler_sim_sample.json` for local replay. The simulator compares at least two configs and reports premium waits, premium `429`, unlimited starvation/borrow, reclaim count, quota burn distribution, and fresh premium preservation.
- Defaults remain conservative until operators run the sample or historical replay: core `0.35`, max `0.70`, reserve `0.25`, min reserve `1`, burst threshold `2`, queue timeout `1500ms`.
- Sample replay shows the intended trade-off: a conservative `max=0.50` config preserves two fresh premium accounts and avoids unlimited starvation but rejects three premium requests; a balanced `max=0.75`/burst-threshold `1` config lowers premium rejects to one but burns all fresh premium accounts and starves one unlimited request.
- No new admin/debug frontend rendering was added in this phase; the existing sanitized `/api/admin/freebuff/scheduler` and request-log `phase_timings` cover backend visibility without exposing credentials or raw prompts.
