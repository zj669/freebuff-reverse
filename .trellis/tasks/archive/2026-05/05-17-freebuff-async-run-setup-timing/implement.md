# FreeBuff Async Run Setup Timing Implementation

## Pre-Implementation Checks

- [x] Read backend specs listed in `.trellis/spec/backend/index.md` for provider boundaries, quality, logging, and deployment.
- [x] Re-read current `internal/channels/freebuff/adapter.go`, `http.go`, `async.go`, and tests.
- [x] Because GitNexus MCP is unavailable in this session, use fallback impact search for touched symbols and document scope before edits.

## Implementation Checklist

- [x] Add provider-owned run setup mode parsing and constants.
- [x] Add environment/config wiring only if needed for runtime selection.
- [x] Extend FreeBuff async side effects or add a bounded run-tree queue with `Run(ctx)` lifecycle.
- [x] Refactor `prepareFreeBuffRun` into mode-aware helpers:
  - [x] synchronous parent run creation;
  - [x] current `sync_parallel` child setup path;
  - [x] `parent_sync_async_tree` enqueue path.
- [x] Add fine-grained timing around:
  - [x] parent run creation;
  - [x] child run creation;
  - [x] child step;
  - [x] child finish;
  - [x] parent step;
  - [x] parallel wait;
  - [x] async enqueue/drop.
- [x] Add sanitized background error logs for async run tree failures and queue drops.
- [x] Update FreeBuff adapter tests:
  - [x] sync mode still returns errors from setup branch failures;
  - [x] async mode returns after parent run creation/enqueue without waiting for child run setup;
  - [x] async mode eventually executes child run tree;
  - [x] stream path uses the same behavior;
  - [x] phase timings include expected keys.
- [x] Run `gofmt`.

## Validation Commands

```bash
go test -count=1 ./internal/channels/freebuff
go test -count=1 ./internal/transport
go test -count=1 ./internal/orchestration
go test -count=1 ./...
```

Executed successfully:

```bash
go test -race -count=1 ./internal/channels/freebuff
go test -count=1 ./internal/channels/freebuff
go test -count=1 ./internal/phasetiming ./internal/transport ./internal/orchestration
go test -count=1 ./...
```

If env/deployment wiring changes:

```bash
docker compose up -d --build freebuff-reverse
docker compose ps freebuff-reverse
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:30080/
docker compose exec -T freebuff-reverse sh -lc 'printf "FREEBUFF_RUN_SETUP_MODE=%s\n" "$FREEBUFF_RUN_SETUP_MODE"'
```

Executed successfully with local `.env` using `FREEBUFF_RUN_SETUP_MODE=parent_sync_async_tree`; container was healthy and `curl` returned `200`.

## Risk Points

- `parent_sync_async_tree` can make FreeBuff run tree metadata incomplete if background calls fail.
- Queue overflow must not silently disappear; it needs timing/log visibility.
- Async work must not use the client request context after prepare returns, or it will be canceled too early.
- Async work must not leak credentials in logs.
- Do not mutate shared session state from background goroutines without adapter mutex protection.

## Rollback Points

- Operational rollback: set `FREEBUFF_RUN_SETUP_MODE=sync_parallel`.
- Code rollback: revert provider-owned run setup/async/timing changes and tests from this task.
