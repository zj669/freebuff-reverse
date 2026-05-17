# FreeBuff scheduler strategy implementation audit

## Goal

Audit whether the FreeBuff scheduler and session manager fully implement the operator strategy restated by the user on 2026-05-17.

The audit must compare the intended scheduling economics against the current code, tests, admin API, and UI contract. If gaps are found, record whether they are already fixed, need immediate implementation, or should become follow-up work.

## Background

FreeBuff account/session economics:

- One account can have only one upstream FreeBuff session at a time.
- One upstream FreeBuff session is bound to exactly one model.
- A session can live for at most one hour.
- When a session ends, the upstream provider is expected to finish the accepted conversation before disconnecting.
- Low-tier/unlimited models can create sessions without daily creation limits.
- Premium/high-tier models share a daily account-bound creation quota of 5 premium session starts.

The scheduler must use these economics to avoid wasting scarce premium session starts while still preserving low-tier throughput.

## Intended Strategy

### Account Pools

- Every refreshed account starts the day in the premium/high-tier pool when premium quota is available or unknown-but-eligible.
- Accounts move dynamically between:
  - `premium_capable` / high-tier pool;
  - `low_tier` / unlimited pool.
- Accounts whose premium start quota is depleted should move to the low-tier pool after their active premium session ends or expires.
- Accounts should move back to the premium pool after quota reset/refresh confirms premium capacity.

### Premium Model Scheduling

- Premium sessions are treated like a bounded thread pool over accounts.
- Reuse active same-model premium sessions before creating any new premium session.
- If active premium-bound accounts are below the configured core ratio, create new premium sessions for concurrency.
- Once active premium-bound accounts reach the core ratio, requests should enter a waiting/reuse path.
- If the waiting queue reaches the configured burst threshold, create additional premium sessions until the configured maximum ratio is reached.
- If the maximum premium ratio is reached and no reusable capacity becomes available within the configured wait, reject with HTTP `429`, not generic upstream failure.
- Premium queue pressure must be scoped per premium model/selection key because sessions are model-bound.

### Premium Account Selection

- For new premium session creation, prefer accounts that have already created premium sessions in the current premium quota window.
- Prefer accounts with known quota snapshots over unknown snapshots.
- Prefer the smallest positive remaining premium quota so already-burned accounts are consumed first.
- Fresh premium-capable accounts should be preserved until needed.
- This concentrates premium burn-down so accounts can cleanly fall into the low-tier pool instead of spreading partial premium usage across every account.

### Low-Tier/Unlimited Scheduling

- Low-tier/unlimited model sessions are unlimited and may be created for concurrency without the premium ratio gate.
- Low-tier scheduling should use the low-tier pool first.
- If the low-tier pool has no available account/capacity, unlimited scheduling may borrow from the premium pool.
- Borrowing from the premium pool should prefer premium-capable accounts with no current-window premium history.
- Accounts with current-window premium history should be the last resort for unlimited overflow.
- Unlimited sessions are allowed to switch/reclaim because they do not consume premium starts.
- Active premium sessions must not be reclaimed for unlimited traffic.

### Observability

- Backend owns authoritative account pool, account state, score, score reasons/components, premium quota-window history, queue/admission state, selected account per session, selection reason, and borrowed/reclaimable state.
- Frontend must render backend scheduler facts and explicit `unknown` / `unavailable`; it must not invent scores or final scheduler decisions in the browser.
- Account Pools should expose account score, score reasons, pool/state, premium quota window, sessions, cooldown/failure pressure, and last scheduler decision.
- Sessions should expose selected account, model, quota group, pool/state, selection score/reason, concurrency, expiry/remaining lifetime, borrowed/unlimited, and reclaimable flags.

## Requirements

- Re-read the archived scheduler PRDs/designs and the current backend/frontend FreeBuffReverse specs.
- Audit `internal/channels/freebuff/scheduler.go` against every strategy rule above.
- Audit `internal/session/manager.go` and FreeBuff adapter session creation/reclaim behavior against reuse/reclaim rules.
- Audit `/api/admin/freebuff/scheduler` response shape against score/session/queue observability requirements.
- Audit Account Pools and Sessions UI consumption to ensure it renders backend facts and does not infer scheduler decisions in the browser.
- Identify any incomplete implementation as one of:
  - implemented and tested;
  - implemented but missing test/observability;
  - partially implemented;
  - missing;
  - risky behavior requiring redesign.
- Do not change provider economics, model catalog exposure, or `/v1/models` behavior as part of the audit unless a separate implementation step is explicitly approved or already required by this task.

## Acceptance Criteria

- [ ] Audit matrix covers all intended strategy bullets in this PRD.
- [ ] Premium core/max/queue/burst/429 behavior is verified against code and tests.
- [ ] Premium account burn-down ordering is verified against code and tests.
- [ ] Low-tier first and premium-pool overflow ordering is verified against code and tests.
- [ ] Premium session reuse priority is verified.
- [ ] Low-tier session reclaim/switch behavior is verified, including whether local state is marked ended only when upstream release has actually happened.
- [ ] Active premium sessions are verified as non-reclaimable for unlimited traffic.
- [ ] Scheduler score, score reasons, score status/band, session selection score/reason, and per-model queue fields are verified in backend API shape.
- [ ] Frontend Account Pools and Sessions behavior is verified to render backend-owned scheduler facts without browser-side score inference.
- [ ] Any remaining gap has a concrete file/line reference, severity, and recommended fix.
- [ ] Validation commands are recorded with pass/fail result.

## Notes

- This is an audit task first. Implementation may follow immediately for narrowly scoped gaps, but the first output should be an evidence-backed matrix.
- The user's restated strategy is authoritative for this task; older archived PRDs should be used as historical context, not as a reason to weaken the current strategy.
