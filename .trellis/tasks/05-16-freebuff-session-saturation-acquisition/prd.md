# FreeBuff session saturation acquisition

## Goal

Fix session acquisition so a full preferred session does not unnecessarily serialize requests when another eligible account/session can serve the same model.

This is phase 3 of `05-16-freebuff-call-latency-phase-timing` and directly targets the current session 满载 bottleneck.

## Scope

- Existing `internal/session` acquisition behavior.
- FreeBuff account/session eligibility under `MaxSessionsPerAccount`, `MaxConcurrentPerSession`, quota, cooldown, and active premium protection rules.
- Tests for multiple accounts/sessions where one candidate is full.

Out of scope:

- Full premium core/max scheduler.
- Current-window premium history.
- Low-tier reserve policy.

## Requirements

- Acquisition must first use any existing eligible session with immediate capacity.
- If all matching sessions are full, acquisition must consider whether another eligible account/session can be created before waiting on one full session.
- `wait_on_full` should only wait when no eligible session/account can be used or created under provider/account constraints.
- Existing lease lifecycle must remain correct: every acquired lease releases exactly once.
- FreeBuff active premium sessions must not be destroyed or repurposed for unlimited traffic.
- Unlimited sessions may remain freely reclaimable where current FreeBuff rules already allow it.
- The change must preserve provider max session/concurrency limits.

## Acceptance Criteria

- [x] A request does not wait on a full session when another matching session has capacity.
- [x] A request can create/use another eligible account session instead of waiting on the first full candidate.
- [x] `wait_on_full` behavior still works when no other eligible account/session path exists.
- [x] Tests cover multi-account, full-session, no-capacity, and lease release paths.
- [x] Existing FreeBuff active premium protection tests still pass.

## Notes

- This phase should be smaller than the premium scheduler and can ship earlier.
- Implemented in `internal/session.Manager.Acquire`: existing sessions are probed with non-blocking capacity first, eligible session creation is attempted before fallback waiting, and `wait_on_full` only blocks when no eligible create/use path remains.
- Verified with `go test ./internal/session`, `go test ./internal/channels/freebuff ./internal/orchestration ./internal/api`, `go test ./...`, and `go vet ./...`.
