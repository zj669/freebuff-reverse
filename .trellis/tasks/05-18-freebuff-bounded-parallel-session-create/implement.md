# Implementation plan

## Preconditions

- Prior session-reclaim fix is committed separately as `a3c2e7c fix: guard FreeBuff session reclaim concurrency`.
- Do not run `task.py start` until the planning artifacts are reviewed.
- Before editing symbols, run GitNexus impact on the target functions/methods.

## Relevant Files

- `internal/session/manager.go`
- `internal/session/session.go`
- `internal/session/manager_test.go`
- `internal/channels/contract.go`
- `internal/channels/freebuff/scheduler.go`
- `internal/channels/freebuff/scheduler_test.go`
- `internal/channels/freebuff/simulation.go`
- `internal/runtimeconfig/resolver.go`
- `cmd/gateway/main.go`
- `README.md`
- `docs/deployment/docker.md`
- `.trellis/spec/backend/quality-guidelines.md`

## Ordered Work

1. Load implementation context.
   - Read `prd.md`, `design.md`, and this `implement.md`.
   - Run `trellis-before-dev`.
   - Read backend quality, provider boundary, error handling, deployment, and FreeBuff contract specs.

2. Add create gate primitives.
   - Add manager-owned bounded create tracking.
   - Implement global, per-key/model, and per-group counters.
   - Add single-release permit semantics.
   - Add snapshot methods for pending creates.
   - Unit test counter acquire/release, cancellation, limits, and release idempotence.

3. Replace same-model `singleflight` path.
   - Remove or bypass `m.sf.Do` for session creation.
   - Gate create admission before `createAndRegister`.
   - Re-check existing session capacity after admission and before provider create.
   - Ensure all create failure paths release create permit and account slot.

4. Extend scheduler facts.
   - Add pending-create candidate shape to `channels.SessionScheduleRequest`.
   - Populate pending creates in `Manager.scheduleSession`.
   - Keep non-FreeBuff adapters source-compatible.

5. Make FreeBuff scheduler pending-aware.
   - Count pending creates with active sessions in premium group limits.
   - Count pending creates in unlimited reserve protection.
   - Add per-model soft/hard/burst caps.
   - Preserve existing account ranking rules.

6. Add cold-start waiting wakeups.
   - Add manager-level wakeup generation/channel.
   - Notify on session create success, release, expire/reclaim, and create permit release.
   - Make no-fallback waiters retry acquisition on wakeup or context timeout.

7. Add observability.
   - Extend scheduler snapshots with pending creates and model cap state.
   - Add request phase metadata if needed for create-gate wait time.
   - Document new environment variables and defaults.

8. Tests.
   - Same-model 100-concurrency cold start creates multiple sessions but does not exceed per-model limit.
   - Cross-model burst respects global create limit.
   - Premium burst respects premium max and unlimited reserve.
   - One hot model cannot consume the entire account pool when another model has queued demand.
   - Pending creates are released on metadata, auth, provider create, record-state, and context-cancel failures.
   - Existing reclaim and wait-on-full tests still pass.

9. Validation.
   - `go test ./internal/session`
   - `go test ./internal/channels/freebuff`
   - `go test ./internal/runtimeconfig`
   - `go test ./internal/api`
   - `go test ./...`
   - targeted `-race` tests around create gate and scheduler wait paths
   - `git diff --check`
   - `gitnexus detect_changes(scope=all)`

## Review Gates

- Gate 1: create gate tests pass before touching FreeBuff scheduler.
- Gate 2: scheduler tests pass before replacing `singleflight`.
- Gate 3: full suite passes before deployment or config changes.

## Rollback Points

- If provider create pressure rises, set per-model create limit to `1`.
- If fairness underutilizes accounts, raise model burst ratio without changing scheduler structure.
- If manager wakeups cause retry storms, revert to bounded timeout waiting while retaining create gate limits.

## Deferred Follow-Up Candidate

Background warmup is out of scope for this task. It can be a later child task and should reuse the same create gate and scheduler facts instead of adding a separate create path.
