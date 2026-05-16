# Account Metrics & Quota — Execution Plan (parent)

> Parent orchestration. Each child's own `implement.md` (when added) covers step-by-step ordering inside that child.

---

## Phase 0 — Planning gate (current)

- [x] Parent + 3 children created and linked.
- [x] Parent `prd.md`, `design.md`, `implement.md` filled.
- [ ] Parent `implement.jsonl` + `check.jsonl` curated.
- [ ] Each child PRD filled.
- [ ] User reviews and approves before any `task.py start`.

**Gate**: do **not** start Child 01 / 02 until the user OK's this parent's three planning docs + at least Child 01's PRD (the one starting first).

---

## Phase 1 — Child 01: Backend token tracking + metrics endpoint

Triggers when: Phase 0 gate passed.

Owns (writes):
- `internal/channels/contract.go` — adds `TokenCounter` optional sub-interface.
- `internal/storage/sqlite.go` — adds `applyAdditiveMigrations` after schema apply.
- `internal/storage/schema.sql` — keep authoritative; new columns appear here too (so fresh DBs match).
- `internal/metrics/aggregator.go` (new package).
- `internal/logs/repo.go` — `Entry` grows `TokensIn`, `TokensOut`; `Append`/`List` write/read them.
- `internal/orchestration/runner.go` — type-assertion call to `TokenCounter`; passes tokens to logs.Append AND to `metrics.Aggregator.Observe`.
- `internal/api/admin_handler.go` — new `ListMetrics` handler.
- `internal/api/router.go` — route line for `GET /api/admin/metrics`.
- `cmd/gateway/main.go` — instantiates `metrics.Aggregator`, wires it into `Runner` and `AdminHandler`.

Cross-checks the parent runs after Child 01:

```bash
go build ./cmd/gateway
DB_PATH=/tmp/anyrev-c01.db ./gateway &
sleep 0.5
# Without traffic — should be []
curl -s 'http://localhost:8080/api/admin/metrics?window=1m' | jq
# Inspect schema
sqlite3 /tmp/anyrev-c01.db 'PRAGMA table_info(request_logs);' | grep -E 'tokens_in|tokens_out'
kill %1; rm -f /tmp/anyrev-c01.db*
```

Expected: `[]` and two new rows in `pragma_table_info`.

---

## Phase 2 — Child 02: Account quota gating (can parallel with Phase 1)

Owns (writes):
- `internal/accounts/record.go` — `Record` grows quota fields with JSON tags.
- `internal/accounts/repo.go` — `Create`/`Update`/`Get`/scan all read/write the new columns; new methods `IncrementQuotaUsed(id, by)`, `RollQuota(id, periodStart)`.
- `internal/accounts/pool.go` — `ReserveSlot` adds quota check; `MarkResult(ClassOk)` triggers increment; defines `ErrQuotaExceeded`. New helper `periodEnd(start, period)`.
- `internal/storage/sqlite.go` — same `applyAdditiveMigrations` may already be done by Child 01; if Child 02 runs first, it adds the function and the account-related lines. If both children touch this file, they coordinate via the shared file ownership note (see Conflict Resolution below).
- `internal/storage/schema.sql` — adds the 4 new columns to the `accounts` block.
- `internal/api/admin_handler.go` — `createAccountReq`/`updateAccountReq` accept `quota_total`, `quota_period`; `accountView`'s embedded `*Record` already serializes them once Record has tags.
- `internal/orchestration/runner.go` — when `Pool.ReserveSlot` returns `ErrQuotaExceeded`, map to HTTP 503 with `{"error": "quota exceeded"}`.

Cross-checks the parent runs after Child 02:

```bash
go build ./cmd/gateway
DB_PATH=/tmp/anyrev-c02.db ./gateway &
sleep 0.5
# Seed account with quota=2 day
ACC=$(curl -s -X POST http://localhost:8080/api/admin/accounts \
  -H 'Content-Type: application/json' \
  -d '{"channel_id":"demo","name":"q","credential":"x","is_active":true,"quota_total":2,"quota_period":"day"}' | jq -r .id)
sqlite3 /tmp/anyrev-c02.db 'SELECT quota_total, quota_period, quota_used, quota_period_start FROM accounts;'
# (proxy traffic test requires a registered channel adapter; if none, just verify the quota fields round-trip)
curl -s http://localhost:8080/api/admin/accounts | jq '.[0] | {quota_total, quota_period, quota_used}'
kill %1; rm -f /tmp/anyrev-c02.db*
```

