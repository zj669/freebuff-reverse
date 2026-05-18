# Quality Guidelines

> Code standards specific to `freebuff-reverse`. Concurrency, contracts, and review checks.

---

## Overview

`freebuff-reverse` is a concurrent HTTP gateway. Most quality issues are about **resource lifecycle** (leases, slots, semaphores, transactions) and **adapter contract conformance**, not formatting. The Go compiler + `go vet` catch the rest.

Rules below are project-specific. General Go style (`gofmt`, `goimports`, lowercase package names) is assumed.

---

## Forbidden Patterns

### 1. Importing channel adapter implementations from `cmd/gateway`

Channel adapters must self-register from their own package's `init()` and be imported with a blank import. The wiring code in `main.go` must remain agnostic of which adapters exist.

```go
// ❌ wrong — couples main.go to specific adapter
import "freebuff-reverse/internal/channels/freebuff"
registry.Register(freebuff.New(...))

// ✅ right — comment in main.go:34 documents the pattern
// channel adapters self-register via internal/channels/<name>/init.go
_ = registry  // build with `-tags freebuff` or blank-import to enable
```

### 2. Mutating shared state without a mutex

Pool, Manager, Registry — all guard their maps with `sync.Mutex` / `sync.RWMutex`. Any new shared mutable state must take the same approach. **Never reach for `sync.Map` first** — none of the existing code uses it because the access patterns benefit from explicit lock scopes.

### 3. Long-held locks across I/O

`p.mu.Lock()` followed by an HTTP/DB call is forbidden. Pattern in `pool.go:42` and `manager.go:151` — release the mutex before any blocking call, then re-acquire if needed. The `singleflight.Group` in `session.Manager` exists specifically to avoid holding a lock during `policy.CreateSession`.

### 4. `panic` outside `init`-time wiring

The only sanctioned panic is in `Must<Verb>` helpers (`registry.go:35`) and the `idgen.New` fallback. Per-request code must return errors.

### 5. Reading `r.Body` without `io.LimitReader`

The proxy handler reads at most 32 MiB (`proxy_handler.go:33`). Any new handler that consumes a request body must wrap with `io.LimitReader` to bound memory.

### 6. Writing to response after `WriteHeader`

`writeJSON` / `writeJSONError` set headers, write status, then encode. Never call `w.Header().Set(...)` after `WriteHeader(...)` — it's silently dropped. The hop-by-hop header drop list lives in `proxy_handler.go:74`; reuse it, don't redefine.

### 7. Time as a string

All timestamps in storage and JSON are unix seconds (`int64`). Don't introduce `time.Time` in DB columns or API payloads. Convert only at the edges.

### 8. Adding a new dependency casually

`go.mod` lists three direct deps: `modernc.org/sqlite`, `golang.org/x/sync`, `hashicorp/golang-lru/v2` (transitive). Adding a direct dep requires:
- A use case that can't be solved with the standard library.
- An entry in the PR description explaining why.
- Pinned version (no `+latest`).

---

## Required Patterns

### 1. Lease lifecycle (orchestration boundary)

Every code path that calls `session.Manager.Acquire` **must** eventually call `lease.Release(verdict)` exactly once. The Lease type enforces this with `releaseFn = nil` after the first call (`channels/types.go:109`).

| Stage | Verdict |
|-------|---------|
| Success | `adapter.SessionPolicy().ClassifySessionHealth(...)` (usually `Healthy`) |
| Prepare/transport error | `VerdictHealthy` (the *session* is fine, only this request failed) |
| Auth expired / fatal | `VerdictExpire` (let the manager evict) |

Pattern: see `internal/orchestration/runner.go:53`.

### 1a. Session acquisition under saturation

#### 1. Scope / Trigger

- Trigger: changing `internal/session/manager.go`, account reservation, provider session creation, or runtime session concurrency.
- Applies when a matching session exists but is currently full, especially with `WaitOnFull=true` or concurrent `singleflight`-collapsed session creation.

#### 2. Signatures

```go
func (m *Manager) Acquire(ctx context.Context, channelID string, in *channels.InboundRequest) (*channels.Lease, error)
```

Internal acquisition helpers may change, but the observable order must remain:

```text
existing eligible session with immediate capacity
  -> create another eligible account/session if policy and pool allow it
  -> wait on an existing full wait_on_full session only when no create/use path remains
  -> return context/capacity/account/quota error
```

#### 3. Contracts

