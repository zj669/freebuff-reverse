# Optimize FreeBuff call latency and phase timing

## Goal

Reduce the perceived and measured latency of FreeBuff/Codebuff-backed model calls, especially streaming `/v1/messages`, while adding enough phase-level timing to prove where time is spent.

The optimization should make non-essential upstream side effects best-effort and asynchronous wherever technically safe. ADS calls are explicitly allowed to be asynchronous. Finalization and health checks may also be asynchronous if request accounting, lease release, and operator visibility remain correct.

This is the parent roadmap task. Implementation is split into child tasks so each phase can be designed, implemented, verified, and rolled back independently.

## Child Task Roadmap

1. `05-16-freebuff-phase-timing-observability`
   - Add request phase timing storage, admin API exposure, generic timing trace, and first real content timing.
   - This phase must land first because every later optimization needs before/after evidence.

2. `05-16-freebuff-session-saturation-acquisition`
   - Fix the current behavior where session acquisition may wait behind a single full session even when another account/session could serve the request.
   - This is the smallest direct fix for "session 满载时不必要等待单个 session".

3. `05-16-freebuff-async-side-effects`
   - Move ADS and safe FreeBuff side effects off the critical path.
   - Make finalization non-blocking or strictly bounded while keeping accounting visible.

4. `05-16-freebuff-premium-account-scheduler`
   - Introduce the FreeBuff-first premium/unlimited scheduler.
   - Implement dynamic pools, current-window premium history, core/max account ratios, premium queueing, 429 rejection, low-tier reserve, borrowed unlimited reclaim, and reason-coded decisions.

5. `05-16-freebuff-transport-simulation-tuning`
   - Evaluate request-scoped or profile-keyed transport reuse.
   - Add scheduler simulation/offline replay and tuning outputs before aggressive production defaults.

6. `05-16-freebuff-frontend-account-pools-dashboard`
   - Refactor the whole admin frontend into a FreeBuffReverse-native operations console now that channel routing is no longer the product model.
   - Consolidate duplicate account/session/monitoring/log views and display account pools, account scores, scheduler decisions, selected account per session, RPM/TPM, and traffic diagnostics.

## Phase Order

Implementation order should be:

```text
observability
  -> session saturation acquisition
  -> async side effects
  -> premium scheduler
  -> transport reuse / simulation / tuning
  -> frontend operations console refactor
```

The session saturation acquisition fix is the next implementation phase because it directly targets the current bottleneck where requests can wait behind a full single session instead of using another eligible account/session. Async side effects should follow it. The premium scheduler may be started after session saturation if the phase timing and decision logs are already present. Transport reuse should not block the scheduler unless measured timing shows repeated TLS setup dominates control-plane latency. The frontend operations console should start after the backend scheduler state, account-score, and enriched session/metrics response contracts are stable enough to render without misleading browser-side inference.

## User Value

- Calls should feel closer to a direct provider API: faster first real content, less post-stream tail latency, fewer avoidable waits behind side-effect calls.
- Operators should be able to see whether a slow request was delayed by session acquisition, FreeBuff run setup, ADS, upstream TTFB, stream generation, stream rewriting, finalization, or queueing.
- The system should avoid optimizing blindly; every major latency phase must be observable from request logs or admin usage event data.

## Confirmed Facts

- Current request logs show `deepseek/deepseek-v4-pro` `/v1/messages` stream success rows averaging about `23s` total latency, with about `4.5s` average first response latency. The remaining time is mostly stream generation/pump and tail work.
- `first_response_ms` currently measures time until upstream response headers are available, not first real assistant content. A synthetic Anthropic `message_start` may be flushed before meaningful content.
- The product direction is now FreeBuff-only; future work may remove multi-channel abstractions when they block a better FreeBuff scheduler or admin contract.
- The FreeBuffReverse rewrite has no legacy compatibility requirement while the project is still in active development. Prefer clean FreeBuff-specific frontend/backend contracts over old channel-first routes, duplicated pages, compatibility shims, or preserved response shapes.
- Premium history for scheduling means "created a premium session inside the current premium quota window", not all-time history. All-time history is only a fallback tie-break when current-window data is unavailable.
- FreeBuff stream preparation currently performs several synchronous upstream calls before the main chat request:
  - ADS with the user message.
  - parent run creation.
  - child run creation.
  - child step record.
  - child run finish.
  - parent step record.
- FreeBuff finalization currently runs after the stream pump and before usage is recorded/released, adding tail latency to request completion.
- The transport creates a new TLS client for each upstream request and closes idle connections after each response, so control-plane call chains pay repeated connection setup cost.
- Channel config currently supports `max_concurrent_per_session` and `wait_on_full`; the session manager can wait on an existing full session instead of quickly using another eligible account/session.

