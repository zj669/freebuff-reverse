# FreeBuff Control-Plane Pruning Design

## Architecture

Keep the optimization inside `internal/channels/freebuff`. Generic layers should only see ordinary `PrepareOutbound` / `PrepareStreamOutbound` behavior and phase timings.

Add a provider-owned control-plane policy with explicit modes. The policy decides which FreeBuff side-effect calls are synchronous, backgrounded, sampled, or disabled.

## Candidate Modes

### `session_reuse` (balanced default)

Target default. Preserve a real upstream-created run id while removing per-request parent run creation from the first-token path.

- Synchronous:
  - session create/check only when no compatible local session exists;
  - session-level parent `createRun` only when starting/restoring a FreeBuff session or replacing a rejected session run id;
  - chat request.
- Reused:
  - the same session-level parent run id for all user requests on the FreeBuff session, capped at the session's one-hour lifetime.
- Background:
  - child run creation;
  - run steps;
  - child finish;
  - ADS;
  - healthz.
- Session-end only:
  - parent `FINISH` for the session-level run id.

### `fast`

Explicit opt-in. Minimize first-token latency even if upstream telemetry/risk-control fidelity is lower.

- Synchronous:
  - chat request;
  - required session lifecycle only.
- Background or disabled:
  - child run creation;
  - run steps;
  - ADS;
  - healthz;
  - finalization.

Live upstream testing showed chat rejects missing, empty, and locally generated `codebuff_metadata.run_id`. Therefore `fast` cannot simply skip parent run creation. A valid fast design must still provide a real upstream-created parent run id. Live parent-run pool testing showed pre-created parent run ids worked after 60 seconds and 180 seconds, so precreation is the leading low-latency design.

Current product decision: instead of maintaining a pool of one-shot parent runs, create one session-scoped parent run id at FreeBuff session start and reuse it until the session ends. This relies on observed upstream behavior that an unfinished parent run id can be reused, plus the operational assumption that it remains usable for the one-hour FreeBuff session window.

### `strict`

Compatibility fallback. Match HAR/native behavior more closely.

- Synchronous parent run setup.
- Higher telemetry fidelity.
- Higher first-token latency.

## Data Flow

```text
request
  -> session acquire
       -> create/restore session-level parent run id if missing
  -> FreeBuff PrepareOutbound/PrepareStreamOutbound
       -> control-plane policy
       -> attach session-level parent run id
       -> enqueue/drop/sync side effects by mode
       -> build chat body
  -> transport chat request
  -> first token
  -> async side effects / finalize
```

## Contracts

- Mode must be controlled by env/config and recorded in `phase_timings_json`.
- Any skipped/backgrounded call must be visible through timing fields or boolean fields.
- Failure of a background-only side effect must not fail the user request.
- Failure of required session lifecycle still fails or retries through existing session/account logic.
- `codebuff_metadata.run_id` must be a real upstream-created parent run id unless a later experiment proves another accepted source.
- The default session-level parent run id is intentionally reused across requests on the same FreeBuff upstream session.
- The session-level parent run id must not be finished per request; `FINISH` is reserved for FreeBuff session release, reclaim, expiry cleanup, or runtime retirement.
- The session-level parent run id has a maximum policy lifetime of one hour unless later probes prove a safer longer bound.
- If upstream rejects the reused run id as not found or not running before the FreeBuff session ends, the adapter should create a replacement real parent run id and retry the chat request once when no response bytes have been sent.
- Warm-restore behavior must handle missing in-memory run state: either persist the session-level run id with provider state or create a fresh session-level run id during restore/lazy first use.
- No raw prompt/chat payloads, credentials, auth headers, or raw upstream bodies in process logs.

## Rollback

- Default mode can fall back to existing `parent_sync_async_tree` behavior by disabling session-run reuse.
- If fast mode causes upstream instability, disable it by env without code rollback.
