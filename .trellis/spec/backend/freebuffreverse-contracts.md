# FreeBuffReverse Backend Contracts

## Scenario: backend contracts may break legacy channel-first compatibility during FreeBuffReverse refactors

### 1. Scope / Trigger

- Trigger: backend work changes admin APIs, scheduler/account-pool contracts, session snapshots, usage metrics, or request-log metadata for the FreeBuffReverse operations console.
- Applies to the current development-stage pivot from generic multi-channel admin surfaces to FreeBuffReverse-specific operations.
- Read this before changing `internal/api`, `internal/session`, `internal/accounts`, `internal/freebuffstate`, `internal/channels/freebuff`, metrics, or usage/log admin responses.

### 2. Signatures

FreeBuffReverse admin APIs should expose product-specific contracts instead of compatibility wrappers around old channel-first responses.

Recommended scheduler endpoint:

```text
GET /api/admin/freebuff/scheduler
```

Recommended route family:

```text
GET  /api/admin/freebuff/models
GET  /api/admin/freebuff/accounts
POST /api/admin/freebuff/accounts/{id}/refresh
POST /api/admin/freebuff/accounts/refresh
POST /api/admin/freebuff/accounts/github-auto-login
GET  /api/admin/freebuff/proxies
POST /api/admin/freebuff/proxies
POST /api/admin/freebuff/proxies/import
POST /api/admin/freebuff/proxies/{id}/test
PUT  /api/admin/freebuff/proxies/{id}
DELETE /api/admin/freebuff/proxies/{id}
GET  /api/admin/freebuff/scheduler
GET  /api/admin/sessions
GET  /api/admin/metrics
GET  /api/admin/metrics/series
GET  /api/admin/usage/summary
GET  /api/admin/usage/accounts
GET  /api/admin/usage/events
```

Old route/field compatibility is not required when a clean FreeBuffReverse contract replaces it. For example, a new scheduler response may expose `account_pools`, `score`, `score_reasons`, `selection_reason`, and `rpm_1h` directly instead of preserving channel-oriented field names.

### 3. Contracts

- Backend admin APIs should optimize for the FreeBuffReverse operator model: account pools, scheduler admission, account score, selected session account, traffic, and settings.
- Do not keep legacy channel-first response fields solely for compatibility if the frontend task has moved to FreeBuffReverse-specific fields.
- Do not create duplicate endpoints that return the same facts in old and new shapes.
- Generic internals may still use `ChannelID` or adapter contracts where useful, but admin responses should expose FreeBuffReverse concepts when serving the FreeBuffReverse console.
- The backend, not the browser, owns authoritative scheduler facts:
  - account pool;
  - account state;
  - account score;
  - score reasons/components;
  - premium quota-window history;
  - queue/admission status;
  - selected account per session;
  - selection reason;
  - borrowed/reclaimable state.
- Missing facts should be omitted or set to explicit `unknown`/zero-value fields with a documented meaning. Do not return misleading fallback scores or fabricated reasons.
- Credentials, bearer tokens, `credential_enc`, raw upstream auth payloads, raw request bodies, and raw upstream responses must not appear in admin responses.

### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| New FreeBuffReverse API shape conflicts with old channel-first UI assumptions | Prefer the new API shape; update frontend and tests in the same task/phase. |
| Compatibility endpoint would duplicate facts from a new endpoint | Do not add it. Replace consumers instead. |
| Legacy field exists only to avoid frontend changes | Remove it during the refactor. |
| Scheduler score is unavailable | Return explicit unknown/unavailable state; do not fabricate a score. |
| Session selected-account reason is unavailable | Return explicit unknown/unavailable reason; do not infer in frontend. |
| Response might include raw upstream JSON or credential-bearing fields | Redact/drop before writing JSON. |
| Old tests assert generic channel-first response shape | Update tests to assert the FreeBuffReverse product contract. |

### 5. Good/Base/Bad Cases

- Good: `/api/admin/freebuff/scheduler` returns pool counts, admission limits, queue pressure, account score/reasons, session selection reasons, and hourly RPM/TPM joins.
- Good: `/api/admin/sessions` is enriched with typed FreeBuff fields or the scheduler endpoint provides a typed `sessions` section that the UI can render directly.
- Good: account APIs hide or prefill `channel_id = "freebuff"` for FreeBuff account onboarding if the generic DB schema still stores it.
- Base: backend does not yet calculate score; it returns `score: null` plus `score_status: "unavailable"` or omits score with documented unknown semantics.
- Bad: keeping `/api/admin/channels` as a required frontend dependency because older pages use it.
- Bad: adding a v1/v2 admin API split before there are external consumers to protect.

