# Implementation Plan

## Pre-Implementation Gate

- Run GitNexus impact before editing shared symbols:
  - `ChannelAdapter`
  - `Transport`
  - `Runner.Execute`
  - `ProxyHandler.Handle`
  - `Client.Do`
- If any impact is HIGH or CRITICAL, report it before code edits.
- Read backend provider/quality specs before code edits.

## Checklist

1. Add stream contracts
   - Add `OutboundStreamResponse`.
   - Add `StreamTransport`.
   - Add optional adapter stream interfaces only as needed.
   - Keep existing buffered contracts compatible.

2. Add stream transport implementation
   - Implement `Client.DoStream`.
   - Do not call `io.ReadAll` on stream bodies.
   - Preserve `req.Timeout`.
   - Return a body `io.ReadCloser` that the runner owns and closes.

3. Add generic stream runner
   - Add `Runner.ExecuteStream`.
   - Reuse registry/session/account pool acquisition.
   - Release leases exactly once.
   - Run `Finalizer` exactly once.
   - Log stream outcomes.
   - Add tests for success, transport error, pump error, and downstream write error.

4. Add API stream dispatch
   - Detect streaming requests generically from JSON field `stream: true`.
   - Call `ExecuteStream` only for stream requests.
   - Keep non-stream path unchanged.
   - Preserve hop-by-hop header filtering.

5. Refactor FreeBuff stream behavior
   - Allow `stream=true` selection key.
   - Add `PrepareStreamOutbound` for `/v1/chat/completions`.
   - Preserve `stream=true` in CodeBuff body.
   - Set SSE headers expected by FreeBuff/CodeBuff.
   - Reuse existing START/FINISH lifecycle.
   - Add tests proving metadata injection and finalization on stream completion/error.

6. Add FreeBuff Anthropic/tool-call support if the generic stream slice is stable
   - Add request conversion helpers.
   - Add response conversion helpers.
   - Add stream rewriter helpers.
   - Add table tests from reference behavior:
     - assistant `tool_use` -> OpenAI `tool_calls`;
     - user `tool_result` -> OpenAI `tool`;
     - orphan tool results degrade to user text;
     - OpenAI stream tool call deltas -> Anthropic `tool_use` SSE.

7. Update specs
   - Update provider integration spec with final stream contracts and lifecycle rules.
   - Update indexes if new spec sections/files are added.

8. Validation
   - `gofmt` changed Go files.
   - `go test ./...`
   - `git diff --check`
   - `python3 ./.trellis/scripts/task.py validate`
   - `gitnexus_detect_changes(scope=all)` before commit.

## Validation Commands

```bash
go test ./...
```

```bash
git diff --check
```

```bash
python3 ./.trellis/scripts/task.py validate
```

## Risky Files

- `internal/channels/contract.go`
- `internal/channels/types.go`
- `internal/orchestration/runner.go`
- `internal/transport/client.go`
- `internal/api/proxy_handler.go`
- `internal/channels/freebuff/*`

## Rollback Points

- Keep new stream code additive where possible.
- Do not remove `Runner.Execute` or `Transport.Do`.
- If FreeBuff Anthropic/tool-call support grows too large, land generic stream + FreeBuff OpenAI stream first and keep `/v1/messages` as the next subtask.
