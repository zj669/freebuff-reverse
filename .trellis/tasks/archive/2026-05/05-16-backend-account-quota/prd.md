# 02 · Backend — account-level quota caps

> Child of `05-16-account-metrics-and-quota`. Cross-cutting design (§5 quota gate, §7 wire format, §9 Q1 token-vs-request quota choice) lives in the parent's `design.md`. This PRD lists only what *this* task owns.

## Goal

Add a per-account quota budget (`total / period / used / period_start`) enforced inside `Pool.ReserveSlot`. When configured and exhausted, requests fail fast at HTTP 503 with `{"error": "quota exceeded"}`. Period rolls over automatically (day / week / month, UTC-aligned). Account CRUD endpoints accept and return the new fields.

## Scope

In scope:

### Modified code

- `internal/accounts/record.go` — `Record` grows four fields per parent design.md §7. JSON tags exposed by `accountView`.
  - `QuotaTotal       int64  json:"quota_total"`
  - `QuotaPeriod      string json:"quota_period"`     // "" | "day" | "week" | "month"
  - `QuotaUsed        int64  json:"quota_used"`
  - `QuotaPeriodStart int64  json:"quota_period_start"`
- `internal/storage/schema.sql` — add the 4 new columns to the `accounts` block (for fresh-DB parity). No `CHECK` constraint (SQLite-portable; Go validates).
- `internal/storage/sqlite.go` — add the account-related lines to `applyAdditiveMigrations(db)` (parent design.md §2). May coexist with Child 01's additions; whichever child lands first introduces the helper; the second appends its lines.
- `internal/accounts/repo.go`:
  - `accountColumns` const grows with the four columns.
  - `Create` / `Update` / `scanRow` read/write them.
  - New: `IncrementQuotaUsed(id string, by int64) error` — `UPDATE accounts SET quota_used = quota_used + ? WHERE id = ?`.
  - New: `RollQuota(id string, periodStart int64) error` — `UPDATE accounts SET quota_used = 0, quota_period_start = ? WHERE id = ?`.
- `internal/accounts/pool.go`:
  - Define `var ErrQuotaExceeded = errors.New("accounts: quota exceeded")`.
  - In `ReserveSlot`, after the cooldown check: if `r.QuotaTotal > 0`, compute `end := periodEnd(r.QuotaPeriodStart, r.QuotaPeriod, now)`. If `now.After(end)` → call `RollQuota` (set `start = bucketStart(now, r.QuotaPeriod)`); refresh in-memory state. Then if `r.QuotaUsed >= r.QuotaTotal` → skip this account.
  - When ALL accounts are skipped specifically because of quota (none cooldown, none over `maxPerAccount`, none inactive — just all over quota), return `ErrQuotaExceeded` rather than `ErrNoEligibleAccount`. (If you'd rather always return `ErrNoEligibleAccount` and let the caller introspect via a typed flag, that's also OK — document the choice.)
  - In `MarkResult(accountID, channels.ClassOk)` — increment quota via `Repo.IncrementQuotaUsed(accountID, 1)`. (Token-based increment from Child 01 is layered ON TOP, optional; see Notes.)
  - New helpers `periodEnd(start int64, period string, now time.Time) time.Time` and `bucketStart(now time.Time, period string) int64` per parent design.md §5.
- `internal/orchestration/runner.go`:
  - When `Pool.ReserveSlot` returns `ErrQuotaExceeded` (or `Manager.Acquire` propagates one), map to a 503 with body `{"error": "quota exceeded"}` at the API layer. The simplest path: have `Runner.Execute` return a typed error that `ProxyHandler.Handle` matches on.
- `internal/api/proxy_handler.go` — recognize the quota error type → 503; existing 502 fallback for everything else stays.
- `internal/api/admin_handler.go`:
  - `createAccountReq` gains `QuotaTotal int64 json:"quota_total"`, `QuotaPeriod string json:"quota_period"`.
  - `CreateAccount` populates `rec.QuotaTotal`, `rec.QuotaPeriod`, and `rec.QuotaPeriodStart = bucketStart(time.Now(), rec.QuotaPeriod)` if `QuotaTotal > 0` and `QuotaPeriod != ""`.
  - `UpdateAccount`: when caller sets `QuotaTotal > 0` AND the period changes (or quota was previously 0), reset `QuotaUsed = 0` and `QuotaPeriodStart = bucketStart(now, newPeriod)`. When caller sets `QuotaTotal = 0`, clear `QuotaPeriod = ""`, `QuotaUsed = 0`, `QuotaPeriodStart = 0`.
  - Validate `QuotaPeriod` ∈ `{"", "day", "week", "month"}`; reject otherwise with 400.

### New tests

- `internal/accounts/pool_test.go`:
  - `TestReserveSlotQuotaBlock` — account with `quota_used = quota_total` is skipped.
  - `TestReserveSlotQuotaRollover` — account with expired period gets rolled then accepted.
  - `TestReserveSlotErrQuotaExceeded` — single account, fully consumed quota, no cooldown → returns `ErrQuotaExceeded`.
