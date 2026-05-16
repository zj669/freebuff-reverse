# CPA-Manager parity admin redesign

## Goal

Redesign `any-reverse` from a basic admin table UI into an operational console modeled on
`seakee/CPA-Manager`, with a strong light-mode visual system, richer navigation, persistent
request analytics, account-level health views, and a monitoring page that supports table/card
inspection.

Reference benchmark:

- Repository: `https://github.com/seakee/CPA-Manager`
- Local reference clone: `/tmp/cpa-manager-reference`
- Reference commit inspected: `64912907e4a2688343e11b57a6b4064b7ac1c6bb`
- Screenshots inspected:
  - `img/screenshot-20260511-203755.png`: account overview table with expanded account detail.
  - `img/screenshot-20260511-203905.png`: account overview card grid.
  - `img/screenshot-20260509-105807.png`: realtime monitoring list.
  - `img/screenshot-20260509-113713.png`: Codex account inspection.

## Problem

The current frontend is already compiled from `webui/` into a single embedded `web/index.html`,
but the user-facing result still feels like a thin CRUD shell:

- The left navigation and top bar are functional but visually sparse.
- Dashboard data exists but does not lead with monitoring/account operations.
- Request logs and in-memory metrics are separate pages instead of one monitoring workflow.
- Persistent log data cannot yet answer CPA-Manager-style questions such as per-account success
  rate, token totals, top model, recent request time, and card/table mode comparisons.
- Existing light-mode support is present, but the layout still does not match the density,
  affordances, and operational feel of CPA-Manager.

## Domain Mapping

CPA-Manager and `any-reverse` are related but not identical. Parity means adapting the workflow,
not copying unrelated domain nouns.

| CPA-Manager concept | `any-reverse` equivalent |
| --- | --- |
| Management API panel | `/api/admin/*` embedded admin UI |
| AI providers / auth files / API keys | Channels, accounts, account login methods |
| Usage Service SQLite event store | Existing SQLite `request_logs` plus new persistent usage analytics |
| Request monitoring | New `MonitoringPage` backed by persistent logs and live metrics |
| Account overview table/card | Account aggregates enriched with account runtime snapshots |
| Codex inspection | Later account health inspection actions for FreeBuff-style accounts |
| Model cost/pricing | Later phase; current backend only has tokens, not price tables |

## Requirements

1. Visual shell parity
   - Default first-run experience must be bright/light, not dark-only.
   - Sidebar must feel like an application shell: brand, icon-like markers, clear active states,
     strong spacing, and responsive behavior.
   - Top bar must expose refresh/status/theme actions without occupying too much vertical space.
   - Page surfaces should be dense, scan-friendly, and operational; avoid marketing-card layouts.

2. Persistent request analytics
   - Keep the current single-binary deployment and SQLite storage.
   - Extend request logging so future requests can persist stream/model/selection metadata when
     available.
   - Add admin APIs that summarize persisted requests by time range, account, channel, and event.
   - Prefer a single clean monitoring data model over old/new compatibility layers.
   - Do not introduce a separate Usage Service process in the first phase; CPA-Manager's usage
     service is a benchmark, while `any-reverse` already owns the proxy request path.

3. Monitoring center
   - Add a new "请求监控" page.
   - Provide summary KPIs: total requests, success/failure count, success rate, token totals, and
     average latency for the selected range.
   - Provide account overview in both table and card modes.
   - Provide filters for range, channel/account search, and auto-refresh.
   - Display account status, quota progress, runtime session count, cooldown/failure state, last
     request time, total tokens, and top model where data exists.
   - Provide a realtime/recent request table with method, path, account, model, status, class,
     latency, token usage, and time.

4. Dashboard alignment
   - Keep the current overview page, but bias its visual language toward CPA-Manager: clear KPI
     cards, request trend, top accounts, and recent requests.
   - The overview should lead users into monitoring rather than acting as a disconnected landing
     page.

5. Data safety
   - Never log credentials, authorization headers, cookies, raw request/response bodies, or
     account secrets.
   - Account names and IDs may be shown because the existing admin API already exposes them.
   - Request paths must continue to exclude raw query strings.

6. Build and deployment
   - All frontend changes must be made in `webui/src/**`.
   - `web/index.html` must be regenerated through `cd webui && npm run build`.
   - The final deployment artifact remains exactly one Go binary with one embedded HTML file.

## Non-Goals

- Do not clone CPA-Manager's backend wholesale or replace `any-reverse` with CPA's management API.
- Do not add a UI framework, second state library, or extra router.
- Do not add a separate Go Usage Service in phase 1.
- Do not implement pricing sync/import/export until model attribution is stable.
- Do not hand-edit generated `web/index.html`.

## Acceptance Criteria

- [ ] `prd.md`, `design.md`, and `implement.md` define the full CPA-Manager parity track.
- [ ] The task is decomposed into phased execution so this large scope can be progressed safely.
- [ ] Phase 1 adds persistent usage analytics APIs and makes the monitoring page the primary log
      inspection surface.
- [ ] Phase 1 adds a `请求监控` route with summary KPIs, account table/card modes, filters, and
      recent request inspection.
- [ ] New request log metadata is part of the primary log model; schema setup remains safe for a
      local SQLite database.
- [ ] Frontend source remains layered through service objects and Zustand stores.
- [ ] Light mode remains the default and both themes render without illegible text or overlap.
- [ ] `go test ./...` passes.
- [ ] `cd webui && npm run build` passes and regenerates `web/index.html`.
- [ ] `web/` still contains only `embed.go` and `index.html`.

## Open Decisions

- Model pricing/cost views require either persisted model attribution for all adapters or an
  adapter-owned usage attribution contract. Phase 1 stores best-effort model metadata and defers
  price sync.
- CPA-Manager's Codex inspection is provider-specific. `any-reverse` should first expose generic
  account health signals, then add FreeBuff-specific inspection only if the adapter can do it
  without leaking credentials.
