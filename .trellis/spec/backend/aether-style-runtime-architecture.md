# Aether-Style Runtime Architecture

> Architecture contracts for gradually adapting `freebuff-reverse` toward the useful parts of Aether without copying Aether's full platform. Keep the gateway small: encode the boundaries, not the entire product.

---

## Aether Source Evidence

These local Aether references are the patterns this spec captures:

- `/home/zj669/repo/Aether/apps/aether-gateway/src/router.rs:27` mounts explicit API groups before the catch-all proxy route.
- `/home/zj669/repo/Aether/apps/aether-gateway/src/control/route/ai.rs:6` classifies public AI routes into route class, family, kind, auth channel, and endpoint signature.
- `/home/zj669/repo/Aether/crates/aether-contracts/src/plan.rs:96` defines `ExecutionPlan` as a per-request resolved execution contract containing provider, endpoint, key, URL, headers, stream flag, API formats, proxy, transport profile, and timeouts.
- `/home/zj669/repo/Aether/crates/aether-provider-transport/src/snapshot.rs:14` resolves provider + endpoint + key into a `GatewayProviderTransportSnapshot`; lines 97-166 validate ownership and decrypt key material into a request-scoped snapshot.
- `/home/zj669/repo/Aether/crates/aether-data-contracts/src/repository/provider_catalog/types.rs:3`, `:140`, and `:242` separate provider, endpoint, and key records instead of mixing all runtime policy into one account row.
- `/home/zj669/repo/Aether/apps/aether-gateway/src/ai_serving/planner/candidate_resolution.rs:26` models eligible and skipped candidates with transport snapshots and skip reasons; lines 143-162 build an eligible candidate from the immutable snapshot.
- `/home/zj669/repo/Aether/apps/aether-gateway/src/execution_runtime/server.rs:122` exposes sync and stream execution as separate runtime routes; lines 218-255 parse a plan and dispatch to separate sync/stream execution methods.
- `/home/zj669/repo/Aether/apps/aether-gateway/src/execution_runtime/transport.rs:145` separates direct `reqwest` and local-tunnel upstream responses; lines 221-248 keep stream execution live instead of reading the full body.
- `/home/zj669/repo/Aether/apps/aether-gateway/src/execution_runtime/stream_pump.rs:25` turns live upstream stream execution into framed downstream output and handles non-SSE sync-to-stream bridging before emitting data.
- `/home/zj669/repo/Aether/crates/aether-usage-runtime/src/usage_mapper.rs:5` maps provider-specific usage into `StandardizedUsage`; lines 62-168 define provider-family field mappings.
- `/home/zj669/repo/Aether/crates/aether-usage-runtime/src/write.rs:67` defines lifecycle and terminal usage seeds; lines 425-627 convert sync/stream terminal payloads into usage events.
- `/home/zj669/repo/Aether/apps/aether-proxy/src/tunnel/stream_handler.rs:48` documents proxy/tunnel header blocking and lines 84-133 model replayable versus non-replayable request bodies for redirect and backpressure safety.

---

## Scenario: Runtime Isolation And Per-Request Execution Contracts

### 1. Scope / Trigger

Use this spec before changing any of these areas:

- `internal/api/proxy_handler.go` route detection, body handling, header forwarding, or stream detection.
- `internal/orchestration/runner.go` sync/stream execution, finalization, usage recording, account fallback, or quota debiting.
- `internal/accounts/*` account selection, quota accounting, cooldown, per-account capacity, or runtime snapshot behavior.
- `internal/channels/contract.go` or `internal/channels/types.go` contracts for outbound requests, token usage, stream rewriting, finalization, or provider metadata.
- Future `internal/usage`, `internal/quota`, `internal/runtime`, `internal/proxy`, or provider catalog work.

Trigger rule: when a change crosses account selection, provider grammar, usage/token counting, stream conversion, or transport execution, define a typed boundary first. Do not add provider-specific fields or branches directly to `internal/api`, `internal/transport`, or generic quota/metrics code.