- `internal/accounts/repo_test.go` — `TestCreateRoundTripWithQuota`, `TestUpdateClearsQuota`, `TestIncrementQuotaUsed`, `TestRollQuota`.

Out of scope:

- Token-based quota debit (Child 01 wires that on top once both land; you implement request-based: `by = 1`).
- UI for quota fields (Child 03 owns).
- Quota auditing / quota-history log.
- Negative-balance handling (we hard-reject at exactly `>=`).
- Hot-reload of quota on `UPDATE` while a session is mid-flight (the Pool reads from `Repo` on every `ReserveSlot`; that's good enough).

## Constraints

- **Idempotent migrations.** Re-running the binary against an already-migrated DB is a no-op.
- **Backward compatibility.** Existing accounts (any with `quota_total = 0/NULL`) must continue to be eligible without any quota-related side effect. Pool short-circuits the quota branch when `QuotaTotal == 0`.
- **UTC-aligned periods.** `bucketStart` always rounds to UTC midnight for day, UTC Monday 00:00 for week, UTC 1st-of-month 00:00 for month. Document the explicit UTC choice in code comments.
- **`Pool.mu` discipline.** Quota state is read via `Repo` (DB-backed, source of truth) inside `ReserveSlot` while `p.mu` is held. The `IncrementQuotaUsed` / `RollQuota` SQL calls happen with `p.mu` held — keep them fast (single `UPDATE`, no transaction nesting). If contention becomes an issue, drop `p.mu` during the SQL call and re-acquire — but only if measurements warrant it; not a v1 concern.
- **No new external Go deps.** `time`, `database/sql`, `errors` only.
- **`ChannelAdapter` interface is untouched** by this child (Child 01 owns that). Confirm by grep before submitting.

## Acceptance Criteria

- [ ] `go build ./cmd/gateway` exits 0.
- [ ] `go vet ./...` clean.
- [ ] `go test ./internal/accounts/...` passes; new tests cover all listed cases.
- [ ] `go test ./...` (full suite) stays green.
- [ ] On a fresh DB: `pragma_table_info(accounts)` includes `quota_total`, `quota_period`, `quota_used`, `quota_period_start`.
- [ ] On a pre-existing DB: same columns appear after first run; second run is a no-op.
- [ ] `POST /api/admin/accounts` with `{"quota_total": 5, "quota_period": "day", ...}` round-trips: `GET /api/admin/accounts` returns the same `quota_total` and `quota_period`, plus `quota_used = 0` and a non-zero `quota_period_start`.
- [ ] `PUT /api/admin/accounts/{id}` with `{"quota_total": 0}` clears `quota_period`, `quota_used`, `quota_period_start`.
- [ ] `PUT /api/admin/accounts/{id}` with an invalid `quota_period` (e.g. `"hour"`) returns 400.
- [ ] After 5 successful proxy requests with `quota_total = 5, quota_period = "day"`, the 6th request returns 503 with body `{"error":"quota exceeded"}`. (Requires either a registered test adapter or a unit test on `Pool.ReserveSlot` + integration smoke — your call; document in `research/`.)
- [ ] Advancing system time past the period end (via test fake clock or `RollQuota(id, oldStart - 1day)` setup) lets the next `ReserveSlot` pass through after rolling.

## Risk

- **Race between `MarkResult` and `ReserveSlot`** on the same account: both grab `p.mu`. Increment uses `UPDATE accounts SET quota_used = quota_used + ?` (atomic at SQL level), and the next `ReserveSlot` re-reads from DB, so no stale-quota bypass. Verify with a 2-goroutine stress test if time permits.
- **`MarkResult` is called on the goroutine that handled the request**; the increment SQL must not block long (`sqlite` with WAL is fine; one row update is sub-ms).
- **Existing `accountColumns` const** — touching it ripples through every `INSERT`/`UPDATE`. Grep for it before edit.
- **`accounts_pool.go` selection order** currently is `priority DESC, lastUsedAt ASC`. Quota check is orthogonal — it just shrinks the eligible set, doesn't reorder. Make sure you skip BEFORE the sort, not after.
- **Pool's eligibility log message** (if any) — when all accounts are quota-blocked, the existing `ErrNoEligibleAccount` path returns a generic message. The new `ErrQuotaExceeded` should win specifically when the quota-blocked count equals the inactive-or-cooldown-or-active count minus the inactive-or-cooldown count. Easy to get wrong; lean on tests.

## Notes

- Coordinate with Child 01 on `internal/storage/sqlite.go`'s `applyAdditiveMigrations`. Whichever child lands first introduces the function; the second appends its lines. No semantic conflict.
- Coordinate with Child 01 on `cmd/gateway/main.go` ordering. Child 01 introduces the `metrics.Aggregator` plumbing into `NewRunner`; this child does NOT need to touch main.go.
- When Child 01 also lands, a follow-up minor PR can change `MarkResult`'s quota increment from `by = 1` to `by = tokens_in + tokens_out` for accounts whose channel's adapter implements `TokenCounter`. That's out of scope here — keep it `by = 1`.
- Document any spec deviations in `research/`.