Expected: quota fields land in the row; CRUD round-trip preserves them.

### Conflict resolution for `internal/storage/sqlite.go`

Both Child 01 and Child 02 add lines inside `applyAdditiveMigrations`. They write disjoint lines (tokens_in/out vs quota_*). Whichever lands second appends its lines below the first's. No merge logic needed — both targets are additive, and SQLite's `ADD COLUMN` is order-independent.

Same for `schema.sql` — disjoint table blocks.

---

## Phase 3 — Child 03: Frontend UI

Triggers when: Child 01 AND Child 02 are both archived (the UI needs both endpoints + the new account fields).

Owns (writes):
- `webui/src/types/account.ts` — extends `Account` + `AccountInput` with quota fields.
- `webui/src/types/metrics.ts` (new) + `webui/src/types/index.ts` barrel update.
- `webui/src/services/api/metrics.ts` (new) + `services/api/index.ts` barrel update.
- `webui/src/stores/useMetricsStore.ts` (new) + `stores/index.ts` barrel update.
- `webui/src/pages/AccountsPage.tsx` + `.module.scss` — add the quota column.
- `webui/src/features/accounts/AccountFormDialog.tsx` + `useAccountForm.ts` + `accountValidation.ts` + `.module.scss` — quota inputs.
- `webui/src/pages/OverviewPage.tsx` + `.module.scss` — RPM/TPM panel.
- `webui/src/i18n/locales/zh-CN.json` — new keys (`overview.metrics.*`, `accounts.col.quota`, `accounts.form.field.quotaTotal`, `accounts.form.field.quotaPeriod`, `accounts.form.period.{day,week,month}`, `accounts.quota.empty`, `accounts.quota.until`, `metrics.totalRpm`, `metrics.totalTpm`, etc.).

Cross-checks the parent runs after Child 03 (the final cutover):

```bash
cd webui && npm run lint && npm run type-check && npm run build
cd ..
ls web/                                        # exactly embed.go + index.html
grep -E '<script src="[^"]+\.js"|<link[^>]*href="[^"]+\.css"' web/index.html  # no matches
go build -o /tmp/anyrev-c03 ./cmd/gateway

# End-to-end smoke
DB_PATH=/tmp/anyrev-c03.db /tmp/anyrev-c03 &
sleep 0.5
# Create account with quota
ACC=$(curl -s -X POST http://localhost:8080/api/admin/accounts \
  -H 'Content-Type: application/json' \
  -d '{"channel_id":"demo","name":"q","credential":"x","is_active":true,"quota_total":5,"quota_period":"day"}' | jq -r .id)
# Confirm UI returns the new fields
curl -s http://localhost:8080/api/admin/accounts | jq '.[0]'
# Confirm metrics endpoint
curl -s http://localhost:8080/api/admin/metrics?window=1m
# Manually visit http://localhost:8080/#/accounts and #/overview in a browser
kill %1; rm -f /tmp/anyrev-c03.db*
```

---

## Phase 4 — Parent integration & finish

Once all three children are archived:

1. `python3 ./.trellis/scripts/task.py current` confirms no active task.
2. Hand-test the runtime smoke script above one more time.
3. Optional: run a `trellis-check` agent against the whole change set to catch any regression in the webui-rewrite acceptance criteria.
4. Parent archives.

---

## Rollback Points

| Stage | Rollback action |
|-------|-----------------|
| After Child 01 | Drop new columns from `request_logs` (manual SQL: `ALTER TABLE request_logs DROP COLUMN tokens_in;` etc. — note SQLite 3.35+ required); revert touched files. Aggregator simply unused if Runner doesn't call it. |
| After Child 02 | Drop quota columns from `accounts`; revert Pool/Repo/Runner. Existing accounts remain functional. |
| After Child 03 | Revert webui source + the committed `web/index.html`. Old UI re-embeds. |

Each child's writes are additive on the backend side; no destructive migrations.

---

## Sub-agent Dispatch Notes

For each child, when the user (or orchestrator) runs `trellis-implement`:

- Dispatch prompt starts with `Active task: .trellis/tasks/05-16-<slug>/`.
- Implement context order: child's `implement.jsonl` → child's `prd.md` → parent's `design.md` → parent's `implement.md` (this file) → spec files referenced in the jsonl.
- Stay-in-lane rules per child PRD (which subtrees the child may write).
- All children: NO git commits inside the sub-agent run.

For final `trellis-check`:

- Run against the entire change scope after Phase 3.
- Use `check.jsonl` of the parent (cross-cutting checks) + the relevant child PRDs.
