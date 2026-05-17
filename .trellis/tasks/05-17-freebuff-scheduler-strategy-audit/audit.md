# Audit Matrix

## Status Legend

- Implemented: code and tests cover the rule.
- Fixed in this task: gap found during audit and repaired.
- Risk remains: behavior exists but has a correctness or observability risk that should be addressed separately.

## Requirement Matrix

| Strategy rule | Backend owner | Evidence | Tests | Status |
|---|---|---|---|---|
| One account can hold only one session; one session binds one model. | `accounts.Pool`, `session.Manager`, FreeBuff adapter | Account slot limit is enforced before create in `internal/accounts/pool.go:234`; selection key/model binding is enforced in `internal/channels/freebuff/adapter.go:212`. | `internal/channels/freebuff/adapter_test.go` active-model tests; `internal/session/manager_test.go` slot/selection tests. | Implemented |
| Session max lifetime is bounded by provider expiry and local TTL. | `session.Manager.effectiveSessionTTL`, FreeBuff session state | TTL is clipped to provider expiry in `internal/session/manager.go:658`; scheduler exposes remaining lifetime in `internal/channels/freebuff/scheduler.go:720`. | `TestSchedulerSnapshotSmallPoolWarningAndSessionLifetime`; session TTL tests. | Implemented |
| Reuse same-model premium session before creating a new one. | `session.Manager.Acquire`, FreeBuff adapter | Existing sessions are tried before scheduling in `internal/session/manager.go:102`; adapter reuses active same-model upstream session in `internal/channels/freebuff/adapter.go:241`. | `TestCreateSessionReusesActivePremiumEvenWhenSharedQuotaExhausted`; manager acquire tests. | Implemented |
| Premium pool behaves like a bounded thread pool with core, queue, burst, max, and 429 after bounded wait. | `premiumScheduler`, `session.Manager` | Core/max/queue flow is in `internal/channels/freebuff/scheduler.go:243`; wait maps to capacity-limited response after timeout in `internal/session/manager.go:380`. | `TestPremiumSchedulerBurstStartsAfterQueuePressure`; `TestPremiumSchedulerRejectsAtMaxCapacity`; `TestManagerSchedulerWaitTimesOutAsCapacityLimited`. | Implemented |
| Premium queue pressure is scoped per model/selection key. | `premiumScheduler` | Queue depth is `queueDepthByModel` and increments by requested model in `internal/channels/freebuff/scheduler.go:257`; snapshot exposes `depth_by_model` in `internal/channels/freebuff/scheduler.go:773`. | `TestPremiumSchedulerQueueDepthIsPerModel`. | Fixed in this task |
| Premium account selection prefers current-window touched accounts and smallest known positive remaining quota. | `premiumScheduler` | Provider facts merge into scheduler history in `internal/channels/freebuff/scheduler.go:634`; premium sorting tiers touched-known accounts first in `internal/channels/freebuff/scheduler.go:417`. | `TestPremiumSchedulerPrefersCurrentWindowTouchedAccounts`; `TestPremiumSchedulerMergesProviderFactsIntoOrderingAndSnapshot`. | Fixed in this task |
| Known depleted premium accounts do not get used for new premium session starts. | `premiumScheduler` | Known depleted accounts are skipped from premium create candidates in `internal/channels/freebuff/scheduler.go:433`; empty premium candidate list rejects with `premium_no_quota_capacity` in `internal/channels/freebuff/scheduler.go:253`. | `TestPremiumSchedulerRejectsKnownDepletedPremiumCandidates`. | Fixed in this task |
| Accounts with premium history outside the current reset window are not labeled fresh. | `premiumScheduler` | Account pool state distinguishes `premium_reset` from `premium_fresh` in `internal/channels/freebuff/scheduler.go:785`. | `TestSchedulerSnapshotDistinguishesResetPremiumHistoryFromFresh`; live scheduler API check for `jufi-zzeri-untag`. | Fixed in this task |
| Scheduler survives restart by reconstructing premium history from persisted quota/session facts. | `freebuffstate.Repo`, `session.Manager`, admin handler | Facts are built from SQLite quota/session snapshots in `internal/freebuffstate/repo.go:192`; injected into acquisition in `internal/session/manager.go:331`; injected into admin scheduler snapshot in `internal/api/admin_handler.go:395`. | `TestSchedulerFactsReconstructPremiumWindowHistory`; `TestListFreeBuffSchedulerReturnsProviderSnapshot`; `TestPremiumSchedulerMergesProviderFactsIntoOrderingAndSnapshot`. | Fixed in this task |
| Low-tier scheduling uses low-tier/depleted/borrowed accounts first, then borrows untouched premium, with touched premium last. | `premiumScheduler` | Unlimited ordering tiers are in `internal/channels/freebuff/scheduler.go:471`; borrowed state is recorded in `internal/channels/freebuff/scheduler.go:296`. | `TestUnlimitedSchedulerBorrowsFreshPremiumBeforeTouchedPremium`; scheduler snapshot tests. | Implemented |
| Active premium sessions are not reclaimed for unlimited traffic. | FreeBuff adapter reclaim policy | Premium active sessions are rejected as non-reclaimable in `internal/channels/freebuff/adapter.go:250`; scheduler session rows mark only unlimited sessions reclaimable in `internal/channels/freebuff/scheduler.go:742`. | `TestCreateSessionPreservesPremiumActiveModel`; `TestSchedulerSnapshotIncludesScoresAndSessionSelectionFields`. | Implemented |
| Low-tier/unlimited sessions can switch/reclaim. | FreeBuff adapter and session manager | Adapter allows reclaimable unlimited sessions via `CanReclaimSessionForRequest` in `internal/channels/freebuff/adapter.go:296`; manager calls provider reclaim before local record/expire in `internal/session/manager.go:423`. | `TestCreateSessionReclaimsUnlimitedActiveModel`; `TestManagerExpiresIdleFreeBuffUnlimitedSessionBeforeDifferentModel`; `TestManagerDoesNotRecordEndedWhenFreeBuffReclaimReleaseFails`. | Fixed in this task |
| Backend owns score, score reasons, score status/band, session selection score/reason, pool/state, borrowed/reclaimable flags. | `premiumScheduler.Snapshot` | Account score fields are built in `internal/channels/freebuff/scheduler.go:688`; session selection diagnostics are joined in `internal/channels/freebuff/scheduler.go:731`. | `TestSchedulerSnapshotIncludesScoresAndSessionSelectionFields`; frontend `npm run type-check`. | Fixed in this task |
| Frontend renders backend scheduler facts and does not calculate its own score. | `webui` view-model/pages | Types expose backend fields in `webui/src/types/freebuff.ts:73`; score label only reads backend values in `webui/src/features/freebuffOperations/viewModel.ts:159`. | `npm run type-check`; `npm run build`. | Implemented |

