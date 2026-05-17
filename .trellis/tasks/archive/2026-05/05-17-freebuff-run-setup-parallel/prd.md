# Parallelize FreeBuff run setup calls

## Goal

Parallelize independent FreeBuff agent-runs setup calls in PrepareOutbound and PrepareStreamOutbound to reduce first-response latency.

## Confirmed Facts

- `freebuff_run_setup_ms` is dominated by synchronous FreeBuff `agent-runs` setup before the main chat request is sent.
- `PrepareOutbound` and `PrepareStreamOutbound` both run the same sequence: parent run creation, child run creation, child step record, child finish, parent step 1 record.
- Parent run creation must stay synchronous because the returned `run_id` is required in `codebuff_metadata`.
- Child step recording plus child finish depends on the child run ID, and parent step 1 depends on the child run ID, but parent step 1 does not need to wait for child step record or child finish to complete.
- ADS and finalization are already asynchronous/bounded and are not the current first-response bottleneck.
- Request-scoped FreeBuff transport reuse has been enabled locally through `.env` and the Docker container has been recreated.

## Requirements

- Keep `createRun(parent)` synchronous.
- Keep `createChildRun(parentRunID)` synchronous because both parallel branches need `childRunID`.
- After `childRunID` exists, execute these independent branches concurrently:
  - child branch: `recordRunStep(child step 1)` then `finishChildRun(child)`;
  - parent branch: `recordParentStep1(parent, childRunID)`.
- Apply the same behavior to both buffered and streaming prepare paths.
- Preserve current error semantics: if any setup branch fails, prepare fails and the main chat request is not sent.
- Avoid duplicating the concurrency logic between buffered and streaming paths.
- Keep provider-specific behavior inside `internal/channels/freebuff`.

## Acceptance Criteria

- [x] `PrepareOutbound` creates the same outbound body metadata as before.
- [x] `PrepareStreamOutbound` creates the same outbound body metadata and stream headers as before.
- [x] Parent step 1 can run concurrently with child step record/finish after child run creation.
- [x] Existing FreeBuff adapter tests pass.
- [x] Full `go test ./...` passes.

## Notes

- `recordParentStep1` no longer waits for child step/finish completion, which changes control-plane arrival order but keeps all setup operations completed before the main chat request is sent.
