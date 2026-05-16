# Account Metrics & Quota — Technical Design (parent)

> This is the parent-level design. Child tasks may not contradict it.

---

## 1. Architecture Overview

```
                  proxy request
                       │
                       ▼
            ┌──────────────────────────┐
            │  ProxyHandler.Handle     │
            └──────────────────────────┘
                       │
                       ▼
            ┌──────────────────────────┐
            │  Runner.Execute          │
            └──────────────────────────┘
                       │
        ┌──────────────┼──────────────┬──────────────────┐
        │              │              │                  │
        ▼              ▼              ▼                  ▼
  Pool.ReserveSlot  adapter      Transport.Do   adapter.TokenUsage [NEW]
   (quota check)    Prepare                      (optional via type-assert)
        │                                                 │
        │ ErrQuotaExceeded                                ▼
        │   ↓ 503                          tokens_in / tokens_out
        │                                                 │
        ▼                                                 ▼
  pool.MarkResult                            logs.Repo.Append (+token cols)
   (on ClassOk → quota_used++ via repo)               │
                                                       ▼
                                            metrics.Aggregator [NEW]
                                              .observe(channel, account,
                                                       tokens_in, tokens_out)
                                                       │
                                                       ▼
                                          GET /api/admin/metrics?window=…
```

Two backend cross-cutting things added by this parent:

1. **Token tracking + metrics aggregator** (Child 01).
2. **Account quota gating + period rollover** (Child 02).

UI surfaces (Child 03) consume both via existing store/service patterns.

---

## 2. Schema migrations (idempotent in-place)

`internal/storage/schema.sql` is applied on every `storage.Open` via `db.Exec(schema)`. The current schema uses `CREATE TABLE IF NOT EXISTS …` — adding columns idempotently is the new challenge.

SQLite has no `ADD COLUMN IF NOT EXISTS`. Strategy:

```go
// internal/storage/sqlite.go — append after the schema Exec
func applyAdditiveMigrations(db *sql.DB) error {
    if err := addColumnIfMissing(db, "request_logs", "tokens_in", "INTEGER"); err != nil { return err }
    if err := addColumnIfMissing(db, "request_logs", "tokens_out", "INTEGER"); err != nil { return err }
    if err := addColumnIfMissing(db, "accounts", "quota_total", "INTEGER"); err != nil { return err }
    if err := addColumnIfMissing(db, "accounts", "quota_period", "TEXT"); err != nil { return err }
    if err := addColumnIfMissing(db, "accounts", "quota_used", "INTEGER NOT NULL DEFAULT 0"); err != nil { return err }
    if err := addColumnIfMissing(db, "accounts", "quota_period_start", "INTEGER"); err != nil { return err }
    return nil
}

func addColumnIfMissing(db *sql.DB, table, col, typ string) error {
    rows, err := db.Query("SELECT name FROM pragma_table_info(?)", table)
    if err != nil { return err }
    defer rows.Close()
    for rows.Next() {
        var name string
        if err := rows.Scan(&name); err != nil { return err }
        if name == col { return nil }
    }
    _, err = db.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, col, typ))
    return err
}
```

Alternative: keep `schema.sql` as the only source of truth, and store migrations as numbered `.sql` files with a `schema_migrations` table. **Reject this alternative for v1** — additive `ADD COLUMN` is safe enough, and the project hasn't yet earned the complexity of a migration framework. Reconsider when a non-additive change is needed.

The `CHECK (quota_period IN ('day','week','month'))` constraint can't be added via `ALTER TABLE ADD COLUMN` in SQLite — accept the runtime-only check in Go (validate in `accountsApi`/repo layer instead).

---

## 3. Channel adapter contract — `TokenCounter` (Child 01)

**Do NOT change** the existing `ChannelAdapter` interface in `internal/channels/contract.go` — that's a breaking change for any in-tree or future adapter. Instead add an **optional sub-interface**:

```go
// internal/channels/contract.go
type TokenCounter interface {
    TokenUsage(req *OutboundRequest, resp *OutboundResponse) (in, out int, ok bool)
}
```

`Runner.Execute` then does:

```go
var tokensIn, tokensOut int
if tc, ok := adapter.(TokenCounter); ok {
    tokensIn, tokensOut, _ = tc.TokenUsage(outbound, resp)
}
```

Logs and the aggregator receive `(tokensIn, tokensOut)`; if the adapter doesn't implement `TokenCounter`, both stay zero (NULL in DB; treated as zero-TPM contribution).

---

## 4. Metrics aggregator (Child 01)

