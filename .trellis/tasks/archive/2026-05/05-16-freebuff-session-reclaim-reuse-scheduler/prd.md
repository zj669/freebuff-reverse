# FreeBuff session reclaim and reuse scheduler

## Goal

Fix FreeBuffReverse session scheduling so account usage matches upstream economics:

- Existing compatible sessions are reused before creating any new upstream session.
- Unlimited/free model sessions may be actively released when they block another requested model.
- Premium shared-quota sessions are preserved until expiry or health failure to avoid wasting daily session starts.
- New account/session creation is considered only after reuse is unavailable because of capacity, health, cooldown, or model incompatibility rules.

This task is limited to session scheduling and upstream session lifecycle behavior. It must not change `/v1/models`, `/v1/models/`, or `/v1/models/{model_id}` behavior.

## Confirmed Facts

- FreeBuff upstream allows only one active upstream session per account at a time.
- The prior implementation returns `ErrAccountUnavailable` when an account's active upstream session model does not match the requested model.
- Live logs on 2026-05-16 showed all imported accounts locked to `deepseek/deepseek-v4-flash`, causing repeated `deepseek/deepseek-v4-pro` failures.
- Backend catalog marks `minimax/minimax-m2.7` and `deepseek/deepseek-v4-flash` as `unlimited`.
- Backend catalog marks `moonshotai/kimi-k2.6`, `deepseek/deepseek-v4-pro`, and disabled GLM as `premium_shared`.
- Current `session.Manager.Acquire` tries one existing session for the requested selection key, but if it is full and `WaitOnFull=false`, it returns `ErrNoCapacity` instead of creating another session on another account.
- Current FreeBuff adapter has `GET` and `POST /api/v1/freebuff/session` support but no `DELETE /api/v1/freebuff/session` helper for reclaim.
- Current request scope explicitly excludes `/v1/models` changes.

## Requirements

- Preserve session reuse priority for matching `(channel, selection key)` sessions.
- When a matching session exists but is at concurrency capacity, try another healthy matching session for the same key before creating a new upstream session.
- When all matching sessions are full and local policy does not wait, create a new session on another eligible account instead of immediately failing with `ErrNoCapacity`.
- When a selected FreeBuff account has an active upstream session for a different model:
  - If that active session's model is `unlimited` and the account has no local in-flight session work, actively release it through upstream `DELETE /api/v1/freebuff/session`, expire any matching local session, then join the requested model.
  - If that active session's model is `premium_shared`, do not release it automatically for another model.
- When an active `premium_shared` session matches the requested model, reuse it even if the premium shared start quota snapshot is exhausted.
- When a requested premium model cannot be started because upstream assigns a different model, classify the selected account unavailable and keep trying other eligible accounts.
- Avoid creating new sessions on fresh accounts while an existing compatible session has available local concurrency.
- Existing account cooldown and consecutive failure behavior remains authoritative for when a session/account is unhealthy. Use the current failure threshold unless implementation evidence shows a stronger local threshold is needed.
- Persist or refresh upstream state after a reclaim so admin views do not show a released session as still active.
- Do not modify model catalog exposure or `/v1/models` responses.
- Do not add frontend model-list filtering in this task.

## Acceptance Criteria

- [ ] Requesting `deepseek/deepseek-v4-pro` can reclaim an account currently locked to an `unlimited` flash/minimax upstream session, then attempts to create the pro session on that account.
- [ ] Requesting an unlimited model does not automatically release an account currently locked to a different `premium_shared` model.
- [ ] Matching premium sessions are reused until expiry even when premium start quota is exhausted.
- [ ] Matching unlimited sessions are reused while they have local concurrency capacity.
- [ ] If one matching session is full and another matching session has capacity, the manager leases the second matching session.
- [ ] If all matching sessions are full and another account is eligible, the manager creates a new session instead of returning `ErrNoCapacity`.
- [ ] Reclaimed local sessions are expired locally so future requests do not reuse a deleted upstream `instanceId`.
- [ ] Upstream reclaim failures are logged/returned as account-unavailable for that account and do not poison other accounts.
- [ ] Regression tests cover unlimited-to-premium reclaim, premium preservation, full-session spillover, and stale local session expiry after reclaim.
- [ ] `/v1/models` handler tests and behavior remain unchanged.

## Out of Scope

- Changing `/v1/models`, `/v1/models/`, or `/v1/models/{model_id}`.
- Hiding premium models based on current account state.
- Frontend model availability filtering.
- Automatic startup refresh for all accounts beyond what is needed to keep reclaim state correct.
- Reclaiming premium sessions automatically.
- Adding a user-facing manual reclaim endpoint unless it is strictly required to validate the scheduler.

## Open Questions

None blocking. The implementation should use existing failure/cooldown behavior as the "continuous failures" threshold unless tests show a gap.
