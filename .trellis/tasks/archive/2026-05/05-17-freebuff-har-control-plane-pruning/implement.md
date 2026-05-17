# FreeBuff Control-Plane Pruning Implementation Plan

## Pre-Development Checks

- [x] Read backend provider-boundary and quality specs.
- [x] Re-read `internal/channels/freebuff/adapter.go`, `http.go`, `async.go`, `run_setup.go`.
- [x] Review HAR research artifact before editing code.

## Implementation Checklist

- [x] Add or extend FreeBuff control-plane mode parsing.
- [x] Keep existing `parent_sync_async_tree` behavior as the rollback/compatibility baseline.
- [x] Add explicit timing/boolean fields for skipped/backgrounded control-plane calls.
- [x] Add a default low-latency path that creates one real upstream parent run id for each FreeBuff upstream session.
- [x] Store the session-level parent run id in provider-owned runtime/session state keyed by account/model/session/runtime.
- [x] Reuse the session-level parent run id for every request on the same FreeBuff upstream session.
- [x] Do not call parent `FINISH` after each request.
- [x] Finish the session-level parent run id only when the FreeBuff session is released, reclaimed, expired, or otherwise retired.
- [x] Enforce a configurable maximum session-run lifetime with a default of one hour.
- [x] Add recovery for upstream `runId Not Running` / `runId Not Found` responses: create a replacement real parent run id and retry once before bytes are streamed, or fail clearly if retry is unsafe.
- [x] Ensure session lifecycle requests remain untouched unless explicitly in scope.
- [x] Add tests for each mode's upstream request sequence:
  - [x] balanced creates a session-level parent run id at FreeBuff session start/restore;
  - [x] balanced reuses the same session-level parent run id on multiple requests;
  - [x] active-session request path does not call parent `POST /api/v1/agent-runs` when a valid session run id exists;
  - [x] parent `FINISH` is not called per request and is called on session release/reclaim/expiry cleanup;
  - [x] replacement parent run creation happens on `runId Not Running` / `runId Not Found` before retry when safe;
  - [x] compatibility mode can still use existing per-request parent creation behavior;
  - [x] missing/empty/fake `run_id` remains rejected in tests or documented live-probe fixtures;
  - [x] session create still calls `GET/POST /api/v1/freebuff/session` when needed;
  - [x] no raw prompt/credential logging.
- [x] Run `gofmt`.

## Validation Commands

```bash
go test -count=1 ./internal/channels/freebuff
go test -count=1 ./internal/session ./internal/orchestration ./internal/transport
go test -count=1 ./...
```

## Runtime Validation

- Compare `phase_timings_json` for:
  - `session_acquire_ms`
  - `prepare_total_ms`
  - `freebuff_run_setup_ms`
  - `transport_ttfb_ms`
  - `first_content_ms`
- Validate at least three requests per mode on the same model/account where possible.
- Validate at least three sequential requests on one FreeBuff session use the same `run_id` and do not create additional parent runs.
- Validate session release/reclaim sends parent `FINISH` once for the session-level run id.
- Watch process logs for sanitized background side-effect failures.

## Risk Points

- Removing parent `createRun` by omitting/emptying/faking `run_id` is not viable; live upstream probes returned `400`.
- Session-level run reuse is an operational assumption beyond the verified 60-second no-`FINISH` reuse and 180-second precreated-run acceptance; default lifetime should stay bounded to the one-hour FreeBuff session window.
- Calling parent `FINISH` too early makes the run id unusable for later chat requests.
- Dropping ADS/healthz may affect provider risk-control heuristics over longer windows even if one request works.
- Session acquisition latency must be measured separately from per-request control-plane latency.
