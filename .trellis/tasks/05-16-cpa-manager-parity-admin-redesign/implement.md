# Implementation Plan

## Phase 0 - Task Setup

- [x] Create parent Trellis task.
- [x] Clone and inspect CPA-Manager reference project.
- [x] Inspect screenshots and feature structure.
- [x] Inspect current `any-reverse` backend/frontend surfaces.
- [x] Refresh GitNexus index.
- [x] Run impact analysis before code edits:
  - `BuildRouter`: LOW
  - `Runner.Execute`: MEDIUM
  - `Runner.ExecuteStream`: MEDIUM
  - `usage.Recorder.Record`: MEDIUM
  - GitNexus did not resolve `logs.Repo` / `logs.Entry` structs directly after reindex; local code
    search identified direct consumers instead.

## Phase 1 - Monitoring Foundation

- [x] Backend logging metadata:
  - Add `Stream`, `SelectionKey`, and `Model` to `logs.Entry`.
  - Add the same metadata to `usage.Event`.
  - Fill metadata in `Runner.Execute` / `Runner.ExecuteStream` without importing provider packages.
  - Extend `request_logs` schema and additive migrations.

- [x] Backend usage analytics:
  - Add `internal/logs` aggregate query methods for summary, account usage, account top models,
    and event rows.
  - Add `AdminHandler` usage endpoints:
    - `GET /api/admin/usage/summary`
    - `GET /api/admin/usage/accounts`
    - `GET /api/admin/usage/events`
  - Enrich account usage rows with account records and runtime snapshots.
  - Add focused tests for migrations, log round trip, analytics queries, and route handlers.
  - Avoid a parallel compatibility implementation; `/api/admin/usage/*` owns the new monitoring
    contract.

- [x] Frontend monitoring page:
  - Add usage types, API service, and Zustand store.
  - Add `MonitoringPage` with range filter, search, refresh, auto-refresh, table/card switch, KPI
    strip, account overview, and recent request table.
  - Rework `AccountsPage` into a CPA-style account overview with KPIs, search, table/card switch,
    quota progress, runtime state, and dense account cards.
  - Add SPA fallback for single-file admin routes while keeping missing asset requests as 404.
  - Add route/nav/i18n.
  - Polish app shell to better match CPA-Manager's light console style.

- [x] Verification:
  - `go test ./...`
  - `cd webui && npm run type-check`
  - `cd webui && npm run lint`
  - `cd webui && npm run build`
  - Confirm `web/` contains only `embed.go` and `index.html`.
  - Desktop/mobile screenshot checks for `/#/accounts` and `/#/monitoring`.
  - `gitnexus detect_changes`: HIGH due broad full-stack scope; affected flows are proxy
    execute/stream recording, additive storage migration, and account monitoring UI.

- [x] Spec update:
  - Add backend admin usage analytics contract.
  - Update database migration/index guidance for additive columns and post-migration indexes.
  - Update frontend state/API guidance for `usageApi` + `useUsageStore`.

## Phase 2 - Account Health and Inspection

- [ ] Add account-health scoring beyond raw runtime fields.
- [ ] Add account drilldown drawer/panel.
- [ ] Add provider-specific inspection extension points.
- [ ] Add guarded account actions inspired by CPA-Manager inspection.

## Phase 3 - Model Cost and Export

- [ ] Stabilize adapter-level model attribution.
- [ ] Add model pricing storage and UI.
- [ ] Add estimated cost columns.
- [ ] Add JSON/CSV export for account/event views.

## Phase 4 - Full Visual QA

- [ ] Run desktop and mobile browser checks.
- [ ] Compare against CPA-Manager screenshots for information density and hierarchy.
- [ ] Fix overflow, contrast, and responsive issues.
- [ ] Archive task after quality gate passes.
