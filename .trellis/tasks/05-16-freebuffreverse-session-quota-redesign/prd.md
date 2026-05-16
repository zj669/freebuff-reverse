# FreeBuffReverse session quota redesign

## Goal

Refactor this repository from a generic `any-reverse` style multi-channel gateway into a FreeBuffReverse-focused service that can accurately use FreeBuff accounts under the current upstream session rules:

- FreeBuff exposes model-specific sessions through `https://www.codebuff.com/api/v1/freebuff/session`.
- Every upstream FreeBuff session has a one-hour lifetime.
- Free/unlimited models should be reused aggressively without local daily caps.
- Premium models share a daily upstream session quota and must be scheduled to avoid wasting limited starts.
- Admin UI and local database state must expose enough account/model/session/quota information to operate the pool deliberately.

## Requirements

- The service must support FreeBuff's model catalog as a first-class concept instead of treating all models as opaque strings.
- The backend must select accounts by requested model, upstream active-session state, local in-flight capacity, and premium shared quota state.
- A successful premium upstream session start must be accounted as premium session quota usage; ordinary chat requests inside an already-active premium session must not burn additional local quota.
- The local session lifetime must align with upstream `expiresAt` / `remainingMs`; the current six-hour adapter default is invalid for FreeBuff.
- The service must prefer reusing active compatible sessions over starting new sessions, especially for premium models.
- The service must detect and store upstream quota snapshots returned by FreeBuff session endpoints.
- Admin APIs must expose per-account FreeBuff state: active upstream session model, instance id, expiry, access tier, premium quota limit/recent count/reset time, cooldown, and local runtime status.
- Admin UI must be reshaped around FreeBuffReverse account utilization, model availability, active sessions, and quota visibility; generic channel-centric UI should be hidden or removed where it no longer matches the product.
- Operators need a batch account onboarding path that accepts `github_user----github_password----totp_secret`, completes the normal FreeBuff GitHub OAuth login, and imports only the returned FreeBuff token plus non-secret metadata into the local database.
- Operators need an admin login page protected by an admin password before any management API or dashboard can be used.
- Operators need to create and delete client authentication keys in `sk-...` format; client proxy/model endpoints must require those keys.
- Client compatibility must include the Anthropic model listing route `GET /v1/models` and `GET /v1/models/{model_id}` while preserving the existing OpenAI-compatible chat route.
- Database changes must preserve existing account credentials and request logs where feasible, but may add FreeBuff-specific tables/columns if that produces cleaner scheduling and observability.
- Tests must cover HAR-derived session response shapes, model-to-agent mapping, premium shared quota behavior, one-hour session expiry, account selection, admin API shapes, and frontend type/build compatibility.

## Acceptance Criteria

- [x] `freebuff/session` HAR responses are represented by typed backend structs, including `status`, `accessTier`, `instanceId`, `model`, `admittedAt`, `expiresAt`, `remainingMs`, `rateLimit`, and `rateLimitsByModel`.
- [x] Supported FreeBuff models are declared in one backend catalog with canonical model id, aliases, upstream `agentId`, and quota group (`unlimited` vs premium shared).
- [x] The adapter starts runs with the correct model-specific `agentId` instead of always using `base2-free`.
- [x] New local sessions expire at or before upstream `expiresAt`; no local FreeBuff session can remain usable for six hours.
- [x] Account selection reuses an active compatible session before attempting a new upstream session.
- [x] Premium models use a shared per-account quota group reset by upstream Pacific-day `resetAt`, not the existing UTC generic `day` bucket.
- [x] Premium quota is decremented or reconciled on upstream session creation, not per request completion.
- [x] Admin API can return an account/model quota snapshot without exposing credentials or auth tokens.
- [x] Admin UI can show which accounts still have premium session capacity, which accounts are locked in an active model session, and when each session expires.
- [x] Regression tests prove unlimited models are not blocked by premium quota exhaustion.
- [x] Regression tests prove premium quota exhaustion blocks new premium sessions while allowing reuse of already-active compatible premium sessions until expiry.
- [x] A sidecar account importer can drive FreeBuff GitHub OAuth from account triples and write imported FreeBuff accounts directly to SQLite without storing GitHub passwords or TOTP seeds.
- [x] Admin web UI requires an admin password login before calling `/api/admin/*`.
- [x] Admin web UI can create and delete `sk-...` client authentication keys without exposing full secrets after creation.
- [x] Proxy and model-list endpoints require client authentication keys and accept both `Authorization: Bearer sk-...` and Anthropic-style `x-api-key`.
- [x] `GET /v1/models`, `GET /v1/models/`, and `GET /v1/models/{model_id}` return an Anthropic-compatible model payload for the enabled FreeBuff catalog.
- [x] The planning artifacts are reviewed before `task.py start`; no implementation begins under this planning task without explicit approval.

