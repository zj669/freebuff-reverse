# Provider Integration Boundaries

> Boundary rules for adding third-party reverse-proxy/provider integrations. This captures the useful architecture pattern from Aether: keep the frontdoor/core orchestration generic, keep provider grammar in provider-owned code, and make sync/stream execution explicit.

---

## Scope / Trigger

Read this before changing any of these areas:

- Adding a new `internal/channels/<provider>/` adapter.
- Changing `internal/channels/contract.go`, `internal/orchestration/runner.go`, `internal/transport/client.go`, `internal/session/manager.go`, or `internal/accounts/pool.go`.
- Adding provider-specific authentication, URL building, header rewriting, body rewriting, model mapping, session creation, account fallback, response classification, or post-response finalization.
- Adding streaming/SSE support or a non-buffered transport path.

This spec is about boundary placement. Provider behavior may be complex, but it must not leak into the HTTP handler or generic transport layer.

---

## Signatures

Existing extension points live in `internal/channels/contract.go`:

```go
type ChannelAdapter interface {
    ID() string
    InboundPathPrefix() string
    SessionPolicy() SessionPolicy
    AuthFlow() AuthFlow
    PrepareOutbound(ctx context.Context, lease *Lease, in *InboundRequest) (*OutboundRequest, error)
    ClassifyResponse(status int, headers http.Header, bodyPreview []byte) ResponseClass
}

type SessionPolicy interface {
    SelectionKey(in *InboundRequest) string
    SessionTTL() time.Duration
    MaxSessionsPerAccount() int
    MaxConcurrentPerSession() int
    CreateSession(ctx context.Context, account Account, key string, transport Transport) (State, error)
    ClassifySessionHealth(state State, class ResponseClass) Verdict
    Heartbeat(ctx context.Context, account Account, state State, transport Transport) error
}

type Transport interface {
    Do(ctx context.Context, out *OutboundRequest) (*OutboundResponse, error)
}
```

When a provider needs behavior not covered by these contracts, add the smallest channel-level interface that preserves the same dependency direction:

```go
// Optional provider-owned hook for providers that require a side-effect after
// the main upstream request succeeds, such as marking a remote run as finished.
type Finalizer interface {
    Finalize(ctx context.Context, lease *Lease, outcome FinalizeOutcome) error
}

type FinalizeOutcome struct {
    Request  *OutboundRequest
    Response *OutboundResponse
    Status   int
    Class    ResponseClass
    Err      error
}
```

Adapters that can extract usage from upstream responses should implement the optional `TokenCounter` interface so quota and metrics use provider-reported token counts instead of the default one-request delta.

If streaming is added, it must be a distinct execution path rather than a flag hidden inside the buffered `Transport.Do` contract:

```go
type OutboundStreamResponse struct {
    Status      int
    Headers     http.Header
    Body        io.ReadCloser
    BodyPreview []byte
}

type StreamTransport interface {
    DoStream(ctx context.Context, req *OutboundRequest) (*OutboundStreamResponse, error)
}

type StreamAdapter interface {
    PrepareStreamOutbound(ctx context.Context, lease *Lease, in *InboundRequest) (*OutboundRequest, error)
    ClassifyStreamResponse(status int, headers http.Header, bodyPreview []byte) ResponseClass
}

type StreamWriter interface {
    io.Writer
    Flush()
}

type StreamRewriter interface {
    RewriteStream(ctx context.Context, lease *Lease, in *InboundRequest, upstream io.Reader, downstream StreamWriter) error
}
```

Names can differ, but the dependency rule cannot: `internal/orchestration` may detect and invoke optional channel capabilities; `internal/api` and `internal/transport` must not import or branch on concrete providers.

---

## Contracts

### 1. Core chain stays provider-agnostic

The canonical request chain is:

```text
client
  -> internal/api
  -> internal/orchestration
  -> internal/session + internal/accounts
  -> internal/channels/<provider>
  -> internal/transport
  -> upstream provider
```

Provider-specific logic belongs in `internal/channels/<provider>/` or in helpers owned by that adapter package. The API handler should only translate HTTP input/output. The runner should only manage lifecycle stages. The transport should only perform raw HTTP I/O.

### 2. Adapter owns provider grammar

An adapter owns:

- Upstream URL construction, including provider route shapes and query parameters.
- Provider authentication headers and account credential usage.
- Header allow/deny rules beyond generic hop-by-hop stripping.
- Request body rewriting, model mapping, and response/body interpretation.
- Session creation/reuse keys and provider-specific session state.
- Provider-specific finalization calls.

If a provider has constraints such as "one account can hold only one session" or "one session can target only one model", encode them in `SessionPolicy.SelectionKey`, account slot limits, and adapter-owned state. Do not special-case those constraints in `internal/api`.

### 3. Orchestration owns lifecycle, not provider rules

`internal/orchestration` owns the ordered lifecycle:

1. Resolve adapter.
2. Acquire a lease from `session.Manager`.
3. Ask the adapter to prepare the outbound request.
4. Execute through the generic transport path.
5. Ask the adapter to classify the response.
6. Run optional adapter-owned finalization if the contract requires it.
7. Release the lease exactly once with a verdict.
8. Record the request log.

The runner may branch on generic optional interfaces such as `Finalizer`, but must not branch on provider IDs like `"freebuff"`, `"openai"`, or `"anthropic"`.

### 4. Transport owns mechanics only

`internal/transport` may handle:

- `http.Client` configuration.
- Context-aware request execution.
- Generic timeout and network error wrapping.
- Generic hop-by-hop header handling if it is truly provider-independent.
- Buffered sync body reads for the sync path.

It must not know:

- Provider account formats.
- Provider auth schemes.
- Model names or model mapping.
- Session IDs or session lifecycle semantics.
- Provider response schemas.

### 5. Resolved provider snapshot is per request

Borrow Aether's "provider transport snapshot" idea, but keep it lightweight for this project. Before transport execution, the effective upstream target should be represented as a per-request resolved value assembled by the adapter:

- Selected account.
- Selected session state.
- Upstream method, URL, headers, and body.
- Provider metadata needed for classification/finalization.

This snapshot must be immutable after `PrepareOutbound` returns. Never let downstream code mutate account/session records directly.

### 5a. Keep per-request run state out of `Session.State`

`Session.State` may be read by admin snapshot code while a request is in flight. Do not write transient per-request values such as `run_id`, stream cursors, tool-call assembly buffers, or retry attempt counters into that shared map during `PrepareOutbound` or `Finalize`.

Use one of these instead:

- immutable values in `OutboundRequest` / `FinalizeOutcome`;
- adapter-owned runtime state protected by a mutex and keyed by `lease.AccountID + lease.Key`;
- a future per-request context object if the orchestration contract grows one.

Stable provider session fields such as `freebuff_instance_id`, canonical model, expiry, and base URL are acceptable in `Session.State` if they contain no credentials.

### 5c. Persist provider session state through a generic recorder

Provider-specific upstream state that must survive process restart belongs in a provider-owned
repo, reached through the generic `session.StateRecorder` hook. Do not make the generic
account pool understand provider quota schemas.

#### 1. Scope / Trigger

