# Research Notes

## Reference Repository

Remote:

```text
https://github.com/spacesky-cell/freebuff-reverse-proxy-dashboard.git
```

Local analysis clone:

```text
/tmp/freebuff-ref.TOs9MU/freebuff-reverse-proxy-dashboard
```

Important files:

- `README.md`
- `reverse-proxy-dashboard/reverse-proxy-dashboard.go`
- `reverse-proxy-dashboard/freebuff-setup.py`
- `docker-compose.yml`

## Transferable Behavior

The reference project provides these useful behaviors:

- model aliases and canonical FreeBuff model mapping;
- local proxy API key vs upstream auth token separation;
- FreeBuff auth login via `/api/auth/cli/code` and `/api/auth/cli/status`;
- FreeBuff session check/join/delete;
- one upstream token pool with health/cooldown states;
- per-request `agent-runs START` and `FINISH`;
- OpenAI Chat Completions proxying;
- Anthropic Messages compatibility for Claude Code;
- OpenAI SSE to Anthropic SSE translation;
- tool-use/tool-result conversion and tool message normalization;
- reasoning-content preservation around tool calls.

## Current Project Fit

Current `any-reverse` already has these matching mechanisms:

- `internal/channels/contract.go`: adapter contract.
- `internal/session/manager.go`: reusable sessions keyed by `SessionPolicy.SelectionKey`.
- `internal/accounts/pool.go`: account slot reservation, cooldown, failure tracking.
- `internal/orchestration/runner.go`: one place for request lifecycle.
- `internal/api/proxy_handler.go`: generic channel path `/channels/{id}/...`.
- `internal/logs/repo.go`: request logging.

## Aether Reference

Local repository:

```text
/home/zj669/repo/Aether
```

Relevant inspected files:

- `README.md`: documents the active local chain as `client -> rust frontdoor (aether-gateway) -> execution_runtime/provider transport`.
- `apps/aether-gateway/src/control/route/ai.rs`: classifies public AI routes such as `/v1/chat/completions`, `/v1/messages`, `/v1/responses`, Gemini routes, image/video/files, and marks which routes are execution-runtime candidates.
- `apps/aether-gateway/src/control/route/mod.rs`: wraps classification and auth into `GatewayControlDecision`.
- `apps/aether-gateway/src/executor/sync_path.rs` and `apps/aether-gateway/src/executor/stream_path.rs`: split sync and stream execution paths, then run ordered execution steps.
- `apps/aether-gateway/src/executor/orchestration.rs`: builds attempt sources and dispatches candidate execution.
- `apps/aether-gateway/src/executor/candidate_loop.rs`: runs a candidate loop, executes one attempt at a time, marks unused candidates, and has a watchdog for stream candidates.
- `apps/aether-gateway/src/execution_runtime/transport.rs`: converts an `ExecutionPlan` into direct upstream HTTP or tunnel-relay execution. Sync reads the response body; stream returns a live upstream stream handle.
- `apps/aether-gateway/src/execution_runtime/stream_pump.rs`: pumps upstream stream chunks, emits headers/data/telemetry/error frames, optionally buffers non-SSE upstream bodies and bridges sync JSON into SSE.
- `crates/aether-provider-transport/src/snapshot.rs`: reads a provider transport snapshot containing provider + endpoint + key, including decrypted key material.
- `crates/aether-provider-transport/src/request_url/mod.rs`: builds upstream URLs from provider API format, custom paths, model, query, and provider-specific hooks.
- `crates/aether-provider-transport/src/auth.rs`: centralizes passthrough headers and upstream auth header injection.
- `crates/aether-provider-transport/src/headers.rs`: centralizes hop-by-hop and provider-specific header stripping.
- `crates/aether-provider-transport/src/same_format_provider/mod.rs`: classifies provider behavior and builds same-format provider request body, URL, and headers.
- `apps/aether-gateway/src/ai_serving/finalize/internal/stream_rewrite.rs`: separates stream rewriting/finalization from execution.

### Aether Patterns Worth Borrowing

- **Decision before execution**: route classification and auth produce a small decision object before any provider-specific transport work happens.
- **Plan boundary**: provider-specific URL, headers, request body, auth, stream flag, timeout, proxy, and reporting context are materialized into an execution plan before transport sends anything.
- **Provider transport snapshot**: provider, endpoint, and key are resolved together before execution. The executor does not query storage mid-flight for provider details.
- **Sync/stream separation**: sync and stream paths share planning/candidate selection concepts, but execution is separate enough that streaming is not emulated by buffering.
- **Candidate loop**: execution tries candidates in order, records attempted/unused/exhausted state, and can continue to the next candidate for retryable failures.
- **Central header/auth policy**: hop-by-hop stripping, provider-specific header preservation, auth header injection, and content-type defaults are centralized in transport helpers.
- **Finalization/rewriting modules**: response finalization and stream rewriting are separate from raw transport.
- **Watchdog for streaming**: stream candidates have a first-byte/total timeout guard, and timeout marks the candidate failed instead of hanging the request forever.

### What Not To Copy Into `any-reverse`

- Aether's full scheduler, provider catalog, model catalog, quota/billing, Redis/Postgres runtime state, and tunnel infrastructure are too large for this task.
- The useful pattern is the layering: current `any-reverse` should keep its simpler `accounts.Pool` + `session.Manager` flow and add only the minimal adapter/finalizer/streaming seams required by FreeBuff.

## Gaps

- No concrete channel adapter exists yet.
- No post-response adapter hook exists for FreeBuff `agent-runs FINISH`.
- No streaming transport/proxy path exists.
- No built-in OpenAI/Anthropic protocol translation helpers exist.
- No persistent FreeBuff session cache exists outside generic session state.

## Recommended Implementation Strategy

Start from current abstractions, not from the reference server:

1. Implement FreeBuff as `internal/channels/freebuff`.
2. Use the existing account table for upstream auth tokens.
3. Use the existing session manager and account pool for one-account/one-session enforcement.
4. Extend orchestration narrowly for per-request finalization.
5. Add streaming support only if the MVP includes Claude Code compatibility.
6. Port protocol conversion behavior as focused helpers with tests rather than copying the single large reference file.
7. Borrow Aether's separation between route/plan/transport/finalize, but keep the Go implementation small and aligned with current `ChannelAdapter` contracts.
