# Implementation Plan

## Pre-Implementation Gate

- Do not run `task.py start` until the user confirms the protocol scope in `prd.md`.
- Before editing any symbols, run GitNexus impact for:
  - `ChannelAdapter`
  - `Runner.Execute`
  - `Client.Do` if streaming transport is added
  - `Manager.Acquire` only if session selection behavior changes globally
- If impact is HIGH or CRITICAL, report it before editing.

## Checklist

1. Confirm scope
   - Initial slice: OpenAI non-stream Chat Completions through channel-scoped `/channels/freebuff/v1/chat/completions`.
   - Deferred: Anthropic Messages, SSE streaming, and tool-use conversion until a true stream path exists.
   - Direct `/v1/*` aliases are not included; the existing channel-scoped route remains the public entry point.

2. Preserve core/adapter boundary
   - Keep `ProxyHandler` generic.
   - Keep provider-specific URL/header/body/auth/model/session logic inside `internal/channels/freebuff`.
   - If a plan-like boundary is needed, add a small Go-native structure instead of copying Aether's full `ExecutionPlan`.

3. Add adapter package
   - Create `internal/channels/freebuff/`.
   - Add model mapping helpers.
   - Add response classification helpers.
   - Add request body parsing helpers with bounded body assumptions inherited from `ProxyHandler`.

4. Add FreeBuff session policy
   - Implement `SelectionKey` using canonical model.
   - Implement `MaxSessionsPerAccount() == 1`.
   - Implement `MaxConcurrentPerSession() == 1` initially.
   - Implement `CreateSession` using fakeable transport calls.

5. Add run lifecycle support
   - Add a minimal finalizer interface in `internal/channels/contract.go`, or add a direct method if preferred after impact review.
   - Update `Runner.Execute` so finalization happens exactly once across success and error paths.
   - Ensure finalizer errors do not leak credentials and do not mask successful upstream responses.

6. Implement OpenAI chat completions path
   - Build outbound request to CodeBuff `/api/v1/chat/completions`.
   - Inject `codebuff_metadata` and `provider.data_collection=deny`.
   - Preserve client model name in downstream response where compatible.
   - Add tests for model aliasing and metadata injection.

7. Optional full Claude Code compatibility path
   - Add Anthropic request/response translation.
   - Add SSE passthrough/translation support.
   - Add tests for:
     - text streaming;
     - tool call streaming;
     - tool result normalization;
     - upstream error streaming.
   - Keep sync and stream paths separate, following Aether's pattern.
   - Add a first-byte/total timeout guard for stream attempts if the transport path can otherwise hang.

8. Add retry/exhaustion behavior if required
   - Start with existing single-lease behavior.
   - If model-lock/session-conflict needs automatic alternate-account fallback, add a narrow retry path and tests.
   - Do not hard-code FreeBuff retry rules in `ProxyHandler`.

9. Register adapter
   - Follow project spec for adapter registration.
   - Avoid coupling business logic into `cmd/gateway/main.go`.
   - If a blank import/build tag is needed, document the exact build behavior.

10. Admin/UI touch-up
   - Confirm `GET /api/admin/channels` exposes `freebuff`.
   - Confirm accounts page can create a `freebuff` account without schema changes.
   - Add session model/instance visibility only if needed for operations and safe to expose.

11. Tests and validation
   - Add backend tests with fake transport/httptest.
   - Run `go test ./...`.
   - If frontend changes happen, run `npm run lint` and `npm run build` in `webui/`.
   - Run `gitnexus_detect_changes(scope=all)` before any commit.

## Validation Commands

```bash
go test ./...
```

```bash
cd webui && npm run lint && npm run build
```

## Risky Files

- `internal/channels/contract.go`: shared adapter contract.
- `internal/orchestration/runner.go`: lease lifecycle; every branch must release exactly once.
- `internal/transport/client.go`: response streaming vs buffered response behavior.
- `internal/api/proxy_handler.go`: body reading and response writing; streaming support may require a separate path.
- `cmd/gateway/main.go`: adapter registration/wiring.
- `webui/src/**`: only if admin UI is expanded.

## Rollback Points

- Keep finalizer support behind an optional interface so existing non-FreeBuff adapters remain compatible.
- Keep streaming support separate from `Client.Do` until tests prove it does not regress buffered proxy behavior.
- If Anthropic streaming grows too large, land OpenAI non-stream support first only if the user explicitly approves that narrower scope.
- Keep Aether-inspired planning ideas as boundaries, not as a large cross-language port.
