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

### 5b. Admin account onboarding stays channel-owned

Aether separates "select provider" from "select auth method" and keeps provider-specific auth mechanics behind provider-owned endpoints. Use the same boundary for `any-reverse` account setup.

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