- Trigger: provider returns upstream session/quota/account state that affects scheduling or admin visibility.
- Applies to FreeBuff session snapshots, premium shared quota snapshots, and observed upstream session instances.

#### 2. Signatures

```go
type StateEvent struct {
    ChannelID      string
    AccountID      string
    LocalSessionID string
    SelectionKey   string
    State          channels.State
    CreatedAtUnix  int64
    ExpiresAtUnix  int64
}

type StateRecorder interface {
    RecordSessionState(ctx context.Context, event StateEvent) error
}

type AccountStateRefresher interface {
    RefreshAccountState(ctx context.Context, acc Account, tp Transport) (State, error)
}
```

Provider account selection retry:

```go
var ErrAccountUnavailable = errors.New("channels: account unavailable for requested session")

func AccountUnavailablef(format string, args ...any) error
```

FreeBuff admin endpoints:

| Method | Path | Contract |
|---|---|---|
| `GET` | `/api/admin/freebuff/models` | model catalog, aliases, enabled state, quota group |
| `GET` | `/api/admin/freebuff/accounts` | accounts enriched with upstream state, quota snapshots, upstream sessions |
| `POST` | `/api/admin/freebuff/accounts/{id}/refresh` | refresh one durable FreeBuff account and persist the returned state |
| `POST` | `/api/admin/freebuff/accounts/refresh` | refresh all active FreeBuff accounts and return per-account failures |

FreeBuff batch account onboarding:

- Browser-driven GitHub OAuth onboarding belongs in an operator-side sidecar script, not in the long-running Go API process.
- The sidecar may use Camoufox/Playwright to complete the normal provider login flow, then import the returned FreeBuff token directly into SQLite.
- The sidecar must never persist GitHub passwords, TOTP seeds, one-time TOTP codes, or raw login status responses containing `authToken`.
- Device verification, CAPTCHA, passkey, and other explicit GitHub user-verification steps must be surfaced as operator-action states, not bypassed in service code.
- GitHub's one-time "Verify your two-factor authentication settings" interstitial is not a security bypass requirement; the sidecar may click the visible `skip 2FA verification` option and continue to the normal OAuth authorization page.

#### 3. Contracts

- `Session.State` may contain stable, non-secret upstream fields such as `freebuff_model`, `freebuff_instance_id`, `freebuff_expires_at_unix`, `freebuff_rate_limits_by_model`, and `freebuff_raw_session_json`.
- The recorder writes only when `event.ChannelID == "freebuff"`; other providers are ignored.
- Admin responses must not include `credential_enc`, bearer tokens, or raw upstream JSON.
- Generic request quota in `accounts.quota_*` remains local request accounting; upstream FreeBuff session quota is stored separately.
- A provider may return `channels.ErrAccountUnavailable` from `CreateSession` when the chosen account is healthy but cannot serve this specific selection key. For FreeBuff this applies to an active upstream session locked to another model, upstream `model_locked`/substituted-model responses, and premium shared quota exhaustion before starting a new premium session.
- `session.Manager` may skip accounts that return `ErrAccountUnavailable` and retry another account for the same selection key. It must release the reserved pool slot before retrying and must keep `accounts.Pool` ignorant of provider-specific quota schemas.
- Reusing an already-active compatible premium FreeBuff session is allowed even when the premium shared start quota is exhausted; the quota blocks new premium starts, not requests inside an existing upstream session.

#### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| Recorder receives a non-FreeBuff event | no-op success |
| FreeBuff refresh account id is missing | `400 {"error":"missing id"}` |
| FreeBuff refresh account does not exist or belongs to another channel | `404 {"error":"freebuff account not found"}` |
| Adapter does not implement `AccountStateRefresher` | `500`, because the binary is miswired |
| Upstream refresh fails | `500` with wrapped provider error; the old snapshot remains |
| Provider returns `ErrAccountUnavailable` for one account | reserved slot is released and the manager tries the next eligible account |
| Every candidate returns `ErrAccountUnavailable` | caller receives `accounts.ErrNoEligibleAccount` wrapping the last provider reason |
| FreeBuff premium quota snapshot is exhausted and no compatible active session exists | account is skipped before `POST /api/v1/freebuff/session` |
| FreeBuff premium quota snapshot is exhausted but compatible active session exists | reuse the active session |
| FreeBuff premium quota snapshot is exhausted and requested model is unlimited | do not block the unlimited model |
| Provider-owned reclaim is available | upstream release and verification complete before local `ended` state is recorded |

#### 5. Good / Base / Bad Cases

- Good: `session.Manager` records a just-created FreeBuff session through `StateRecorder`, then admin UI reads `freebuffstate.Repo`.
- Base: manual refresh calls `AccountStateRefresher.RefreshAccountState`, then records the returned `channels.State`.
- Bad: `accounts.Pool` parses `freebuff_rate_limits_by_model` directly or stores Pacific-day session quota in `accounts.quota_used`.
- Bad: `session.Manager` records a FreeBuff reclaimed session as `ended` before the adapter confirms the upstream session is released.
- Good: FreeBuff returns `channels.AccountUnavailablef("premium session quota exhausted...")`; the manager releases that account's slot and tries another account.

#### 6. Tests Required

- `freebuffstate.Repo` persists account state, quota snapshots, and upstream session rows from a `session.StateEvent`.
- `session.Manager` emits a state event after session creation with local session id and timestamps.
- Admin refresh endpoint persists snapshots and returns a response without credentials/raw upstream JSON.
- Adapter tests cover active and `status:"none"` session responses so empty upstream model does not become the default model.
- Manager tests cover retrying the next account after `ErrAccountUnavailable` and wrapping `accounts.ErrNoEligibleAccount` when every candidate is unavailable.
- Adapter tests cover premium quota exhaustion blocking new premium starts, not blocking compatible active premium reuse, and not blocking unlimited models.
- Manager tests cover provider-owned reclaim success and release failure: success records `ended` only after release verification; failure leaves the original local session active.

#### 7. Wrong vs Correct

Wrong:

```go
// Generic pool now knows FreeBuff quota JSON.
if rec.ChannelID == "freebuff" {
    parseFreeBuffQuota(rec.Metadata)
}
```

Correct:

```go
// Generic manager emits a state event; provider-owned repo interprets it.
_ = recorder.RecordSessionState(ctx, session.StateEvent{
    ChannelID: s.ChannelID,
    AccountID: s.AccountID,
    State:     s.State,
})
```

### Scenario: Warm restore provider-owned upstream sessions

#### 1. Scope / Trigger

- Trigger: startup needs to rebuild local leases/runtime from provider-owned persisted upstream session rows.
- Applies to `cmd/gateway`, `internal/channels/contract.go`, `internal/session/manager.go`, `internal/accounts/pool.go`, `internal/freebuffstate`, and provider adapters such as FreeBuff.

#### 2. Signatures

```go
type SessionRestorer interface {
    RestoreSession(ctx context.Context, acc Account, key string, state State, tp Transport) (State, bool, error)
}

func (m *Manager) RegisterRestoredSession(ctx context.Context, channelID, accountID, key string, state channels.State) (bool, error)

func (p *Pool) ReserveAccountSlot(channelID, accountID string, maxPerAccount int) (channels.Account, func(), error)

func (r *Repo) ListActiveUpstreamSessions(ctx context.Context, now time.Time) ([]UpstreamSession, error)
```