### 6. Tests Required

- API handler tests for scheduler/account/session responses assert FreeBuffReverse fields and redaction.
- Tests assert missing scheduler facts produce explicit unknown/unavailable states, not fabricated values.
- Tests for removed/changed legacy behavior should be updated, not duplicated for compatibility.
- Frontend contract tests or type checks should consume the new response shape directly.
- Security tests should assert no credential-bearing fields are present in admin JSON.

### 7. Wrong vs Correct

#### Wrong

```go
// Keep the old channel response because the old Channels page still exists.
type ChannelView struct {
    ID             string `json:"id"`
    ActiveSessions int    `json:"active_sessions"`
}
```

This preserves a product abstraction that is no longer part of FreeBuffReverse operations.

#### Correct

```go
type SchedulerAccountView struct {
    ID             string   `json:"id"`
    DisplayName    string   `json:"display_name"`
    Pool           string   `json:"pool"`
    State          string   `json:"state"`
    Score          *float64 `json:"score,omitempty"`
    ScoreStatus    string   `json:"score_status,omitempty"`
    ScoreReasons   []string `json:"score_reasons,omitempty"`
    LastReason     string   `json:"last_decision_reason,omitempty"`
    RPM1h          int64    `json:"rpm_1h"`
    TPM1h          int64    `json:"tpm_1h"`
}
```

This exposes the facts operators need without forcing the frontend to preserve old channel vocabulary.

## Design Decision: clean FreeBuffReverse contracts beat compatibility

**Context**: The project is still in development, and no external channel integrations need to be protected. Compatibility layers would keep obsolete abstractions alive and make scheduler/account-pool behavior harder to verify.

**Decision**: Backend refactors may break legacy admin API response shapes and route assumptions when replacing them with clearer FreeBuffReverse contracts. Do not add dual shapes, versioned compatibility endpoints, migration flags, or adapter shims unless the user explicitly reintroduces an external compatibility requirement.

**Consequence**: Frontend and backend changes should be coordinated by task phase, with tests updated to the new contract instead of preserving old behavior.

## Scenario: FreeBuff scheduler scores and per-model premium queues are backend-owned

### 1. Scope / Trigger

- Trigger: backend work changes `/api/admin/freebuff/scheduler`, FreeBuff premium/unlimited account ordering, scheduler queue state, or session selection diagnostics.
- Applies to `internal/channels/freebuff/scheduler.go`, `internal/session/manager.go`, `internal/api/admin_handler.go`, and the FreeBuffReverse Account Pools/Sessions UI.

### 2. Signatures

`GET /api/admin/freebuff/scheduler` account rows must support:

```go
Score       *float64 `json:"score,omitempty"`
ScoreBand   string   `json:"score_band,omitempty"`   // high | medium | low
ScoreStatus string   `json:"score_status,omitempty"` // available | unavailable
ScoreReasons []string `json:"score_reasons,omitempty"`
```

Session rows must support:

```go
Pool            string   `json:"pool,omitempty"`
AccountState    string   `json:"account_state,omitempty"`
SelectionScore  *float64 `json:"selection_score,omitempty"`
SelectionReason string   `json:"selection_reason,omitempty"`
BorrowedUnlimited bool   `json:"borrowed_unlimited,omitempty"`
Reclaimable       bool   `json:"reclaimable,omitempty"`
```

Queue rows must keep aggregate depth and expose model-specific depth when non-empty:

```go
PremiumDepth int            `json:"premium_depth"`
DepthByModel map[string]int `json:"depth_by_model,omitempty"`
```

### 3. Contracts

- The browser must not calculate scheduler score. It may only render `score`, `score_band`, `score_status`, and `score_reasons` returned by the backend.
- Score is deterministic after hard eligibility filters. Blocked, inactive, or locally ineligible accounts return `score_status:"unavailable"` and no numeric score.
- The default account score context is premium-session creation because that is the scarce resource operators need to inspect first.
- Premium score must favor current-window premium history, known quota snapshots, smallest positive remaining premium quota, lower cooldown/session pressure, and near reset only as a small tie-breaker.
- Fresh premium accounts may receive an available score, but reasons must make clear they are preserved capacity, not already-burned premium accounts.
- Premium queue pressure is per premium model/selection key. One model's first queued request must not cause another model to burst-create.
- Session diagnostics should join current account pool/state and selection reason into scheduler session rows whenever the backend has those facts.

### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Account is inactive, blocked, in cooldown, or over local session/quota limits | Return no numeric score and `score_status:"unavailable"` or a low/blocked reason, not a fabricated high score. |
| Current-window premium quota history exists with known remaining capacity | Score includes `current_window_premium_history`, `known_quota_snapshot`, and remaining-quota reasons. |
| Backend has only partial scheduler facts | Return explicit score status/reasons; frontend renders unknown/unavailable instead of inferring. |
| Two premium models queue independently | `queue.depth_by_model` tracks both models separately; burst threshold is evaluated per model. |
| Session row has account scheduler facts | Return pool/state/selection score/reason on the scheduler session row. |

### 5. Good/Base/Bad Cases

- Good: Account Pools shows `87.5 high` with reasons such as `current_window_premium_history` and `known_quota_snapshot`, all sourced from `/api/admin/freebuff/scheduler`.
- Good: Sessions shows selected account, model, quota group, selection score, selection reason, borrowed/unlimited/reclaimable flags, and remaining lifetime.
- Base: score data is not available; backend returns `score_status:"unavailable"` or omits score, and the UI shows `unknown`.
- Bad: frontend derives score from `quota_snapshots` or `runtime.session_count`.
- Bad: global queue depth lets `deepseek/deepseek-v4-pro` queue pressure trigger a burst for `moonshotai/kimi-k2.6`.

### 6. Tests Required

- Scheduler unit tests assert account scores include numeric score/status/band/reasons for premium touched accounts and unavailable status for blocked accounts.
- Scheduler unit tests assert `depth_by_model` is per premium model and aggregate `premium_depth` is the sum.
- Scheduler snapshot tests assert session rows include pool, account state, selection score, selection reason, and reclaimability flags.
- Frontend type-check/build must pass with optional `score`, `score_status`, `selection_score`, and `queue.depth_by_model`.

### 7. Wrong vs Correct

#### Wrong

```tsx
const score = quota.limit_count - quota.recent_count;
```

This moves scheduler policy into the browser and loses cooldown, session pressure, touched-window, and admission context.

#### Correct

```tsx
const label = typeof account.score === "number"
  ? account.score.toFixed(1)
  : account.score_status || "unknown";
```

The frontend renders backend-owned scheduler facts and preserves explicit unknown states.

#### Wrong

```go
queueDepth++
if queueDepth >= burstThreshold {
    burstCreate()
}
```

This lets one premium model's queue affect another model's admission.

#### Correct

```go
queueDepthByModel[model]++
if queueDepthByModel[model] >= burstThreshold {
    burstCreate()
}
```

Premium sessions are model-bound, so burst pressure must be scoped to the requested premium model.

## Scenario: FreeBuff proxy pool and account-bound transport

### 1. Scope / Trigger

- Trigger: backend work changes proxy-pool storage, account import/update contracts, FreeBuff GitHub auto-login, session acquisition, or FreeBuff upstream transport profile construction.
- Applies to `internal/proxypool`, `internal/api` admin handlers, `internal/session`, `internal/channels/freebuff`, `scripts/freebuff_auto_login.py`, and the SQLite schema.
- This is a cross-layer contract: one selected pool proxy can be bound to imported accounts, and later upstream calls for those accounts must use the bound proxy unless the binding is changed or cleared.

### 2. Signatures

Persistent proxy pool table:

```sql
CREATE TABLE IF NOT EXISTS proxy_entries (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    proxy_url_enc TEXT NOT NULL,
    proxy_key TEXT,
    scheme TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER,
    username TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    health_status TEXT NOT NULL DEFAULT 'unknown',
    latency_ms INTEGER,
    last_checked_at INTEGER,
    last_error TEXT,
    failure_count INTEGER NOT NULL DEFAULT 0,
    exit_ip TEXT,
    country TEXT,
    region TEXT,
    city TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
```