- Do not block on the first full candidate while another matching session has capacity.
- Do not block on a full `wait_on_full` session before attempting to create another eligible session/account.
- If `singleflight` returns a newly-created session that another caller already filled, re-enter candidate selection instead of returning capacity immediately.
- Preserve `MaxSessionsPerAccount`, `MaxConcurrentPerSession`, quota, cooldown, and provider `ErrAccountUnavailable` fallback.
- A successful `Acquire` still returns a lease that must be released exactly once by the caller.

#### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Matching session has immediate slot | lease it without creating another session |
| First matching session is full, second matching session has slot | lease the second session |
| All matching sessions are full, another account can create a session | create and lease the new session |
| `WaitOnFull=true`, all matching sessions full, no account/session can be created | wait on an existing full session until a slot opens or context ends |
| `WaitOnFull=false`, all matching sessions full, no account/session can be created | return a capacity/account eligibility error without blocking |
| Provider returns `channels.ErrAccountUnavailable` for one account | release that reservation and try the next eligible account |
| `singleflight` returns a session that is already full | loop back and try existing/create paths again |

#### 5. Good / Base / Bad Cases

- Good: a saturated premium FreeBuff session does not serialize all traffic when another eligible account can start the same model.
- Base: one account, one full wait-enabled session, no alternative account; the request waits for the existing slot.
- Bad: `Acquire` calls a blocking semaphore acquire on the first full session before checking the remaining candidates or account pool.

#### 6. Tests Required

- Manager test for full first session plus another existing matching session with capacity.
- Manager test for full first session plus another account that can create a matching session.
- Manager test for `WaitOnFull=true` with no alternative account/session, proving wait fallback still works.
- Manager test for concurrent `singleflight` creation where the shared newly-created session is already full for one caller.
- Regression tests for `ErrAccountUnavailable` fallback and lease release after success.

#### 7. Wrong vs Correct

#### Wrong

```go
if s.waitOnFullEnabled() {
    _ = s.acquireCtx(ctx) // blocks before checking other candidates
    return makeLease(s), nil
}
```

#### Correct

```go
if s.tryAcquire() {
    return makeLease(s), nil
}
rememberWaitableOnlyAfterAllImmediateCandidatesAreChecked(s)
```

### 1b. Provider-owned session reclaim must reserve the local session first

#### 1. Scope / Trigger

- Trigger: changing `internal/session/manager.go`, `internal/session/session.go`, provider reclaim hooks, or any logic that releases/replaces an upstream provider session while local requests may still acquire leases.
- Applies to FreeBuff unlimited-session reclaim and any future provider where one local session maps to a remote session/resource that can be deleted or replaced.

#### 2. Signatures

```go
func (m *Manager) expireReclaimableIdleSessions(ctx context.Context, adapter channels.ChannelAdapter, in *channels.InboundRequest) error

type SessionReclaimPolicy interface {
    CanReclaimSessionForRequest(state State, in *InboundRequest) bool
    ReclaimedSessionState(state State) (State, bool)
}

type SessionReclaimExecutor interface {
    ReclaimSessionForRequest(ctx context.Context, acc Account, state State, in *InboundRequest, tp Transport) (State, bool, error)
}
```

#### 3. Contracts

- Before a provider-owned reclaim performs I/O such as `DELETE /session`, the manager must atomically move the local session out of the healthy/acquirable state, for example `Healthy -> Refreshing`.
- `candidateSessions` and all acquire paths must lease only healthy sessions. A refreshing session is visible for diagnostics but unavailable for new leases.
- The `Healthy -> Refreshing` reservation must be synchronized with `tryAcquire` / `acquireCtx` and the in-flight counter. A stale candidate slice must still fail at the final lease acquisition step once the session is refreshing.
- After marking a session refreshing, re-check `inFlight == 0` before calling the provider. If in-flight work appears, restore the session to healthy and skip reclaim.
- If provider reclaim returns no-op or an account-unavailable error before deleting the upstream resource, restore the session to healthy.
- If provider reclaim confirms the upstream resource was released, do not restore the local session to healthy. Record ended state when possible, then expire the local session so account slots and provider runtime are released.
- Do not hold `Manager` or `Session` mutexes across provider I/O. Hold the `Session` limit mutex only long enough to reserve or restore health state and read/update in-flight counters.

#### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Session is already full or has in-flight work | Do not reclaim; leave existing leases alone. |
| Session becomes in-flight after initial idle check | Restore `Refreshing -> Healthy` and skip reclaim. |
| Concurrent acquire races with reclaim | Acquire must not lease the refreshing session; it may create another eligible session/account or return capacity. |
| Provider reclaim returns `ok=false` | Restore the local session to healthy. |
| Provider reclaim returns `channels.ErrAccountUnavailable` before release | Restore healthy and continue to other candidates. |
| Provider release succeeds but state recording fails | Expire the local session before returning the error; never leave a healthy local session pointing at a released upstream resource. |
| Reclaim succeeds | Record provider ended state, expire the local session, release the account slot, and finalize provider runtime. |

#### 5. Good / Base / Bad Cases

- Good: a `deepseek` request marks an idle `minimax` FreeBuff session refreshing before releasing it upstream, so concurrent `minimax` traffic cannot reuse the soon-to-be-deleted instance id.
- Base: no concurrent request arrives; reclaim records ended state and creates the requested replacement session.
- Bad: code checks `inFlight == 0`, performs provider `DELETE`, and only later expires the local session. A concurrent request can acquire the stale lease and receive upstream `waiting_room_required`.

#### 6. Tests Required

- Session unit test proving `Refreshing` is not healthy and can transition to expired.
- Session unit test proving `beginRefresh` fails while work is in flight, then blocks both `tryAcquire` and `acquireCtx` after reserving the idle session.
- Manager regression test where one goroutine blocks inside provider reclaim while another acquire for the old model runs; the second acquire must not receive the reclaiming session id.
- Existing reclaim failure tests must continue to prove failed provider release does not record ended state or drop the old session.

#### 7. Wrong vs Correct

#### Wrong

```go
if s.inFlightCount() == 0 && reclaimer.CanReclaimSessionForRequest(s.State, in) {
    state, ok, err := reclaimSessionState(ctx, s)
    if ok {
        m.expire(s)
    }
}
```

#### Correct

```go
if !s.beginRefresh() {
    return
}
if s.inFlightCount() != 0 {
    s.restoreHealthyFromRefreshing()
    return
}
state, ok, err := reclaimSessionState(ctx, s)
// restore only if the provider did not release the upstream resource;
// otherwise record ended state and expire the local session.
```

### 2. Resource reservation with rollback

When a function reserves multiple resources (pool slot + session create), any failure after a successful reservation **must** release every earlier reservation before returning. Use the named-callback pattern, not `defer` — `defer` would run on success too:

```go
acc, releaseSlot, err := pool.ReserveSlot(...)
if err != nil { return err }

state, err := policy.CreateSession(...)
if err != nil {
    releaseSlot()   // explicit, not defer
    return fmt.Errorf("session: create: %w", err)
}
// success: ownership transfers to the Session; releaseSlot runs on Session expiry
```

### 3. Context propagation

Every public function that may block on I/O takes `context.Context` as its first argument and forwards it to all downstream calls (DB, HTTP, channel goroutines). Look at `ChannelAdapter.PrepareOutbound`, `Transport.Do`, `Runner.Execute` — same signature shape.

### 4. Constructor returns `*T`

`NewRepo`, `NewPool`, `NewManager`, `NewRegistry`, `NewRunner` all return pointers. Even when the struct could be a value type, return `*T` so callers can keep a stable identity (used as map keys, mutex hosts, etc.).

### 5. Background workers expose `Run(ctx)`

Anything with a ticker / queue / reaper has a `Run(ctx context.Context)` method that blocks until `ctx.Done()`, performs any final drain, and returns. `cmd/gateway/main.go:65-66` starts them in goroutines. Mirror the shape of `logs.Repo.Run` and `session.Manager.Run`.

### 6. Embedded SQL schema, not migrations

Use `//go:embed schema.sql` (see `storage/sqlite.go:11`). All schema statements are `CREATE ... IF NOT EXISTS`. Document one-off ALTERs in PR descriptions.

### 7. Snapshot types for read APIs

Don't expose internal `*Session` / `*runtime` pointers to handlers. Add a `Snapshot()` method that returns a value type with JSON tags (`session.Snapshot`, `accounts.Snapshot`). This decouples API contract from internal state.

---

## Testing Requirements

There are currently no `*_test.go` files in the repo. The project is in early scaffolding. For new code:

