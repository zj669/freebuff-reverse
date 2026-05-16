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
