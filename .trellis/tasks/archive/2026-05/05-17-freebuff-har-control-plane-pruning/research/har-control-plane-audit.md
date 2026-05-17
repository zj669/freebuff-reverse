# HAR Control-Plane Audit

## Source

- HAR: `capture-20260516-142803.har`
- Local timings: `data/freebuff-reverse.db`, `request_logs.phase_timings_json`
- Code entry points:
  - `internal/channels/freebuff/adapter.go`
  - `internal/channels/freebuff/http.go`
  - `internal/channels/freebuff/async.go`
  - `internal/channels/freebuff/run_setup.go`

## HAR Endpoint Summary

| Endpoint | Count | Avg wait ms | Inferred role | First-token impact |
|---|---:|---:|---|---|
| `POST /api/v1/chat/completions` | 4 | 3985 | actual model request | must keep |
| `POST /api/agents/validate` | 4 | 1112 | frontend/provider validation | likely remove from proxy path; not implemented in current adapter |
| `POST /api/v1/ads` | 17 | 907 | ad/risk-control signal | async/sample/drop candidate |
| `POST /api/v1/freebuff/session` | 6 | 708 | join/start upstream session | keep only when no compatible active session |
| `GET /api/v1/freebuff/session` | 7 | 526 | active session check/validate | keep on session create/restore; avoid per request |
| `POST /api/v1/ads/impression` | 6 | 491 | ad impression signal | background/drop candidate |
| `POST /api/v1/agent-runs/{id}/steps` | 10 | 416-516 | run telemetry/progress | background/drop candidate |
| `POST /api/v1/agent-runs` | 16 | 383 | parent/child run start and finish | parent run currently blocks; child/finish can background |
| `GET /api/v1/me` | 4 | 356 | user profile lookup | cache/session-create only; not per request |
| `GET /api/healthz` | 13 | 295 | keepalive/warmup | background/drop candidate |
| `DELETE /api/v1/freebuff/session` | 3 | 362 | release/reclaim upstream session | keep only for explicit reclaim/release |

## Local Timing Evidence

Recent local request-log rows show the main latency issue clearly:

| Mode | Observed shape |
|---|---|
| pre-background run setup | `session_acquire_ms≈2-3ms`, `freebuff_run_setup_ms≈4.6-4.8s`, `transport_ttfb_ms≈4.7-5.3s`, `first_content_ms≈10-11s` |
| old worst cases | `freebuff_run_setup_ms≈14-23s` dominated first content |
| `parent_sync_async_tree` | `prepare_total_ms≈559-576ms`, but first requests after restart still showed high `session_acquire_ms`; that belongs to session restore/session acquisition analysis, not run-tree pruning |

Conclusion: for already-acquired sessions, the recoverable first-token cost is primarily run setup before chat. Direct chat TTFB around 4 seconds is realistic if control-plane setup is removed from the synchronous path.

## Current Code Mapping

| Code function | Upstream request | Current path |
|---|---|---|
| `fetchActiveSession` | `GET /api/v1/freebuff/session` | session create/refresh/restore/reclaim validation |
| `joinSession` | `POST /api/v1/freebuff/session` | session create only |
| `releaseSession` | `DELETE /api/v1/freebuff/session` | reclaim/release |
| `fetchMe` | `GET /api/v1/me?fields=id,email` | session create; currently synchronous |
| `sendAdsBeforeSession` | `POST /api/v1/ads` + optional impression | session create; enqueued async |
| `sendAdsWithMessage` | `POST /api/v1/ads` + optional impression | per request; enqueued async |
| `sendHealthz` | `GET /api/healthz` | after session create/finalize; some calls are synchronous |
| `createRun` | `POST /api/v1/agent-runs` parent START | currently synchronous in request path |
| `createChildRun` | `POST /api/v1/agent-runs` context-pruner START | sync in `sync_parallel`; background in `parent_sync_async_tree` |
| `recordRunStep` | `POST /api/v1/agent-runs/{id}/steps` | sync in `sync_parallel`; background in `parent_sync_async_tree` |
| `recordParentStep1` | `POST /api/v1/agent-runs/{id}/steps` | sync in `sync_parallel`; background in `parent_sync_async_tree` |
| `finishChildRun` / `finishRun` | `POST /api/v1/agent-runs` FINISH | background/finalize side effects |
| `PrepareOutbound` / `PrepareStreamOutbound` | `POST /api/v1/chat/completions` | actual user request |

## Preliminary Pruning Classification

### Keep Synchronous

- `POST /api/v1/chat/completions`: actual request.
- `POST /api/v1/freebuff/session`: only when a new upstream session must be started.
- `GET /api/v1/freebuff/session`: only for session creation, restore validation, and reclaim verification.
- `DELETE /api/v1/freebuff/session`: only for reclaim/release paths where upstream state must be confirmed.

### Keep But Move Off First-Token Path

- `createChildRun`
- `recordRunStep` for child run
- `recordParentStep1`
- `finishChildRun`
- `finishRun`
- `sendHealthz`
- ADS impression posting

These are already partially backgrounded by `parent_sync_async_tree`, but the current mode still blocks on parent run creation.

### Candidate For Configurable Fast Mode

