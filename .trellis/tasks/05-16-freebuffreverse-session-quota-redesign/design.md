# FreeBuffReverse Session Quota Redesign

## Upstream Contract From HAR

The authoritative FreeBuff session/quota source is `GET|POST https://www.codebuff.com/api/v1/freebuff/session`.

`POST /api/v1/freebuff/session`:

- Uses `Authorization: Bearer <token>`.
- Uses `x-freebuff-model: <canonical-model-id>`.
- Uses an empty request body.
- Returns an active session object with `instanceId`, `model`, `admittedAt`, `expiresAt`, `remainingMs`, and quota snapshots.

`GET /api/v1/freebuff/session`:

- With no extra header, returns either `status: "none"` plus quota snapshots, or the currently active session.
- With `x-freebuff-instance-id`, can query a specific session instance observed after creation.

`DELETE /api/v1/freebuff/session`:

- Ends the current upstream session and returns `{"status":"ended"}` when successful.

`POST /api/v1/agent-runs`:

- Must use an `agentId` that corresponds to the selected model, not one global constant.

## Model Catalog

Add a FreeBuff model catalog in the backend. This should be the only place that defines canonical ids, aliases, tier/quota grouping, and `agentId`.

Initial catalog from HAR:

| Canonical model | Observed agent id | Tier assumption | Notes |
|---|---|---|---|
| `minimax/minimax-m2.7` | `base2-free` | unlimited | No selected `rateLimit` observed. |
| `deepseek/deepseek-v4-flash` | `base2-free-deepseek-flash` | unlimited | No selected `rateLimit` observed. |
| `moonshotai/kimi-k2.6` | `base2-free-kimi` | premium shared | Selected `rateLimit` observed. |
| `deepseek/deepseek-v4-pro` | `base2-free-deepseek` | premium shared | Selected `rateLimit` observed. |
| `z-ai/glm-5.1` | `base2-free` fallback | premium shared / legacy | Appears in `rateLimitsByModel`; local FreeBuff CLI labels it `GLM 5.1`, `Legacy`, `deployment_hours`. No HAR chat run was captured. |

Until clarified, implementation should not silently expose `z-ai/glm-5.1` as a default client-supported model unless product intent is confirmed. Its likely agent id is `base2-free`, but a live GLM request would consume premium quota, so the current design treats this as binary-derived evidence rather than runtime proof. The parser must preserve/display its quota snapshot if upstream returns it.

Live-test addendum: under the current account/time conditions, forcing `x-freebuff-model: z-ai/glm-5.1` returned an active `deepseek/deepseek-v4-flash` session, not a GLM session. A chat request using `model: z-ai/glm-5.1` against that session returned HTTP `409`; a chat request using the returned flash model with a `base2-free` run succeeded. Therefore, implementation must trust the `model` returned by `/freebuff/session` as the actual session model and reject or retry if it differs from the requested model. It must not assume that `POST /agent-runs` validating arbitrary ids proves a real model/agent mapping, because arbitrary candidate agent ids returned run ids in live testing.

## Backend Architecture

Keep the existing session manager/account pool only where it remains useful. The service can still keep `channel_id = freebuff` internally for migration safety, but the runtime should be FreeBuff-specific above the persistence boundary.

Primary backend additions:

- `internal/channels/freebuff/catalog.go`
  - `ModelProfile{Canonical, Aliases, AgentID, QuotaGroup, Enabled}`.
  - `CanonicalModel` moves to catalog-backed normalization.
  - `AgentIDForModel` replaces the package-level `agentID` constant.
- `internal/channels/freebuff/session_response.go`
  - Typed structs for `upstreamSession`, `upstreamRateLimit`, `rateLimitsByModel`.
  - Parser helpers that preserve unknown returned model ids for admin display.
- `internal/freebuffstate/`
  - FreeBuff account/session/quota persistence and reconciliation.
  - Stores upstream quota snapshots separate from generic request quota.
- `internal/api/freebuff_admin_handler.go` or new methods on `AdminHandler`
  - FreeBuff-specific admin endpoints for model catalog, quota snapshots, and account refresh.

Existing backend changes:

- `freebuff.Adapter`:
  - Default session TTL becomes one hour at most, with a safety margin if needed.
  - `CreateSession` records parsed quota snapshots from both `GET` and `POST`.
  - `createRun` accepts `model` and selects the catalog `agentId`.
  - `Heartbeat` should query upstream state for active sessions close to expiry or if local state is stale.
  - `ClassifyResponse` should parse upstream quota/rate-limit bodies where available and feed account cooldown/quota state.