Proxy identity index:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_proxy_entries_proxy_key_unique
ON proxy_entries(proxy_key)
WHERE proxy_key IS NOT NULL;
```

FreeBuff proxy admin routes:

```text
GET    /api/admin/freebuff/proxies
POST   /api/admin/freebuff/proxies
POST   /api/admin/freebuff/proxies/import
POST   /api/admin/freebuff/proxies/{id}/test
PUT    /api/admin/freebuff/proxies/{id}
DELETE /api/admin/freebuff/proxies/{id}
```

Proxy list response shape:

```json
{
  "id": "proxy-entry-id",
  "name": "HK 01",
  "url_redacted": "http://user:***@proxy.example:7890",
  "scheme": "http",
  "host": "proxy.example",
  "port": 7890,
  "username": "user",
  "is_active": true,
  "health_status": "healthy",
  "latency_ms": 421,
  "last_checked_at": 1778989575,
  "last_error": "",
  "failure_count": 0,
  "exit_ip": "203.0.113.10",
  "country": "United States",
  "region": "California",
  "city": "San Jose",
  "created_at": 1778988001,
  "updated_at": 1778989575
}
```

Proxy import response shape:

```json
{
  "created": 0,
  "skipped": 10,
  "proxies": [],
  "skipped_proxies": [
    {
      "line": 1,
      "input": "http://user:***@proxy.example:7890",
      "reason": "duplicate",
      "proxy": { "id": "proxy-entry-id", "url_redacted": "http://user:***@proxy.example:7890" }
    }
  ],
  "failures": []
}
```

Proxy health checker env keys:

```text
PROXY_HEALTHCHECK_ENABLED=true
PROXY_HEALTHCHECK_URL=http://ip-api.com/json/?fields=status,message,country,regionName,city,query
PROXY_HEALTHCHECK_INTERVAL=1m
PROXY_HEALTHCHECK_TIMEOUT=10s
PROXY_HEALTHCHECK_CONCURRENCY=5
```

Account binding request fields:

```json
{
  "proxy_id": "proxy-entry-id",
  "clear_proxy": true
}
```

FreeBuff GitHub auto-login request field:

```json
{
  "proxy_id": "proxy-entry-id"
}
```

Account/admin response summary:

```json
{
  "proxy_binding": {
    "proxy_id": "proxy-entry-id",
    "name": "HK 01",
    "url_redacted": "http://user:***@proxy.example:7890",
    "is_active": true,
    "status": "active"
  }
}
```

Sidecar import script arguments:

```text
scripts/freebuff_auto_login.py --proxy <full-proxy-url> --proxy-id <proxy-entry-id>
```

### 3. Contracts

- Durable account binding key is `metadata["proxy_id"]`; runtime-only resolved proxy material uses a private metadata key such as `_proxy_url` and must not be persisted back to accounts.
- Admin JSON never returns the full proxy URL after write. Return `url_redacted` only; keep full URLs server-side for transport.
- Supported proxy URL schemes must be validated centrally before storage. Unknown schemes, missing hosts, path/query/fragment suffixes, and malformed URLs are rejected with a 400 response.
- Proxy identity is the SHA-256 hash of the normalized full proxy URL. The hash belongs in `proxy_key`; it may distinguish same host/port proxies with different credentials.
- Fresh create/update/import paths must reject or skip normalized duplicates. Duplicate imports must skip existing rows unchanged; do not update name, notes, enabled state, health state, or timestamps.
- Existing historical duplicate rows with `proxy_key IS NULL` must remain readable after migration. Application-level duplicate lookup must compare normalized URLs against legacy rows so new imports do not add more duplicates.
- `POST /api/admin/freebuff/proxies` returns `409 {"error":"proxy already exists"}` for duplicates. `POST /api/admin/freebuff/proxies/import` returns `200` with skipped duplicate detail because partial success is the intended batch contract.
- `POST /api/admin/freebuff/proxies/{id}/test` manually probes one proxy, including disabled proxies, updates the same health/location fields as the background checker, and returns the redacted proxy entry view.
- Health status values are `unknown`, `healthy`, and `unhealthy`. Disabled proxies keep their last recorded health state but are not probed automatically.
- The background health checker probes enabled proxies through `TransportProfile.ProxyURL` against a normal exit/geo validation URL, defaulting to `GET http://ip-api.com/json/?fields=status,message,country,regionName,city,query`.
- Gateway wiring must use the proxy-pool standard-library probe transport for heartbeat checks, not the channel TLS-client transport used for upstream FreeBuff traffic. Health checks must not be able to crash the gateway when a proxy is bad, exhausted, or returns provider-level errors.
- Each proxy probe must have a hard timeout in the checker in addition to transport/request timeout fields. If the transport blocks or returns a nil response/body, the worker must not panic or block the whole check cycle.
- Successful probes set `healthy`, positive `latency_ms`, `last_checked_at`, clear `last_error`, reset `failure_count` to zero, and persist parsed `exit_ip`, `country`, `region`, and `city` when available.
- Failed probes, non-2xx/3xx responses, timeouts, and panics set `unhealthy`, clear `latency_ms`, update `last_checked_at`, write a sanitized `last_error`, and increment `failure_count`.
- Probe errors and skipped-import inputs must redact proxy passwords before reaching API responses, logs, or frontend state.
- Manual credential import uses one selected proxy for every account created by that import request. Operators can later change individual account bindings from account edit.
- GitHub auto-login resolves `proxy_id` server-side, passes the full URL to the sidecar as `--proxy`, and passes the stable ID as `--proxy-id` so imported accounts persist the same binding.
- Existing accounts without `proxy_id` use direct transport.
- Missing or disabled bound proxies are explicit unavailable states. Do not silently fall back to direct transport for an account that has a binding.
- Session creation resolves account metadata before creating the upstream session. If a bound proxy is unavailable, that account is excluded as unavailable and another eligible account may be tried.
- FreeBuff runtime stores the resolved account transport profile for the session. Chat, streaming, ads, run setup, account refresh, health checks, and finalization must merge that profile into their `channels.TransportProfile`.
- `TransportProfile.ProxyURL` must contain the real URL for transport. Redacted URLs are presentation values only and must never be used to build transport clients.

### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Create/update proxy with malformed URL | 400 with a validation error; no row is written. |
| Create/update proxy with normalized duplicate URL | 409 with `{"error":"proxy already exists"}`; no row is written or changed. |
| Import proxy list with invalid lines | Return per-line failures; valid lines may still be imported if the endpoint supports partial success. |
| Import proxy list with existing duplicates | Return `created=0`, `skipped=<count>`, skipped details, and leave existing rows unchanged. |
| Import proxy list with the same proxy repeated in one pasted batch | Create at most the first valid occurrence; later occurrences are returned in `skipped_proxies`. |
| Fresh DB starts | `proxy_key` and health columns exist from `schema.sql`; partial unique index is present. |
| Existing DB starts with historical duplicate rows | Add columns additively and create the partial unique index without failing startup. |
| Health probe succeeds | Mark proxy `healthy`, record latency and check time, clear error and failure count. |
| Health probe fails, times out, panics, or returns nil response | Mark proxy `unhealthy`, record check time, sanitized reason, and increment failure count. |
| Health probe target is unreachable for all proxies | Mark them unhealthy and store the sanitized probe failure reason. |
| Proxy is disabled | Do not probe automatically; retain last known health fields. |
| Account create/update references missing proxy | 400/404 style admin error; do not persist `metadata.proxy_id`. |
| Account create/update references disabled proxy | 400/409 style admin error; do not persist a newly selected disabled binding. |
| Existing account has disabled or deleted bound proxy | Render `proxy_binding.status = "disabled"` or `"missing"` and block upstream use for that account. |
| Account has no proxy binding | Use direct transport and render no active binding. |
| GitHub auto-login receives `proxy_id` | Resolve to full URL server-side and pass both `--proxy` and `--proxy-id` to the sidecar. |
| Sidecar receives `--proxy` without `--proxy-id` | Use the proxy for browser/login only; do not create a pool binding. |
| Admin response would include full proxy credentials | Redact/drop before JSON response, logs, usage events, and UI tables. |

### 5. Good/Base/Bad Cases

