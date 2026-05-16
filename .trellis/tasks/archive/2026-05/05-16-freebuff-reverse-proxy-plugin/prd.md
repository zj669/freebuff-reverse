# FreeBuff reverse proxy plugin integration

## Goal

Plan and implement a reverse-proxy plugin inspired by spacesky-cell/freebuff-reverse-proxy-dashboard, respecting FreeBuff account limits: one account can have only one active session, and one session can bind only one model.

## User Value

Operators can add FreeBuff/CodeBuff auth tokens as ordinary `any-reverse` accounts, expose FreeBuff as a first-class channel adapter, and route OpenAI-compatible or Anthropic-compatible clients through the existing account/session pool without wasting FreeBuff's limited one-account/one-session/one-model quota.

## Confirmed Facts

- Reference repository: `https://github.com/spacesky-cell/freebuff-reverse-proxy-dashboard.git`.
- Reference clone inspected locally at `/tmp/freebuff-ref.TOs9MU/freebuff-reverse-proxy-dashboard`.
- Reference implementation is a standalone Go reverse proxy, not a drop-in Go package. The transferable parts are the FreeBuff login/session/run protocol, model mapping, streaming translation, tool-call conversion, token health tracking, and dashboard concepts.
- Reference FreeBuff session flow:
  - Check current session with `GET /api/v1/freebuff/session`, passing `x-freebuff-instance-id` when known.
  - Join/create session with `POST /api/v1/freebuff/session` and `x-freebuff-model: <canonical model>`.
  - Create a per-request run through `POST /api/v1/agent-runs` with `action: START`.
  - Send `/api/v1/chat/completions` with `codebuff_metadata.freebuff_instance_id`, `codebuff_metadata.run_id`, `codebuff_metadata.cost_mode=free`, and `provider.data_collection=deny`.
  - Finish the run with `POST /api/v1/agent-runs` and `action: FINISH`.
- Reference model aliases:
  - `deepseekv4pro` -> `deepseek/deepseek-v4-pro`
  - `kimik2.6` -> `moonshotai/kimi-k2.6`
  - `minimax-m2.7` -> `minimax/minimax-m2.7`
- Current project already has the right high-level extension point:
  - `internal/channels/contract.go` defines `ChannelAdapter`, `SessionPolicy`, `AuthFlow`, `Transport`.
  - `internal/session/manager.go` owns session acquisition, reuse, TTL, max sessions per account, and max concurrency per session.
  - `internal/accounts/pool.go` owns account selection and runtime slot counts.
  - `internal/orchestration/runner.go` owns the proxy flow: acquire lease -> prepare outbound -> transport -> classify -> release/log.
  - `internal/api/proxy_handler.go` exposes channel routes under `/channels/{id}/...`.
- Current project has no adapter implementation package yet; `cmd/gateway/main.go` contains a placeholder comment for future `internal/channels/<name>` registration.
- Current transport reads the full upstream response into memory and does not support streaming passthrough.
- Initial implementation added an optional `channels.Finalizer` hook so FreeBuff can call `agent-runs FINISH` after buffered upstream execution without putting provider logic in `internal/api` or `internal/transport`.
- The current transport still reads the full upstream response into memory and does not support true streaming passthrough; Claude Code-compatible streaming must use a separate stream path rather than buffered emulation.
- Existing specs require adapter implementations to live under `internal/channels/<name>/`, avoid long-held locks across I/O, avoid new dependencies unless justified, and add tests for channel adapters.
- Aether local reference (`/home/zj669/repo/Aether`) separates public route classification, execution planning, candidate execution, provider transport rules, streaming pump, and finalization. The useful takeaway for this task is to keep FreeBuff-specific provider logic in the adapter/transport layer and keep `any-reverse` core generic.

## Requirements

- Add a first-class FreeBuff channel adapter, expected channel id: `freebuff`.
- Store FreeBuff auth tokens as normal account credentials in the existing `accounts` table; do not create a separate key database.
- Canonicalize supported model aliases before session selection and upstream requests.
- Enforce FreeBuff quota constraints:
  - one account can hold at most one active FreeBuff session;
  - one FreeBuff session is bound to exactly one canonical model;
  - requests for a different model must not reuse a session created for another model.