- `session.Manager`:
  - Avoid a generic hard dependency on FreeBuff internals. Two acceptable options:
    - Add a small optional interface such as `StateExpiryUnix(state) int64` on the session policy, then use `min(now + SessionTTL(), expiryFromState)`.
    - Keep FreeBuff `SessionTTL()` at a conservative value such as `55m`, and rely on heartbeat/reap to retire earlier.
  - Preferred approach: optional policy expiry interface, because `expiresAt` is already in upstream state and avoids unnecessary early churn.
- `accounts.Pool`:
  - Generic request quota remains for request accounting, but FreeBuff premium session quota must be checked through FreeBuff-specific quota state before joining a premium session.
  - Selection should prefer existing compatible active sessions, then eligible accounts with quota/capacity.

## Persistence Design

Do not remove existing `accounts` and `request_logs` in the first implementation pass; preserving them reduces migration risk and avoids touching unrelated analytics.

Add FreeBuff-specific tables:

```sql
CREATE TABLE freebuff_account_state (
    account_id       TEXT PRIMARY KEY,
    upstream_user_id TEXT,
    email            TEXT,
    access_tier      TEXT,
    last_sync_at     INTEGER NOT NULL,
    raw_json         TEXT
);

CREATE TABLE freebuff_quota_snapshots (
    account_id        TEXT NOT NULL,
    quota_group       TEXT NOT NULL,
    model             TEXT NOT NULL,
    limit_count       INTEGER,
    recent_count      REAL,
    period            TEXT,
    reset_timezone    TEXT,
    reset_at          INTEGER,
    window_hours      INTEGER,
    updated_at        INTEGER NOT NULL,
    raw_json          TEXT,
    PRIMARY KEY (account_id, quota_group, model)
);

CREATE TABLE freebuff_upstream_sessions (
    instance_id       TEXT PRIMARY KEY,
    account_id        TEXT NOT NULL,
    local_session_id  TEXT,
    model             TEXT NOT NULL,
    quota_group       TEXT NOT NULL,
    status            TEXT NOT NULL,
    admitted_at       INTEGER,
    expires_at        INTEGER,
    remaining_ms      INTEGER,
    ended_at          INTEGER,
    updated_at        INTEGER NOT NULL,
    raw_json          TEXT
);
```

Rationale:

- `accounts.quota_total/used` is request-oriented and UTC-period based today; overloading it for upstream Pacific-day session limits will cause incorrect scheduling.
- Persisting snapshots lets the admin UI show last-known state and lets startup reconcile before routing.
- `raw_json` is acceptable for provider drift observability, but admin responses must redact credentials/tokens.

## Account Selection Policy

For each inbound request:

1. Canonicalize requested model through the catalog.
2. Reject unknown or disabled models with a clear OpenAI-compatible error.
3. Find active local sessions for `(account, model)` that are healthy and not expired; use these first.
4. If no compatible session exists:
   - For unlimited models, choose an account without a conflicting local/upstream active model session.
   - For premium models, choose an account whose premium shared quota has remaining capacity according to the latest upstream/local snapshot.
5. If an account has an upstream active session for a different model:
   - Conservative mode: mark unavailable until expiry; live upstream testing returned `status: "model_locked"` for a different model while another unlimited model session was active.
   - Reclaim mode: call `DELETE /api/v1/freebuff/session` only if there is no local in-flight request and the account is configured as service-owned.
6. Join the upstream session with `x-freebuff-model`.
7. Persist session/quota snapshots and create local session with expiry at or before upstream `expiresAt`.

Premium quota semantics:

- Starting a new premium upstream session consumes shared session quota.
- Reusing an active compatible premium session does not consume new quota.
- Chat completions inside the same upstream session do not increment premium session quota.
- Upstream `rateLimitsByModel` is the reconciliation source; local counters are a scheduling cache.

Session cardinality:

- Treat FreeBuff as one active upstream session per account, not one active session per model.
- Repeated `POST /api/v1/freebuff/session` for the same model may return a new `instanceId`, but the older instance becomes `superseded`; this is not additional capacity.
- The scheduler must therefore never count multiple instance ids from the same account as parallel reusable capacity.

Session concurrency:

- Treat a single upstream session as capable of concurrent chat completions.
- Live testing showed two concurrent requests against the same `freebuff_instance_id` both succeeded with HTTP 200.
- Live testing showed four concurrent requests against the same `freebuff_instance_id` produced three HTTP 200 responses and one HTTP 429 `free_mode_rate_limited` response with a "1 second limit" message.
- Default `max_concurrent_per_session` should therefore be raised from 1 to 2 for FreeBuffReverse, while preserving an account/model override. A value of 3 is plausible for `deepseek/deepseek-v4-flash`, but should be opt-in until broader model/account testing confirms it.
- RPM should be modeled separately from session count. A single account may have one active session but multiple in-flight requests; local throttling must protect against upstream short-window 429s.