## Requirements

- Add phase timing for both buffered and streaming calls.
- Track at least these phases where applicable:
  - `session_acquire_ms`
  - `prepare_total_ms`
  - `freebuff_ads_ms`
  - `freebuff_run_setup_ms`
  - `transport_ttfb_ms`
  - `first_content_ms`
  - `stream_pump_ms`
  - `stream_rewrite_ms`
  - `finalize_ms`
  - `async_enqueue_ms`
  - `total_ms`
- Preserve the existing `latency_ms`, `first_response_ms`, token usage, model attribution, response class, and quota accounting behavior.
- Add a durable way to expose per-request phase timings through request log storage and admin usage event APIs.
- Make ADS calls best-effort asynchronous so they no longer block the main chat request path.
- Move other non-essential FreeBuff side effects to asynchronous execution when they do not provide data required by the main chat request.
- Keep any side effect that produces required request data synchronous unless a verified replacement exists. For example, parent run creation may remain synchronous if the chat request requires a server-created `run_id`.
- Make finalization non-blocking or bounded so stream completion is not held hostage by slow run accounting calls.
- Background/asynchronous work must be bounded, context-aware, and must not leak goroutines under load.
- Async errors must be visible in process logs and, where feasible, request phase metadata without leaking credentials.
- Improve session selection so a full preferred session does not unnecessarily serialize requests when another eligible account/session can serve the same selection key.
- Add a FreeBuff premium-session admission policy that balances premium model latency against scarce daily premium session starts and reserved account capacity for unlimited models.
- Replace the previous purely generic session scheduling model with a FreeBuff-first scheduler if needed. The scheduler should own account lifecycle, premium/unlimited pool assignment, quota-aware account selection, and model-bound session admission.
- Do not preserve legacy frontend/backend compatibility for old channel-first abstractions when implementing FreeBuffReverse scheduler/admin contracts. Update consumers and tests to the new contract instead of adding dual shapes or compatibility adapters.
- Maintain two logical account pools:
  - premium-capable pool: accounts with premium session-start quota remaining or active matching premium sessions;
  - unlimited/low-tier pool: accounts whose premium quota is exhausted until reset, accounts explicitly reserved for low-tier cold starts, and accounts otherwise not eligible for new premium starts.
- Account pool membership is dynamic. A premium-capable account that exhausts its account-bound premium quota should automatically fall into the unlimited/low-tier pool after its active premium session ends or expires.
- Premium account selection should prefer reusing or further consuming accounts that are already partially spent before touching fresh premium-ready accounts, so premium quota burn-down is concentrated instead of spread thinly across every account.
- Premium and unlimited overflow selection should move in opposite directions:
  - premium session creation prefers accounts that already created premium sessions in the current quota window or have partially spent premium quota;
  - unlimited scheduling, when the low-tier pool lacks capacity, prefers premium-capable accounts that have not created premium sessions in the current quota window.
- Premium-session admission must support configurable core and maximum account ratios:
  - below the core premium account ratio, matching premium requests may create new premium sessions immediately;
  - above the core ratio, matching premium requests should queue/reuse existing sessions first;
  - when queue pressure crosses a configurable threshold, the system may create more premium sessions until the maximum premium account ratio is reached;
  - after the maximum ratio is reached, requests that cannot acquire capacity within the configured limit must fail as HTTP `429` with a clear log classification.
- Premium admission and account selection must be explainable. Logs or admin/debug data should show pool state, current-window premium history, queue pressure, selected account/session reason, and rejection reason without exposing credentials.
- Small account pools must have explicit safeguards or overrides so ratio rounding does not accidentally make premium capacity or unlimited fallback capacity unusable.
- Premium session remaining lifetime is diagnostic only. Do not block or deprioritize a matching premium session only because it is near expiry; upstream is expected to finish the last accepted request before disconnecting. Continue exposing `session_remaining_ms` and `session_expires_at` for operator visibility.
- Small account pool defaults are:
  - keep `unlimited_min_reserve_accounts = 1` whenever at least two active accounts exist;
  - allow the only account in a one-account pool to serve premium when premium is enabled, but emit a clear `no_unlimited_reserve` warning;
  - for two-account pools, default to at most one premium-active account and one unlimited fallback;
  - for pools with three or more active accounts, apply the configured ratio while still preserving the minimum unlimited reserve.