### 2. Signatures

Current contracts already exist in `internal/channels`:

```go
type ChannelAdapter interface {
    ID() string
    InboundPathPrefix() string
    SessionPolicy() SessionPolicy
    AuthFlow() AuthFlow
    PrepareOutbound(ctx context.Context, lease *Lease, in *InboundRequest) (*OutboundRequest, error)
    ClassifyResponse(status int, headers http.Header, bodyPreview []byte) ResponseClass
}

type TokenCounter interface {
    TokenUsage(req *OutboundRequest, resp *OutboundResponse) (in, out int, ok bool)
}

type StreamAdapter interface {
    PrepareStreamOutbound(ctx context.Context, lease *Lease, in *InboundRequest) (*OutboundRequest, error)
    ClassifyStreamResponse(status int, headers http.Header, bodyPreview []byte) ResponseClass
}

type StreamRewriter interface {
    RewriteStream(ctx context.Context, lease *Lease, in *InboundRequest, upstream io.Reader, downstream StreamWriter) error
}
```

When the current loose contracts become insufficient, grow them toward these shapes instead of adding ad hoc fields:

```go
// Provider-neutral usage returned by adapters or stream observers.
type TokenUsage struct {
    InputTokens         int
    OutputTokens        int
    CacheCreationTokens int
    CacheReadTokens     int
    ReasoningTokens     int
    Known               bool
}

// Immutable per-request provider snapshot. Build it before transport execution.
type ResolvedProviderSnapshot struct {
    ChannelID      string
    AccountID      string
    SessionID      string
    SelectionKey   string
    UpstreamMethod string
    UpstreamURL    string
    Headers        http.Header
    Timeout        time.Duration
    Stream         bool
    ClientFormat   string
    ProviderFormat string
    Metadata       map[string]any
}

// Boundary between orchestration and accounting side effects.
type UsageEvent struct {
    ChannelID     string
    AccountID     string
    SessionID     string
    Method        string
    Path          string
    Status        int
    ResponseClass channels.ResponseClass
    LatencyMS     int64
    IsStream      bool
    Tokens        channels.TokenUsage
    Error         string
    CreatedAt     int64
}
```

Names may change during implementation. The required shape is stable:

- provider/account/session/transport choices are resolved into an immutable request snapshot;
- provider token grammar becomes a provider-neutral usage value;
- logs, metrics, and quota consume one usage event instead of parsing provider responses themselves.

### 3. Contracts

#### 3.1 Frontdoor and route classification

`internal/api` owns HTTP mechanics only:

- extract channel ID and path;
- read the request body with the existing size limit;
- decide sync versus stream from generic request shape;
- copy safe response headers and status;
- map domain errors to HTTP status.

`internal/api` must not:

- parse provider-specific route families such as OpenAI, Claude, Gemini, FreeBuff, or Codex;
- rewrite provider auth headers;
- decide account fallback;
- count tokens;
- translate stream events.

If route classification grows beyond `/channels/{id}/...`, add a small generic classifier value:

```go
type RouteDecision struct {
    ChannelID      string
    RouteClass     string
    RouteFamily    string
    RouteKind      string
    ClientFormat   string
    ProviderFormat string
    WantsStream    bool
}
```

The classifier may live in `internal/orchestration` or a future `internal/routes` package, but provider-specific route grammar still belongs in `internal/channels/<provider>`.

#### 3.2 Account records and runtime account state

Current `accounts.Record` is this project's lightweight equivalent of Aether provider/key rows. Keep it split conceptually:

- durable account config: ID, channel ID, encrypted credential, priority, active flag, quota fields, metadata;
- runtime state: session count, cooldown, failures, last used;
- per-request provider snapshot: selected account/session plus prepared upstream request.