#### 3. Contracts

- Startup restore is best-effort and provider-specific orchestration must live at wiring boundaries, not in `internal/api`, `internal/orchestration`, or `internal/transport`.
- `SessionRestorer.RestoreSession` validates provider state and rebuilds provider runtime; it must not create/join a new upstream session.
- FreeBuff restore validates `status=active`, `instance_id`, model, and expiry through `GET /api/v1/freebuff/session` with `x-freebuff-instance-id`.
- `session.Manager.RegisterRestoredSession` only accepts already-validated state; it reserves the exact account slot, computes provider TTL, inserts a local session, and records state.
- `accounts.Pool.ReserveAccountSlot` must enforce active account, quota/cooldown/session-limit checks, and return a release callback owned by the restored session.
- Startup logs may include account id, model, counts, and reason codes; they must not include credentials, auth headers, raw prompts, raw chat bodies, or raw upstream bodies.

#### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| No adapter or adapter does not implement `SessionRestorer` | skip restore; gateway still starts |
| Persisted upstream row missing account/model/instance | skip candidate |
| Account missing, inactive, wrong channel, proxy unavailable, expired, ended, or stale | skip candidate |
| Upstream validation returns inactive, different model, different instance, or expired | skip candidate |
| Upstream validation or local registration returns an unexpected error | count/log failure and continue with the next candidate |
| Equivalent healthy local session already exists | return `registered=false` and do not reserve another slot |
| Local state recording fails after registration | expire the local session and release the account slot before returning error |

#### 5. Good / Base / Bad Cases

- Good: FreeBuff startup reads `freebuff_upstream_sessions`, validates each candidate with a GET, rebuilds adapter runtime, then registers a local session through `session.Manager`.
- Base: no active candidates exist; startup restore returns silently and request-time `CreateSession` remains the fallback.
- Bad: startup restore calls provider `POST /api/v1/freebuff/session`; that burns the quota restore is meant to preserve.
- Bad: generic `transport` or `orchestration` branches on `"freebuff"` to perform restore.
- Bad: restored local sessions bypass `accounts.Pool` accounting.

#### 6. Tests Required

- Pool tests cover exact-account slot reservation, wrong-channel rejection, session-limit rejection, and release decrement.
- Manager tests cover restored-session registration, duplicate skip, state recording, configured concurrency, and release on expiry.
- Provider repo tests cover active/not-ended/not-expired candidate listing.
- FreeBuff adapter tests assert restore uses `GET /api/v1/freebuff/session` with `x-freebuff-instance-id`, never `POST`, rebuilds runtime, and rejects mismatch/stale upstream state.
- Gateway tests cover startup orchestration from persisted candidates into `session.Manager.Snapshot()` and skipping ineligible accounts.

#### 7. Wrong vs Correct

Wrong:

```go
// Startup restore creates a fresh upstream session and wastes quota.
state, err := policy.CreateSession(ctx, acc, key, tp)
```

Correct:

```go
// Provider validates existing upstream state, then generic manager owns the local lease.
state, ok, err := restorer.RestoreSession(ctx, acc, key, persisted.RestoreState(), tp)
if ok {
    _, err = manager.RegisterRestoredSession(ctx, "freebuff", acc.ID, key, state)
}
```

### Scenario: Provider session-scoped control-plane runs

#### 1. Scope / Trigger

- Trigger: a provider requires a server-created control-plane id in every user request, but the id can be reused safely for the provider session.
- Applies to FreeBuff parent `POST /api/v1/agent-runs` ids, `internal/channels/freebuff`, `internal/orchestration/runner.go`, and `internal/session/manager.go`.

#### 2. Signatures

```go
type SessionFinalizeEvent struct {
    ChannelID      string
    AccountID      string
    LocalSessionID string
    SelectionKey   string
    State          channels.State
    ExpiresAtUnix  int64
    Reason         string
}

type SessionFinalizer interface {
    FinalizeSession(ctx context.Context, event SessionFinalizeEvent)
}

type OutboundRetrier interface {
    RetryOutbound(ctx context.Context, lease *Lease, in *InboundRequest, outcome RetryOutcome) (*OutboundRequest, bool, error)
}
```

Runtime keys:

| Key | Contract |
|---|---|
| `FREEBUFF_RUN_SETUP_MODE=session_reuse` | Default low-latency mode; create one real parent run id for the FreeBuff upstream session. |
| `FREEBUFF_SESSION_RUN_MAX_AGE_MS=3600000` | Default maximum session-run age before replacement. |

#### 3. Contracts

- Provider-specific run grammar stays in `internal/channels/freebuff`; generic orchestration may only call optional channel interfaces.
- `session_reuse` must use a real upstream-created parent run id; missing, empty, or locally generated ids are not valid.
- The parent run id is created at FreeBuff session create/restore or lazy replacement time, then reused for requests on that session.
- Per-request `Finalize` must not finish a session-level parent run id. Finishing it is reserved for session reclaim, expiry, release, or runtime retirement.
- `Session.State` may contain stable non-secret session-run metadata, but admin/public snapshots must continue hiding keys that contain `run_id`.
- If upstream returns `runId Not Running` or `runId Not Found` before bytes are sent to the client, the adapter may create a replacement parent run id and retry once.

#### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| Existing session run id is present and unexpired | reuse it; no parent `POST /api/v1/agent-runs` on the request path |
| Session run id missing or expired | create a real replacement parent run id before preparing chat |
| Upstream rejects reused run id as not running/not found | create replacement and retry once before returning/streaming response |
| Replacement creation fails | fail the request clearly; do not fake a run id |
| Session expires while a request is in flight | manager must not finalize the session-level run until the in-flight count reaches zero |
| Async finalizer queue is full | adapter may run a short inline fallback; logs must be sanitized |

#### 5. Good / Base / Bad Cases

- Good: first request after session creation pays the parent run create cost during session acquisition; later requests reuse the same id and go straight to chat preparation.
- Base: rollback mode `parent_sync_async_tree` still creates a per-request parent run id but backgrounds child setup.
- Bad: generic runner branches on `channelID == "freebuff"` to repair run ids.
- Bad: per-request finalization sends parent `FINISH`, making the reused run id unusable for the next request.

#### 6. Tests Required

- FreeBuff adapter tests cover session-run creation at session start/restore, reuse across requests, no per-request parent finish, finish on session cleanup, and replacement after run-state rejection.
- Runner tests cover optional retry hooks for sync and stream paths without provider-specific branching.
- Session manager tests cover expiry finalization and no session finalization while a lease is in flight.
- Deployment docs/config tests or review cover default env values and rollback mode names.

#### 7. Wrong vs Correct

Wrong:

```go
// Ends the parent run after every request; later reuse returns runId Not Running.
_ = adapter.Finalize(ctx, lease, outcome)
```

Correct:

```go
// Request finalization records only request-scoped cleanup. Session cleanup
// owns parent FINISH through the provider optional hook.
finalizer.FinalizeSession(ctx, event)
```

### Scenario: Provider-owned reclaim must confirm upstream release before local expiry

#### 1. Scope / Trigger

