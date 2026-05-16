# Aether-style local streaming execution architecture

## Goal

Refactor any-reverse local request execution to separate buffered and true streaming paths following Aether-style boundaries, then use that foundation for FreeBuff streaming/tool-call support.

## User Value

Operators can expose providers that require live SSE streaming, per-request lifecycle cleanup, and protocol translation without turning `internal/api`, `internal/transport`, or `internal/orchestration` into provider-specific code. FreeBuff becomes the first concrete consumer of this architecture, but the result should support future streaming providers through the same generic boundary.

## Confirmed Facts

- Aether separates stream execution from sync execution across the frontdoor, execution path, candidate loop, transport, stream pump, and finalization/reporting layers.
- Aether's transport returns a live stream handle for stream requests instead of reading the body, then a stream pump owns header/data/error/eof forwarding and terminal telemetry.
- FreeBuff's reference implementation supports:
  - OpenAI Chat Completions SSE passthrough;
  - Anthropic `/v1/messages` conversion through OpenAI Chat Completions;
  - OpenAI `tool_calls` to Anthropic `tool_use` conversion;
  - Anthropic `tool_result` to OpenAI `tool` messages;
  - per-request FreeBuff `agent-runs START/FINISH`.
- Current `any-reverse` has a buffered-only flow:
  - `api.ProxyHandler.Handle` reads the full inbound body, calls `Runner.Execute`, and writes a complete response body.
  - `transport.Client.Do` calls `io.ReadAll` on the upstream response.
  - `channels.Transport` exposes only `Do(ctx, *OutboundRequest) (*OutboundResponse, error)`.
- Current FreeBuff adapter deliberately rejects `stream=true` because the transport cannot stream yet.
- Current FreeBuff account/session constraints are already represented through the session policy:
  - `MaxSessionsPerAccount() == 1`;
  - `MaxConcurrentPerSession() == 1`;
  - selection key includes the canonical model.
- Existing provider integration spec requires sync and stream paths to be separate and provider grammar to stay inside `internal/channels/<provider>/`.

## Requirements

- Add a true streaming execution path that is separate from the buffered `Runner.Execute` / `Transport.Do` path.
- Keep the HTTP handler generic:
  - it may detect whether the inbound request asks for streaming;
  - it must not branch on concrete provider IDs for FreeBuff/OpenAI/Anthropic behavior.
- Add a generic stream transport contract that returns status, headers, and a live body reader without buffering the full upstream response.
- Add a generic stream runner lifecycle:
  - resolve adapter;
  - acquire lease;
  - prepare outbound request;
  - execute through stream transport;
  - classify response using status, headers, and a bounded preview;
  - forward headers before body chunks;
  - pump chunks to the downstream client as they arrive;
  - run adapter finalization exactly once on success, upstream error, client cancellation, or transport failure;
  - release the lease exactly once.
- Add optional adapter-level stream rewriting so provider packages can translate stream frames without leaking protocol grammar into core.
- Add first-byte and body-pump timeout handling suitable for SSE providers.
- Preserve existing non-stream behavior and tests.
- Refactor FreeBuff so it can use the stream path for OpenAI Chat Completions streaming.
- Add FreeBuff Anthropic Messages/tool-call support only after the generic stream path exists, and keep all Anthropic/OpenAI conversion logic inside `internal/channels/freebuff`.
- Keep per-request run state out of shared `Session.State`.
- Do not copy Aether's scheduler, catalog, NDJSON frame system, or Rust type model wholesale; borrow the separation principles only.

## Acceptance Criteria

- [ ] Buffered non-stream requests still pass through `Runner.Execute` and `Transport.Do` with no API contract regression.
- [ ] A new stream execution path can forward upstream SSE chunks to the client without buffering the full response.
- [ ] The stream path releases the acquired lease exactly once for success, upstream read error, downstream cancellation, and prepare/transport errors.
- [ ] The stream path runs adapter `Finalize` exactly once for FreeBuff runs, including cancellation/error paths.
- [ ] Generic core packages do not contain provider-specific branches for `freebuff`, `openai`, `anthropic`, `tool_calls`, or `tool_use`.
- [ ] FreeBuff OpenAI `stream=true` requests reach CodeBuff with `stream=true`, FreeBuff metadata, and live SSE response forwarding.
- [ ] FreeBuff non-stream behavior remains supported.
- [ ] FreeBuff Anthropic `/v1/messages` stream request conversion supports tool-use/tool-result round trips before upstream.
- [ ] FreeBuff Anthropic streaming emits Anthropic SSE event names and tool-use deltas.
- [ ] FreeBuff non-stream Anthropic `/v1/messages` remains explicitly unsupported until a buffered response-rewrite contract exists.
- [ ] Tests cover generic stream transport/runner lifecycle and FreeBuff stream request construction.
- [ ] `go test ./...` passes.

## Out Of Scope

- Aether-style remote execution runtime, scheduler/candidate catalog, or provider database.
- Dashboard parity with the FreeBuff reference project.
- Live upstream FreeBuff calls in automated tests.
- Replacing existing account/session storage.
- Frontend work unless required to surface new stream/session status safely.

## References

- Aether local reference: `/home/zj669/repo/Aether/apps/aether-gateway/src/control/execute.rs`
- Aether local reference: `/home/zj669/repo/Aether/apps/aether-gateway/src/executor/stream_path.rs`
- Aether local reference: `/home/zj669/repo/Aether/apps/aether-gateway/src/execution_runtime/transport.rs`
- Aether local reference: `/home/zj669/repo/Aether/apps/aether-gateway/src/execution_runtime/stream_pump.rs`
- Aether local reference: `/home/zj669/repo/Aether/apps/aether-gateway/src/execution_runtime/stream/execution.rs`
- FreeBuff reference clone: `/tmp/freebuff-ref.TOs9MU/freebuff-reverse-proxy-dashboard/reverse-proxy-dashboard/reverse-proxy-dashboard.go`
- Current project specs: `.trellis/spec/backend/provider-integration-boundaries.md`, `.trellis/spec/backend/quality-guidelines.md`