Do not store transient request state in `accounts.Record`, `accounts.runtime`, or `channels.State` unless it is stable session state. Examples that must stay per request: run IDs, stream cursors, retry index, accumulated tool-call JSON, token counters, finalizer payloads, response previews.

Provider-specific credential interpretation belongs in the adapter:

- raw API key versus bearer-like OAuth token;
- service-account JSON;
- endpoint-specific auth override;
- model allowlist;
- provider proxy metadata.

Generic `accounts.Pool` may select and cool down accounts. It must not understand provider auth semantics.

#### 3.3 Resolved provider snapshot

Before transport execution, orchestration and adapter together must produce one immutable resolved value equivalent to Aether's provider transport snapshot plus execution plan:

```text
Account record + session lease + inbound request + adapter rules
  -> ResolvedProviderSnapshot / OutboundRequest
  -> generic transport
```

Snapshot fields may be distributed across `Lease`, `OutboundRequest`, and adapter-owned metadata for now. The invariant is:

- once `PrepareOutbound` or `PrepareStreamOutbound` returns, downstream layers do not mutate account/session records;
- transport receives only raw HTTP instructions;
- usage/finalization receive copies or immutable references, not live mutable shared maps.

#### 3.4 Candidate fallback and retry isolation

Aether records eligible/skipped candidates and performs retry/failover from provider-neutral decisions. `freebuff-reverse` should keep a smaller version:

- candidate source: `accounts.Pool` + `SessionPolicy`;
- retry signal: typed provider classification or typed error converted to generic retryable/non-retryable;
- per-attempt identity: account ID, session ID, selection key, attempt index, optional retry reason;
- exhaustion: one domain error translated once by `internal/api`.

Never put a provider-specific retry list in `ProxyHandler`. Never let an adapter call `accounts.Pool` directly. The adapter can classify why an account/session failed; orchestration decides whether to try another candidate.

#### 3.5 Usage, token counting, quota, and metrics

Token/usage flow must follow this order:

```text
provider response grammar
  -> adapter TokenCounter or stream observer
  -> channels.TokenUsage
  -> usage.Event
  -> logs / metrics / quota fanout
```

Rules:

- Provider-specific token fields are parsed only by adapters or a provider-owned mapper.
- Generic layers only see `TokenUsage` and booleans such as `Known`.
- Quota uses `max(1, total tokens)` only as a policy decision after usage extraction. It must not parse response JSON.
- Metrics and logs receive the same usage event so their numbers cannot diverge.
- For streams, token usage is terminal data. If the provider sends final usage in the last SSE event, record it after the pump completes. If no usage is known, record `Known=false` and keep quota behavior deliberate.

When expanding the current `(in, out, ok)` signature, use `TokenUsage` instead of adding more return values.

#### 3.6 Stream conversion and sync-to-stream bridging

Sync and stream execution are separate runtime paths:

```text
sync:
  ProxyHandler -> Runner.Execute -> Transport.Do -> adapter ClassifyResponse -> usage/log

stream:
  ProxyHandler -> Runner.ExecuteStream -> StreamTransport.DoStream
    -> adapter ClassifyStreamResponse
    -> headers/status to client
    -> pump or adapter StreamRewriter
    -> finalizer
    -> terminal usage/log
```

Rules:

- `Transport.DoStream` must not read the full upstream body.
- Any preview read for classification must be bounded and replayed to the pump.
- Provider-specific stream event conversion belongs in the adapter's `StreamRewriter`.
- Generic stream pump owns forwarding, flushing, cancellation handling, body close, and exactly-once lease release.
- If upstream returns non-stream JSON to a stream client and the product needs bridging, isolate that in a named bridge/rewriter. Do not pretend it is raw pass-through.
- After response headers are written, pump errors are logged/finalized; they are not converted to a second JSON error response.

#### 3.7 Local versus remote/proxy execution isolation

Aether separates direct local execution, local tunnel relay, and remote execution behind an execution plan. For `freebuff-reverse`:

