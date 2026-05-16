# Design: FreeBuff session reclaim and reuse scheduler

## Architecture Boundary

The generic session manager should own generic lease ordering and capacity behavior. The FreeBuff adapter should own provider-specific model economics and upstream `DELETE /api/v1/freebuff/session` behavior.

No provider-specific condition should be hardcoded in API handlers. `/v1/models` remains untouched.

## Current Problems

1. `session.Manager.tryLeaseExisting` returns only the first healthy matching session. If that session is full and `WaitOnFull=false`, `Acquire` returns `ErrNoCapacity` instead of checking another matching session or creating another account session.
2. `freebuff.Adapter.CreateSession` treats every mismatched active upstream session as unavailable. This is correct for premium sessions but too conservative for unlimited sessions, because unlimited sessions do not burn daily premium starts and may be released.
3. After upstream state changes outside local session creation, local sessions and persisted `freebuff_upstream_sessions` can temporarily disagree unless the release path explicitly expires/records state.

## Proposed Contracts

### Generic session manager

Add or refactor existing-session selection so `Acquire` can evaluate all matching sessions for a key:

```go
func (m *Manager) tryLeaseExisting(channelID, key string) (*Session, bool)
func (m *Manager) tryLeaseExistingWithCapacity(ctx context.Context, channelID, key string) (*Lease, bool, error)
```

Behavior:

1. Iterate healthy, non-expired sessions for the key.
2. Skip sessions that fail quota check.
3. Return the first session where `takeSlot` succeeds.
4. If every candidate is full and the policy is not wait-on-full, return no lease and allow creation of another session.
5. Preserve wait-on-full semantics: if session/account policy says wait, waiting on a full compatible session is still allowed.

### Provider-owned reclaim capability

Keep the provider reclaim decision in FreeBuff. The smallest generic addition is optional provider cooperation during session creation, not a handler change.

FreeBuff `CreateSession` can handle reclaim internally:

1. `GET /api/v1/freebuff/session`.
2. If active session model matches requested model: reuse.
3. If active session model differs:
   - If active model quota group is `unlimited`, call `DELETE /api/v1/freebuff/session`, then `POST` join requested model.
   - If active model quota group is `premium_shared`, return `channels.ErrAccountUnavailable`.
4. If no active session, apply premium quota gate, then `POST` join requested model.

This avoids exposing provider-specific reclaim to `internal/api`.

### Local stale-session invalidation

Reclaiming a FreeBuff upstream session invalidates any local session whose state has the same account and upstream `instanceId`. There are two acceptable implementation paths:

- Preferred: add a small optional hook or method on `session.Manager` to expire sessions by account/upstream state when a provider reports reclaim. This keeps local state correct immediately.
- Simpler first pass: ensure reclaimed account cannot reuse old local session because selection key differs, and persist the released upstream session status. This is not sufficient for later requests to the old unlimited model, so tests should drive the preferred path if feasible.

The implementation should prefer the explicit invalidation path if it can be done without making generic session code parse FreeBuff schemas. A provider-owned predicate callback is acceptable; direct FreeBuff imports into `session` are not.

### Persistence

`freebuffstate.Repo` already persists upstream sessions from `session.StateEvent`. Reclaim should also record an ended/released state so admin views do not show stale active records after a `DELETE`.

Possible contract:

```go
type StateRecorder interface {
    RecordSessionState(ctx context.Context, event StateEvent) error
}
```

Reusing this may require emitting a synthetic `channels.State` with:

- `freebuff_status = "ended"`
- `freebuff_instance_id = <old id>`
- `freebuff_model = <old model>`
- `freebuff_raw_session_json` if upstream returned a body

If this is awkward inside adapter-only code, update `freebuffstate.Repo` with a targeted method called from admin refresh or session manager only after preserving dependency boundaries.

## Scheduling Flow

For each inbound request:

1. Resolve selection key from requested model.
2. Try all existing compatible sessions with available capacity.
3. If compatible sessions exist but are full and wait policy says wait, wait according to current behavior.
4. Otherwise, reserve a candidate account.
5. FreeBuff `CreateSession` checks current upstream state.
6. If candidate account is blocked by an unlimited active session for another model, release it and continue join.
7. If candidate account is blocked by a premium active session for another model, mark candidate unavailable and try another account.
8. If join succeeds but upstream assigned a different model, mark candidate unavailable and try another account.
9. Persist session/quota state and return the lease.

## Failure Semantics

- Upstream `DELETE` failure: candidate account unavailable for this request; try another account.
- Upstream `POST` assigned a different model: candidate account unavailable; try another account.
- Premium quota exhausted: candidate account unavailable unless compatible premium session already exists.
- All candidates unavailable: return `accounts.ErrNoEligibleAccount` wrapping the last provider reason.
- Existing compatible session failures continue to use current verdict/cooldown behavior.

## Compatibility

- `/v1/models` remains unchanged.
- Existing admin FreeBuff account/session pages may show improved state after reclaim but no new UI is required.
- Existing auth key/admin login behavior remains unchanged.
- Existing premium quota semantics are preserved.

## Risks

- Releasing an unlimited session may interrupt external use of the same FreeBuff token outside this gateway. The current product intent is to optimize service-owned accounts; this is acceptable for `unlimited` only.
- If upstream silently substitutes pro with flash, releasing flash will not make pro available. The scheduler should then try other accounts and eventually report a clear unavailable reason.
- Incorrect local invalidation could leave stale sessions that reuse deleted upstream instance ids. Tests must cover this.