- Good: Settings creates `http://user:pass@host:7890`; the response shows `http://user:***@host:7890`; Account Pools rows show proxy name and status.
- Good: importing a vendor proxy list twice creates rows on the first import and reports every line as `skipped` on the second import, with the same row count after both imports.
- Good: a stalled proxy check records `unhealthy` with `probe timed out after 10s` and the next proxy is still checked.
- Good: a proxy vendor returns `402 Bandwidth limit reached`; the checker records `unhealthy` with the provider message and the gateway keeps running.
- Good: importing three accounts with one selected proxy writes the same `proxy_id` to all three accounts; editing one account can clear or change only that account.
- Good: a session created under proxy A keeps using proxy A for chat/ads/finalization until that session expires or is reclaimed, even if the account binding is later changed to proxy B.
- Base: no proxy binding exists; account creation, refresh, and upstream requests behave exactly like direct transport.
- Base: a historical duplicate row has no `proxy_key`; it remains visible/editable, but new creates/imports still skip the same normalized URL through application duplicate detection.
- Bad: deleting or disabling a proxy causes the account to continue direct without any visible warning.
- Bad: returning `proxy_url_enc` or full `proxy_url` to the browser so passwords appear in tables, logs, or diagnostics.
- Bad: relying only on an HTTP client timeout for heartbeat; if the transport blocks, the checker stalls and health fields stay `unknown`.
- Bad: wiring the proxy heartbeat to the FreeBuff channel TLS-client transport. Provider/proxy failures can happen in library-owned goroutines outside checker recovery and must not be able to crash the gateway.

### 6. Tests Required

- `internal/proxypool` tests for URL normalization, redaction, CRUD, import parsing, and missing/disabled resolver behavior.
- `internal/proxypool` tests for normalized duplicate rejection, same-batch duplicate import skipping, health persistence, successful probe marking, provider-limit response recording, standard proxy probe transport behavior, and stalled probe hard timeout marking.
- API handler tests for proxy CRUD/import, account create/update binding, clearing binding, redacted responses, and disabled/missing proxy errors.
- API handler tests assert `POST /api/admin/freebuff/proxies/import` returns non-null `proxies`, `skipped_proxies`, and `failures`, and reports duplicate skipped counts without full credentials.
- API handler tests assert single duplicate proxy creation returns 409.
- API handler tests assert manual proxy test updates health/location fields and returns no full credentials.
- FreeBuff adapter/session tests proving resolved proxy URLs reach session creation, account refresh, chat, stream, ads, run setup, and finalization transport profiles.
- Sidecar or smoke tests proving GitHub auto-login receives `--proxy-id` and persists `metadata.proxy_id`.
- Frontend type-check/build tests proving typed `proxy_binding`, proxy health fields, and import skipped counts are consumed instead of parsing raw metadata in pages.
- Browser E2E should import a proxy list twice and assert the second import reports skipped duplicates while row count stays unchanged.
- Runtime smoke test on a fresh SQLite DB that creates a proxy, creates/imports an account with `proxy_id`, and verifies admin account views expose only redacted binding data.

### 7. Wrong vs Correct

#### Wrong

```go
// Falls back to direct traffic when the operator explicitly bound a proxy.
if proxyMissingOrDisabled {
    return channels.TransportProfile{}, nil
}
```

This hides a broken operator configuration and may send traffic from the wrong egress identity.

#### Correct

```go
if proxyMissingOrDisabled {
    return channels.TransportProfile{}, channels.ErrAccountUnavailable
}
```

The scheduler/session layer can skip that account or surface a 409 during explicit refresh, while the UI can render the missing/disabled binding state.

#### Wrong

```go
resp, err := transport.Do(ctx, req)
if err != nil {
    markUnhealthy(err)
    return
}
body, _ := io.ReadAll(resp.Body)
```

This assumes the transport always returns before the request timeout and always has a non-nil response/body.

#### Correct

```go
probeCtx, cancel := context.WithTimeout(ctx, timeout)
defer cancel()

resultCh := make(chan probeResult, 1)
go func() {
    resp, err := transport.Do(probeCtx, req)
    resultCh <- probeResult{resp: resp, err: err}
}()

select {
case result := <-resultCh:
    handleProbeResult(result)
case <-probeCtx.Done():
    markUnhealthy(fmt.Errorf("probe timed out after %s", timeout))
}
```

#### Wrong

```go
checker := proxypool.NewChecker(proxyRepo, freebuffTransport, cfg)
```

This reuses the upstream FreeBuff TLS transport for heartbeat. Health checks are operational diagnostics and must not inherit upstream browser-fingerprint transport behavior or its library failure modes.

#### Correct

```go
checker := proxypool.NewChecker(proxyRepo, proxypool.NewProbeTransport(), cfg)
```

The probe transport is deliberately small, standard-library based, and only responsible for HTTP/HTTPS/SOCKS proxy liveness probes.

The checker owns forward progress. Transport bugs or slow proxy connects must not keep every later proxy in `unknown` state.