```go
// internal/metrics/aggregator.go
type Aggregator struct {
    mu sync.RWMutex
    perKey map[key]*ring   // key = struct{ChannelID, AccountID string}
}

type ring struct {
    minute [60]bucket   // index = unix_second % 60
    hour   [60]bucket   // index = unix_minute % 60
    lastObsSecond, lastObsMinute int64
}

type bucket struct{ reqs int; tokens int64 }

func (a *Aggregator) Observe(channelID, accountID string, tokens int) { … }
func (a *Aggregator) Snapshot(window time.Duration) []Row { … }
```

`Observe` is O(1): compute current second/minute, lazily clear stale buckets (when `lastObsSecond != now`, walk forward zeroing skipped buckets up to the gap; cap at 60 to bound work).

`Snapshot(1*time.Minute)` returns `[]Row{ChannelID, AccountID, RPM, TPM}` summing all minute-window buckets per key.

Memory bound: `O(|keys|)` = at most `(channels × accounts)` entries; each ring is `120 * 16 bytes ≈ 2 KB`. 1000 active keys is 2 MB. Acceptable.

Lifetime: aggregator owned by `main.go`, passed to `Runner` (writer) + `AdminHandler` (reader). Same lifecycle as `logs.Repo`. No persistence — metrics reset on restart (acceptable per parent PRD).

---

## 5. Quota gate (Child 02)

Quota state lives in the `accounts` row. `Pool` reads it under `mu`:

```go
// internal/accounts/pool.go — extend ReserveSlot
for _, r := range records {
    if !r.IsActive { continue }
    if rt.sessionCount >= maxPerAccount { continue }
    if now.Before(rt.cooldownUntil) { continue }
    if r.QuotaTotal > 0 {
        end := periodEnd(r.QuotaPeriodStart, r.QuotaPeriod, now)
        if now.Before(end) && r.QuotaUsed >= r.QuotaTotal { continue }
        // else: period expired -> repo.RollQuota(id, now) before allowing
    }
    eligible = append(eligible, r)
}
```

Increment policy: on a successful proxy request (`ClassOk` in `MarkResult`), `Pool` calls `Repo.IncrementQuotaUsed(accountID, by int64)`. By default `by = 1` (request count). When token tracking lands (Child 01 ordering), the choice of `by` becomes a per-channel decision:

- If the adapter implements `TokenCounter` AND `quota_period` is configured → `by = tokens_in + tokens_out` (token-based quota).
- Otherwise → `by = 1` (request-based quota).

Both children must coordinate this: Child 02 implements the request-based default; Child 01's last step wires the token-based delta when a TokenCounter is present.

**Period boundaries** are UTC-aligned: `day` = `00:00:00`-aligned, `week` = ISO week (Monday 00:00 UTC), `month` = 1st of month 00:00 UTC.

```go
func periodEnd(start int64, period string, now time.Time) time.Time {
    s := time.Unix(start, 0).UTC()
    switch period {
    case "day":   return s.Add(24 * time.Hour)
    case "week":  return s.Add(7 * 24 * time.Hour)
    case "month": return s.AddDate(0, 1, 0)
    }
    return now // unknown period → treat as already-rolled
}
```

`RollQuota(accountID)` zeros `quota_used` and sets `quota_period_start = bucketStart(now, period)`. Single SQL `UPDATE`.

Rejection shape: when `Pool.ReserveSlot` finds no eligible account AND quota is the reason (vs cooldown vs hard exhaustion), return a typed error `ErrQuotaExceeded` so `orchestration.Runner.Execute` can map to HTTP 503 with `{"error": "quota exceeded"}`.

---

## 6. Metrics endpoint (Child 01)

```go
// GET /api/admin/metrics?window=1m|1h
// returns [{ channel_id, account_id, rpm, tpm, window }]
type metricsRow struct {
    ChannelID string `json:"channel_id"`
    AccountID string `json:"account_id"`
    RPM       int    `json:"rpm"`
    TPM       int    `json:"tpm"`
    Window    string `json:"window"`
}
```

Routed via `internal/api/router.go`:

```go
mux.HandleFunc("GET /api/admin/metrics", admin.ListMetrics)
```

`AdminHandler.ListMetrics` reads `window` query param (default `1m`), calls `metrics.Aggregator.Snapshot`, returns the slice. Empty when no traffic.

---

## 7. Wire-format additions (Child 02 + Child 03)