- Quota reset boundaries must refresh account state so `premium_depleted` accounts can return to premium-ready after reset and stale quota snapshots do not permanently skew scheduling.
- Unlimited models must remain able to create/reclaim sessions freely on non-premium-reserved capacity and must not be starved because all accounts were occupied by premium sessions.
- Unlimited-model scheduling must first use the unlimited/low-tier pool; only if that pool lacks capacity may it borrow from premium-capable accounts, and borrowed unlimited sessions must remain reclaimable by admitted premium requests.
- Active matching premium sessions should be reused even if the account's daily premium start quota is exhausted; the scarce resource is new premium session starts, not requests inside an already-active premium session.
- Active premium sessions must not be reclaimed for unlimited-model requests.
- Evaluate connection reuse for transport profiles or provide a measured reason not to reuse, because repeated control-plane calls currently create new TLS clients.
- Maintain provider boundary rules: FreeBuff-specific grammar stays under `internal/channels/freebuff`; generic orchestration remains provider-agnostic.
- Keep lease lifecycle correct: every acquired lease is released exactly once on every path.

## Acceptance Criteria

- [ ] Request logs persist phase timing metadata for successful, failed, buffered, and streaming requests.
- [ ] `/api/admin/usage/events` returns phase timing metadata for recent request rows without breaking old rows.
- [ ] Streaming `/v1/messages` records both `first_response_ms` and first real content timing.
- [ ] ADS calls are no longer on the critical path for `PrepareStreamOutbound` / `PrepareOutbound`.
- [ ] FreeBuff finalization no longer delays stream completion beyond a small bounded enqueue/cleanup cost.
- [ ] Async side effects use bounded concurrency or a bounded queue and respect shutdown/cancellation behavior.
- [ ] Session acquisition can use another eligible FreeBuff account/session instead of always waiting on a saturated existing session.
- [ ] Premium models obey configured core/max account ratios and queue expansion thresholds.
- [ ] Premium admission supports small account pool overrides and preserves at least the configured unlimited fallback capacity.
- [ ] Accounts transition between premium-capable and unlimited/low-tier pools based on premium quota exhaustion/reset and active premium session expiry.
- [ ] Quota reset refresh can promote previously depleted accounts back to premium-ready.
- [ ] Premium account selection uses a quota burn-down strategy that prefers partially spent premium accounts over fresh premium-ready accounts when creating new premium sessions.
- [ ] Premium session remaining lifetime is exposed for diagnostics but is not used as an admission gate.
- [ ] Scheduler decisions emit sanitized reason codes for reuse, creation, queueing, burst expansion, borrowing, reclaim, and rejection.
- [ ] Unlimited model calls use the unlimited/low-tier pool first and borrow premium-capable accounts only when the low-tier pool is insufficient.
- [ ] Low-tier overflow borrowing prefers premium-capable accounts with no premium session history in the current quota window before accounts that have already created premium sessions.
- [ ] Borrowed unlimited sessions are marked as reclaimable and can be reclaimed by admitted premium requests without touching active premium sessions.
- [ ] Unlimited model calls still have reserved account capacity when premium demand reaches the configured maximum.
- [ ] Premium capacity rejection returns HTTP `429`, records a request log entry, and process-logs the admission reason without credentials.
- [ ] Admin UI is FreeBuffReverse-native and exposes premium-capable pool size, low-tier pool size, account scores, admission ratios/effective limits, queue pressure, selected account per session, borrowed unlimited sessions, RPM/TPM, and reason-coded scheduling decisions.
- [ ] Tests cover phase timing persistence, admin event serialization, async ADS behavior, async finalization behavior, stream first-content measurement, and session acquisition under full-session conditions.
- [ ] Tests cover premium admission below core, queued between core and max, expansion after queue threshold, rejection at max, and unlimited fallback preservation.
- [ ] Existing token accounting and quota updates still happen exactly once for streaming and buffered success paths.
- [ ] No bearer tokens, credentials, raw auth payloads, or `credential_enc` values are written to request logs or process logs.

## Out Of Scope

- Replacing FreeBuff/Codebuff with a direct official provider API.
- Removing provider run/session semantics that are required for upstream acceptance.
- Implementing provider retries or fallback routing beyond the session selection changes needed for latency.
- Generic marketing-style frontend redesign. FreeBuffReverse operational frontend consolidation is tracked in `05-16-freebuff-frontend-account-pools-dashboard`.

## Open Questions

- Resolved: phase timings stay backend/API-first until the FreeBuffReverse `Traffic` page renders them. Do not add one-off rendering to the old Monitoring UI.
- Resolved: small account pools keep one unlimited fallback when possible; a one-account pool may serve premium but must expose a `no_unlimited_reserve` warning.