- `internal/transport` owns direct HTTP mechanics.
- Any future remote/tunnel execution belongs behind a `Transport` or `StreamTransport` implementation.
- `internal/orchestration` may choose a transport implementation from generic config, but must not know tunnel frame protocols.
- Provider adapters may put proxy preference into outbound metadata, but they must not send tunnel frames or open sockets directly.
- Header blocking for tunnel/proxy paths must share the same generic hop-by-hop and sensitive header rules as direct transport.

### 4. Validation & Error Matrix

| Situation | Owner | Expected behavior |
|-----------|-------|-------------------|
| Unknown channel | `internal/api` / registry | 404, no lease acquisition, no provider code |
| Request body too large or unreadable | `internal/api` | 400 before account selection |
| Stream requested but adapter lacks `StreamAdapter` | `internal/orchestration` | fail before writing headers; release nothing because no lease should be acquired yet |
| Stream transport unavailable | `internal/orchestration` | fail before lease acquisition where possible; otherwise release lease healthy |
| No eligible account | `accounts.Pool` | domain error; API translates once |
| Quota exhausted | quota/account boundary | domain error distinct from no capacity |
| Provider usage fields missing | adapter/usage mapper | `TokenUsage.Known=false`; logs/metrics/quota use configured fallback |
| Provider response has richer usage than local estimate | adapter/usage mapper | provider-reported terminal usage wins |
| Stream client cancels after headers | stream pump/orchestration | stop forwarding, close upstream body, finalize once, release lease healthy unless adapter classified session expiry |
| Upstream stream read error | stream pump/orchestration | finalize with retryable error, release according to adapter verdict, log terminal failure |
| Finalizer fails | orchestration | preserve main response; join/log finalizer error; never leak lease |
| Remote/tunnel transport rejects headers or body replay | transport implementation | return typed transport error; orchestration handles like any other transport failure |

### 5. Good / Base / Bad Cases

Good: provider-contained token mapping

```go
func (a *Adapter) TokenUsage(req *channels.OutboundRequest, resp *channels.OutboundResponse) (int, int, bool) {
    usage := parseProviderUsage(resp.Body)
    if !usage.Known {
        return 0, 0, false
    }
    return usage.InputTokens, usage.OutputTokens, true
}
```

Good: orchestration records one provider-neutral event

```go
event := usage.Event{
    ChannelID: in.ChannelID,
    AccountID: lease.AccountID,
    SessionID: lease.SessionID,
    Status: resp.Status,
    ResponseClass: class,
    Tokens: tokens,
    IsStream: false,
}
recorder.Record(event)
```

Base: current lightweight implementation

The current `Runner.Execute` still directly fans out to logs, metrics, and quota. That is acceptable only while the system remains small. Once streaming token counts, retries, or provider-specific quota snapshots are added, introduce the usage boundary before adding more side effects to `Runner`.

Bad: token parsing in quota code

```go
// Wrong: quota now depends on provider response grammar.
tokens := gjson.Get(string(resp.Body), "usage.total_tokens").Int()
pool.MarkResult(accountID, class, tokens)
```

Bad: provider-specific stream conversion in API handler

```go
// Wrong: HTTP boundary knows a provider's SSE grammar.
if channelID == "freebuff" && strings.Contains(line, "tool_calls") {
    rewriteAnthropicToolDelta(w, line)
}
```

Bad: transient run state in session map

```go
// Wrong: shared session state is visible outside the request and races with concurrency >1.
lease.State["run_id"] = runID
```

### 6. Tests Required

For any implementation using this spec:

- `internal/api`: `httptest` verifies sync versus stream dispatch, body limit, unknown channel, hop-by-hop header stripping, and no JSON error after stream headers.
- `internal/orchestration`: fake adapter/transport tests cover lease release exactly once for sync success, sync transport error, stream success, stream pump error, client cancellation, and finalizer error.
- `internal/channels/<provider>`: provider fixtures cover request rewrite, auth header injection, response classification, token usage extraction, stream event rewriting, and missing-usage fallback.
- `internal/accounts`: table tests cover priority selection, cooldown, quota bucket rollover, quota exhaustion, and no provider-specific auth parsing.
- Future `internal/usage`: tests assert one `UsageEvent` feeds logs, metrics, and quota; provider-reported tokens win over fallback; streams record terminal usage after pump completion.
- Future remote/tunnel transport: tests assert blocked headers are stripped, non-replayable bodies do not retry redirects, backpressure/cancel closes upstream body, and direct and tunnel errors map to the same transport error class.

### 7. Wrong vs Correct

#### Wrong: generic transport knows account credential shape

```go
func (c *Client) Do(ctx context.Context, req *channels.OutboundRequest) (*channels.OutboundResponse, error) {
    if req.Headers.Get("X-Provider") == "codex" {
        req.Headers.Set("Authorization", "Bearer "+lookupOAuthToken(req.AccountID))
    }
    return c.doHTTP(ctx, req)
}
```

#### Correct: adapter resolves auth before transport

```go
func (a *Adapter) PrepareOutbound(ctx context.Context, lease *channels.Lease, in *channels.InboundRequest) (*channels.OutboundRequest, error) {
    headers := http.Header{}
    headers.Set("Authorization", "Bearer "+a.tokenFromAccount(lease.AccountID))
    return &channels.OutboundRequest{Method: in.Method, URL: a.url(in), Headers: headers, Body: in.Body}, nil
}
```

#### Wrong: stream path buffers everything for logging

```go
body, _ := io.ReadAll(resp.Body)
w.WriteHeader(resp.StatusCode)
w.Write(body)
```

#### Correct: stream path forwards live body and records terminal data later

```go
execution, err := runner.ExecuteStream(ctx, in)
if err != nil { return err }
writeHeaders(w, execution.Headers, execution.Status)
outcome, err := execution.Pump(responseStreamSink{w: w, f: flusher})
recordTerminalUsage(outcome)
```

#### Wrong: account pool owns provider policy

```go
if rec.ChannelID == "freebuff" && strings.Contains(rec.CredentialEnc, "oauth") {
    // special-case selection
}
```

#### Correct: pool stays generic, adapter/session policy owns provider semantics

```go
acc, release, err := pool.ReserveSlot(channelID, policy.MaxSessionsPerAccount())
state, err := policy.CreateSession(ctx, acc, policy.SelectionKey(in), transport)
```

---

## Design Decisions

### Decision: Copy Aether's boundaries, not Aether's table count

Context: Aether has separate provider, endpoint, key, usage ledger, request candidate, wallet, settlement, and proxy node subsystems. `freebuff-reverse` currently needs a smaller gateway.

Decision: keep current SQLite tables and package layout until product needs require expansion, but enforce Aether's useful runtime boundaries now:

- route classification is explicit;
- account selection is generic;
- provider grammar is adapter-owned;
- per-request execution state is immutable after prepare;
- usage/token data is normalized before quota/metrics;
- stream conversion is not hidden inside buffered sync code.

### Decision: Usage event before persistent ledger

Context: Aether writes rich pending/streaming/terminal usage records and settlement snapshots. `freebuff-reverse` currently has request logs, in-memory metrics, and simple account quota.

Decision: the next expansion should introduce a small `usage.Event` and recorder fanout first. A persistent ledger is out of scope until retention, replay, billing, and dashboard requirements are explicit.

### Decision: Stream bridge is a named conversion, not transparent proxying

Context: Aether can bridge non-SSE sync JSON into stream frames and can rewrite provider-private stream formats.

Decision: if `freebuff-reverse` needs sync-to-stream or cross-format streaming, implement a named bridge or `StreamRewriter` in provider-owned code. Generic transport and API code must continue to treat it as stream execution with terminal usage/finalization, not as buffered sync execution.