## Admin API Design

Add FreeBuff-specific endpoints while keeping existing generic endpoints during migration:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/admin/freebuff/models` | Catalog, aliases, enabled status, quota group, and agent id redacted if desired. |
| `GET` | `/api/admin/freebuff/accounts` | Account list enriched with upstream state, quota snapshots, active sessions, and runtime status. |
| `POST` | `/api/admin/freebuff/accounts/{id}/refresh` | Query `me` and `freebuff/session`, persist quota/session snapshot. |
| `POST` | `/api/admin/freebuff/accounts/refresh` | Batch refresh all active accounts with rate limiting. |
| `DELETE` | `/api/admin/freebuff/accounts/{id}/session` | Optional manual upstream session end/reclaim action. |

Existing endpoints can continue to power old pages until the UI is migrated. New UI should prefer the FreeBuff endpoints.

## Account Onboarding Sidecar

Batch onboarding is handled by a Python sidecar instead of embedding browser automation in the Go service. This keeps the service runtime focused on FreeBuffReverse routing while still allowing operators to import accounts at deployment time.

Sidecar contract:

- Input format is `github_user----github_password----totp_secret`, accepted from argv, text, file, or stdin.
- Browser automation uses the Kiro-proven Camoufox persistent-profile pattern by default, with Playwright Chromium available only as a fallback/debug backend.
- The sidecar starts FreeBuff's official CLI login code flow (`POST /api/auth/cli/code`), opens the returned `loginUrl`, clicks FreeBuff's GitHub OAuth button, handles the ordinary GitHub password and TOTP screens, clicks the GitHub OAuth authorize button if shown, then polls `GET /api/auth/cli/status`.
- The database import path writes only the returned FreeBuff `authToken` to `accounts.credential_enc`; GitHub password and TOTP seed are never persisted.
- The sidecar writes non-secret metadata (`auth_method`, GitHub login/name/email/id when returned, fingerprint id, import timestamp) and immediately refreshes `/api/v1/freebuff/session` to seed `freebuff_account_state`, `freebuff_quota_snapshots`, and `freebuff_upstream_sessions`.
- Device email verification, CAPTCHA, passkey, or similar user-verification challenges are reported as `awaiting_user`/failure unless the operator explicitly runs a headed/manual session. The sidecar must not attempt to bypass those checks.

This is deliberately a direct SQLite import path rather than a new admin API endpoint, because the onboarding credential triple includes GitHub secrets that should not transit the long-running Go service or frontend.

## Frontend Design

Replace channel-first navigation with FreeBuffReverse-first operations:

- Dashboard:
  - Total accounts, active accounts, active upstream sessions, premium capacity remaining, sessions expiring soon.
  - Model tiles for each supported model with tier, enabled state, active session count, and known quota group.
- Accounts:
  - Account identity, active toggle, priority, cooldown, current upstream model, expires countdown, premium quota recent/limit/reset.
  - Batch refresh, batch enable/disable, and manual end-session actions.
- Sessions:
  - Local session id, upstream instance id, model, account, expiry, in-flight count, health, remaining time.
- Settings:
  - Service-owned reclaim policy.
  - Per-model enable/disable and fallback preference if product wants it.

Frontend types should model FreeBuff-specific API responses instead of stretching generic `Channel` and `Account` fields.

## Migration And Rollback

Migration:

- Add tables without dropping or renaming existing ones.
- Backfill `freebuff_account_state` lazily on first refresh/use.
- Keep existing `accounts` rows and credentials unchanged.
- Hide generic channels UI after FreeBuff pages are working, but do not delete generic endpoints in the first implementation pass unless tests prove the binary no longer depends on them.

Rollback:

- New tables are additive and can remain unused.
- FreeBuff adapter changes should be guarded by tests and can be reverted independently from frontend UI changes.
- If premium quota parsing proves unreliable, disable new-premium-session creation when latest snapshot is stale instead of risking quota waste.

## Known Risks

- HAR/user wording conflicts on the model count: user described two premium models, while HAR plus local FreeBuff CLI expose `z-ai/glm-5.1` as a third legacy/deployment-hours premium-looking model.
- `recentCount` is a floating-point field and does not directly expose `remaining`; scheduler must treat it conservatively and reconcile with upstream after every session endpoint response.
- Upstream may silently substitute the requested model with another model under limited access or deployment-hours constraints; model mismatch must be detected before chat.
- Calling upstream `DELETE` may interrupt external clients using the same account token; this needs an explicit service-owned account policy.
- Refactoring product identity from generic any-reverse to FreeBuffReverse spans backend, frontend, database, embedded web artifact, docs, and possibly Go module/package names. The first implementation pass should prioritize behavior and admin visibility before cosmetic renames.