- Parent `createRun`: strongest remaining first-token cost after `parent_sync_async_tree`, but live upstream tests show chat rejects missing/empty/fake `run_id`.
- `GET /api/v1/me`: cache or best-effort background unless profile data is needed for risk compatibility.
- `sendHealthz`: background-only or disabled unless evidence shows session stability problems.
- ADS calls: keep async by default; optionally sample or disable in fast mode.

### Unsafe To Delete Without Experiment

- Parent `createRun` cannot be removed by omitting/emptying/faking `codebuff_metadata.run_id`; upstream rejects those cases.
- All session lifecycle calls required to start, validate, release, or reclaim upstream FreeBuff sessions.

## Live Upstream Run ID Experiment

Date: 2026-05-17.

Active session:

- model: `deepseek/deepseek-v4-pro`
- session check after probes: `status=active`, same instance
- prompt body: minimal streaming chat request with a tiny user prompt

| Case | Chat status | Result | Interpretation |
|---|---:|---|---|
| `codebuff_metadata` present, no `run_id` field | 400 | `No runId found in request body` | rejected before model request |
| `codebuff_metadata.run_id=""` | 400 | `No runId found in request body` | empty is treated as missing |
| `codebuff_metadata.run_id="local-..."` | 400 | `runId Not Found: local-...` | upstream verifies server-created run ids |
| no `codebuff_metadata` at all | 400 | `No runId found in request body` | metadata block cannot be omitted |
| real parent run id from `POST /api/v1/agent-runs`, no child/steps before chat | 200 | first SSE `data:` event observed | parent run id is sufficient for chat acceptance |

Measured control result:

- parent run create: `1287-1389ms` in this environment;
- chat with real parent run id produced an SSE `data:` event at about `1710ms` in the control probe;
- these numbers are probe-specific, but the accept/reject result is decisive.

Conclusion: a safe low-latency mode cannot fully remove parent run creation unless another valid upstream-issued run id source is discovered. The next optimization target is to reduce, pre-create, reuse, or asynchronously pipeline parent run creation, not to fake or omit it.

## Live Parent Run Precreation Pool Experiment

Date: 2026-05-17.

Active session:

- model: `deepseek/deepseek-v4-pro`
- session stayed `active` after all probes
- same upstream instance stayed active after all probes

Setup:

- Created three parent runs up front through `POST /api/v1/agent-runs`.
- All three parent-run creates returned `200`.
- Observed create times: `1006ms`, `1114ms`, `1272ms`.
- No child run, step record, ADS, or healthz was required before chat in these probes.

| Case | Parent run age at chat | Chat status | First SSE `data:` | Session after probe |
|---|---:|---:|---:|---|
| consume immediately | 3s | 200 | 1617ms | active, same instance |
| reuse same run id | 9s | 200 | 1758ms | active, same instance |
| consume pre-created run | 60s | 200 | 1622ms | active, same instance |
| consume pre-created run | 180s | 200 | 1704ms | active, same instance |

Interpretation:

- Parent run ids can be created before the user request and consumed later, at least up to 180 seconds in this environment.
- Upstream did not enforce single-use consumption in this probe.
- A bounded parent-run pool is viable, but the preferred product policy has shifted to a simpler session-scoped parent run id.

## Live Parent Run Reuse / Finish Experiment

Date: 2026-05-17.

Observed behavior:

- A real parent run id was accepted for an initial chat request.
- The same unfinished parent run id was accepted again before `FINISH`.
- After sending `FINISH` for that parent run id, later chat attempts with the same id returned `400` with `runId Not Running`.
- A separate no-`FINISH` probe accepted the same parent run id immediately and again after 60 seconds. The interrupted probe process did not persist full long-window output, so unlimited reuse remains an operational assumption rather than a verified upstream contract.

Interpretation:

- `FINISH` is the boundary that makes a run id unusable for later chat.
- A low-latency design can reuse one parent run id across requests only if it avoids per-request parent `FINISH`.
- The current default assumption for implementation is that a session-scoped parent run id remains usable for the one-hour FreeBuff session window.

## Proposed Policy Shape

### Balanced Default

- Create one real parent run id when the FreeBuff upstream session is created/restored.
- Reuse that session-level parent run id for all requests on the session.
- Do not call parent `FINISH` per request; finish only when the session ends or is reclaimed.
- Keep session lifecycle synchronous only when needed.
- Keep child run tree, step records, ADS, healthz, and finalization backgrounded.
- Add recovery for `runId Not Running` / `runId Not Found` by replacing the session-level parent run id and retrying once when safe.

### Aggressive Fast Mode

- Cannot use missing/empty/generated `run_id`; those variants are rejected by upstream.
- Possible remaining shapes:
  - create one parent run id at session start and reuse it for the one-hour FreeBuff session;
  - pre-create parent runs before the user request and consume them later; live probe accepted 60s and 180s old run ids;
  - create parent run with a strict timeout and fail/queue/fallback explicitly;
  - keep parent run synchronous but remove every other control-plane call from first-token path.
- Run all non-parent telemetry/risk-control calls in background or not at all.
- Must be explicitly configured and logged in phase timings.

## Next Evidence Needed

- Extend no-`FINISH` session-run reuse tests toward the full one-hour session window if needed.
- Test parent-run create timeout/fallback behavior under real network variance.
- Compare status code, first token, stream stability, account/session survival, and later quota/session state for session-level parent run reuse.
