# FreeBuff HAR control-plane pruning audit

## Goal

Use the captured HAR and local phase timings to decide which FreeBuff control-plane requests can be removed from the first-token path, moved to background, sampled, or kept synchronously, balancing upstream risk-control compatibility against user-perceived latency.

## User Value

Bring FreeBuff first-token latency back toward the direct chat-call baseline, while avoiding avoidable account/session risk from deleting upstream control-plane behavior blindly.

## Confirmed Facts

- HAR file under review: `capture-20260516-142803.har`.
- HAR contains repeated FreeBuff lifecycle and request chains:
  - `GET /api/v1/me`
  - `GET /api/v1/freebuff/session`
  - `POST /api/v1/ads`
  - `POST /api/v1/ads/impression`
  - `POST /api/v1/freebuff/session`
  - `GET /api/healthz`
  - `POST /api/agents/validate`
  - `POST /api/v1/agent-runs`
  - `POST /api/v1/agent-runs/{id}/steps`
  - `POST /api/v1/chat/completions`
  - `DELETE /api/v1/freebuff/session`
- HAR endpoint averages from the capture show `POST /api/v1/chat/completions` has average wait/TTFB around `3985ms`, matching the user's historical direct-call observation of roughly 4 seconds.
- Local request logs before run-tree backgrounding show typical `freebuff_run_setup_ms` around `4.6s` and `transport_ttfb_ms` around `4.8-5.3s`, producing 10-second-class first content.
- Current local `.env` sets `FREEBUFF_RUN_SETUP_MODE=parent_sync_async_tree`, which moves child run setup and setup steps to background, but still keeps parent run creation on the request path.
- Latest local logs in `parent_sync_async_tree` show `prepare_total_ms` around `559-576ms`, but also show large `session_acquire_ms` on the first requests after restart; session restore is a separate task and should not be mixed into this pruning task.
- Current code already enqueues ADS calls asynchronously in `PrepareOutbound` / `PrepareStreamOutbound`; ADS should not normally block first token unless queue fallback or session creation behavior changes.
- Current code still performs synchronous parent run creation before chat, because `buildCodebuffBody` includes `codebuff_metadata.run_id`.
- Live upstream experiment on the active `deepseek/deepseek-v4-pro` session showed all no-real-run-id variants are rejected:
  - no `run_id` field: `400 {"message":"No runId found in request body"}`;
  - empty `run_id`: `400 {"message":"No runId found in request body"}`;
  - locally generated fake `run_id`: `400 {"message":"runId Not Found: ..."}`;
  - no `codebuff_metadata` at all: `400 {"message":"No runId found in request body"}`.
- Live upstream experiment also showed "real parent run only" is accepted: `POST /api/v1/agent-runs` returned `200`, then `POST /api/v1/chat/completions` returned `200` and produced an SSE `data:` event.
- Live upstream experiment for a parent-run precreation pool showed pre-created parent run ids are accepted later:
  - three parent runs were pre-created successfully with `POST /api/v1/agent-runs`;
  - immediate consumption succeeded;
  - the same run id reused after 3 seconds also succeeded;
  - a run id consumed after 60 seconds succeeded;
  - a run id consumed after 180 seconds succeeded;
  - session remained `active` and matched the same instance after all probes.
- Live upstream experiment also showed `FINISH` changes run usability: the same real parent run id can be reused before `FINISH`, but chat returns `400 {"message":"runId Not Running: ..."}` after `FINISH`.
- A later no-`FINISH` probe showed the same parent run id accepted multiple chat requests immediately and again after 60 seconds. The longer-running probe process did not persist full output after interruption, so unlimited reuse is not proven by local evidence.
- Product decision for this task: treat a real parent run id as valid for the lifetime of a FreeBuff upstream session, capped at the session's one-hour window, and reuse it for all requests on that session unless upstream rejects it.

## Requirements

- Produce a request-by-request classification from HAR:
  - must keep synchronous;
  - can keep but move off first-token path;
  - can sample / rate-limit;
  - can disable in an explicit fast mode;
  - unsafe to remove without an upstream experiment.
- Identify exactly which current code calls map to each HAR request.
- Separate session-create-time requests from per-user-message requests.
- Preserve FreeBuff provider-specific logic inside `internal/channels/freebuff`.
- Do not move FreeBuff-specific branching into `transport`, `orchestration`, or generic API layers.
- Do not log credentials, auth headers, raw prompt bodies, chat payloads, or raw upstream response bodies.
- Any implementation proposal must be configurable and reversible.
- Any aggressive mode must have explicit naming and documented risk, not become the silent default.
- Fast mode cannot simply omit or fake `codebuff_metadata.run_id`; upstream requires a real server-created parent run id.
- The default low-latency policy should create one real upstream parent run id when a FreeBuff upstream session is created or restored, store it in provider-owned session/runtime state, and reuse it for every request on that session.
- The session-level parent run id must not be `FINISH`ed after each user request. It should be finished only when the FreeBuff session ends, is explicitly released/reclaimed, or is otherwise retired.
- The implementation may assume a one-hour maximum usable lifetime for a session-level parent run id, matching the current FreeBuff session window, but must record the assumption as configurable policy rather than hard-code it silently.
- If upstream rejects the session-level run id with `runId Not Running`, `runId Not Found`, or an equivalent run-state error before the session ends, the adapter should recover by creating a replacement real parent run id and retrying once when safe.

## Acceptance Criteria

- [x] Research artifact summarizes HAR endpoint counts, timing, and inferred role.
- [x] Research artifact maps HAR requests to current code functions and first-token impact.
- [x] Task proposes a balanced default policy that uses one real session-level parent run id instead of creating a new parent run per request.
- [x] Task identifies which requests should remain synchronous under the balanced policy.
- [x] Task identifies which requests can be backgrounded, sampled, or dropped first.
- [x] Task includes validation plan using phase timings and request logs, not just subjective feel.
- [x] If code changes are started, tests cover session-run creation, session-run reuse, no per-request parent `POST /api/v1/agent-runs` on an active session, finish-on-session-end behavior, mode parsing, request-path behavior, and no unexpected `POST /api/v1/freebuff/session` calls in fast mode.

## Out Of Scope

- Changing FreeBuff session restore behavior from `05-17-freebuff-session-restore`.
- Optimizing the actual upstream model generation latency after `POST /api/v1/chat/completions` starts.
- Persisting streaming state across process restarts.
- Adding frontend UI for risk/performance toggles in this task.

## Resolved Decision

- Ship the session-level parent run id reuse policy as the default target for this task: create one real parent run id at FreeBuff session start, reuse it for that session for up to one hour, and send `FINISH` only when the session ends.
