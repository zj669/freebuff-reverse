# Admin Usage Analytics

> Contract for the admin monitoring data path: proxy execution records metadata into
> `request_logs`, backend aggregates it through `internal/logs`, and `/api/admin/usage/*`
> serves the frontend monitoring views.

---

## Scenario: Monitoring Usage Analytics

### 1. Scope / Trigger

- Trigger: adding or changing admin monitoring APIs, request log metadata, token/model
  attribution, account usage rollups, or the single-file admin shell route handling.
- Applies to: `internal/usage`, `internal/logs`, `internal/api`, `internal/storage`, and
  `webui/src/services/api/usage.ts`.
- Non-goal: provider-specific imports in orchestration or analytics packages. Provider adapters
  may write state keys, but analytics must remain provider-agnostic.

### 2. Signatures

Backend API signatures:

```text
GET /api/admin/usage/summary?range=today|7d|14d|30d|all&channel=&account=&search=&limit=
GET /api/admin/usage/accounts?range=today|7d|14d|30d|all&channel=&account=&search=&limit=
GET /api/admin/usage/events?range=today|7d|14d|30d|all&channel=&account=&search=&limit=
```

Repository signatures:

```go
type UsageQuery struct {
    Range     TimeRange
    ChannelID string
    AccountID string
    Search    string
    Limit     int
}

func (r *Repo) UsageSummary(q UsageQuery) (UsageSummary, error)
func (r *Repo) AccountUsage(q UsageQuery) ([]AccountUsage, error)
func (r *Repo) UsageEvents(q UsageQuery) ([]Entry, error)
```

DB signature:

```sql
request_logs(
  stream INTEGER NOT NULL DEFAULT 0,
  selection_key TEXT,
  model TEXT
)
```

### 3. Contracts

- `range` defaults to `today`; allowed values are `today`, `7d`, `14d`, `30d`, `all`.
- `start` and `end` Unix-second query params switch the response range label to `custom`.
- `limit` is capped at `500`; handlers pass a resource-specific default when omitted.
- `search` is a case-insensitive log search across channel, account, session, method, path,
  model, selection key, and response class.
- `accounts` response merges persisted account records and runtime snapshots with log rollups.
  Accounts with no matching logs may still be returned when their account fields match `search`.
- `events` response enriches `account_name` from the account repository when available.
- `model` attribution is best-effort: prefer lease state key `model`, then any state string key
  ending in `_model`, then parse selection keys shaped like `prefix|model`.

### 4. Validation & Error Matrix

| Condition | Behavior |
|-----------|----------|
| Invalid `range` | `400 {"error":"invalid range"}` |
| Non-integer or negative `start`/`end` | `400 {"error":"invalid start"}` / `invalid end` |
| `start > end` | `400 {"error":"invalid range bounds"}` |
| `limit <= 0` | use endpoint default |
| `limit > 500` | clamp to `500` |
| `h.logs == nil` | return an empty summary or empty arrays, not `null` |
| Missing account name for an event | keep `account_name` empty; do not fail the whole response |
| Missing asset route in web UI | return 404; only non-asset SPA routes fall back to `index.html` |

### 5. Good/Base/Bad Cases

- Good: `/api/admin/usage/accounts?range=all&search=/v1/chat` returns an account row when
  matching logs exist, even if the account name itself does not contain `/v1/chat`.
- Base: an account with no request logs still appears in account usage with quota/runtime fields
  and zero request counts when no search filter excludes it.
- Bad: a request for `/missing.js` must not serve `index.html`; otherwise real asset failures are
  hidden during frontend debugging.

### 6. Tests Required

- Storage migration test: existing DBs receive `stream`, `selection_key`, and `model` columns.
- Log repo round-trip test: metadata survives `Append` -> `Run` -> `List`.
- Analytics test: summary, account rollup, top model, and event rows match known fixtures.
- Admin handler test: account usage rows are enriched with account data and runtime state.
- Search regression test: path/model/status search does not get filtered out by account-only
  matching after enrichment.
- Router test: client routes serve `index.html`; missing asset paths return 404.

### 7. Wrong vs Correct

#### Wrong

```go
// Provider-specific and brittle.
if freebuffLease, ok := lease.(*freebuff.Lease); ok {
    event.Model = freebuffLease.Model
}
```

#### Correct

```go
// Provider-agnostic: adapters expose model through lease state or key shape.
event.Model = modelFromLease(lease)
```

#### Wrong

```go
// Masks real missing assets and makes build bugs hard to see.
mux.Handle("/", alwaysServeIndexHTML(web))
```

#### Correct

```go
// Serve index for app routes; keep missing assets as 404.
if pathHasExtension(requestPath) && !assetExists(web, requestPath) {
    http.NotFound(w, r)
    return
}
serveIndexHTML(web, w, r)
```
