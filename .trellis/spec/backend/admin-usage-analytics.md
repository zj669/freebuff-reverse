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
GET /api/admin/channels
POST /api/admin/accounts/batch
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
func (r *Repo) ChannelUsage(q UsageQuery) ([]ChannelUsage, error)
func (r *Repo) UsageEvents(q UsageQuery) ([]Entry, error)
```

DB signature:

```sql
request_logs(
  stream INTEGER NOT NULL DEFAULT 0,
  selection_key TEXT,
  model TEXT,
  latency_ms INTEGER NOT NULL,
  first_response_ms INTEGER,
  tokens_in INTEGER,
  tokens_out INTEGER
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
- `events` response includes `latency_ms`, `first_response_ms`, `tokens_in`, `tokens_out`,
  and `tokens_total`. Missing `first_response_ms` from old rows is represented as `0`.
- `ChannelUsage` groups by `channel_id` and returns request counts plus token totals; `/api/admin/channels`
  combines it with account counts and active session counts. The admin channel list must not expose
  scheduling internals such as per-account or per-session concurrency limits.
- `POST /api/admin/accounts/batch` owns bulk pool-management updates for selected account IDs.
  It supports active state, priority, RPM limit, quota total/period, clearing quota, and resetting
  quota usage. Unknown account IDs return 404 instead of silently skipping.
- `model` attribution is best-effort: prefer lease state key `model`, then any state string key
  ending in `_model`, then parse selection keys shaped like `prefix|model`.
- `first_response_ms` measures time from inbound execution start until upstream response headers
  are available. Transports should report their upstream time-to-first-response; orchestration adds
  any pre-transport preparation time before recording the request log.
- Stream token usage is terminal data. A provider stream rewriter that can observe final usage must
  implement `channels.StreamUsageRewriter` and return provider-neutral `channels.TokenUsage` after
  pumping the stream. Generic usage fanout must record that token usage exactly once with the final
  stream log event.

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
| Old log row without `first_response_ms` | return `first_response_ms: 0`; frontend renders `-` |
| Stream completes with final usage event | record `tokens_in`, `tokens_out`, metrics TPM, and quota delta from terminal usage |
| Stream completes without known usage | keep token columns `NULL`; quota falls back to one request unit |
| Missing asset route in web UI | return 404; only non-asset SPA routes fall back to `index.html` |
| Batch account update with no IDs | `400 {"error":"account_ids required"}` |
| Batch account update with no patch fields | `400 {"error":"patch required"}` |
| Batch quota total > 0 without period | `400 {"error":"quota_period required"}` |
| Batch account ID not found | `404 {"error":"account not found"}` |

### 5. Good/Base/Bad Cases

- Good: `/api/admin/usage/accounts?range=all&search=/v1/chat` returns an account row when
  matching logs exist, even if the account name itself does not contain `/v1/chat`.
- Good: a streaming OpenAI-compatible response whose final SSE payload contains
  `usage.prompt_tokens` and `usage.completion_tokens` produces non-null request-log token columns.
- Base: an account with no request logs still appears in account usage with quota/runtime fields
  and zero request counts when no search filter excludes it.
- Base: an old request log without `first_response_ms` remains readable and displays `-` in the UI.
- Bad: a request for `/missing.js` must not serve `index.html`; otherwise real asset failures are
  hidden during frontend debugging.

### 6. Tests Required

- Storage migration test: existing DBs receive `stream`, `selection_key`, `model`, and
  `first_response_ms` columns.
- Log repo round-trip test: metadata survives `Append` -> `Run` -> `List`.
- Analytics test: summary, account rollup, top model, token totals, first-response latency, and
  event rows match known fixtures.
- Orchestration test: stream rewriters that return terminal token usage update logs, metrics, and
  quota with the final usage value.
- Admin handler test: account usage rows are enriched with account data and runtime state.
- Admin handler test: usage event rows include `first_response_ms` and `tokens_total`.
- Admin handler test: channel list returns account count, active account count, request count, and
  token count, and no longer returns channel scheduling limits.
- Admin handler test: batch account updates validate quota period and mutate only selected accounts.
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

---

## Scenario: Request Phase Timing Metadata

### 1. Scope / Trigger

- Trigger: adding or changing per-request latency phase metadata for proxy execution.
- Applies to: `internal/orchestration`, provider stream/prepare code, `internal/usage`,
  `internal/logs`, `internal/storage`, and `/api/admin/usage/events`.
- Non-goal: replacing `latency_ms` or changing the meaning of `first_response_ms`.

### 2. Signatures

DB column:

```sql
request_logs(
  phase_timings_json TEXT
)
```

Log entry and usage event fields:

```go
type logs.Entry struct {
    PhaseTimings map[string]any `json:"phase_timings,omitempty"`
}

type usage.Event struct {
    PhaseTimings map[string]any
}
```

Admin event response field:

```json
{
  "phase_timings": {
    "session_acquire_ms": 12,
    "prepare_total_ms": 822,
    "transport_ttfb_ms": 3412,
    "first_content_ms": 3920,
    "stream_pump_ms": 18422,
    "stream_rewrite_ms": 71,
    "finalize_ms": 2,
    "total_ms": 22910
  }
}
```

### 3. Contracts

- `latency_ms` remains the total request latency used by existing rollups.
- `first_response_ms` remains time from inbound execution start until upstream response headers.
- `first_content_ms` means first semantic assistant content, not synthetic stream framing.
- Phase timing keys use stable snake_case names and millisecond integer values.
- Boolean flags are allowed only for execution mode markers such as `freebuff_ads_async`.
- Empty phase maps are stored as `NULL` and omitted from event JSON.
- Provider-specific keys may be written by provider-owned packages, but generic analytics must
  treat the JSON object as opaque metadata.
- Timing metadata must never include credentials, bearer tokens, encrypted credentials, raw
  prompts, request bodies, or raw upstream payloads.

### 4. Validation & Error Matrix

| Condition | Behavior |
|-----------|----------|
| Old DB without `phase_timings_json` | `storage.Open` adds the column through additive migration |
| Old log row with NULL timing JSON | repo returns `nil`/empty timing metadata; API omits the field |
| New log row with timing metadata | repo persists JSON and returns it from `List` / `UsageEvents` |
| Malformed timing JSON in storage | best-effort analytics behavior; do not fail the whole event list |
| Provider cannot identify first content safely | omit `first_content_ms` instead of guessing from framing |

### 5. Good / Base / Bad Cases

- Good: Anthropic `/v1/messages` stream emits synthetic `message_start`, then records
  `first_content_ms` only when a text/thinking/tool-input delta is emitted.
- Good: buffered requests record `session_acquire_ms`, `prepare_total_ms`,
  `transport_ttfb_ms`, `finalize_ms`, and `total_ms` where those phases exist.
- Base: a non-streaming or failed request may omit phases that never happened.
- Bad: storing prompt text or Authorization headers inside `phase_timings_json`.
- Bad: changing summary rollups to depend on provider-specific phase keys.

### 6. Tests Required

- Storage migration test asserts old DBs receive `phase_timings_json`.
- Log repo round-trip test asserts numeric and boolean timing metadata survive append/list.
- Usage event API test asserts `phase_timings` is returned for new rows.
- Orchestration test asserts generic phase keys are recorded for buffered requests.
- Provider stream test asserts synthetic stream-start events do not set `first_content_ms`.
- Provider stream test asserts real text/thinking/tool-input deltas set `first_content_ms`.

### 7. Wrong vs Correct

#### Wrong

```go
// Counts provider framing as model content.
trace.MarkFirst("first_content_ms") // immediately after writing message_start
```

#### Correct

```go
// Count only semantic assistant output.
if content := stringValue(delta["content"]); content != "" {
    state.markFirstContent()
    return writeSSEEvent(downstream, "content_block_delta", ...)
}
```