| Scope | Expectation |
|-------|-------------|
| Pure helpers (`idgen`, `boolInt`, `nullString`) | unit test with table cases — no DB |
| Repo CRUD (`accounts.Repo`, `logs.Repo`) | integration test with in-memory SQLite (`storage.Open(":memory:")`) — tests must cover `ErrNotFound`, JSON metadata round-trip, and concurrent inserts (the log flush path) |
| Session manager (`session.Manager`) | unit test with a fake `channels.ChannelAdapter` + fake `Transport`; cover Acquire-while-full (both `WaitOnFull=true` and `false`), expire-on-Verdict, and the `singleflight` collapsed-create race |
| HTTP handlers | use `httptest.NewServer` + the real router; assert status codes from the matrix in `error-handling.md` |
| Channel adapters (when added) | each adapter package must have its own `*_test.go` exercising `ClassifyResponse` with known fixture bodies |

Naming: test files mirror the file under test (`pool_test.go` for `pool.go`). Test functions are `TestXxx`, table tests use a `cases := []struct{...}` slice with a `name` field.

---

## Validation & Error Matrix (Cross-Cutting)

Required defenses for any new handler accepting external input:

| Input | Defense |
|-------|---------|
| Path var | `r.PathValue("id")` then check `!= ""` → 400 |
| JSON body | `json.NewDecoder(r.Body).Decode(&req)` with `err` → 400 with `"invalid json: " + err.Error()` |
| Required field | check `req.Field != ""` → 400 with `"<field> required"` |
| Body size | `io.LimitReader(r.Body, 32<<20)` |
| Unknown entity | translate `ErrNotFound` → 404 |

---

## Good / Base / Bad Cases

### Good: orchestration flow

`internal/orchestration/runner.go:38` — single function, clear stages (resolve adapter → acquire lease → prepare → transport → classify → release → log), each error path releases what it owns and writes a log entry. Mirror this when adding a new dispatch flow.

### Base: admin handler

`internal/api/admin_handler.go` — adequate. Boilerplate JSON decode/encode is acceptable for now. If a third handler with the same pattern is added, extract a `bindJSON(r, &req) error` helper rather than duplicating a fourth time.

### Bad (would-be): direct DB call from handler

If a handler ever bypasses `accounts.Repo` and calls `db.Query` itself, that's a layering violation. The repo is the single owner of the SQL for each table.

---

## Code Review Checklist

Reviewer must confirm:

1. **Lease release**: every `Acquire` has a matching `Release(verdict)` on every code path (return, panic-recover, error branch).
2. **No SQL string interpolation**: parameters use `?` placeholders.
3. **Lock scope**: no I/O or `time.Sleep` between `Lock()` and `Unlock()`.
4. **Sentinel translation**: domain errors crossing into `internal/api` are matched with `errors.Is` and mapped to a deliberate status code (not 500 for everything).
5. **Context plumbing**: new public functions either take `ctx` or document why not.
6. **No credentials in logs**: grep the diff for `Credential`, `Authorization`, `credential_enc` near `log.Printf` / `fmt.Sprintf("%+v"`.
7. **JSON tag style**: snake_case, no `omitempty` on required fields, `json:"-"` on secrets.
8. **Background workers**: any new goroutine started from `main` has a `Run(ctx)` shape and is exited via `ctx.Done()`.
9. **Sentinel naming**: package-level `Err<Cause>`, message prefixed with package name.
10. **No new direct dep** without justification in the PR description.

---

## Wrong vs Correct

### Wrong: leaking the lease on a partial failure

```go
// ❌ on transport error, the session keeps a slot forever
lease, _ := sm.Acquire(ctx, channelID, in)
outbound, _ := adapter.PrepareOutbound(ctx, lease, in)
resp, err := tp.Do(ctx, outbound)
if err != nil { return nil, err } // missing lease.Release
```

### Correct

```go
// ✅ explicit release on every branch
lease, _ := sm.Acquire(ctx, channelID, in)
outbound, err := adapter.PrepareOutbound(ctx, lease, in)
if err != nil { lease.Release(channels.VerdictHealthy); return nil, err }
resp, err := tp.Do(ctx, outbound)
if err != nil { lease.Release(channels.VerdictHealthy); return nil, err }
verdict := adapter.SessionPolicy().ClassifySessionHealth(lease.State, class)
lease.Release(verdict)
```

### Wrong: importing concrete adapter into main

```go
// ❌ main.go now depends on freebuff
import "freebuff-reverse/internal/channels/freebuff"
registry.Register(freebuff.New())
```

### Correct

```go
// ✅ keep main.go agnostic; adapter self-registers
// build with `-tags freebuff` or via a separate `cmd/gateway-freebuff/main.go`
```
