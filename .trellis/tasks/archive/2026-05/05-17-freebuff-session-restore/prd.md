# FreeBuff upstream session restore on restart

## Goal

Restore still-active FreeBuff upstream sessions after process/container restart so the local session manager and FreeBuff adapter runtime are rebuilt without wasting upstream session quota.

## User Value

Avoid burning a new FreeBuff session after every local process/container restart when the upstream session is still active and has not expired.

## Confirmed Facts

- HAR `capture-20260516-142803.har` shows no separate `resume`, `restore`, `recover`, or `reconnect` API.
- HAR shows FreeBuff session lifecycle uses only `GET`, `POST`, and `DELETE` on `/api/v1/freebuff/session`.
- HAR shows `GET /api/v1/freebuff/session` without `x-freebuff-instance-id` can return the current active upstream session for the account.
- HAR shows `GET /api/v1/freebuff/session` with `x-freebuff-instance-id` can validate a specific active instance.
- Existing `CreateSession` already first calls `fetchActiveSession(..., instanceID="")`; if upstream returns an active session with matching model, it reuses that session instead of posting a new join.
- Existing `session.Manager` keeps local sessions only in memory through `byKey` and `byID`, so process restart clears the local lease table.
- Existing `freebuffstate.Repo` persists upstream sessions in `freebuff_upstream_sessions`, including `instance_id`, `account_id`, `model`, `status`, `expires_at`, and raw upstream session JSON.
- Existing DB currently has at least one active FreeBuff upstream session record, proving the persisted state is available for warm restore.
- FreeBuff adapter runtime (`credential`, `transport`, `baseURL`, transport profile, device, ADS session ID) is also in memory and must be rebuilt alongside the local lease.

## Requirements

- Add a startup warm-restore path for FreeBuff only.
- Restore only DB records that are:
  - `status = active`;
  - not ended;
  - not expired by `expires_at`;
  - tied to an active local account;
  - still active when validated against upstream.
- Validate persisted records with `GET /api/v1/freebuff/session` using `x-freebuff-instance-id` when `instance_id` is known.
- If upstream validation returns active but with a different model/instance, do not restore that DB record.
- Rebuild the generic local session lease state so `/api/admin/sessions`, scheduling, and request acquisition can reuse the restored session.
- Rebuild the FreeBuff adapter runtime so `PrepareOutbound`, `PrepareStreamOutbound`, and `Finalize` can use the restored session without falling back to a new join.
- Use account pool session accounting so restored sessions still count against `MaxSessionsPerAccount`.
- Do not call `POST /api/v1/freebuff/session` during warm restore.
- Do not log credentials, authorization headers, raw prompt bodies, raw chat payloads, or raw upstream response bodies.
- Warm restore should be best effort per session: one invalid/stale/restoration-failed record should not stop the gateway from starting.
- Preserve current request-time `CreateSession` fallback behavior if warm restore does not restore anything.

## Acceptance Criteria

- [x] Gateway startup attempts FreeBuff warm restore from persisted active upstream session records.
- [x] Warm restore validates upstream active state through `GET /api/v1/freebuff/session` and never uses `POST /api/v1/freebuff/session`.
- [x] Restored sessions appear in `session.Manager.Snapshot()` with the original account, selection key, model state, expiry, and configured concurrency.
- [x] Restored sessions cause account pool runtime `session_count` to increase and release it again when the restored session expires.
- [x] FreeBuff adapter runtime is rebuilt for restored sessions so `PrepareOutbound` can use the restored lease.
- [x] Stale, expired, ended, missing-account, inactive-account, or upstream-mismatched sessions are skipped without blocking startup.
- [x] Tests cover manager restore registration, account slot accounting, FreeBuff runtime restore validation, and gateway-level restore orchestration where practical.
- [x] `go test -count=1 ./internal/session ./internal/freebuffstate ./internal/channels/freebuff ./cmd/gateway` passes.
- [x] `go test -count=1 ./...` passes.

## Out Of Scope

- Persisting in-flight requests or open streaming responses across restart.
- Restoring agent-run control-plane state.
- Supporting non-FreeBuff providers.
- Adding UI controls for manual restore.
- Changing FreeBuff upstream session TTL or quota semantics.

## Rollback

- Disable/remove warm restore code path; request-time `CreateSession` fallback remains intact.
- Existing persisted `freebuff_upstream_sessions` data is additive and does not need schema rollback.
