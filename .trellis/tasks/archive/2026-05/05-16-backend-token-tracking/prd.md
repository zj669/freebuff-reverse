# 01 · Backend — token tracking + RPM/TPM metrics endpoint

> Child of `05-16-account-metrics-and-quota`. Cross-cutting design (§3 TokenCounter contract, §4 aggregator algorithm, §6 endpoint shape) lives in the parent's `design.md`. This PRD lists only what *this* task owns.

## Goal

Plumb optional per-channel token accounting through `Runner.Execute` into the request log AND a new in-memory sliding-window aggregator, then expose those windows via `GET /api/admin/metrics`. Existing adapters (none today; see `internal/channels/registry.go`) keep working unchanged — the `TokenCounter` capability is an **optional sub-interface**, not an addition to `ChannelAdapter`.

## Scope

In scope:

### New code

- `internal/channels/contract.go` — add `TokenCounter` optional interface (signature in parent design.md §3).
- `internal/metrics/aggregator.go` (new package) — `Aggregator` type with `Observe(channelID, accountID string, tokens int)` and `Snapshot(window time.Duration) []Row` per parent design.md §4. Use `sync.RWMutex`; no goroutines.
- `internal/metrics/aggregator_test.go` — unit tests for: empty snapshot returns nil/empty slice; single observe → matching RPM=1 / TPM=tokens; second-bucket rollover within the 1-minute window; minute-bucket rollover within the 1-hour window; sorted output capped at 500 rows.

### Modified code

- `internal/orchestration/runner.go` — after `transport.Do`, type-assert `adapter` to `channels.TokenCounter`; if implements, call `TokenUsage`. Pass `(tokensIn, tokensOut)` to `r.logResult` and to `metrics.Aggregator.Observe(channelID, accountID, tokensIn+tokensOut)` (only when `class == ClassOk`).
- `internal/logs/repo.go` — `Entry` gains `TokensIn`, `TokensOut int` (JSON tags `tokens_in`, `tokens_out` — omitempty). `Append` accepts them; `flushOnce` writes them. `List` scans them.
- `internal/storage/schema.sql` — add `tokens_in INTEGER` and `tokens_out INTEGER` to `request_logs` table block (for fresh-DB parity).
- `internal/storage/sqlite.go` — add `applyAdditiveMigrations(db)` invoked after the schema Exec (parent design.md §2). For this child, the function only adds the `request_logs` columns; Child 02 may add to the same function later.
- `internal/api/admin_handler.go` — new `(h *AdminHandler) ListMetrics(w, r)` reading `?window=1m|1h` (default `1m`), calls `metrics.Aggregator.Snapshot`, writes JSON array.
- `internal/api/router.go` — `mux.HandleFunc("GET /api/admin/metrics", admin.ListMetrics)`.
- `cmd/gateway/main.go` — instantiate `metrics.NewAggregator()`, pass it into `orchestration.NewRunner(...)` (Runner signature grows; or use a setter — your call, justify in code) and into `api.NewAdminHandler(...)`.

Out of scope:

- Implementing `TokenCounter` for any concrete channel adapter (none exist; this is generic plumbing).
- Persisting metrics across restarts.
- Authentication on `/api/admin/metrics` (consistent with rest of admin API).

## Constraints

- `Aggregator.Observe` is hot-path code (called on every successful proxy request). Keep it O(1) and lock-light: use `sync.RWMutex` with write lock only during bucket allocation; reads (Snapshot) use RLock.
- `Aggregator.Snapshot` is bounded: cap output at 500 rows sorted by RPM desc (parent design.md §9 Q5). Document in code.
- Memory bound: aggregator state must be O(channels × accounts × constant). Each ring is ~2 KB; 1000 keys → 2 MB. No eviction policy in v1 (acceptable).
- `Runner` signature change must NOT break the parameter order in any place that already constructs it (search `orchestration.NewRunner(` repo-wide before changing).
- `logs.Entry`'s new fields are `omitempty` so JSON consumers without them keep working.
- Schema migration via `ALTER TABLE ADD COLUMN` is idempotent (the helper checks `pragma_table_info` first per parent design.md §2).
- No new external Go dependencies. `time`, `sync`, `database/sql` stdlib only.

## Acceptance Criteria

- [ ] `go build ./cmd/gateway` exits 0.
- [ ] `go vet ./...` clean.
- [ ] `go test ./internal/metrics/...` passes; aggregator unit tests cover the cases listed above.
- [ ] `go test ./...` (full suite) stays green (existing tests untouched).
- [ ] On a fresh DB: `storage.Open` succeeds; `pragma_table_info(request_logs)` includes `tokens_in` and `tokens_out`.
- [ ] On a pre-existing DB (snapshot the current dev DB, run binary against it): `storage.Open` succeeds without error; the migration helper adds the columns. Re-running is a no-op.
- [ ] `GET /api/admin/metrics?window=1m` on a freshly seeded gateway returns `[]`.
- [ ] `GET /api/admin/metrics?window=1m` after 3 simulated proxy requests through a registered adapter returns one row with `rpm=3`, `tpm` matching the adapter's `TokenUsage` sum (or 0 if no `TokenCounter`). To simulate without a real adapter, write a one-shot test adapter that returns fixed values; document the test command in `research/`.
- [ ] `GET /api/admin/metrics?window=1h` returns the same row with `rpm=3` (since 3 < 60s).
- [ ] `request_logs` rows inserted by `Runner` carry `tokens_in/out` when the adapter is a `TokenCounter`, and `NULL` otherwise. Verify via `sqlite3` query.
- [ ] Unknown `window` value (e.g. `?window=5m`) responds with 400 + `{"error": "invalid window"}` (or returns the `1m` default — pick one, document in code).

## Risk

- **`time.Now()` in hot path**: cheap but worth caching once per `Observe` call to avoid two reads.
- **Lazy bucket clearing**: when a key sees observations after 90 seconds of silence, the aggregator must zero out 60 buckets (capped). Document this in code; ensure tests exercise the cap.
- **Floating-point trap**: avoid `float64` math in the aggregator. All counts are `int`/`int64`.
- **Runner signature**: introducing a 5th constructor param to `NewRunner` ripples to `cmd/gateway/main.go`. Verify with `grep -rn "orchestration.NewRunner" .` before changing.

## Notes

- The aggregator's `Observe` happens AFTER `transport.Do` succeeds, NOT before. Failed requests do not bump RPM (they're noise, not throughput).
- Token count of 0 from `TokenUsage` (`ok = false`) means "adapter declined to count this request" — record `NULL` in logs and skip TPM contribution but still count it as 1 RPM.
- Document this PRD's spec deviations (if any) in `research/` so the parent's eventual `update-spec` task can capture them.