## Remaining Risk

| Risk | Evidence | Severity | Recommendation |
|---|---|---|---|
| A depleted account with an active premium session is still shown primarily through account-level quota state. Reuse is correct at session level, but account pool naming can be clearer for `premium_reuse_only` vs `low_tier`. | Account pool state is quota-history based in `internal/channels/freebuff/scheduler.go:780`; active premium sessions are exposed separately in session rows. | Low | Add a session-aware account state when the account is depleted but still has a healthy active premium session, e.g. `premium_reuse_only`. |

## Fixed Medium Risk

| Risk | Fix | Evidence | Tests |
|---|---|---|---|
| Idle unlimited reclaim could record local `ended` before upstream release was confirmed. | Added generic `channels.SessionReclaimExecutor`; FreeBuff now releases upstream and verifies no active session remains before manager records `ended` and expires the local session. Release/verification failures keep the original local session active. | `internal/channels/contract.go:114`; `internal/session/manager.go:423`; `internal/channels/freebuff/adapter.go:324`. | `TestManagerExpiresIdleFreeBuffUnlimitedSessionBeforeDifferentModel`; `TestManagerDoesNotRecordEndedWhenFreeBuffReclaimReleaseFails`; `TestCreateSessionReclaimsUnlimitedActiveModel`. |

## Validation Results

- `go test ./internal/channels/freebuff ./internal/freebuffstate ./internal/session ./internal/accounts ./internal/api -count=1`: pass.
- `go test ./internal/session ./internal/channels/freebuff ./internal/api -count=1`: pass after provider-owned reclaim fix.
- `go test ./... -count=1`: pass.
- `go vet ./...`: pass.
- `npm run type-check`: pass.
- `npm run build`: pass.
- `git diff --check`: pass.
- `docker compose up -d --build`: pass; `freebuff-reverse` healthy.
- Live `GET /api/admin/freebuff/scheduler`: pass; accounts return numeric `score`, `score_status`, `score_reasons`; `jufi-zzeri-untag` returns `state:"premium_reset"` and `ever_premium_touched:true` instead of `unknown`/fresh.
