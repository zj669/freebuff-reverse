# Verify request-scoped transport reuse concurrency

## Goal

Verify request-scoped transport reuse remains safe when FreeBuff setup issues independent API calls concurrently.

## Requirements

- Preserve current request-scoped client reuse semantics: reuse only when `ReuseKey` is present, cache until scope close, close scoped clients on scope close.
- Add coverage that exercises concurrent `Do` calls through one request scope and one reuse key.
- Re-run uncached transport tests so the deadlock cannot be hidden by Go test cache.

## Acceptance Criteria

- [x] Existing request reuse cache test completes under `-count=1`.
- [x] Concurrent request-scoped reuse completes without deadlock.
- [x] `go test -count=1 ./internal/transport` passes.
- [x] `go test -count=1 ./...` passes.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
- Note: initial self-deadlock suspicion came from overlapping `sed` output; direct line-number inspection showed the lock implementation was already single-lock.
- Validation completed with `go test -count=1 ./internal/transport` and `go test -count=1 ./...`.
