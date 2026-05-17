# FreeBuff async control-plane run setup with detailed timings

## Goal

Move nonessential FreeBuff agent-runs control-plane setup behind the main chat request with a feature flag, and add fine-grained phase timing fields to isolate setup long tails.

## User Value

Reduce perceived latency for FreeBuff streaming requests after first-byte optimization, while preserving enough telemetry to identify which upstream control-plane call causes long-tail setup spikes.

## Confirmed Facts

- Current FreeBuff `PrepareOutbound` and `PrepareStreamOutbound` must synchronously call `createRun(parent)` because `codebuff_metadata.run_id` is required before sending the main chat request.
- The previous task already parallelized `recordRunStep(child) -> finishChildRun(child)` with `recordParentStep1(parent)`, reducing the normal `freebuff_run_setup_ms` path from roughly 15s to roughly 4.6-4.8s in recent logs.
- Recent logs still show setup long tails, including a request with `freebuff_run_setup_ms=23818ms`, so the synchronous control plane can still dominate first response.
- Existing request logs store phase timing details in `request_logs.phase_timings_json`; adding new timing keys does not require a schema migration.
- FreeBuff ADS and finalization are already queued asynchronously and bounded.
- Provider-specific control-plane grammar must remain inside `internal/channels/freebuff`; `internal/orchestration` and `internal/transport` must stay provider-agnostic.
- Request-scoped transport reuse is locally enabled through `.env` and the `freebuff-reverse` container has already been rebuilt once with the previous optimization.

## Requirements

- Keep `createRun(parent)` synchronous in all modes.
- Add a configurable FreeBuff run setup mode:
  - `sync_parallel`: current behavior; parent run sync, child run sync, then child branch and parent step branch run concurrently and must finish before the main chat request is sent.
  - `parent_sync_async_tree`: only parent run is synchronous; the child run tree and parent step are queued as background best-effort work after the parent `run_id` is available.
- Apply the mode consistently to both `PrepareOutbound` and `PrepareStreamOutbound`.
- In `parent_sync_async_tree`, failure of the background child tree must not block or fail the main chat request.
- Preserve current error semantics in `sync_parallel`.
- Keep the feature provider-owned; do not add FreeBuff-specific branches in orchestration, transport, API handlers, or DB repos.
- Use bounded async execution rather than unbounded goroutines.
- Do not log credentials, authorization headers, raw prompts, raw request bodies, or raw upstream control-plane payloads.
- Add fine-grained phase timing keys for synchronous setup:
  - `freebuff_create_parent_run_ms`
  - `freebuff_create_child_run_ms`
  - `freebuff_child_step_ms`
  - `freebuff_child_finish_ms`
  - `freebuff_parent_step_ms`
  - `freebuff_setup_parallel_wait_ms`
- Add mode/queue timing and status keys:
  - `freebuff_run_setup_mode`
  - `freebuff_run_tree_async_enqueued`
  - `freebuff_run_tree_async_enqueue_ms`
  - `freebuff_run_tree_async_dropped`
- Continue recording `freebuff_run_setup_ms` for backward-compatible dashboards and comparisons.
- Background work should emit sanitized process logs on failure because request-log phase timings are only written for request-path timings.

## Acceptance Criteria

- [x] `sync_parallel` mode preserves current metadata/body/header behavior for buffered and streaming FreeBuff requests.
- [x] `parent_sync_async_tree` mode returns an outbound request after successful parent run creation without waiting for child run creation, child step, child finish, or parent step.
- [x] `parent_sync_async_tree` mode still queues the child run tree with enough data to execute `createChildRun`, `recordRunStep`, `finishChildRun`, and `recordParentStep1`.
- [x] Async run tree failures are sanitized and visible in process logs, but do not fail the main request.
- [x] Fine-grained timing fields are present in `phase_timings_json` for synchronous calls and mode/enqueue fields are present for both modes where applicable.
- [x] Existing FreeBuff adapter tests continue passing.
- [x] New tests prove async mode does not wait for child run setup before returning from `PrepareOutbound` and `PrepareStreamOutbound`.
- [x] New tests prove sync mode still waits for setup branch failures and returns an error.
- [x] `go test -count=1 ./internal/channels/freebuff` passes.
- [x] `go test -count=1 ./...` passes.

## Out Of Scope

- Reducing prompt/context size, dropping historical reasoning, or changing model routing.
- Changing the generic orchestration lifecycle.
- Adding DB columns or new admin APIs.
- Making background run tree completion part of the request log after the request has already been recorded.

## Resolution

- `sync_parallel` remains the code and Compose default for backward compatibility.
- Local `.env` now enables `FREEBUFF_RUN_SETUP_MODE=parent_sync_async_tree`, and the rebuilt local container confirms the setting is active.

## Notes

- Existing uncommitted changes include the traffic monitor refresh, FreeBuff sync-parallel setup optimization, request reuse concurrency test, and archived Trellis tasks. This task must work with those changes rather than reverting them.
