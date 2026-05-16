# Design

## Reference Observations

CPA-Manager's perceived quality comes from product structure as much as color:

- A full app shell: compact left sidebar, icon-led navigation, active route affordance, top-right
  utility actions, and light surfaces with subtle borders.
- A monitoring-first IA: dashboard, configuration, providers, auth, quota, request monitoring, and
  system pages are all framed as operator workflows.
- A request usage data model: request events are normalized into a SQLite-backed usage store, then
  aggregated into account, model, status, token, latency, and cost views.
- Dual account views: operators can scan a dense table or switch to cards for focused account
  triage.
- Inspection flows: problematic accounts can be focused, inspected, and then acted on.

## Current `any-reverse` Baseline

Existing backend:

- `internal/orchestration.Runner` records every proxied request through `internal/usage.Recorder`.
- `internal/logs.Repo` writes `request_logs` asynchronously to SQLite.
- `internal/metrics.Aggregator` keeps short-lived in-memory RPM/TPM series.
- `internal/accounts.Pool` tracks runtime state: session count, cooldown, consecutive failures,
  last-used timestamp, and quota usage.
- Admin routes already expose channels, accounts, sessions, logs, metrics, and metric series.

Existing frontend:

- `webui/` is React 19 + TypeScript + Vite single-file build.
- Pages already use services + Zustand stores.
- Light/dark theme exists and light is the default.
- Current routes: overview, channels, accounts, sessions, logs.

## Target Architecture

### Data Flow

```text
Proxy request
  -> internal/orchestration.Runner
  -> internal/usage.Recorder
  -> internal/logs.Repo.Append
  -> request_logs SQLite table
  -> internal/logs analytics queries
  -> internal/api AdminHandler usage endpoints
  -> webui services/api/usage.ts
  -> useUsageStore
  -> MonitoringPage
```

The existing in-memory `metrics.Aggregator` remains for live 1m/1h charts. New usage endpoints
answer historical/persistent questions from SQLite. The monitoring model becomes the primary data
contract; old pages can consume it or be removed later instead of creating compatibility wrappers.

### Backend API Additions

Add routes:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/admin/usage/summary` | Totals for a time range |
| `GET` | `/api/admin/usage/accounts` | Account-level aggregates enriched with runtime/account fields |
| `GET` | `/api/admin/usage/events` | Recent/paginated request event rows |

Query parameters:

| Parameter | Applies to | Notes |
| --- | --- | --- |
| `range` | all | `today`, `7d`, `14d`, `30d`, `all`; default `today` |
| `start` / `end` | all | Unix seconds; overrides `range` when both are valid |
| `channel` | accounts/events | Exact channel id |
| `account` | events | Exact account id |
| `search` | accounts/events | Best-effort text search over account/channel/model/path/class |
| `limit` | accounts/events | Default 100; cap 500 |

Response shapes:

```go
type UsageSummary struct {
  Range string
  StartAt int64
  EndAt int64
  TotalRequests int64
  SuccessCount int64
  FailureCount int64
  TotalTokens int64
  TokensIn int64
  TokensOut int64
  AvgLatencyMS float64
}
```

```go
type UsageAccount struct {
  AccountID string
  AccountName string
  ChannelID string
  IsActive bool
  QuotaTotal int64
  QuotaUsed int64
  QuotaPeriod string
  Runtime *accounts.Snapshot
  TotalRequests int64
  SuccessCount int64
  FailureCount int64
  SuccessRate float64
  TotalTokens int64
  TokensIn int64
  TokensOut int64
  AvgLatencyMS float64
  LastRequestAt int64
  TopModel string
}
```

```go
type UsageEvent struct {
  ID string
  ChannelID string
  AccountID string
  AccountName string
  SessionID string
  Method string
  Path string
  Model string
  SelectionKey string
  Stream bool
  Status int
  ResponseClass string
  LatencyMS int64
  TokensIn int
  TokensOut int
  TokensTotal int
  Error string
  CreatedAt int64
}
```

### Storage Changes

Extend `request_logs` additively:

- `stream INTEGER NOT NULL DEFAULT 0`
- `selection_key TEXT`
- `model TEXT`

The runtime schema is allowed to evolve for the new product direction. During local development,
existing SQLite files should not be corrupted; use the existing additive migration mechanism for
this first storage expansion, but do not maintain a second legacy analytics model.

Model attribution is best-effort:

- Prefer `lease.State["model"]`.
- Then any string state key ending in `_model`, such as FreeBuff's `freebuff_model`.
- Then parse `lease.Key` when it follows `channel|model`.
- Leave empty if unavailable.

### Frontend Additions

Files:

- `webui/src/types/usage.ts`
- `webui/src/services/api/usage.ts`
- `webui/src/stores/useUsageStore.ts`
- `webui/src/pages/MonitoringPage.tsx`
- `webui/src/pages/MonitoringPage.module.scss`

Route/navigation:

- Add `/monitoring`.
- Add sidebar item `请求监控`.
- Keep `/overview` as dashboard, but make monitoring prominent in nav order.

Monitoring page layout:

1. Header band: title, selected range, refresh, auto-refresh, table/card segmented control.
2. KPI strip: requests, success rate, failures, tokens, average latency.
3. Account overview:
   - Table mode: dense rows for account, status, requests, success, tokens, quota, runtime, top
     model, last request.
   - Card mode: 2/3-column responsive cards with health, token, quota, runtime, and top model
     blocks.
4. Recent requests table: CPA-style realtime rows backed by persisted events.

### Styling Direction

- Use existing tokens in `themes.scss` and SCSS variables.
- Avoid adding runtime dependencies or a component kit.
- Use tight borders, compact controls, low-radius cards, and clear status colors.
- All static visible strings go through `zh-CN.json`.
- No hardcoded component colors except through CSS variables; page module may use variables only.

## Risk Controls

- `/api/admin/usage/*` is the primary contract for the redesigned monitoring experience.
- `/api/admin/logs` may remain as a lightweight raw log endpoint, but no new feature should depend
  on a separate legacy contract.
- New analytics routes are read-only.
- SQLite migrations are additive only.
- Query limits remain capped at 500.
- No raw request body, response body, authorization header, credential, cookie, or query string is
  persisted.

## Later Phases

1. Provider/account inspection flows:
   - Batch health inspection.
   - Suggested action counts.
   - Manual disable/enable/delete actions behind confirmations.

2. Model cost and pricing:
   - Model price table.
   - Cost estimate by model/account.
   - Import/export if needed.

3. Advanced monitoring:
   - Custom time range picker.
   - Saved filters.
   - CSV/JSON export for selected range.
   - Per-model drilldown.
