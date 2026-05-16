# Decouple Usage Metrics And Quota Boundaries — Implementation Plan

Status: planning only. Do not start this task until the user explicitly approves implementation and the current `freebuff` task priority is resolved.

Inline mode note: do not dispatch implement/check sub-agents. The main session implements and checks directly.

## Phase 0 — Pre-Implementation Context

- [ ] Read this task's `prd.md`, `design.md`, and `implement.md`.
- [ ] Read `.trellis/spec/backend/provider-integration-boundaries.md`.
- [ ] Read `.trellis/spec/backend/quality-guidelines.md`.
- [ ] Read `.trellis/spec/backend/error-handling.md`.
- [ ] Read `.trellis/spec/frontend/state-and-api.md` if touching UI/store/API source.
- [ ] Read `.trellis/spec/guides/cross-layer-thinking-guide.md`.
- [ ] Inspect the current implementation:
  - `internal/orchestration/runner.go`
  - `internal/api/proxy_handler.go`
  - `internal/channels/contract.go`
  - `internal/channels/freebuff/adapter.go`
  - `internal/accounts/pool.go`
  - `internal/accounts/repo.go`
  - `internal/metrics/aggregator.go`
  - `internal/api/admin_handler.go`
  - `webui/src/stores/useMetricsStore.ts`
  - `webui/src/pages/OverviewPage.tsx`

Gate:

```bash
go test ./...
cd webui && npm run type-check
```

These should pass before refactoring begins.

## Phase 1 — Introduce Boundaries Without Behavior Change

- [ ] Add or shape `internal/usage` with `Event` and `Recorder` contracts.
- [ ] Add narrow sink interfaces for logs, metrics, and quota debit.
- [ ] Make the current log/metrics/quota implementations satisfy those interfaces.
- [ ] Route both `Runner.Execute` and terminal `Runner.ExecuteStream` outcomes through the usage boundary.
- [ ] Keep existing API wire formats unchanged.
- [ ] Add unit tests for the recorder fanout:
  - logs sink called with expected token fields
  - metrics sink called only for successful requests if that remains current behavior
  - quota debit sink called with the same amount as current behavior
  - streaming event records after pump terminal outcome and preserves current finalizer/release behavior

Impact analysis before edits:

```bash
# Use GitNexus MCP impact for these targets before modifying:
# Runner.Execute, Runner.ExecuteStream, StreamExecution.Pump, NewRunner,
# logs.Repo.Append, metrics.Aggregator, accounts.Pool.MarkResult
```

Validation:

```bash
go test ./internal/usage/... ./internal/orchestration/... ./internal/metrics/... ./internal/accounts/...
go test ./...
```

## Phase 2 — Move Quota Rules Behind A Boundary

- [ ] Extract quota period validation, UTC bucket start/end, rollover, exhaustion, and debit amount helpers into a named boundary.
- [ ] Keep `accounts.Pool` responsible for slot/cooldown/concurrency selection.
- [ ] Make `Pool` call the quota boundary for quota-specific decisions.
- [ ] Preserve `accounts.ErrQuotaExceeded`.
- [ ] Preserve HTTP 503 mapping and `{"error":"quota exceeded"}` body.
- [ ] Add tests around quota helper/service:
  - day/week/month UTC bucket start
  - exhausted quota
  - rollover
  - clearing quota remains unmetered

Validation:

```bash
go test ./internal/accounts/... ./internal/orchestration/... ./internal/api/...
go test ./...
```

## Phase 3 — Narrow Metrics API Dependency

- [ ] Introduce a `MetricsReader`-style interface near `AdminHandler` or in `metrics`.
- [ ] Make `metrics.Aggregator` satisfy it.
- [ ] Update `AdminHandler` constructor to depend on the narrow interface if the import graph remains clean.
- [ ] Preserve both endpoints:
  - `GET /api/admin/metrics?window=1m|1h`
  - `GET /api/admin/metrics/series?window=1m|1h`
- [ ] Keep invalid-window behavior unchanged.

Validation:

```bash
go test ./internal/api/... ./internal/metrics/...
go test ./...
```

## Phase 4 — Frontend Guardrail Check

This phase should be minimal. The frontend may need no changes if backend wire contracts stay stable.

- [ ] Confirm pages still call stores, not service objects directly.
- [ ] Confirm stores call service objects, not `apiClient` directly from pages.
- [ ] Confirm no provider-specific quota/token display logic appears in `OverviewPage`.
- [ ] Rebuild generated `web/index.html` if any frontend source changed.

Validation:

```bash
cd webui
npm run lint
npm run type-check
npm run build
cd ..
```

## Phase 5 — Smoke Tests

Run backend and verify unchanged contracts:

```bash
go build -o /tmp/anyrev-decouple ./cmd/gateway
DB_PATH=/tmp/anyrev-decouple.db LISTEN_ADDR=:18083 /tmp/anyrev-decouple &
PID=$!
sleep 0.5
curl -sS 'http://127.0.0.1:18083/api/admin/metrics?window=1m'
curl -sS 'http://127.0.0.1:18083/api/admin/metrics/series?window=1m'
curl -sS -i 'http://127.0.0.1:18083/api/admin/metrics/series?window=bad'
kill "$PID"
rm -f /tmp/anyrev-decouple /tmp/anyrev-decouple.db*
```

Expected:

- metrics list returns `[]` on no traffic
- metrics series returns 60 points
- invalid window returns `400` and `{"error":"invalid window"}`

Quota exhaustion smoke requires a registered channel adapter. If no adapter is available, keep it as unit/integration tests around `Pool` and `ProxyHandler` with fakes.

## Phase 6 — Final Check

```bash
go test ./...
go vet ./...
go build ./cmd/gateway
cd webui && npm run lint && npm run type-check && npm run build
```

Review checklist:

- [ ] no generic-layer provider ID branches
- [ ] buffered and streaming paths both use the usage recording boundary
- [ ] FreeBuff finalizer and stream rewriter tests still pass
- [ ] no API wire contract drift
- [ ] no frontend direct API calls from pages
- [ ] no new runtime deps
- [ ] generated `web/index.html` is fresh if frontend changed

## Rollback Notes

This should be a behavior-preserving refactor. Rollback is normal git revert of touched source files. No database rollback is expected because this task should not add migrations.
