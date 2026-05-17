# FreeBuff Async Run Setup Timing Design

## Scope

This task changes only FreeBuff provider-owned control-plane behavior and telemetry:

- `internal/channels/freebuff/adapter.go`
- `internal/channels/freebuff/http.go`
- `internal/channels/freebuff/async.go` or a provider-owned helper file if a dedicated async queue is cleaner
- FreeBuff and transport/orchestration-adjacent tests only where needed
- `cmd/gateway` / Compose env wiring only if the selected mode must be configurable through environment variables

No DB schema changes are required because `request_logs.phase_timings_json` already stores arbitrary timing keys.

## Architecture

Introduce a FreeBuff run setup mode:

```text
sync_parallel
  createRun(parent)                         synchronous
  createChildRun(parent)                    synchronous
  parallel:
    recordRunStep(child step 1) -> finishChildRun(child)
    recordParentStep1(parent, child)
  return parentRunID + childRunID only after both branches finish

parent_sync_async_tree
  createRun(parent)                         synchronous
  enqueue:
    createChildRun(parent)
    parallel:
      recordRunStep(child step 1) -> finishChildRun(child)
      recordParentStep1(parent, child)
  return parentRunID immediately after enqueue
```

The main chat request continues to use the parent run ID in `codebuff_metadata.run_id`.

## Configuration

Use a provider-owned mode string rather than a boolean so future modes can be added without another config rename:

```text
FREEBUFF_RUN_SETUP_MODE=sync_parallel
FREEBUFF_RUN_SETUP_MODE=parent_sync_async_tree
```

Recommended default is `sync_parallel` for backward compatibility. Local deployment can opt into `parent_sync_async_tree` after tests.

## Data Flow

`PrepareOutbound` and `PrepareStreamOutbound` both call one shared helper:

```text
prepareFreeBuffRun(ctx, runtime, model)
  -> reads configured mode
  -> records mode/timing metadata
  -> returns parentRunID and optional childRunID
```

For `parent_sync_async_tree`, the helper returns:

```go
freebuffRunSetup{
    parentRunID: "...",
    childRunID:  "",
}
```

The caller still stores `parentRunID` in runtime state and request metadata. `childRunID` is only stored when known synchronously.

## Async Work Boundary

The background run tree must be bounded:

- Reuse the existing FreeBuff async side-effects runner if it fits cleanly, or add a small queue alongside ADS/finalize with the same `Run(ctx)` pattern.
- Do not start unbounded goroutines from the request path.
- Queue overflow must be recorded as `freebuff_run_tree_async_dropped=true` in phase timings and a sanitized process log line.
- Background HTTP calls should run on a detached context with a bounded timeout, not the client request context.
- Background logs must include account/session/run IDs only if sanitized and already non-secret; never include credentials or request bodies.

## Timing Fields

Record synchronous timing fields into `phase_timings_json`:

```text
freebuff_run_setup_mode
freebuff_run_setup_ms
freebuff_create_parent_run_ms
freebuff_create_child_run_ms
freebuff_child_step_ms
freebuff_child_finish_ms
freebuff_parent_step_ms
freebuff_setup_parallel_wait_ms
freebuff_run_tree_async_enqueue_ms
freebuff_run_tree_async_enqueued
freebuff_run_tree_async_dropped
```

In async mode, only parent-run creation and enqueue timing are part of request-path `phase_timings_json`. Detailed background call durations can go to sanitized process logs unless a later task adds a provider-owned persistent background telemetry table.

## Error Semantics

`sync_parallel`:

- Any setup call failure returns an error from prepare.
- Main chat request is not sent.
- This preserves current behavior.

`parent_sync_async_tree`:

- Parent run creation failure still returns an error from prepare.
- Queue failure/drop does not fail the main chat request unless the queue cannot be inspected at all due to programming error.
- Child run tree failures are logged in the background and do not alter the already-sent request.

## Compatibility

- Keep `freebuff_run_setup_ms` so current dashboard/log analysis continues working.
- `sync_parallel` remains the backward-compatible mode.
- `parent_sync_async_tree` intentionally changes FreeBuff control-plane arrival order. This is acceptable only behind the feature flag.

## Rollback

Rollback is operationally simple:

```text
FREEBUFF_RUN_SETUP_MODE=sync_parallel
docker compose up -d --force-recreate freebuff-reverse
```

If the code needs to be reverted, only FreeBuff provider-owned files and tests should be involved.
