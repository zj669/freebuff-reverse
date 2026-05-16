# Implementation Plan

## Phase 0: Pre-Edit Checks

- Run impact analysis before touching these symbols:
  - `session.Manager.Acquire`
  - `session.Manager.tryLeaseExisting`
  - `session.Manager.createAndRegister`
  - `freebuff.Adapter.CreateSession`
  - FreeBuff HTTP helpers in `internal/channels/freebuff/http.go`
- Read backend specs:
  - `.trellis/spec/backend/provider-integration-boundaries.md`
  - `.trellis/spec/backend/quality-guidelines.md`
  - `.trellis/spec/backend/database-guidelines.md`

## Phase 1: Existing Session Capacity Ordering

- Refactor session acquisition to evaluate all healthy matching sessions for a key, not only the first.
- Preserve `WaitOnFull` behavior.
- If no existing matching session can accept a slot and waiting is not enabled, fall through to session creation on another account.
- Add manager tests:
  - first matching session full, second has capacity -> second is leased.
  - only matching session full and another account exists -> new session is created.
  - wait-on-full policy still waits/uses the existing session path.

## Phase 2: FreeBuff Unlimited Reclaim

- Add FreeBuff HTTP helper for `DELETE /api/v1/freebuff/session`.
- Add helper functions:
  - `quotaGroupForModel(model string) string`
  - `canReclaimActiveSession(activeModel, requestedModel string) bool`
- Update `Adapter.CreateSession`:
  - matching active model -> reuse.
  - mismatched active unlimited model -> call delete, then join requested model.
  - mismatched active premium model -> `channels.AccountUnavailablef`.
- Ensure reclaim does not happen when the active model is unknown; treat unknown as non-reclaimable.
- Add adapter tests:
  - flash active -> pro request sends DELETE then POST pro.
  - premium active -> flash request does not DELETE and returns account unavailable.
  - delete failure -> account unavailable with useful reason.
  - upstream assigns wrong model after delete -> account unavailable.

## Phase 3: Local/Persisted State After Reclaim

- Add a minimal way to expire local sessions invalidated by provider reclaim without importing FreeBuff into generic session code.
- Prefer a generic predicate-based invalidation method owned by `session.Manager`, e.g. expire sessions for channel/account whose state matches a predicate supplied through a provider-owned optional result.
- If that is too broad for this pass, add a targeted generic method by channel/account/session state keys and document why.
- Record the released upstream session status so `freebuff_upstream_sessions` no longer shows it as active after reclaim.
- Add tests proving a reclaimed old flash local session is not reused for a later flash request with the deleted instance id.

## Phase 4: Error Clarity

- Preserve `accounts.ErrNoEligibleAccount` wrapping the final provider reason.
- Improve the account-unavailable messages around premium preservation vs unlimited reclaim failures.
- Do not change API route shapes or `/v1/models`.

## Phase 5: Validation

- Run targeted tests:
  - `go test ./internal/session ./internal/channels/freebuff ./internal/freebuffstate`
- Run full backend tests:
  - `go test ./...`
- Run live smoke only if needed:
  - request current active unlimited model to verify reuse.
  - request premium model after unlimited reclaim only if the user accepts possible premium quota/session consumption.
- Run GitNexus `detect_changes(scope="all")` before commit.

## Rollback Points

- Phase 1 can be reverted independently if generic acquisition behavior regresses.
- Phase 2 can be guarded by FreeBuff-only tests and reverted without database changes.
- Phase 3 persistence/invalidation changes should remain additive or narrowly scoped.

## Out-of-Scope Guard

Do not modify:

- `internal/api/model_handler.go` behavior for `/v1/models`.
- frontend model catalog filtering.
- model enabled/disabled catalog entries unless needed only for tests.
