# Implementation Plan

## Pre-Implementation Checks

- Read backend specs:
  - `.trellis/spec/backend/provider-integration-boundaries.md`
  - `.trellis/spec/backend/admin-usage-analytics.md`
  - `.trellis/spec/backend/quality-guidelines.md`
  - `.trellis/spec/backend/database-guidelines.md`
- Before editing each function/class/symbol, run GitNexus upstream impact analysis as required by `AGENTS.md`.
- Reuse existing `internal/usage`, `internal/logs`, `internal/storage`, and `internal/session` patterns before adding new abstractions.

## Ordered Work

1. Add phase timing storage.
   - Extend `logs.Entry` with JSON-safe phase metadata.
   - Add `phase_timings_json` to `internal/storage/schema.sql`.
   - Add additive migration in `internal/storage/sqlite.go`.
   - Extend log insert/list/scan paths.
   - Keep old rows readable.

2. Add admin API exposure.
   - Extend usage event response types to include phase timings.
   - Ensure JSON output is `{}` or omitted consistently for old rows.
   - Add tests for API event serialization.

3. Add generic request timing trace.
   - Create a small trace helper or add scoped runner helper methods.
   - Record `session_acquire_ms`, `prepare_total_ms`, `transport_ttfb_ms`, `finalize_ms`, `total_ms`.
   - Thread the trace into usage events and logs.

4. Add stream first-content timing.
   - Record semantic `first_content_ms` in FreeBuff Anthropic stream conversion.
   - Avoid counting synthetic `message_start`.
   - Add stream rewriter tests.

5. Make ADS asynchronous.
   - Refactor `sendAdsBeforeSession` and `sendAdsWithMessage` to enqueue best-effort work.
   - Bound concurrency/queue size.
   - Add sanitized process logging for async failures.
   - Test that prepare returns without waiting for slow ADS transport.

6. Make finalization non-blocking or bounded.
   - Copy all required finalization fields before enqueue.
   - Do not capture mutable lease state unsafely.
   - Ensure request log records main request outcome even if finalization is still running.
   - Test that slow `finishRun` does not delay stream completion.

7. Improve session acquisition under saturation.
   - Change acquisition to prefer any immediately available candidate session.
   - Avoid waiting on the first full session when another account/session can be created or used.
   - Preserve `wait_on_full` behavior when no other path is available.
   - Add manager tests for multiple sessions/accounts and full-session behavior.

8. Add FreeBuff-first account lifecycle and pool assignment.
   - Introduce a FreeBuff scheduler/admission component or an equivalent direct FreeBuff path.
   - Model dynamic states: `premium_hot`, `premium_ready`, `premium_unknown`, `premium_depleted`, `reserved_unlimited`, `unlimited_hot`, cooldown/auth failure.
   - Derive premium-capable and unlimited/low-tier pools from these states.
   - Persist or reconstruct pool state from accounts, runtime sessions, quota snapshots, and upstream session records.
   - Add tests for quota exhaustion demotion, quota reset promotion, active premium protection, and unlimited session reclaim.

9. Add FreeBuff premium admission controls.
   - Add config fields for `premium_core_account_ratio`, `premium_max_account_ratio`, queue expansion threshold, queue timeout, and unlimited reserve capacity.
   - Add optional small-pool overrides such as `premium_core_min_accounts`, `premium_max_min_accounts`, and `premium_max_accounts_override`.
   - Default one-account pools to allow premium with a `no_unlimited_reserve` warning.
   - Default two-account pools to at most one premium-active account and one unlimited fallback.
   - Enforce the premium cap globally by account across all `premium_shared` models, not per model.
   - Track queue pressure per premium selection key/model.
   - Create premium sessions immediately below core.
   - Queue between core and max until pressure threshold is reached.
   - Reject with HTTP `429` after max capacity and timeout/queue limit.
   - Ensure unlimited requests avoid active premium accounts and keep reserved fallback capacity.
   - Add tests for core creation, queued reuse, burst expansion, max rejection, quota exhaustion, and unlimited fallback preservation.

10. Add premium quota burn-down account selection.
   - When creating a new premium session, prefer accounts with the smallest positive remaining premium quota.
   - Prefer accounts with premium session history in the current quota window before fresh premium-ready accounts.
   - Prefer known quota snapshots over unknown quota snapshots.
   - Demote accounts to the low-tier pool when premium quota is exhausted.
   - Refresh quota snapshots around reset boundaries so accounts do not remain incorrectly depleted or ready.
   - Record session remaining lifetime for diagnostics, but do not reject or deprioritize matching premium sessions only because they are near expiry.
   - Preserve fresh premium-ready accounts until pressure requires them.
   - Add tests that premium starts concentrate on partially spent accounts rather than spreading across all accounts.