- Trigger: a provider can switch or reclaim an upstream session before creating another session for the same account.
- Applies to `internal/channels/contract.go`, `internal/session/manager.go`, and provider adapters such as FreeBuff where upstream has a single active session per account.

#### 2. Signatures

Optional provider reclaim executor:

```go
type SessionReclaimExecutor interface {
    ReclaimSessionForRequest(
        ctx context.Context,
        acc Account,
        state State,
        in *InboundRequest,
        tp Transport,
    ) (State, bool, error)
}
```

Cheap local predicate:

```go
type SessionReclaimPolicy interface {
    CanReclaimSessionForRequest(state State, in *InboundRequest) bool
    ReclaimedSessionState(state State) (State, bool)
}
```

#### 3. Contracts

- `SessionReclaimPolicy.CanReclaimSessionForRequest` remains the no-I/O predicate used to identify idle reclaim candidates.
- If a provider implements `SessionReclaimExecutor`, `session.Manager` must call it before recording local `ended` state or expiring the local session.
- The executor owns provider grammar: upstream release call, follow-up verification call, provider-specific transport profile, and returned ended state.
- The manager may resolve the session account and pass account credentials/metadata to the executor, but it must not import provider packages or understand provider session JSON.
- If the executor returns `channels.ErrAccountUnavailable`, the manager leaves the local session active and continues looking for other capacity.
- Local `RecordSessionState(... status=ended ...)` must happen only after the executor returns a verified ended state.

#### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Provider executor confirms release and verification shows no active upstream session | record ended state, expire local session, then continue creation |
| Provider executor release fails | do not record ended state; do not expire the local session |
| Provider executor verification still sees an active upstream session | do not record ended state; do not expire the local session |
| Adapter does not implement `SessionReclaimExecutor` | fall back to local `ReclaimedSessionState` behavior |
| Account metadata resolution fails before reclaim | never record ended without provider confirmation |

#### 5. Good / Base / Bad Cases

- Good: FreeBuff idle unlimited session is released with upstream `DELETE`, verified with `GET`, then local state is recorded as `ended`.
- Base: a simple provider has only local sessions and no upstream reclaim side effect; it implements only `SessionReclaimPolicy`.
- Bad: manager writes `freebuff_status:"ended"` and frees the local slot before FreeBuff confirms the upstream session is gone.

#### 6. Tests Required

- Manager test proving FreeBuff reclaim request order is `DELETE -> GET verify -> RecordSessionState(ended) -> local expire`.
- Manager test proving a FreeBuff release failure does not record `ended` and leaves the original local session active.
- Adapter tests proving premium sessions remain non-reclaimable for unlimited traffic.

#### 7. Wrong vs Correct

Wrong:

```go
state, _ := reclaimer.ReclaimedSessionState(s.State)
_ = recorder.RecordSessionState(ctx, state)
m.expire(s)
```

Correct:

```go
state, ok, err := executor.ReclaimSessionForRequest(ctx, acc, s.State, in, transport)
if err == nil && ok {
    _ = recorder.RecordSessionState(ctx, state)
    m.expire(s)
}
```

### 5b. Admin account onboarding stays channel-owned

Aether separates "select provider" from "select auth method" and keeps provider-specific auth mechanics behind provider-owned endpoints. Use the same boundary for `freebuff-reverse` account setup.

Rules:

- The admin API may expose generic account onboarding methods for a channel, such as `credential`, `external_link`, or future `device_code`.
- External account onboarding methods must declare how they complete, such as provider-status polling or manual callback URL completion.
- The admin API may coordinate durable account creation and encrypted credential storage.
- Concrete provider login grammar belongs in `internal/channels/<provider>/`, including authorization URLs, fingerprint/device payloads, polling endpoints, token response parsing, and provider user metadata mapping.
- For manual callback methods, the generic admin API may accept a pasted `callback_url`, but provider-owned code must parse and validate callback parameters such as `code`, `state`, and provider-specific query fields.
- For external account login, do not require operator-supplied account names when the provider returns identity metadata. The admin API should derive the durable account name from provider identity fields in this order: display name, email, user ID, then a deterministic channel/method fallback.
- Frontend account forms should render method metadata after channel selection instead of hardcoding provider IDs in the page.
- Credential methods can declare an import-oriented input mode with `credential_input_mode="import"`. In that mode the UI submits one raw credential blob (JSON file/text or raw token), and the provider adapter must implement `AccountCredentialImporter` to normalize it into `{Name, Credential, Metadata}` before account storage.
- The generic admin account create endpoint must not parse provider credential JSON itself. It may call `AccountCredentialImporter` when the selected adapter implements it, then store only the normalized credential and non-secret metadata. If a channel has no importer, direct credential creation still requires the operator-supplied account name.
- The generic proxy runtime chain must not change because of onboarding. A completed onboarding flow creates the same durable account shape consumed by `accounts.Pool` and `session.Manager`.
- Runtime `AuthFlow` is not the account-onboarding contract. Add a small optional channel capability when a provider needs admin-side login methods.

For FreeBuff specifically:

- Expose direct credential and GitHub login as account onboarding methods.
- Keep FreeBuff CLI login endpoints and response parsing in the FreeBuff adapter package.
- Do not return provider auth tokens from polling responses when the backend can create the account itself.
- Use provider-status polling for the current FreeBuff GitHub method unless FreeBuff's upstream API proves that a caller-controlled callback/redirect exchange is supported.
- Preserve FreeBuff runtime constraints through `SessionPolicy`; onboarding must not special-case one-account/one-session/one-model limits in generic API code.

### 6. Retry/candidate fallback is generic

Account/session fallback belongs in the generic session/account orchestration layer, not in handlers. If a provider can retry with another eligible account after a retryable session-creation or upstream-selection failure, expose that as a generic candidate loop:

- Candidate source: `accounts.Pool` + adapter `SessionPolicy`.
- Retry decision: typed error or adapter-owned classification converted into a generic retryable/non-retryable signal.
- Exhaustion result: a single domain error translated by `internal/api`.

The candidate loop must preserve lease correctness: every acquired lease is released exactly once before the next candidate is attempted.

### Scenario: Full-session acquisition avoids premature waiting

#### 1. Scope / Trigger

- Trigger: changing `internal/session.Manager.Acquire`, `candidateSessions`, slot acquisition, or `accounts.Pool` interactions for session selection.
- Applies when a channel has multiple eligible accounts or sessions for the same `SessionPolicy.SelectionKey`.

#### 2. Signatures

```go
func (m *Manager) Acquire(ctx context.Context, channelID string, in *channels.InboundRequest) (*channels.Lease, error)
func (m *Manager) tryLeaseExistingWithCapacity(ctx context.Context, channelID, key string) (*channels.Lease, bool, *Session, error)
func (m *Manager) waitForExistingSlot(ctx context.Context, s *Session) (*channels.Lease, error)
```

#### 3. Contracts

- Acquisition order is: existing compatible session with immediate capacity, then create/register another eligible session, then wait on an existing full session only when no create/use path remains.
- `WaitOnFull` is a fallback waiting policy, not permission to serialize all callers behind the first full compatible session.
- Existing session scans must check all healthy, unexpired sessions for non-blocking capacity before choosing a wait target.
- Session creation must still respect `MaxSessionsPerAccount`, `MaxConcurrentPerSession`, account quota, cooldown, and provider account-unavailable signals.
- Waiting must never happen while holding `Manager.mu` or `accounts.Pool` locks.
- A returned lease still owns exactly one acquired slot and must be released exactly once by orchestration.

#### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| First compatible session is full, another compatible session has capacity | acquire the second session without waiting |
| Compatible sessions are full, another account may create a session | create/register that session before waiting |
| Compatible sessions are full and no account can create a session | if `WaitOnFull=true`, wait on a full compatible session until slot/context completion |
| Compatible sessions are full and `WaitOnFull=false` | return a capacity/account eligibility error without blocking when no create path exists |
| Account quota/cooldown/provider availability blocks all create paths | return the typed pool/provider error unless a `WaitOnFull` session is the only capacity fallback and the create error is `accounts.ErrNoEligibleAccount` |
| Context is canceled while evaluating candidates or waiting | return the context error and do not leak a slot |

#### 5. Good / Base / Bad Cases

- Good: two FreeBuff accounts can serve the same premium model; one full session does not block creation/use of the second account's session.
- Base: one account with one full compatible session and `WaitOnFull=true` still waits until the active lease releases.
- Bad: `tryLeaseExistingWithCapacity` calls a blocking acquire on the first full session before the manager has tried other sessions/accounts.

#### 6. Tests Required

- Manager regression test where `WaitOnFull=true`, the first session is full, and a second eligible account is acquired immediately.
- Manager test where a full first session and a second existing compatible session with capacity chooses the second session.
- Manager test where `WaitOnFull=true` and no alternative account/session exists waits until release.
- Existing provider protection tests must still prove active FreeBuff premium sessions are not reclaimed for unlimited traffic.

#### 7. Wrong vs Correct

Wrong:

```go
for _, s := range candidateSessions {
    if takeSlot(ctx, s) { // may block on first full wait_on_full session
        return makeLease(s), nil
    }
}
```

Correct:

```go
for _, s := range candidateSessions {
    if s.tryAcquire() {
        return makeLease(s), nil
    }
    rememberWaitable(s)
}
// Try creating another eligible session before blocking on the remembered one.
```

### 7. Sync and stream paths are separate

The buffered sync path may read the full response body for classification and logging. A streaming/SSE path cannot pretend to stream after buffering the full response.

When streaming is implemented:

- Add a separate stream runner or clearly separated stream branch. The current contract is `Runner.ExecuteStream`, returning a `StreamExecution` whose `Pump` method owns body forwarding and cleanup.
- Preserve response header/status forwarding before body pumping.
- Keep provider-specific stream rewriting inside the adapter, and invoke it only for responses classified as OK. Non-OK stream responses should be copied as raw upstream error bodies so provider-specific rewriters do not accidentally convert JSON/error payloads into successful SSE frames.
- Keep generic stream mechanics in transport/orchestration.
- Preserve normal `http.Client.Timeout` for buffered `Transport.Do`, but do not let that global timeout cap long-lived SSE reads in `StreamTransport.DoStream`; stream requests should use `http.Transport.ResponseHeaderTimeout` for first-byte/header wait and request/context cancellation for body pumping.
- Ensure final lease release and log flush happen after the stream completes, is canceled, or errors.
- Return pre-header failures as ordinary handler errors; after headers are written, body pump failures must be logged/finalized instead of attempting to write a second JSON error response.

For provider protocol conversion, add only the side of the contract that is needed. A provider that only rewrites SSE frames should implement `StreamRewriter`; do not add a synchronous response rewriter just because its stream path needs Anthropic/OpenAI event translation. Non-stream `/v1/messages` support requires an explicit buffered response-rewrite contract and should be a separate design step.

### Scenario: Provider async side effects

#### 1. Scope / Trigger

- Trigger: moving provider-owned side effects such as ADS, run accounting, or finalization off the request critical path.
- Applies to optional adapter workers under `internal/channels/<provider>/`, generic adapter startup wiring in `cmd/gateway`, phase timing metadata, and sanitized process logs.

#### 2. Signatures

```go
type BackgroundRunner interface {
    Run(ctx context.Context)
}

type Finalizer interface {
    Finalize(ctx context.Context, lease *Lease, outcome FinalizeOutcome) error
}
```

FreeBuff adapter-owned options may expose test/control hooks such as:

```go
func WithAsyncSideEffectLimits(adsQueueSize, finalizeQueueSize int) Option
```

#### 3. Contracts

- Generic startup may discover `channels.BackgroundRunner` and start `Run(ctx)` for registered adapters. It must not import concrete providers or branch on provider IDs.
- Provider workers must be bounded by queue size, semaphore, or equivalent backpressure. Unbounded goroutine-per-request fanout is not allowed.
- ADS is best-effort. Queue-full ADS work may be dropped, but the drop must be logged without prompt text, credentials, bearer tokens, or raw bodies.
- Finalization is more important than ADS. Queue-full finalization must use a short inline fallback or emit a high-signal dropped-finalizer log.
- `Finalize` must copy immutable run/account/request data before enqueueing. It must not capture mutable lease/session state for later unsafe reads.
- Async worker errors go to sanitized process logs. Main request success/failure and request-log accounting still happen once on the request path.
- Phase timing keys for async work use provider-owned names such as `freebuff_ads_enqueue_ms`, `freebuff_finalize_enqueue_ms`, `freebuff_ads_async`, and `freebuff_ads_enqueued`.
- Redaction must cover bearer tokens and provider run IDs in paths such as `/api/v1/agent-runs/<run_id>/steps`.

#### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| ADS transport is slow | `PrepareOutbound` / `PrepareStreamOutbound` pays enqueue cost only |
| ADS queue is full | drop ADS, log `queue_full`, continue model request |
| ADS worker returns an error | process log records sanitized provider/stage error |
| Finalizer transport is slow | `Finalize` returns after enqueue or bounded fallback |
| Finalizer queue is full | run short inline fallback or log explicit dropped/fallback reason |
| Worker context is canceled | `Run(ctx)` exits without leaking worker goroutines |
| Async error includes `Bearer <token>` | log contains `Bearer <redacted>` |
| Async error includes provider run ID path | log contains `/api/v1/agent-runs/<redacted>/...` |

#### 5. Good / Base / Bad Cases

- Good: FreeBuff ADS enqueue records `freebuff_ads_enqueue_ms` and returns before remote ADS requests finish.
- Good: FreeBuff finalization copies `runID`, transport, credential, status, message ID, and timestamps into a `finalizeJob` before enqueue.
- Base: finalizer queue full runs a bounded inline fallback and returns its error to orchestration if the fallback fails.
- Bad: a goroutine captures `*channels.Lease` and reads `lease.State` after the request path has released the lease.
- Bad: process logs include raw prompts, `secret-token`, `Authorization`, or unredacted provider run IDs.

#### 6. Tests Required

- Adapter test proves slow ADS does not delay `PrepareOutbound` or `PrepareStreamOutbound`.
- Adapter test proves ADS queue full drops without blocking and logs sanitized `queue_full`.
- Adapter test proves ADS worker errors are logged with bearer tokens redacted.
- Adapter test proves slow finalization does not delay the caller beyond enqueue/bounded cost.
- Adapter test proves finalizer queue full fallback logs without run IDs.
- Adapter test proves finalizer error redaction for provider run paths and bearer tokens.
- Gateway or command test proves adapter `BackgroundRunner` wiring still builds without importing provider packages directly.

