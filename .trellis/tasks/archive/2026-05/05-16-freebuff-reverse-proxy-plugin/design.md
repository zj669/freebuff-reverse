# FreeBuff Reverse Proxy Plugin Design

## Architecture

Use `any-reverse`'s existing channel abstraction as the integration boundary. The FreeBuff implementation should live under `internal/channels/freebuff/` and implement:

- `channels.ChannelAdapter`
- `channels.SessionPolicy`
- optional package-local helpers for model mapping, FreeBuff API payloads, SSE translation, and error classification

The adapter should not create a separate HTTP server or separate SQLite database. Account credentials remain in `accounts.Record.Credential`. Runtime session state belongs in `session.Session.State`.

The Aether reference supports this direction: it keeps provider-specific URL/header/body/auth rules in transport/provider modules and keeps the core executor responsible for decision, plan execution, candidate retry, and finalization. `any-reverse` should borrow that layering, not Aether's full scheduler/catalog system.

Expected channel id:

```text
freebuff
```

Expected channel path for this implementation slice:

```text
/channels/freebuff/v1/chat/completions
```

`/channels/freebuff/v1/messages` and streaming/tool-use compatibility require a true streaming transport path and remain follow-up work.

## Current Flow Reuse

The existing request flow should remain the backbone:

```text
api.ProxyHandler.Handle
  -> orchestration.Runner.Execute
  -> session.Manager.Acquire
  -> accounts.Pool.ReserveSlot
  -> freebuff.SessionPolicy.CreateSession
  -> freebuff.Adapter.PrepareOutbound
  -> transport.Client.Do
  -> freebuff.Adapter.ClassifyResponse
  -> lease.Release
  -> logs.Repo.Append
```

FreeBuff can directly reuse:

- `accounts.Pool.ReserveSlot(channelID, maxPerAccount)` to enforce one session per account by setting `maxPerAccount = 1`.
- `session.Manager` to reuse healthy model-bound sessions.
- `channels.State` to store FreeBuff `instance_id`, canonical `model`, expiry, and per-request run metadata where needed.
- `transport.Client` for non-stream HTTP calls.
- `logs.Repo` for request log entries.

## Aether-Inspired Boundary

Aether's active chain is:

```text
client -> aether-gateway frontdoor -> execution_runtime/provider transport
```

The equivalent `any-reverse` FreeBuff chain should stay smaller:

```text
client -> api.ProxyHandler -> orchestration.Runner -> session.Manager/accounts.Pool -> freebuff.Adapter -> transport.Client
```

Concrete boundary choices:

- `api.ProxyHandler` should continue to be a generic route/body/header boundary. It should not know FreeBuff model/session/run details.
- `orchestration.Runner` should own common lifecycle sequencing: acquire, prepare, send, classify, finalize, release, log.
- `freebuff.Adapter` should own provider-specific behavior: model aliases, FreeBuff session API, `agent-runs`, CodeBuff metadata, request body edits, response classification, and optional stream rewriting.
- `transport.Client` should own raw HTTP mechanics, including future sync-vs-stream execution paths.

Avoid copying Aether's `ExecutionPlan` type wholesale. If FreeBuff requires a stronger internal boundary, introduce a small Go-native outbound plan only for fields already present in `channels.OutboundRequest` plus lifecycle metadata.

## Required Contract Change

FreeBuff needs a post-response lifecycle hook because `agent-runs FINISH` must happen after the upstream request completes. The current `ChannelAdapter` contract ends at `ClassifyResponse(status, headers, bodyPreview)`, which lacks:

- context;
- lease/session state;
- full response status for cancellation-safe cleanup;
- a place to call a second upstream request after `transport.Do`.

Implemented minimal extension:

```go
type Finalizer interface {
    Finalize(ctx context.Context, lease *Lease, outcome FinalizeOutcome) error
}

type FinalizeOutcome struct {
    Status int
    Class ResponseClass
    Err error
}
```

`Runner.Execute` detects adapters implementing `channels.Finalizer` and calls it exactly once after transport error handling or response classification. The finalizer runs with a timeout-bound context detached from client cancellation so FreeBuff can still attempt `FINISH`.

Alternative: add `Finalize(...)` directly to `ChannelAdapter`. This is clearer but touches every adapter once adapters exist. Because there are currently no concrete adapters, either approach is viable. The optional interface is lower-risk for future adapters.

Aether has a similar separation in spirit: execution transport returns the raw upstream result/stream, and `ai_serving/finalize/*` handles response finalization/stream rewriting outside raw request sending. For FreeBuff, the finalizer is also where `agent-runs FINISH` belongs.

## Session Model

FreeBuff upstream constraint:

```text
account -> max 1 active FreeBuff session
session -> exactly 1 canonical model
```

Adapter policy:

- `SelectionKey(in)` parses request JSON and returns `freebuff|<canonical_model>`.
- `MaxSessionsPerAccount()` returns `1`.
- `MaxConcurrentPerSession()` returns `1` initially.
- `SessionTTL()` should use the upstream expiry when available; otherwise a conservative fallback TTL is acceptable. If dynamic TTL is needed, store expiry in state and classify/refresh when expired.

`CreateSession` behavior:

1. Use the account credential as the FreeBuff/CodeBuff bearer token.
2. Check `GET /api/v1/freebuff/session`.
3. If active session exists for the requested canonical model, reuse it.
4. If active session exists for a different model, return a model-lock/no-capacity style error and do not delete/switch the upstream session in the MVP.
5. If no active session exists, call `POST /api/v1/freebuff/session` with `x-freebuff-model`.
6. Store:
   - `instance_id`
   - `model`
   - `expires_at_unix`

This is intentionally stricter than the reference code's non-DeepSeek switching behavior, because the user explicitly stated one session can only have one model.

## Request Model

For `/v1/chat/completions`:

1. Parse and preserve the original client body.
2. Map `model` to canonical FreeBuff model.
3. Create `agent-runs START`.
4. Add:

```json
{
  "codebuff_metadata": {
    "freebuff_instance_id": "<instance_id>",
    "run_id": "<run_id>",
    "client_id": "<generated>",
    "cost_mode": "free"
  },
  "provider": {
    "data_collection": "deny"
  }
}
```

5. Forward to CodeBuff `/api/v1/chat/completions`.
6. Finalize the run with `agent-runs FINISH`.

For `/v1/messages`, if included:

- Convert Anthropic request bodies into OpenAI-compatible chat completions.
- Convert OpenAI responses back into Anthropic Messages format.
- For streaming, translate OpenAI SSE events into Anthropic SSE events.
- Preserve tool-call ordering rules:
  - Anthropic `tool_use` -> OpenAI `tool_calls`;
  - Anthropic `tool_result` -> OpenAI `tool` messages;
- OpenAI streaming `tool_calls` deltas -> Anthropic `tool_use` content blocks.

The current slice does not include `/v1/messages`; the adapter deliberately rejects `stream: true` until the project has a true streaming path.

## Streaming Gap

Current `transport.Client.Do` buffers the full response. To support SSE, add a streaming path without breaking non-stream requests.

Recommended shape:

- Add an orchestration method for streaming requests, or add `Transport.Stream(ctx, req, onHeaders, writer)` with a narrowly scoped interface.
- Keep non-stream `Runner.Execute` unchanged except for finalizer support.
- Add tests that use `httptest.Server` with SSE chunks.

Do not emulate streaming by buffering the entire upstream stream; Claude Code expects live SSE events.

Aether's stream path reinforces this: it has distinct sync and stream execution, and its stream pump starts forwarding chunks after headers/first bytes while separately recording telemetry and terminal summaries. `any-reverse` does not need NDJSON frames, but it should keep streaming as a true streaming path.

## Candidate Retry And Account Selection

Aether's candidate loop is more sophisticated than `any-reverse` needs, but the concept is useful:

- build an ordered list/source of attempts;
- execute one candidate;
- on retryable failure, mark it failed/cooldown and try another;
- mark unused candidates when one succeeds;
- return a clear exhaustion response when all candidates fail.

For FreeBuff, this maps to existing `accounts.Pool` and `session.Manager`:

- `accounts.Pool.ReserveSlot` provides the next eligible account.
- `Runner.Execute` currently attempts only one lease. If FreeBuff model-lock/session-conflict errors must automatically try another account, implementation may need either:
  - a FreeBuff-specific retry inside `SessionPolicy.CreateSession`, or
  - a small generic retry loop in `session.Manager`/`Runner` for retryable session-create failures.
- Prefer the smallest generic extension that does not bake FreeBuff into core.

## Admin And UI

Backend first:

- `GET /api/admin/channels` should naturally show `freebuff`.
- `GET /api/admin/sessions` already exposes `selection_key`, `account_id`, `in_flight`, and `health`.
- Add model/instance visibility only if the session snapshot can include adapter state without leaking credentials.

Frontend changes should follow `webui/` conventions and rebuild `web/index.html`. Minimal UI is acceptable:

- channel appears in channels page;
- session list shows model-bound selection key clearly;
- account form can create `freebuff` accounts using the existing credential field.

## Error Classification

Map upstream conditions to existing classes:

- 2xx: `ClassOk`
- 401/403: `ClassAuthExpired`
- 429: `ClassRateLimited`
- `DEPLOYMENT_OUTSIDE_HOURS`: probably `ClassRetryable` without account-auth cooldown; exact treatment should be documented in implementation.
- model-locked / different active model: not an auth failure; prefer a retryable/no-capacity error so another eligible account can be tried.
- 5xx or transport error: `ClassRetryable`

## Migration And Compatibility

- No schema migration is required for MVP if FreeBuff session state stays in memory.
- Persisting upstream session state across restarts would require either `accounts.Metadata` updates or a new table. Defer until a restart-resume requirement is explicit.
- No new direct Go dependency is expected.
- If streaming support is added, ensure response headers still reuse the existing hop-by-hop header drop rules.
- Reuse Aether's idea of central header/auth policy: keep FreeBuff header construction in adapter helpers and keep generic hop-by-hop filtering in the API/transport boundary.

## Risks

- Adding a finalizer and streaming support changes core orchestration. Run GitNexus impact before editing `ChannelAdapter`, `Runner.Execute`, or `transport.Client`.
- FreeBuff upstream behavior may drift; tests must isolate adapter logic with fake transports and avoid live upstream dependency in CI.
- Claude Code compatibility has many edge cases around streaming, tool calls, and reasoning content. Copying the reference logic verbatim would be too large; extract only behavior required by acceptance tests.
