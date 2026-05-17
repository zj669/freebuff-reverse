# Design: FreeBuff scheduler strategy implementation audit

## Audit Method

Build a requirement-to-code matrix with these columns:

- Strategy rule.
- Expected backend owner.
- Current implementation files/symbols.
- Current tests.
- API/UI observability.
- Status: implemented / partial / missing / risky.
- Evidence: file and line references.
- Fix recommendation.

## Code Areas

Backend:

- `internal/channels/freebuff/scheduler.go`
- `internal/channels/freebuff/scheduler_test.go`
- `internal/session/manager.go`
- `internal/session/manager_test.go`
- `internal/channels/freebuff/adapter.go`
- `internal/channels/freebuff/model.go`
- `internal/api/admin_handler.go`
- `internal/api/admin_handler_test.go`

Frontend:

- `webui/src/types/freebuff.ts`
- `webui/src/features/freebuffOperations/viewModel.ts`
- `webui/src/pages/AccountsPage.tsx`
- `webui/src/pages/SessionsPage.tsx`
- `webui/src/pages/FreeBuffPage.tsx`

Specs/history:

- `.trellis/tasks/archive/2026-05/05-16-freebuff-premium-account-scheduler/*`
- `.trellis/tasks/archive/2026-05/05-16-freebuff-session-reclaim-reuse-scheduler/*`
- `.trellis/tasks/archive/2026-05/05-16-freebuff-call-latency-phase-timing/*`
- `.trellis/tasks/archive/2026-05/05-16-freebuff-frontend-account-pools-dashboard/*`
- `.trellis/spec/backend/freebuffreverse-contracts.md`
- `.trellis/spec/backend/provider-integration-boundaries.md`
- `.trellis/spec/frontend/freebuffreverse-operations-console.md`

## Risk Focus

1. Score system can appear implemented in UI while backend returns no score or an ungrounded score.
2. Global premium queue depth can incorrectly let one premium model's queue burst-create another model.
3. Reclaiming low-tier local sessions before upstream release can make admin state claim a session ended before the provider actually released it.
4. Scheduler state reconstructed only from in-memory history may drift after restart if SQLite quota/session snapshots are not used.
5. Frontend can accidentally infer score/pool from partial quota/session data, violating backend-owned scheduler contracts.

## Output

The audit output should be a concise but complete matrix plus a priority fix list.
