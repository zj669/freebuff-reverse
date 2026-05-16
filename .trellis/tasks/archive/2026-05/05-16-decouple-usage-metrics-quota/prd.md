# Decouple Usage Metrics And Quota Boundaries

## Origin

The user asked whether Aether's token counting, dashboard charting, and account quota tracking are decoupled, and whether `any-reverse` should follow that style instead of letting the current implementation accumulate cross-cutting logic in orchestration, accounts, metrics, API handlers, and UI pages.

Reference project inspected locally: `/home/zj669/repo/Aether`.

The current `any-reverse` feature set already works as a v1 implementation:

- optional `channels.TokenCounter`
- optional `channels.StreamAdapter`, `channels.StreamRewriter`, and `channels.Finalizer`
- `request_logs.tokens_in/tokens_out`
- `internal/metrics.Aggregator`
- account quota fields and gate
- `GET /api/admin/metrics`
- `GET /api/admin/metrics/series`
- Accounts and Overview UI
- `freebuff.Adapter` now implements provider-owned request preparation, streaming, finalization, and buffered token usage parsing.

This task is a follow-up architecture refactor. It should preserve behavior while moving the usage/metrics/quota logic behind explicit boundaries.

## Goal

Split token usage parsing, usage recording, metrics aggregation, quota gate/debit, and dashboard read models into deliberately named subsystems so provider-specific behavior stays provider-owned and orchestration remains lifecycle-only.

The target shape borrows the useful Aether idea without copying its full scale:

```text
provider adapter owns provider grammar
        │
        ▼
standardized usage event
        │
        ▼
usage recorder / sinks
        ├── request log sink
        ├── metrics sink
        └── quota debit sink

quota gate remains a pre-request eligibility check,
but period math and debit accounting live behind a quota service.
```

## Confirmed Facts

- Aether is decoupled around a canonical usage model:
  - `crates/aether-usage-runtime/src/usage_mapper.rs` maps OpenAI/Gemini/Claude-specific response fields into standardized token usage.
  - `crates/aether-usage-runtime/src/write.rs` writes usage events through a recorder/worker path instead of making the proxy runner own every side effect.
  - `crates/aether-data/schema/logical/006_usage.toml` defines a persistent usage ledger plus stats rollups.
  - `frontend/src/utils/providerKeyQuota.ts` normalizes provider-specific quota snapshots for display.
- Current `any-reverse` intentionally shipped a lightweight v1:
  - in-memory metrics, no persistent usage ledger
  - quota fields on `accounts`
  - runner calls `TokenCounter`, writes logs, updates metrics, and passes quota debit deltas on the buffered path
  - streaming execution has a separate `ExecuteStream` path with `StreamAdapter`, `StreamRewriter`, and `Finalizer`
  - API handler reads the aggregator directly
  - frontend draws a lightweight SVG trend chart without new deps
- FreeBuff materially affects this refactor:
  - `internal/channels/freebuff` owns FreeBuff/OpenAI/Anthropic grammar, which matches the target boundary.
  - `internal/orchestration.Runner.ExecuteStream` currently has its own log/metrics/quota fanout. The decoupling task must cover stream completion too, not only `Execute`.
- The project spec already encodes the provider boundary principle in `.trellis/spec/backend/provider-integration-boundaries.md`: adapters own provider grammar; runner owns lifecycle; transport owns mechanics only.

## Requirements

1. **Provider grammar boundary**
   - Provider-specific token parsing must live in provider adapter packages, not in `internal/orchestration`, `internal/api`, `internal/transport`, or UI code.
   - Keep optional capability style. Do not make all adapters implement token counting unless they need it.
   - Any new token usage shape must be provider-neutral and extensible enough for:
     - input tokens
     - output tokens
     - cache creation/read tokens
     - reasoning tokens
     - unknown/unavailable usage