```go
// internal/api/admin_handler.go — accountView grows:
type accountView struct {
    *accounts.Record
    Runtime *accounts.Snapshot `json:"runtime,omitempty"`
    // The Record JSON tags already expose the new columns once Record adds them.
}
```

`accounts.Record` JSON tags (Child 02 owns):
```go
QuotaTotal       int64  `json:"quota_total"`       // 0 == no quota
QuotaPeriod      string `json:"quota_period"`      // "" == no quota
QuotaUsed        int64  `json:"quota_used"`        // always present
QuotaPeriodStart int64  `json:"quota_period_start"` // unix seconds, 0 == not started
```

Frontend types (Child 03):
```ts
interface Account {
  // …existing fields…
  quota_total: number;          // 0 == no quota
  quota_period: '' | 'day' | 'week' | 'month';
  quota_used: number;
  quota_period_start: number;   // unix seconds
}

interface AccountInput {
  // …existing fields…
  quota_total?: number;
  quota_period?: 'day' | 'week' | 'month' | null;
}

interface MetricsRow {
  channel_id: string;
  account_id: string;
  rpm: number;
  tpm: number;
  window: '1m' | '1h';
}
```

---

## 8. UI integration (Child 03)

### AccountsPage

Column added between `priority` and `status`:
- Title: `t('accounts.col.quota')` = "额度"
- Cell: when `quota_total > 0`: `${quota_used} / ${quota_total}` + a small dim line with `期满 ${fmtTime(period_end)}` where `period_end = quota_period_start + period_duration(quota_period)`. When `quota_total === 0`: render `—`.

### AccountFormDialog

Two new controls below the existing fields:
- `<Input type="number" label="quota_total">` (0 = clear)
- `<Select label="quota_period">` with options `'day' / 'week' / 'month'`, disabled when `quota_total === 0`.

`quota_used` and `quota_period_start` are server-managed; never editable from the form.

### OverviewPage

New section between the stat-grid and Recent Logs, titled `t('overview.metrics')`:
- Two summary `<Card>` tiles: total RPM (sum of all rows), total TPM (sum of all rows). Empty state: `—`.
- A top-5 `<Table>` of accounts by RPM: columns = channel, account (first-8 mono), rpm, tpm.
- Polls `metricsApi.list({ window: '1m' })` on the same 5s cadence as the rest of Overview.

### Stores + service

```ts
// webui/src/services/api/metrics.ts
import { apiClient } from './client';
import type { MetricsRow } from '@/types';

export const metricsApi = {
  list: (q: { window?: '1m' | '1h' } = {}) => {
    const qs = q.window ? `?window=${q.window}` : '';
    return apiClient.get<MetricsRow[]>(`/api/admin/metrics${qs}`);
  },
};

// webui/src/stores/useMetricsStore.ts
interface MetricsState {
  list: MetricsRow[];
  loading: boolean;
  error: string | null;
  fetch: (window?: '1m' | '1h') => Promise<void>;
}
```

Re-exports added to `services/api/index.ts` and `stores/index.ts`.

---

## 9. Open Questions / Risks

| # | Question | Mitigation |
|---|----------|------------|
| Q1 | Token-based vs request-based quota — does the user want both selectable, or just one? | Default to **request-based** (`by = 1`). If a channel implements `TokenCounter`, switch to token-based **for that account if quota is configured**. Document in design.md §5; child PRDs reaffirm. |
| Q2 | What if `quota_period_start` is NULL on a row with non-NULL `quota_total`? | Treat as "needs roll on first hit". Pool initializes `period_start = bucketStart(now, quota_period)` on the first slot reservation; persist. |
| Q3 | Does the aggregator survive process restart? | No (in-memory only). Accept. UI shows last-snapshot data; first 60s after restart will show ramping numbers. |
| Q4 | What about a request that exhausts the last quota bucket — does it still go through? | Yes. The check is `quota_used >= quota_total` **before** reservation, so the 6th request with quota=5 is rejected; the 5th completes. |
| Q5 | The metrics endpoint scales linearly with `O(channels × accounts)` rows — bound? | Hard cap at 500 rows in `Snapshot()` (sorted by RPM desc). Document. |

---

## 10. Specs Touched (read for full context)

- `.trellis/spec/backend/index.md`, `directory-structure.md`, `error-handling.md`, `database-guidelines.md`, `logging-guidelines.md`, `quality-guidelines.md`
- `.trellis/spec/frontend/index.md`, `directory-structure.md`, `state-and-api.md`, `component-conventions.md`, `styling-and-theming.md`, `quality-guidelines.md`

Each child's `implement.jsonl` lists the subset relevant to its slice.
