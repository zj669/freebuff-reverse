# Database Guidelines

> SQLite usage in `freebuff-reverse`. Single embedded DB, no migrations system, repo pattern.

---

## Overview

- **Driver**: `modernc.org/sqlite` (CGo-free, see `go.mod`). Imported blank in `internal/storage/sqlite.go`.
- **Schema**: a single `internal/storage/schema.sql` file embedded with `//go:embed` and applied on open via `db.Exec(schema)`. Statements use `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` so re-runs are idempotent.
- **No ORM**. All queries use `database/sql` directly. Each table has one `Repo` struct (`accounts.Repo`, `logs.Repo`).
- **DB lifetime**: opened once in `main.go`, closed via `defer db.Close()`. Inject `*sql.DB` into every `New*Repo` constructor.

---

## Connection Setup (Contract)

`storage.Open(dsn string) (*sql.DB, error)` — the only sanctioned way to obtain a DB.

| Step | Pragma / Call | Why |
|------|---------------|-----|
| 1 | `db.SetMaxOpenConns(1)` (temporarily) | Serialize the schema-apply path so PRAGMAs and DDL run on the same connection. |
| 2 | `PRAGMA journal_mode=WAL` | Concurrent readers + single writer; required for the request log throughput. |
| 3 | `PRAGMA foreign_keys=ON` | SQLite's default is OFF; enable per-connection. |
| 4 | `db.Exec(schema)` | Apply embedded `schema.sql`. |
| 5 | `db.SetMaxOpenConns(0)` (unlimited) | Restore the default pool after setup. |

Failure modes — every error path closes the DB and wraps with `fmt.Errorf("storage: <stage>: %w", err)`. See `internal/storage/sqlite.go:14`.

---

## Schema (Current)

Defined in `internal/storage/schema.sql`. Core generic tables:

| Table | Purpose | Notable Columns |
|-------|---------|-----------------|
| `channels` | optional persisted channel config | `id TEXT PRIMARY KEY`, `config_json TEXT` |
| `accounts` | upstream credential records | `id TEXT PRIMARY KEY`, `channel_id TEXT NOT NULL`, `credential_enc TEXT NOT NULL`, `priority INTEGER NOT NULL DEFAULT 50`, `rpm_limit INTEGER` (nullable) |
| `request_logs` | proxied request audit trail | `id TEXT`, `channel_id`, `account_id` (nullable), `session_id` (nullable), `method`, `path`, `stream`, `selection_key`, `model`, `status`, `response_class`, `latency_ms`, `tokens_in`, `tokens_out`, `created_at` |

FreeBuff-specific additive tables:

| Table | Purpose | Notable Columns |
|-------|---------|-----------------|
| `freebuff_account_state` | last upstream account/session sync for a durable account | `account_id TEXT PRIMARY KEY`, `access_tier`, `last_sync_at`, `raw_json` |
| `freebuff_quota_snapshots` | upstream session quota snapshots, separate from generic request quota | composite key `(account_id, quota_group, model)`, `limit_count`, `recent_count`, `period`, `reset_timezone`, `reset_at` |
| `freebuff_upstream_sessions` | observed upstream FreeBuff session instances | `instance_id TEXT PRIMARY KEY`, `account_id`, `local_session_id`, `model`, `quota_group`, `status`, `expires_at`, `remaining_ms` |
| `auth_keys` | client-facing proxy/model API keys | `id TEXT PRIMARY KEY`, `name`, `key_hash`, `key_prefix`, `is_active`, `last_used_at` |

Indexes:

- `idx_accounts_channel ON accounts(channel_id, is_active)` — for `ListByChannel`.
- `idx_logs_channel_time ON request_logs(channel_id, created_at DESC)` and `idx_logs_account_time` — for time-windowed list queries.
- `idx_logs_model_time ON request_logs(model, created_at DESC)` — for usage analytics top-model lookups.
- `idx_freebuff_quota_account` and `idx_freebuff_sessions_account` — for FreeBuff account admin views.
- `idx_auth_keys_active_created` — for key list/admin status views.

### Column conventions

- **All IDs**: `TEXT PRIMARY KEY`, populated by `idgen.New()` (12-byte hex). Never use `INTEGER` autoincrement.
- **Booleans**: stored as `INTEGER NOT NULL DEFAULT 1`, converted via `boolInt(b bool) int` / `active != 0` (see `accounts/repo.go:160`).
- **Timestamps**: stored as `INTEGER` Unix seconds (`time.Now().Unix()`). Never `TEXT`/ISO strings.
- **Nullable strings/ints**: read into `sql.NullString` / `sql.NullInt64`; write with `nullString()` helper that converts `""` → `nil` (see `logs/repo.go:158`).
- **JSON columns**: suffix `_json`, written via `json.Marshal` into `sql.NullString`. Treat empty maps as NULL (see `accounts/repo.go:149`).

---

## Repo Pattern

Every table has a `Repo` struct that owns its queries. Required signatures:

```go
type Repo struct{ db *sql.DB }

func NewRepo(db *sql.DB) *Repo { return &Repo{db: db} }
```

### Required behaviors

| Method | Returns on missing row | Notes |
|--------|------------------------|-------|
| `Get(id string)` | `ErrNotFound` (sentinel exported by the package) | Convert `sql.ErrNoRows` with `errors.Is`. |
| `Create(rec *Record) error` | — | Mutates `rec.ID` (if empty), `rec.CreatedAt`, `rec.UpdatedAt`. |
| `Update(rec *Record) error` | `ErrNotFound` when `RowsAffected == 0` | Always refresh `rec.UpdatedAt = time.Now().Unix()`. |
| `Delete(id string) error` | `ErrNotFound` when `RowsAffected == 0` | — |