#### 7. Wrong vs Correct

Wrong:

```go
// Blocks every chat request on non-essential ADS I/O.
_ = sendAds(ctx, credential, prompt)
```

Correct:

```go
if !worker.enqueueADS(job) {
    log.Printf("freebuff: async ads dropped stage=%s reason=queue_full", job.stage)
}
```

Wrong:

```go
go func() {
    _ = finalizer.Finish(ctx, lease.State, credential)
}()
```

Correct:

```go
job := finalizeJob{
    runID: runID,
    status: status,
    steps: steps,
}
_ = worker.enqueueFinalize(job)
```

### Scenario: Provider-owned session scheduling

#### 1. Scope / Trigger

- Trigger: a provider needs model-group-aware account ordering, local admission limits, queue/burst behavior, or provider-specific capacity rejection.
- Applies to FreeBuff premium/unlimited scheduling, current quota-window history, borrowed unlimited sessions, admin scheduler snapshots, and HTTP capacity translation.
- Non-goal: teaching `accounts.Pool`, `session.Manager`, or `internal/api` FreeBuff quota semantics.

#### 2. Signatures

Generic optional channel capability:

```go
type SessionScheduler interface {
    ScheduleSession(ctx context.Context, req SessionScheduleRequest) (SessionScheduleDecision, error)
}

type SessionScheduleRequest struct {
    ChannelID    string
    SelectionKey string
    Inbound      *InboundRequest
    Accounts     []AccountCandidate
    Sessions     []SessionCandidate
    Now          time.Time
}

type SessionScheduleDecision struct {
    PreferredAccountIDs []string
    Reason              string
}

var ErrCapacityLimited = errors.New("channels: capacity limited")
```

Admin visibility capability:

```go
type SchedulerSnapshotProvider interface {
    SchedulerSnapshot(ctx context.Context, req SchedulerSnapshotRequest) (any, error)
}
```

`accounts.Pool` may expose generic slot candidates and reserve by preferred account IDs, but it must not inspect provider quota JSON.

#### 3. Contracts

- Provider-specific scheduling logic lives in the provider adapter package or an equivalent provider-owned package.
- `session.Manager` may call `SessionScheduler` before creating a new session and then pass `PreferredAccountIDs` to `accounts.Pool`.
- `accounts.Pool` remains generic: it only evaluates active state, cooldown, local quota, current session count, priority, and last-used ordering.
- FreeBuff premium admission:
  - below core premium accounts: create immediately when no compatible session has capacity;
  - between core and max: queue/reuse first, then allow burst creation after queue pressure or timeout;
  - at max: wait only within the configured timeout, then return `channels.ErrCapacityLimited`.
- FreeBuff unlimited ordering:
  - low-tier/depleted/borrowed accounts first;
  - then premium-capable accounts with no current-window premium history;
  - then accounts with no all-time premium history as a tie-breaker;
  - then accounts with larger remaining premium quota;
  - partially spent current-window premium accounts last.
- Local capacity rejection must be translated by the HTTP boundary to `429`, not `502`.
- Scheduler state and decision reason codes must be sanitized. They may include account IDs, model IDs, pool/state labels, queue depth, limits, and session remaining lifetime; they must not include credentials, bearer tokens, prompts, request bodies, or raw provider payloads.
- Session remaining lifetime is diagnostic data only. It must not block or deprioritize reuse of an active matching premium session.

#### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Active compatible session has capacity | reuse happens before scheduler creates a new session |
| Premium active accounts below core | scheduler returns preferred premium accounts with reason `premium_core_create` |
| Premium active accounts between core and max and queue pressure exceeds threshold | allow burst with reason `premium_burst_queue_threshold` |
| Premium active accounts between core and max and queue pressure is low | wait up to queue timeout before burst |
| Premium active accounts at max | return `channels.ErrCapacityLimited` after bounded wait |
| HTTP proxy receives wrapped `ErrCapacityLimited` | return `429 {"error":"capacity limited"}` |
| Premium quota window reset has passed | depleted/touched state is cleared and the account can become premium-ready again |
| Unlimited needs overflow capacity | prefer low-tier/fresh accounts before touched premium accounts |
| Active premium session exists for a different model | do not reclaim it for unlimited traffic |
| Borrowed unlimited session is idle and admitted premium request arrives | provider reclaim policy may expire/release the unlimited session before premium creation |

#### 5. Good / Base / Bad Cases

- Good: FreeBuff adapter records `freebuff_selection_reason`, `freebuff_scheduler_pool`, current-window premium touch state, remaining premium quota, and borrowed-unlimited state in session details.
- Good: `/api/admin/freebuff/scheduler` returns account pool/state, active premium counts, core/max/reserve limits, queue depth, warnings such as `no_unlimited_reserve`, and session remaining life.
- Base: a two-account pool defaults to one premium-active account and one unlimited reserve.
- Bad: `accounts.Pool` parses `freebuff_rate_limits_by_model` or decides premium quota windows.
- Bad: `internal/api` checks `channelID == "freebuff"` to decide scheduling behavior; it may only translate generic `channels.ErrCapacityLimited`.

#### 6. Tests Required

- Provider scheduler tests for core create, burst threshold, max rejection, current-window touched preference, unlimited overflow preference, quota reset promotion, and small-pool warnings.
- Pool tests proving preferred account order overrides default priority while generic eligibility checks still apply.
- Manager tests proving scheduler capacity errors propagate without leaking pool slots.
- Proxy/API tests proving `ErrCapacityLimited` maps to HTTP `429`.
- Admin handler tests proving scheduler snapshots are exposed without credential-bearing fields.

#### 7. Wrong vs Correct

Wrong:

```go
// Generic pool now owns FreeBuff premium quota semantics.
if strings.Contains(rec.Metadata["freebuff_rate_limits"], "premium") {
    return reservePremiumAccount(rec)
}
```

Correct:

```go
decision, err := scheduler.ScheduleSession(ctx, channels.SessionScheduleRequest{
    Accounts: genericAccountCandidates,
    Sessions: genericSessionCandidates,
})
acc, release, err := pool.ReserveSlotExcludingPreferred(channelID, max, excluded, decision.PreferredAccountIDs)
```

### Scenario: Anthropic thinking over OpenAI-style upstream streams

#### 1. Scope / Trigger

- Trigger: a provider exposes OpenAI/DeepSeek-compatible chat completions but the local client route is Anthropic Messages `/v1/messages`.
- Applies to FreeBuff upstream streams that emit `delta.reasoning_content` or equivalent reasoning fields and to multi-turn client payloads that send prior assistant `thinking` blocks back.

#### 2. Signatures

```go
type StreamRewriter interface {
    RewriteStream(ctx context.Context, lease *Lease, in *InboundRequest, upstream io.Reader, downstream StreamWriter) error
}
```

Inbound Anthropic assistant content may contain:

```json
{"type":"thinking","thinking":"...","signature":"..."}
{"type":"redacted_thinking","data":"..."}
{"type":"text","text":"..."}
```

