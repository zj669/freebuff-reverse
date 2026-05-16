# Aether-Style Local Streaming Execution Design

## Architecture

The refactor should keep `any-reverse` small while adopting Aether's most important stream boundary:

```text
sync path:
client -> api.ProxyHandler -> orchestration.Runner.Execute -> transport.Client.Do -> upstream

stream path:
client -> api.ProxyHandler -> orchestration.Runner.ExecuteStream -> transport.Client.DoStream -> stream pump -> upstream
```

The stream path is separate because the buffered path must read the full upstream response for classification/logging, while SSE clients require headers and chunks to be forwarded as soon as they arrive.

## Boundary Rules

- `internal/api` owns HTTP request parsing and response writing only.
- `internal/orchestration` owns lease lifecycle, stream execution order, finalizer invocation, and request logs.
- `internal/transport` owns raw HTTP mechanics and returns either buffered responses or live stream responses.
- `internal/channels/<provider>` owns provider grammar: URL, headers, body rewriting, stream rewriting, tool-call conversion, and provider-specific classification.
- `internal/session` and `internal/accounts` remain the account/session capacity owners.

## Core Contracts

Keep existing buffered contracts:

```go
type Transport interface {
    Do(ctx context.Context, req *OutboundRequest) (*OutboundResponse, error)
}
```

Add stream-specific contracts in `internal/channels`:

```go
type StreamTransport interface {
    DoStream(ctx context.Context, req *OutboundRequest) (*OutboundStreamResponse, error)
}

type OutboundStreamResponse struct {
    Status      int
    Headers     http.Header
    Body        io.ReadCloser
    BodyPreview []byte
}
```

`DoStream` must not consume the full body. It may read a bounded preview only through a wrapper that replays preview bytes back to the pump.

`Transport.Do` and `StreamTransport.DoStream` intentionally use different timeout semantics:

- buffered `Do` keeps the configured `http.Client.Timeout` and any request-level timeout;
- streaming `DoStream` disables the global client timeout for the returned live body and relies on request/context timeout ownership so long-lived SSE reads are not cut off by the default client timeout.
- the default transport still keeps `ResponseHeaderTimeout` so a provider that never sends response headers does not hold a lease indefinitely.

Add optional adapter stream capability:

```go
type StreamAdapter interface {
    PrepareStreamOutbound(ctx context.Context, lease *Lease, in *InboundRequest) (*OutboundRequest, error)
    ClassifyStreamResponse(status int, headers http.Header, bodyPreview []byte) ResponseClass
}
```

If an adapter does not implement `StreamAdapter`, the stream runner may fall back to `PrepareOutbound` and `ClassifyResponse` only when the request is safe to pass through as a same-format stream. FreeBuff should implement the explicit stream interface so stream request construction can set `stream=true`.

Add optional stream rewriting:

```go
type StreamRewriter interface {
    RewriteStream(ctx context.Context, lease *Lease, in *InboundRequest, upstream io.Reader, downstream io.Writer) error
}
```

For simple OpenAI SSE passthrough, FreeBuff does not need a rewriter. For Anthropic `/v1/messages`, the adapter should use a rewriter that reads OpenAI SSE lines and writes Anthropic SSE events.

The runner invokes adapter stream rewriters only for responses classified as OK. Non-OK responses are copied as raw upstream error bodies, because the body may be JSON or text rather than SSE frames.

The exact names may change during implementation, but the dependency direction must not.

## Stream Runner Flow

```text
ExecuteStream(ctx, in, sink)
  -> resolve adapter
  -> acquire lease
  -> prepare stream outbound
  -> streamTransport.DoStream
  -> classify stream response with status/header/preview
  -> write client headers/status
  -> pump upstream body to sink or provider rewriter
  -> finalize outcome
  -> release lease
  -> log request
```

`sink` should be a small generic interface rather than `http.ResponseWriter` if practical:

```go
type StreamSink interface {
    Header() http.Header
    WriteHeader(status int)
    Write([]byte) (int, error)
    Flush()
}
```

This keeps HTTP details in `internal/api` while allowing orchestration tests to use a fake sink.

## Header And Preview Handling

The stream response must forward headers before body data. Hop-by-hop headers continue to be dropped at the API boundary. The preview must be bounded and must not delay the first useful chunk longer than necessary.

Preferred shape:

1. `DoStream` returns headers and a replaying body reader.
2. The replaying reader contains at most `defaultBodyPreviewBytes` bytes already read for classification.
3. The pump reads from that replaying reader and sends preview bytes first.

If status is non-2xx, the stream runner may buffer the error body up to the existing preview/body limit and return a JSON error or SSE error depending on content type and adapter behavior.

## Finalization

FreeBuff needs `agent-runs FINISH` after body completion. The existing optional `Finalizer` remains the correct boundary. For streaming:

- success means upstream response status/class was OK and the body pump completed without read/write error;
- downstream cancellation means finalizer should run with failed status but session should generally release healthy;
- upstream read error means finalizer should run with failed status and class retryable;
- finalizer context should be detached from client cancellation and timeout-bound.

The finalizer must be called exactly once.

## FreeBuff Integration Plan

FreeBuff stream support should build on existing non-stream code:

- `SelectionKey` must allow `stream=true` requests instead of mapping them to `keyStreamDisabled`.
- `PrepareStreamOutbound` should:
  - parse `/v1/chat/completions`;
  - canonicalize model;
  - create `agent-runs START`;
  - inject CodeBuff metadata;
  - preserve `stream=true`;
  - set `Accept: text/event-stream` and `Accept-Encoding: identity`.
- `Finalize` remains the single place that sends `agent-runs FINISH`.

For Anthropic/tool calls:

- Add `/v1/messages` handling inside FreeBuff adapter.
- Convert Anthropic request bodies to OpenAI Chat Completions.
- Normalize OpenAI tool message ordering before upstream.
- For streaming, add a FreeBuff stream rewriter that:
  - emits `message_start`;
  - lazily opens text `content_block_start`;
  - converts OpenAI `delta.tool_calls[].function.arguments` to Anthropic `input_json_delta.partial_json`;
  - closes all open blocks before `message_delta` and `message_stop`.

Non-stream Anthropic `/v1/messages` response conversion is deliberately deferred. It would require a new buffered response-rewrite contract in `internal/channels`; adding that contract during the stream refactor would broaden the core API beyond the current Aether-style stream boundary.

## Compatibility Notes

- Existing `/channels/{id}/...` route remains the public entry.
- Existing non-stream tests should not need provider-specific changes.
- No DB migration is expected.
- No third-party dependency is expected; stdlib `io`, `bufio`, `net/http`, and `httptest` should be enough.

## Risks

- `Runner.Execute` and a new stream runner share lease/finalization logic; duplicated cleanup branches can introduce leaks. Prefer small helper functions for finalization/logging where reuse is real.
- Previewing stream bodies can accidentally buffer too much or consume bytes. Tests must assert the first bytes still reach the sink.
- Client cancellation behavior is subtle because `http.ResponseWriter.Write` returns errors only after the connection breaks. Tests should use a failing fake sink for deterministic coverage.
- FreeBuff currently stores one `runID` in adapter runtime per account/key. This is safe only because FreeBuff session concurrency is 1. If stream support ever allows higher concurrency, run state must become per request.