## Confirmed Evidence

- HAR file: `capture-20260516-142803.har`, 4,463,561 bytes, 117 entries.
- Relevant quota/session endpoint count from HAR:
  - `GET https://www.codebuff.com/api/v1/freebuff/session`: 7 successful JSON responses.
  - `POST https://www.codebuff.com/api/v1/freebuff/session`: 6 successful JSON responses.
  - `DELETE https://www.codebuff.com/api/v1/freebuff/session`: observed successful `{"status":"ended"}` responses and one aborted/zero-status attempt.
- `POST /api/v1/freebuff/session` uses an empty body and selects the model through request header `x-freebuff-model`.
- `GET /api/v1/freebuff/session` may include `x-freebuff-instance-id` to query a specific upstream session instance.
- Session responses include one-hour expiry fields such as `admittedAt`, `expiresAt`, and `remainingMs`.
- HAR model/run mapping observed:
  - `minimax/minimax-m2.7` starts agent run `base2-free`.
  - `deepseek/deepseek-v4-flash` starts agent run `base2-free-deepseek-flash`.
  - `moonshotai/kimi-k2.6` starts agent run `base2-free-kimi`.
  - `deepseek/deepseek-v4-pro` starts agent run `base2-free-deepseek`.
- HAR `rateLimitsByModel` appears on both inactive and active session responses and exposes `limit: 5`, `period: "pacific_day"`, `resetTimeZone: "America/Los_Angeles"`, `resetAt`, `windowHours: 24`, and `recentCount`.
- HAR shows `rateLimitsByModel` entries for `deepseek/deepseek-v4-pro`, `moonshotai/kimi-k2.6`, and `z-ai/glm-5.1`; these entries share the same limit/reset/recent count in each response.
- Local installed FreeBuff CLI evidence:
  - npm package `freebuff@0.0.55` installed a binary reporting metadata version `0.0.91`.
  - The binary contains `KW="z-ai/glm-5.1"` and UI metadata `{id:KW, displayName:"GLM 5.1", tagline:"Legacy", availability:"deployment_hours"}`.
  - The binary model-to-agent helper is equivalent to `agentID = modelAgentMap[model] ?? "base2-free"`.
  - The explicit model map covers `minimax`, `kimi`, `deepseek-v4-pro`, and `deepseek-v4-flash`; `z-ai/glm-5.1` is intentionally omitted from that explicit map and therefore falls back to `base2-free`.
  - The binary also declares `"base2-free": new Set([minimax, z-ai/glm-5.1, deepseek-v4-pro, deepseek-v4-flash, kimi])`, which confirms `base2-free` is considered compatible with GLM 5.1 by the FreeBuff client.
- Live upstream test on 2026-05-16:
  - `POST /api/v1/freebuff/session` with `x-freebuff-model: z-ai/glm-5.1` did not return a GLM session; upstream returned an active `deepseek/deepseek-v4-flash` session with `accessTier: "limited"`.
  - Sending `/api/v1/chat/completions` with request body `model: z-ai/glm-5.1` against that returned session produced HTTP `409`, consistent with session/request model mismatch.
  - Sending `/api/v1/chat/completions` with the actual returned model `deepseek/deepseek-v4-flash` and a `base2-free` run succeeded with SSE and provider `DeepSeek`.
  - `POST /api/v1/agent-runs` returned run ids for arbitrary candidate ids such as `base2-free-glm`, so agent-run creation alone is not a reliable validation signal for agent id existence.
  - Test sessions were cleaned up with `DELETE /api/v1/freebuff/session`, returning `{"status":"ended"}` and then `GET /freebuff/session` returned `status: "none"`.
