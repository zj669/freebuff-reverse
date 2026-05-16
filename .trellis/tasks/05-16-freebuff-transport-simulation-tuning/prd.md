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

- [ ] Transport reuse is implemented behind a safe boundary or explicitly rejected with measured findings.
- [ ] Simulation can run locally against sample/historical inputs.
- [ ] Simulation compares at least two premium ratio configurations.
- [ ] Defaults are documented based on observed trade-offs.
- [ ] Optional admin/debug display does not expose credentials or raw prompts.

## Notes

- This phase should not block the first scheduler implementation, but it should happen before relying on aggressive defaults in production.
