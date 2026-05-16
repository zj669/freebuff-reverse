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
    scheme TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER,
    username TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
```

FreeBuff proxy admin routes:

```text
GET    /api/admin/freebuff/proxies
POST   /api/admin/freebuff/proxies
POST   /api/admin/freebuff/proxies/import
PUT    /api/admin/freebuff/proxies/{id}
DELETE /api/admin/freebuff/proxies/{id}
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
| Import proxy list with invalid lines | Return per-line failures; valid lines may still be imported if the endpoint supports partial success. |
| Account create/update references missing proxy | 400/404 style admin error; do not persist `metadata.proxy_id`. |
| Account create/update references disabled proxy | 400/409 style admin error; do not persist a newly selected disabled binding. |
| Existing account has disabled or deleted bound proxy | Render `proxy_binding.status = "disabled"` or `"missing"` and block upstream use for that account. |
| Account has no proxy binding | Use direct transport and render no active binding. |
| GitHub auto-login receives `proxy_id` | Resolve to full URL server-side and pass both `--proxy` and `--proxy-id` to the sidecar. |
| Sidecar receives `--proxy` without `--proxy-id` | Use the proxy for browser/login only; do not create a pool binding. |
| Admin response would include full proxy credentials | Redact/drop before JSON response, logs, usage events, and UI tables. |

### 5. Good/Base/Bad Cases

- Good: Settings creates `http://user:pass@host:7890`; the response shows `http://user:***@host:7890`; Account Pools rows show proxy name and status.
- Good: importing three accounts with one selected proxy writes the same `proxy_id` to all three accounts; editing one account can clear or change only that account.
- Good: a session created under proxy A keeps using proxy A for chat/ads/finalization until that session expires or is reclaimed, even if the account binding is later changed to proxy B.
- Base: no proxy binding exists; account creation, refresh, and upstream requests behave exactly like direct transport.
- Bad: deleting or disabling a proxy causes the account to continue direct without any visible warning.
- Bad: returning `proxy_url_enc` or full `proxy_url` to the browser so passwords appear in tables, logs, or diagnostics.

### 6. Tests Required

- `internal/proxypool` tests for URL normalization, redaction, CRUD, import parsing, and missing/disabled resolver behavior.
- API handler tests for proxy CRUD/import, account create/update binding, clearing binding, redacted responses, and disabled/missing proxy errors.
- FreeBuff adapter/session tests proving resolved proxy URLs reach session creation, account refresh, chat, stream, ads, run setup, and finalization transport profiles.
- Sidecar or smoke tests proving GitHub auto-login receives `--proxy-id` and persists `metadata.proxy_id`.
- Frontend type-check/build tests proving typed `proxy_binding` is consumed instead of parsing raw metadata in pages.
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