- Use the existing session/account pool where possible:
  - `SessionPolicy.MaxSessionsPerAccount()` should be `1`;
  - `SessionPolicy.SelectionKey()` should include the canonical FreeBuff model;
  - `SessionPolicy.MaxConcurrentPerSession()` should default to `1` unless explicitly relaxed after verification.
- Implement FreeBuff session creation and reuse:
  - check known upstream session before creating a new one;
  - persist `instance_id`, canonical `model`, and expiry inside session state;
  - classify auth, quota, rate-limit, and model-lock failures into existing response classes.
- Implement per-request run lifecycle:
  - create `agent-runs START` before the upstream chat call;
  - always attempt `agent-runs FINISH` after success, upstream error, client cancellation, or transport failure.
- Preserve credentials:
  - never log full auth tokens;
  - never expose `accounts.Record.Credential` through JSON.
- Provide client compatibility for at least OpenAI Chat Completions at `/channels/freebuff/v1/chat/completions`.
- First implementation slice targets OpenAI Chat Completions non-stream requests. Anthropic Messages, SSE streaming, and tool-use conversion remain a follow-up slice because the current transport is buffered.
- Add admin visibility for active FreeBuff session model/instance where it fits existing channel/account/session pages; keep UI work in `webui/`, not generated `web/index.html`.
- Add focused tests around model mapping, session selection, session creation, run finalization, and response classification.

## Acceptance Criteria

- [ ] `freebuff` appears in `GET /api/admin/channels` with session policy values matching the FreeBuff constraints.
- [ ] Creating an account with `channel_id=freebuff` and a FreeBuff auth token allows requests through `/channels/freebuff/v1/chat/completions`.
- [ ] A second request for the same canonical model reuses the active FreeBuff session when healthy and unexpired.
- [ ] A request for a different canonical model does not reuse the existing model-bound session.
- [ ] With one active FreeBuff session and no other eligible account, a different-model request fails deliberately instead of switching the upstream session behind the existing lease.
- [ ] With two eligible accounts, two different model requests can occupy separate accounts without violating one-session-per-account.
- [ ] Every successful or failed upstream run attempts a `FINISH` call exactly once.
- [ ] Auth-expired, rate-limited, model-locked, and outside-hours upstream responses are classified into predictable response classes and account cooldown behavior.
- [ ] No logs, API responses, or UI surfaces reveal full FreeBuff auth tokens.
- [ ] Backend tests cover the session policy and FreeBuff adapter behavior with fake transport responses.
- [ ] Validation passes with `go test ./...`.
- [ ] If UI surfaces are included, `npm run lint` and `npm run build` pass in `webui/`, and the generated `web/index.html` is updated from the build output.

## Out Of Scope For First Slice

- Replacing the current account storage model with a separate FreeBuff key database.
- Copying the reference repository's dashboard wholesale.
- Supporting arbitrary FreeBuff models beyond the known alias map unless the adapter is explicitly configured for them.
- Long-term quota analytics; this belongs with the active metrics/quota task unless this task needs a narrow session-state display.

## Resolved Scope Decision

- Initial protocol scope is OpenAI non-stream Chat Completions at `/channels/freebuff/v1/chat/completions`.
- Claude Code compatibility (`/v1/messages`, SSE streaming, and tool-call conversion) remains valuable, but it must be implemented with a true stream path. Buffering an upstream SSE response and returning it at the end is explicitly out of scope for this slice.

## References

- `spacesky-cell/freebuff-reverse-proxy-dashboard`: `README.md`, `reverse-proxy-dashboard/reverse-proxy-dashboard.go`, `reverse-proxy-dashboard/freebuff-setup.py`.
- Aether local reference: `/home/zj669/repo/Aether/README.md`, `apps/aether-gateway/src/control/route/ai.rs`, `apps/aether-gateway/src/executor/*`, `apps/aether-gateway/src/execution_runtime/*`, `crates/aether-provider-transport/src/*`.
- Current project: `internal/channels/contract.go`, `internal/session/manager.go`, `internal/accounts/pool.go`, `internal/orchestration/runner.go`, `internal/api/proxy_handler.go`, `cmd/gateway/main.go`.