- Live upstream single-account cardinality test on 2026-05-16 with unlimited models:
  - Posting `deepseek/deepseek-v4-flash` twice returned two different `instanceId` values, but querying the first id after the second POST returned `status: "superseded"`; only the second id remained `status: "active"`.
  - Posting `minimax/minimax-m2.7` while `deepseek/deepseek-v4-flash` was active returned `status: "model_locked"`; the active `deepseek/deepseek-v4-flash` session remained active.
  - Conclusion: one account can issue multiple join calls, but can keep only one active upstream FreeBuff session at a time. The active session locks the account to one model until expiry or explicit end.
  - Test session was cleaned up with `DELETE /api/v1/freebuff/session`; follow-up `GET /freebuff/session` returned `status: "none"`.
- Live upstream same-session concurrency test on 2026-05-16 with unlimited `deepseek/deepseek-v4-flash`:
  - Two simultaneous `/api/v1/chat/completions` calls using the same `freebuff_instance_id` and different `run_id` values both returned HTTP 200, with overlapping start/end windows.
  - Four simultaneous calls using the same `freebuff_instance_id` produced three HTTP 200 responses and one HTTP 429 response.
  - The 429 body was `{"error":"free_mode_rate_limited","message":"Free mode rate limit exceeded (1 second limit). Try again in 1 minute."}`.
  - Conclusion: one upstream session supports real concurrent inference, but this account/model hit a short-window free-mode rate limit at 4 simultaneous starts. Treat safe default per-session concurrency as 2, with an experimentally allowed ceiling of 3 for this model/account until more data exists.
  - Test session was cleaned up; follow-up `GET /freebuff/session` returned `status: "none"`.
- Current backend gaps found in code:
  - `internal/channels/freebuff/adapter.go` defaults FreeBuff session TTL to `6 * time.Hour`.
  - `internal/channels/freebuff/http.go` parses only `status`, `instanceId`, `model`, and `expiresAt`.
  - `internal/channels/freebuff/http.go` already sends `x-freebuff-model` when joining sessions.
  - `internal/channels/freebuff/adapter.go` always uses constant `agentID = "base2-free"` for `/api/v1/agent-runs`.
  - `internal/channels/freebuff/model.go` only aliases `minimax`, `deepseek-v4-pro`, and `kimi`; it does not include `deepseek/deepseek-v4-flash` or `z-ai/glm-5.1`.
  - `internal/session/session.go` stores session expiry as `now + policy.SessionTTL()` and does not use FreeBuff `expiresAt` from state.
  - `internal/accounts/pool.go` generic quota increments on request success through `MarkResult`; this does not match upstream "session quota" semantics.
  - `internal/quota/quota.go` daily quota buckets reset at UTC midnight, not upstream Pacific-day `resetAt`.

## Open Questions

- Which premium model set should the product enforce? The user described two premium models sharing five daily sessions, while the HAR and local FreeBuff CLI indicate a third legacy/deployment-hours model: `z-ai/glm-5.1`.
- Should the service be allowed to `DELETE /api/v1/freebuff/session` to reclaim an account that has an upstream active session for a different model but no local in-flight request, or should it wait for upstream expiry to avoid interrupting possible external use of the same token?
- Can `z-ai/glm-5.1` be live-tested during its deployment-hours window or on a full-access account? The 2026-05-16 test was permitted to consume quota, but upstream assigned `deepseek/deepseek-v4-flash` instead of GLM under the current `limited`/time-window conditions.

## Out of Scope For Planning

- Capturing or storing raw credentials from HAR output.
- Bypassing GitHub device verification, CAPTCHA, passkey challenges, or other explicit user-verification steps.
- Implementing the refactor before artifact review.
- Preserving generic multi-provider UI behavior where it conflicts with FreeBuffReverse operation.