### Column-list constant

Each repo declares a private `const accountColumns = ...` and uses string concatenation for SELECT/INSERT — keeps the column order in sync across `scanRow` and the INSERT statement. See `accounts/repo.go:21`.

```go
const accountColumns = `id, channel_id, name, credential_enc, priority, rpm_limit, is_active, metadata_json, created_at, updated_at`
```

---

## Query Patterns

### Single row

```go
row := r.db.QueryRow(`SELECT `+accountColumns+` FROM accounts WHERE id = ?`, id)
rec, err := scanRow(row)
if errors.Is(err, sql.ErrNoRows) { return nil, ErrNotFound }
return rec, err
```

### Many rows

Use a shared `scanRow` helper invoked by `scanRows(rows *sql.Rows)`. Always `defer rows.Close()` and return `rows.Err()` after the loop. See `accounts/repo.go:114`.

### Filtered list (dynamic WHERE)

Build the SQL with conditional `AND` and an `args []any`. Never `fmt.Sprintf` values into SQL. See `logs/repo.go:116`:

```go
base := `SELECT ... WHERE 1=1`
args := []any{}
if q.ChannelID != "" {
    base += ` AND channel_id = ?`
    args = append(args, q.ChannelID)
}
base += ` ORDER BY created_at DESC LIMIT ?`
args = append(args, limit)
```

### Bulk insert with transaction

Used for the log flush path — prepare once, exec in loop, commit. Roll back on any error. See `logs/repo.go:73`:

```go
tx, _ := r.db.Begin()
stmt, _ := tx.Prepare(`INSERT INTO ... VALUES (?,...)`)
for _, e := range batch { stmt.Exec(...) }
stmt.Close(); tx.Commit()
```

### Pagination / limit

`Limit` is **always validated**. Default 100, cap 500 (see `logs/repo.go:117`). Never trust the client-supplied value directly.

---

## Migrations

There is no full versioned migrations runner, but `storage.Open` applies a small additive
migration list before serving traffic. To change schema:

1. Edit `internal/storage/schema.sql` with **additive** statements only:
   - New `CREATE TABLE IF NOT EXISTS`.
   - New `CREATE INDEX IF NOT EXISTS`.
   - New column defaults in the `CREATE TABLE` definition for new DBs.
2. Add the same new column to `applyAdditiveMigrations` through `addColumnIfMissing`.
3. If an index depends on a newly migrated column, create that index after additive migrations
   in `storage.Open`; do not put the index only in `schema.sql`, because old DBs will apply
   schema before receiving the new column.
4. **Never drop or rename columns/tables** without an explicit migration plan; existing `.db` files will not be backfilled.
5. The DB file path comes from env `DB_PATH` (default `./freebuff-reverse.db`). Multi-process write to the same file is not safe — WAL only protects multi-reader.

---

## Validation & Error Matrix

| Condition | Behavior |
|-----------|----------|
| `Get` on missing id | return `ErrNotFound` (sentinel) |
| `Update` / `Delete` on missing id | `RowsAffected == 0` → `ErrNotFound` |
| JSON unmarshal failure on `metadata_json` | currently swallowed (`_ = json.Unmarshal`). Acceptable because metadata is best-effort. |
| Empty body sent for `Create` | repo doesn't validate; the handler must reject (see `admin_handler.go:112`). |
| Concurrent writers | single `*sql.DB` + WAL → safe across goroutines. Don't share `*sql.Tx` across goroutines. |

---

## Wrong vs Correct

### Wrong: storing time as RFC3339 string

```go
// ❌ inconsistent with the rest of the schema
created_at TEXT NOT NULL  -- "2026-05-15T10:00:00Z"
```

### Correct

```go
// ✅ matches existing tables; cheap to compare/index
created_at INTEGER NOT NULL  -- 1747300800
```

### Wrong: building SQL with fmt.Sprintf

```go
// ❌ SQL injection risk
db.Query(fmt.Sprintf("SELECT * FROM accounts WHERE channel_id = '%s'", id))
```

### Correct

```go
// ✅ parameterized
db.Query(`SELECT `+accountColumns+` FROM accounts WHERE channel_id = ?`, id)
```

### Wrong: returning sql.ErrNoRows to callers

```go
// ❌ leaks the database driver into upstream layers
return nil, err
```

### Correct

```go
// ✅ translate to a domain sentinel
if errors.Is(err, sql.ErrNoRows) { return nil, ErrNotFound }
```

---

## Common Mistakes

- **Forgot to enable foreign keys**: SQLite defaults FK off per connection. `storage.Open` enables it; never open a `*sql.DB` outside that function.
- **Using `INTEGER PRIMARY KEY AUTOINCREMENT`**: this project's ID space is opaque 24-char hex generated by `idgen.New()`. Do not introduce a second ID style.
- **Forgetting to update `idx_*_time` indexes**: every list query that orders by `created_at DESC` needs the matching `(filter_col, created_at DESC)` index — otherwise SQLite scans the table.
- **Holding the repo's pool of connections**: don't store `*sql.Conn` or long-lived transactions in struct fields. Each method should `db.Begin()` (or `db.Query`) and close before returning.