2. **Usage event boundary**
   - Introduce an explicit usage event/read model layer so `Runner.Execute` and `Runner.ExecuteStream` do not manually know every accounting side effect.
   - Runner should assemble or receive a provider-neutral usage result, then call one recorder/fanout boundary.
   - The streaming path must record after the stream pump reaches a terminal outcome, because success/failure is only known after body forwarding or rewrite completes.
   - The recorder path owns fanout to:
     - request log token fields
     - in-memory metrics
     - quota debit
   - Behavior must remain backward compatible with existing logs and metrics endpoints.

3. **Quota boundary**
   - Quota period math, rollover, exhaustion decisions, and debit calculation should live behind a small service/helper boundary.
   - `accounts.Pool` may still perform the pre-request gate, but it should not become the long-term home for all quota accounting rules.
   - Preserve the existing external contract:
     - exhausted quota maps to HTTP 503
     - body is `{"error":"quota exceeded"}`
     - configured periods remain `day`, `week`, `month`
     - UTC alignment remains unchanged

4. **Metrics/dashboard boundary**
   - `internal/api` should depend on a read interface or service for metrics snapshots/series, not on concrete aggregator internals where avoidable.
   - Existing wire contracts stay stable:
     - `GET /api/admin/metrics?window=1m|1h`
     - `GET /api/admin/metrics/series?window=1m|1h`
   - UI continues to use service/store boundaries and must not call `apiClient` directly from pages.

5. **No provider-specific branches in generic layers**
   - No checks like `adapter.ID() == "openai"` or `adapter.ID() == "freebuff"` inside:
     - `internal/api`
     - `internal/orchestration`
     - `internal/transport`
     - `internal/metrics`
     - frontend dashboard rendering

6. **Scope control**
   - Do not copy Aether's full persistent usage ledger in this task unless a later design step proves it is required.
   - A persistent `usage` table / rollups can be documented as a future phase, but this task's MVP is clean boundaries with current behavior preserved.

## Acceptance Criteria

- [ ] `Runner.Execute` no longer directly fans out token accounting to multiple concrete systems; it calls a single usage-recording boundary or a similarly explicit service.
- [ ] `Runner.ExecuteStream` records through the same boundary after terminal stream pump outcome; it does not keep a separate bespoke log/metrics/quota fanout path.
- [ ] Provider-specific token extraction remains adapter-owned through an optional capability. Generic layers contain no provider ID branches.
- [ ] FreeBuff streaming/finalizer behavior remains intact and provider grammar stays under `internal/channels/freebuff`.
- [ ] Quota period math and debit logic are factored behind a named boundary with focused tests.
- [ ] Metrics snapshot/series endpoints keep their existing JSON shapes and status-code behavior.
- [ ] Account quota CRUD wire format is unchanged.
- [ ] Existing Accounts and Overview UI behavior remains unchanged, including the trend chart.
- [ ] No new backend runtime dependency is added.
- [ ] No new frontend runtime dependency is added.
- [ ] `go test ./...` passes.
- [ ] `go vet ./...` passes.
- [ ] `go build ./cmd/gateway` passes.
- [ ] `cd webui && npm run lint && npm run type-check && npm run build` passes.
- [ ] `GET /api/admin/metrics/series?window=1m` still returns a 60-point series.
- [ ] Invalid metrics window still returns `400` with `{"error":"invalid window"}`.
- [ ] Quota exhaustion still returns `503` with `{"error":"quota exceeded"}`.

## Out Of Scope

- Implementing provider-specific token counters for concrete providers.
- Adding a persistent Aether-style usage ledger and hourly/daily rollups.
- Adding pricing/cost settlement.
- Adding WebSocket/SSE live metrics.
- Changing the frontend visual design beyond preserving current behavior.
- Renaming public API endpoints.

## Open Product Question

Default recommendation: implement this as a behavior-preserving refactor first. Do not expand into persistent usage history or cost accounting in this task.

The only product decision that may matter before implementation is whether to add Aether-style persisted usage history now. Recommended answer: **not now**. Keep it as a later task after provider integrations start producing real usage volume.