OpenAI-style upstream deltas may contain:

```json
{"choices":[{"delta":{"reasoning_content":"..."}}]}
{"choices":[{"delta":{"content":"..."}}]}
```

#### 3. Contracts

- Upstream `reasoning_content`, `reasoning`, `reasoning_text`, or `thinking` deltas must become an Anthropic `thinking` content block at its own `index`.
- The thinking block must emit `content_block_start`, one or more `content_block_delta` events with `delta.type="thinking_delta"`, a `signature_delta`, then `content_block_stop` before the text block starts.
- Text content must start at the next content-block index after the thinking block; never hardcode text index `0` when thinking may appear first.
- When converting Anthropic history back to OpenAI-compatible messages, assistant `thinking` blocks must populate `reasoning_content`; do not merge thinking into visible `content`.
- `redacted_thinking` cannot be converted to readable upstream reasoning content; keep it out of visible text and do not invent decrypted content.
- Anthropic text blocks with `cache_control` must be flattened to plain string content before sending to FreeBuff's OpenAI-style upstream; do not forward Anthropic-only block metadata in `messages[].content`.
- Claude Code may send request-level `thinking.type="adaptive"`. Do not forward that value to FreeBuff upstream as `thinking`; map it to an OpenAI-style `reasoning_effort` instead.
- FreeBuff/DeepSeek does not provide Anthropic signatures. The bridge may synthesize an empty `signature`/`signature_delta` field to preserve the Anthropic stream shape, but it must document that this is compatibility scaffolding rather than a real Claude signature.

#### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| Upstream stream has `reasoning_content` then `content` | emit thinking block at index `0`, text block at index `1` |
| Upstream stream has only `content` | emit text block at index `0` |
| Client sends prior assistant `thinking` in history | convert it to upstream `reasoning_content` |
| Client sends prior assistant `redacted_thinking` only | ignore it for upstream reasoning and do not expose it as text |
| Client sends system/user text blocks with `cache_control` | flatten text blocks into newline-joined string content and drop `cache_control` |
| Client sends request-level `thinking.type="adaptive"` | omit upstream `thinking` and set `reasoning_effort` |
| Upstream returns non-2xx stream response | copy raw error body, classify/log as non-OK, and do not invoke the provider SSE rewriter |
| Upstream non-2xx stream body is small JSON | capture it in `BodyPreview` so request logs show the upstream error message |

#### 5. Good / Base / Bad Cases

- Good: `/v1/messages` stream emits `thinking_delta` events, then text, and a second turn with that prior thinking returns HTTP 200.
- Base: upstream returns no reasoning deltas; the bridge emits only a normal text block.
- Bad: the bridge drops prior assistant thinking, causing upstream `400 invalid_request_error` such as ``reasoning_content ... must be passed back``.
- Bad: the bridge appends thinking text to assistant `content`, leaking hidden reasoning as visible conversation text.
- Bad: the bridge forwards Anthropic `cache_control` blocks or `thinking.type="adaptive"` to FreeBuff upstream, causing provider `400` validation errors before any SSE data is emitted.

#### 6. Tests Required

- Adapter unit test for OpenAI-style `reasoning_content` SSE converting to Anthropic `thinking_delta` plus `signature_delta`.
- Adapter unit test for Anthropic assistant `thinking` history converting back to upstream `reasoning_content`.
- Adapter unit test for Claude Code `thinking.type="adaptive"` plus cached text blocks converting to upstream-valid OpenAI-style request content.
- Transport/orchestration tests for non-2xx stream responses preserving `BodyPreview` and logging a concrete upstream error.
- Live smoke when changing this bridge: first turn must produce `thinking_delta`; second turn must include prior `thinking` and return HTTP 200 without upstream `reasoning_content` errors.

#### 7. Wrong vs Correct

Wrong:

```go
// Drops thinking, so the next turn can fail upstream validation.
case "thinking", "redacted_thinking":
    continue
```

Correct:

```go
case "thinking":
    if thinking := stringValue(block["thinking"]); thinking != "" {
        out["reasoning_content"] = thinking
    }
case "redacted_thinking":
    continue
```

---

## Validation & Error Matrix

| Situation | Owner | Expected behavior |
|-----------|-------|-------------------|
| Unknown channel ID | `internal/api` / registry lookup | Return the existing unknown-channel status; no provider code runs |
| Invalid inbound request body | `internal/api` | Reject before lease acquisition |
| No eligible account/capacity | `accounts.Pool` / `session.Manager` | Return domain error; API translates once |
| Session creation fails with retryable provider error | `SessionPolicy` + generic candidate loop | Release any reserved slot/lease; try next eligible candidate if configured |
| Session creation fails with non-retryable provider error | `SessionPolicy` | Stop candidate loop; return wrapped domain error |
| `PrepareOutbound` fails | Adapter + orchestration | Release lease with `VerdictHealthy` unless the adapter classified session expiry |
| Transport/network fails before response | Transport + orchestration | Release lease with `VerdictHealthy`; log transport error |
| Provider response means auth/session expired | Adapter classification | Release lease with `VerdictExpire` |
| Provider response requires finalization | Adapter optional finalizer | Run finalizer after classification with a timeout-bound context detached from client cancellation; finalizer failure must be logged and deliberately mapped |
| Client cancels a stream | Stream runner | Stop pumping, release lease once, log cancellation without marking account expired by default |

---

## Good / Base / Bad Cases

### Good: adapter-contained provider behavior

`internal/channels/freebuff/` builds FreeBuff URLs, injects FreeBuff auth/session headers, maps inbound model names, interprets FreeBuff response bodies, and performs any FreeBuff run-finalization hook. The runner only sees `ChannelAdapter`, `SessionPolicy`, and optional generic capabilities.

### Base: current buffered proxy flow

The existing runner shape is acceptable for non-streaming providers: acquire lease, prepare outbound, call transport, classify response, release lease, and log. Keep this structure when adding the first adapter.

### Bad: provider branch in the API handler

```go
// Wrong: provider behavior leaked into HTTP boundary.
if channelID == "freebuff" {
    req.Header.Set("X-FreeBuff-Session", sessionID)
}
```

### Bad: transport knows provider auth

```go
// Wrong: generic transport now owns a provider credential scheme.
if out.ChannelID == "freebuff" {
    req.Header.Set("Authorization", "Bearer "+freebuffToken)
}
```

---

## Scenario: Request-Scoped Transport Reuse And FreeBuff Scheduler Simulation

### 1. Scope / Trigger

- Trigger: optimizing provider control-plane latency by reusing TLS clients, or tuning FreeBuff scheduler defaults with an offline replay/simulation command.
- Applies to `internal/transport.Client`, `channels.TransportProfile`, FreeBuff control-plane profile functions, and `cmd/freebuff-scheduler-sim`.
- This is infra/cross-layer work: env config in `cmd/gateway`, generic transport behavior, provider-owned profile keys, and a local command contract.

### 2. Signatures

Transport profile:

```go
type TransportProfile struct {
    TLSClientProfile string
    ReuseKey         string
    ProxyURL         string
    // ...
}
```

Transport option and lifecycle:

```go
func WithRequestReuse(enabled bool) transport.Option
func (c *Client) WithRequestScope(ctx context.Context) (context.Context, func())
```

Gateway env keys:

```text
TRANSPORT_REQUEST_REUSE=true
FREEBUFF_TRANSPORT_REUSE=true
FREEBUFF_TRANSPORT_REUSE_SCOPE=request
```

Scheduler simulation command:

```bash
go run ./cmd/freebuff-scheduler-sim
go run ./cmd/freebuff-scheduler-sim -input -
go run ./cmd/freebuff-scheduler-sim -input scripts/freebuff_scheduler_sim_sample.json
```

Simulation input/output types live in `internal/channels/freebuff`:

```go
type SchedulerSimulationInput struct { /* accounts, quota, timings, requests, configs */ }
func DefaultSchedulerSimulationInput() SchedulerSimulationInput
func RunSchedulerSimulation(ctx context.Context, input SchedulerSimulationInput) (SchedulerSimulationReport, error)
```

### 3. Contracts

- Transport reuse is disabled by default. Setting `TRANSPORT_REQUEST_REUSE=true`, `FREEBUFF_TRANSPORT_REUSE=true`, or `FREEBUFF_TRANSPORT_REUSE_SCOPE=request` enables request-scoped reuse for profiles that provide a non-empty `ReuseKey`.
- Generic transport must not invent provider reuse keys. Providers decide when reuse is safe by setting `TransportProfile.ReuseKey`.
- FreeBuff reuse keys must be account-scoped and redacted. Use a deterministic hash-derived key such as `freebuff_api:<credential_hash>`; never use or log the raw bearer token.
- Cached clients must still honor per-request context deadlines and `OutboundRequest.Timeout`; reuse only affects client construction and request-scope idle connection lifecycle.
- `Runner.Execute` must close the request scope before returning. `Runner.ExecuteStream` must keep the scope alive until the stream pump completes, then close it exactly once.
- Request-scoped transport wrappers are not safe for FreeBuff runtime storage unless the adapter stops persisting the injected `channels.Transport`; use context-carried scopes inside the generic transport client instead.
- The scheduler simulator must reuse production FreeBuff scheduling logic instead of duplicating ratios and queue decisions in a separate implementation.
- Simulation output must stay sanitized: no credentials, prompts, raw request bodies, or raw upstream responses.

### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Reuse env disabled | every request uses the previous non-cached lifecycle and closes idle connections on response close |
| Reuse env enabled but `ReuseKey` empty | no caching for that request scope |
| Reuse env enabled and `ReuseKey` present | cache inside the current request scope by reuse key plus connection-affecting profile fields |
| Cached client request fails | remove and close that scoped client so later requests in the same scope get a fresh client |
| Sync request completes | close the request scope before returning to the handler |
| Stream request headers are returned | keep the request scope open until `StreamExecution.Pump` finishes |
| FreeBuff has two different credentials | produce distinct reuse keys without exposing raw credentials |
| Simulation command gets no `-input` | run the deterministic built-in sample |
| Simulation input omits configs | use the production default scheduler config |
| Simulation input omits accounts or requests | return a validation error |
| Simulation input has an unknown or empty model | return a validation error with the request index |

### 5. Good/Base/Bad Cases

- Good: `freebuffSessionTransportProfile(credential)` sets `ReuseKey` to a redacted account-scoped key, so cookies or TLS client state cannot cross accounts.
- Good: `transport.Client` keeps timeout behavior request-scoped even when the underlying client is cached.
- Base: reuse remains disabled in production while operators gather evidence.
- Base: simulator runs the built-in sample with no flags and reads synthetic/historical JSON from stdin or `-input`.
- Bad: caching by TLS profile alone, which can share cookie jars across different FreeBuff accounts.
- Bad: passing a request-scoped transport wrapper into FreeBuff runtime while the adapter persists it for later requests.

### 6. Tests Required

- Transport unit test proving a `ReuseKey` caches one client inside a request scope and scope close clears it.
- Transport unit test proving reuse requires an explicit key.
- Orchestration unit tests proving sync and stream requests close request scopes at the right lifecycle point.
- Timeout regression proving buffered `Do` still honors configured timeout.
- FreeBuff test proving reuse keys differ per credential and do not contain the raw credential.
- Simulation tests covering two config variants, wait/reject accounting, quota burn distribution, and reason counts.
- Command smoke check with `go run ./cmd/freebuff-scheduler-sim`.

### 7. Wrong vs Correct

#### Wrong

```go
// Wrong: one cache entry for every account using the same TLS profile.
profile.ReuseKey = "freebuff_api"
```

#### Correct

```go
// Correct: provider-owned, account-scoped, redacted reuse key.
profile.ReuseKey = freebuffReuseKey("freebuff_api", credential)
```

#### Wrong

```go
// Wrong: this wrapper can be stored by the adapter and used after the request ends.
scoped := transport.NewRequestScoped(base)
adapter.CreateSession(ctx, account, key, scoped)
```

#### Correct

```go
// Correct: generic client owns a context-carried request scope.
tp := transport.New(transport.WithRequestReuse(enabled))
ctx, closeScope := tp.WithRequestScope(ctx)
defer closeScope()
```

---

## Tests Required

For any provider integration:

- Unit-test adapter URL/header/body construction with table cases.
- Unit-test `SessionPolicy.SelectionKey` for account/session/model isolation constraints.
- Unit-test `ClassifyResponse` with real fixture bodies for success, retryable error, auth/session expiry, and provider fatal error.
- Test lease release on `PrepareOutbound`, transport, classification, and finalization errors.
- Test that per-request finalization state is protected from concurrent admin session snapshots.
- Test that credentials and provider session IDs are not written to process logs or `request_logs`.
- If candidate fallback is added, test first-candidate failure, second-candidate success, and all-candidates-exhausted behavior.
- If streaming is added, test client cancellation, upstream cancellation, first-byte timeout, idle timeout, and final lease release.
- If stream transport disables `http.Client.Timeout`, add a regression test proving buffered `Do` still honors configured client timeouts.

---

## Wrong vs Correct

### Wrong: adding provider grammar to orchestration

```go
// Wrong: the runner now knows FreeBuff response structure.
if adapter.ID() == "freebuff" && bytes.Contains(body, []byte(`"agent_run_id"`)) {
    finishFreeBuffRun(ctx, body)
}
```

### Correct: generic optional interface

```go
// Correct: the runner invokes a generic capability; the adapter owns details.
if finalizer, ok := adapter.(channels.Finalizer); ok {
    if err := finalizer.Finalize(ctx, lease, class); err != nil {
        // Map/log deliberately, then continue through the normal release path.
    }
}
```

### Wrong: buffering a stream and calling it streaming

```go
// Wrong: client receives nothing until the upstream stream is fully buffered.
resp, body, err := transport.Do(ctx, out)
w.WriteHeader(resp.StatusCode)
w.Write(body)
```

### Correct: separate stream execution path

```go
// Correct: stream mechanics are explicit and lifecycle cleanup remains visible.
execution, err := runner.ExecuteStream(ctx, in)
forwardHeaders(w, execution.Headers)
w.WriteHeader(execution.Status)
_, err = execution.Pump(streamSink)
```
