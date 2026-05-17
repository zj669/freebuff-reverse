# FreeBuff Session Restore Design

## Architecture

Add a provider-specific warm restore path that runs during gateway startup after repositories, transport, registry, and `session.Manager` are constructed, but before HTTP serving is announced.

The restore path has three small contracts:

1. `freebuffstate.Repo` lists candidate active upstream sessions from `freebuff_upstream_sessions`.
2. `freebuff.Adapter` validates a candidate against upstream and rebuilds provider runtime for a local account/key.
3. `session.Manager` registers an already-validated session into its in-memory maps while reserving the exact account slot in `accounts.Pool`.

This keeps FreeBuff-specific knowledge in `internal/channels/freebuff` and `internal/freebuffstate`; `session.Manager` only learns a generic "restore this validated session state" operation.

## Data Flow

```text
cmd/gateway startup
  -> freebuffstate.ListActiveUpstreamSessions(now)
  -> for each candidate:
       accountRepo.Get(candidate.account_id)
       proxy metadata resolver applies account transport profile
       registry.Get("freebuff")
       adapter.RestoreSession(ctx, account, key, state, transport)
         -> GET /api/v1/freebuff/session with x-freebuff-instance-id
         -> validate active, model, instance, expiry
         -> set adapter runtime
         -> return validated state
       session.Manager.RegisterRestoredSession(channelID, accountID, key, state)
         -> accounts.Pool.ReserveAccountSlot(exact account)
         -> newSession(...)
         -> byKey/byID insert
         -> recordSessionState(...)
```

## Contracts

### FreeBuff Candidate Query

`freebuffstate.Repo` exposes a method returning active, not-ended, not-expired candidates ordered by recent update. It does not infer account eligibility; that stays in the account pool/account repo layer.

### Generic Session Registration

`session.Manager` exposes a method similar to:

```go
RegisterRestoredSession(ctx, channelID, accountID, key string, state channels.State) (*Session, bool, error)
```

It must:

- skip if an equivalent healthy session already exists;
- reserve the exact account slot;
- apply runtime policy/concurrency;
- compute TTL from provider expiry;
- write session state through the configured recorder.

### FreeBuff Runtime Restore

FreeBuff adapter exposes provider-owned validation/rebuild behavior. It should:

- derive model from key;
- require credential;
- call `fetchActiveSession` with persisted `instance_id`;
- require returned `status=active`;
- require returned instance/model match the candidate;
- rebuild `runtime` with credential, base URL, transport, transport profile, generated ADS session ID, generated device profile, and optional `me` profile.

## Compatibility

- No DB migration is required; `freebuff_upstream_sessions` already has required fields.
- Existing request-time session creation remains the fallback.
- Warm restore never changes upstream state and never joins/releases a session.

## Error Handling

- Startup restore is best effort. Log counts and sanitized per-record failure summaries.
- Do not include credentials or raw upstream bodies in logs.
- If a session cannot be registered because the exact account is unavailable or at its session limit, skip it.

## Rollback

- Remove the startup warm restore call and new helper methods.
- Existing request-time `CreateSession` behavior continues to work.