11. Add unlimited/low-tier scheduling.
   - Use `premium_depleted` and `reserved_unlimited` accounts first.
   - Borrow premium-capable accounts only when the low-tier pool lacks capacity.
   - When borrowing premium-capable accounts, prefer accounts with no current-window premium session history.
   - Use all-time premium history only as a secondary tie-break when current-window data is unavailable.
   - Ensure borrowed unlimited sessions remain reclaimable for admitted premium work.
   - Mark borrowed unlimited sessions explicitly and log reclaim reason codes.
   - Never reclaim active premium sessions for unlimited requests.
   - Add tests for low-tier cold start reserve, low-tier overflow borrowing, and opposite-direction premium/unlimited account selection.

12. Add scheduler observability and failure classification.
   - Emit compact decision reason codes for every account/session selection and rejection.
   - Expose sanitized scheduler state through logs or an admin/debug endpoint: pool, derived state, active model, quota group, current-window premium history, reset data, and last reason.
   - Distinguish account/auth failure, quota exhaustion, local premium capacity rejection, upstream busy/rate limit, model/session mismatch, and network timeout.
   - Add tests for state transitions and reason-code outputs.

13. Add queue fairness, timeout partitioning, and async reliability.
   - Use oldest wait age as a tie-break across premium model queues.
   - Separate timeouts for premium queue wait, session create/join, run setup, ADS enqueue, upstream TTFB, stream idle, and async finalization.
   - Add async queue metrics/logs for depth, drops, retries, and oldest item age.
   - Ensure ADS can drop/coalesce under pressure while finalization uses a safer bounded fallback.

14. Add scheduler simulation or offline replay.
   - Feed historical request logs and synthetic account/quota states into the scheduler.
   - Compare ratio defaults by premium wait percentiles, premium 429 count, unlimited starvation count, quota burn distribution, fresh premium account preservation, and borrowed-unlimited reclaim count.
   - Use results to tune default ratios before enabling aggressive production defaults.

15. Evaluate transport reuse.
   - Prototype profile-keyed or request-scoped TLS client reuse.
   - Add tests for timeout/close behavior if implemented.
   - If not implemented, write measured findings into the task notes before completion.

16. Run verification.
   - `go test ./...`
   - Targeted tests for `internal/orchestration`, `internal/channels/freebuff`, `internal/logs`, `internal/storage`, `internal/api`, and `internal/session`.
   - Manual or scripted local call to compare phase timings before/after if credentials/environment are available.

## Risky Files

- `internal/orchestration/runner.go`
- `internal/channels/freebuff/adapter.go`
- `internal/channels/freebuff/http.go`
- `internal/channels/freebuff/anthropic.go`
- `internal/transport/client.go`
- `internal/session/manager.go`
- `internal/channelconfig/repo.go`
- `internal/runtimeconfig/resolver.go`
- new `internal/freebuffscheduler` or equivalent FreeBuff-owned scheduling package
- `internal/logs/repo.go`
- `internal/usage/recorder.go`
- `internal/storage/schema.sql`
- `internal/storage/sqlite.go`
- `internal/api/admin_handler.go`

## Validation Targets

- Phase metadata round-trips through SQLite.
- Stream token usage remains terminal and recorded exactly once.
- Lease release happens exactly once on success, prepare failure, transport failure, stream pump failure, and async finalization enqueue failure.
- ADS failure does not fail the main request.
- Finalization failure does not leak credentials and does not block the client path longer than the configured bound.
- Session manager still respects account quota, max sessions per account, and `wait_on_full`.
- Premium admission never consumes the unlimited reserve when max premium ratio is reached.
- Premium admission returns a 429/capacity-limited path rather than surfacing as a generic 502.
- Premium quota burn-down preserves fresh premium-ready accounts under normal demand.
- Unlimited scheduling uses low-tier pool first and can reclaim borrowed unlimited sessions when admitted premium demand needs the account.
- Premium and unlimited overflow selection use opposite account-ordering preferences based on current-window premium history.
- Scheduler logs/admin state explain why an account was selected, queued, reclaimed, or rejected.
- Premium model queues do not starve each other when global premium capacity is exhausted or near max.
- Near-expiry premium sessions remain reusable when they match the requested premium model; remaining lifetime is diagnostic, not an admission gate.
- Quota reset refresh promotes depleted accounts back to premium-ready after reset.
- Async queues remain bounded and expose queue depth/drop/retry/oldest-age diagnostics.

## Rollback Points

- After phase metadata only: safe additive observability change.
- After async ADS: rollback if provider acceptance changes.
- After async finalization: rollback if run accounting integrity changes.
- After session acquisition changes: rollback if capacity or quota tests regress.
- Transport reuse should remain isolated behind a small implementation boundary or config gate.
