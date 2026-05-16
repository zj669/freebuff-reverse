# Decouple Usage Metrics And Quota Boundaries — Design

## 1. Why Aether Is Decoupled

Aether has a clear separation of concerns:

```text
provider response grammar
  -> UsageMapper
  -> StandardizedUsage
  -> UsageEvent
  -> async writer / repository
  -> dashboard and quota read models
```

The important lesson is not "copy all of Aether". Aether is much larger: it has a persistent usage ledger, stats rollups, billing snapshots, async queue workers, provider key quota refreshers, and provider-specific quota windows.

The useful lesson for `any-reverse` is narrower:

- provider adapters parse provider-specific token/usage formats
- generic orchestration sees provider-neutral usage only
- accounting side effects fan out through an explicit boundary
- dashboard APIs read from read models, not from provider details
- quota display can normalize provider-specific snapshots without leaking those details into generic UI components

## 2. Current Coupling In `any-reverse`

Current v1 behavior is acceptable, but coupling is starting to appear:

```text
Runner.Execute
  -> type-assert TokenCounter
  -> calculate quota delta
  -> Pool.MarkResult
  -> metrics.Aggregator.Observe
  -> logs.Repo.Append via logResult

Runner.ExecuteStream
  -> PrepareStreamOutbound
  -> DoStream
  -> pump/rewrite stream
  -> Finalize
  -> Pool.MarkResult
  -> metrics.Aggregator.Observe
  -> logs.Repo.Append via logResult

AdminHandler
  -> concrete metrics.Aggregator

accounts.Pool
  -> slot selection
  -> cooldown state
  -> quota period rollover
  -> quota exhaustion detection
  -> quota debit via MarkResult
```

This works because the feature is still small. It becomes risky once provider integrations need richer usage formats, streaming finalization, retries, or provider-specific quota snapshots.

The completed FreeBuff work confirms the risk: the generic runner now has two lifecycle branches that both need finalization, lease release, quota debit, metrics, and logging. Provider grammar is correctly isolated in `internal/channels/freebuff`, but usage/accounting fanout is still duplicated in orchestration.

## 3. Target Boundaries

### 3.1 Provider Usage Capability

Keep the optional capability style, but make the returned data a named value instead of loose integers when expanding beyond current v1.

Candidate shape:

```go
package channels

type TokenUsage struct {
    InputTokens         int
    OutputTokens        int
    CacheCreationTokens int
    CacheReadTokens     int
    ReasoningTokens     int
    Known               bool
}

type TokenCounter interface {
    TokenUsage(req OutboundRequest, resp ResponseSnapshot) TokenUsage
}
```

Exact signatures can be adjusted during implementation to fit existing `OutboundRequest` / response values. The design constraint is stable: provider adapters own parsing; generic layers receive a provider-neutral token usage struct.

### 3.2 Usage Event

Add a small `internal/usage` package that defines the event crossing the orchestration/accounting boundary.

Candidate shape:

```go
package usage

type Event struct {
    ChannelID     string
    AccountID     string
    SessionID     string
    Method        string
    Path          string
    Stream        bool
    Status        int
    ResponseClass channels.ResponseClass
    LatencyMS     int64
    Tokens        channels.TokenUsage
    Error         string
    CreatedAt     int64
}

type Recorder interface {
    Record(Event)
}
```

`Runner.Execute` should become lifecycle-oriented:

```text
resolve adapter
acquire lease
prepare outbound
transport
classify
extract provider-neutral usage
release lease
record one usage event
```

For streaming, event recording happens after terminal pump outcome:

```text
resolve adapter
acquire lease
prepare stream outbound
stream transport
classify headers/preview
pump or rewrite stream
finalize
release lease
record one usage event
```

The runner should not need to know whether usage recording writes logs, updates metrics, or debits quota.

### 3.3 Usage Recorder / Fanout

Implement a synchronous in-process fanout for now:

```go
type Recorder struct {
    logs    LogSink
    metrics MetricsSink
    quota   QuotaDebitSink
}
```

Interfaces should be narrow and easy to fake in tests:

```go
type LogSink interface {
    Append(logs.Entry)
}

type MetricsSink interface {
    Observe(channelID, accountID string, tokens int)
}

type QuotaDebitSink interface {
    Debit(accountID string, amount int64)
}
```

Do not introduce a goroutine/queue in this task. Aether uses an async usage worker because it has higher write complexity. `any-reverse` can keep synchronous fanout until real traffic demonstrates the need for buffering.

Stream token usage may remain unknown in the MVP. The event must still be recorded with `Tokens.Known == false`, so RPM/logging/quota request-level behavior remains stable.

### 3.4 Quota Service

Move quota-specific period and debit rules behind a small boundary.

Candidate package: `internal/quota`.

Responsibilities:

- validate period
- calculate UTC bucket start/end
- determine whether an account quota is exhausted
- roll quota when due
- debit successful usage by request or token amount

`accounts.Pool` can continue to own slot selection, cooldowns, and concurrency. It should call a quota service for quota decisions instead of owning all period math long-term.

```go
type Gate interface {
    CheckAndRoll(account *accounts.Record, now time.Time) (Allowed, error)
}

type Debiter interface {
    Debit(accountID string, amount int64) error
}
```

Implementation detail: avoid import cycles. If `internal/quota` needs account fields, either:

- define a small quota input struct copied from account fields, or
- let `accounts` expose a quota helper subpackage internally.

The implementation plan should choose the least invasive option after checking actual imports.

### 3.5 Metrics Read Interface

`AdminHandler` should not need concrete aggregator internals. Use a narrow interface:

```go
type MetricsReader interface {
    Snapshot(time.Duration) []metrics.Row
    Series(time.Duration) metrics.Series
}
```

`metrics.Aggregator` can implement it. This preserves current runtime behavior while making the API layer depend on a contract.

### 3.6 Frontend Boundary

Frontend already follows the right pattern:

```text
OverviewPage -> useMetricsStore -> metricsApi -> apiClient
```

Keep this. The UI should not learn provider-specific quota/token schemas. Provider-specific display normalization, if needed later, belongs in a utility similar to Aether's `providerKeyQuota.ts`.

## 4. Data Flow After Refactor

```text
HTTP proxy request
  -> ProxyHandler
  -> Runner.Execute
  -> ChannelAdapter.PrepareOutbound
  -> Transport.Do
  -> ChannelAdapter.ClassifyResponse
  -> optional TokenCounter.TokenUsage
  -> usage.Event
  -> usage.Recorder
       -> logs sink
       -> metrics sink
       -> quota debit sink

HTTP streaming proxy request
  -> ProxyHandler
  -> Runner.ExecuteStream
  -> StreamAdapter.PrepareStreamOutbound
  -> StreamTransport.DoStream
  -> optional StreamRewriter during Pump
  -> optional Finalizer
  -> usage.Event
  -> usage.Recorder
       -> logs sink
       -> metrics sink
       -> quota debit sink

Admin dashboard
  -> AdminHandler.ListMetrics/ListMetricSeries
  -> MetricsReader
  -> metrics.Aggregator

Account selection
  -> accounts.Pool.ReserveSlot
  -> quota gate/check-roll boundary
  -> account selected or ErrQuotaExceeded
```

## 5. Migration / Compatibility

No schema changes are required for the boundary refactor itself. Existing columns remain:

- `request_logs.tokens_in`
- `request_logs.tokens_out`
- `accounts.quota_total`
- `accounts.quota_period`
- `accounts.quota_used`
- `accounts.quota_period_start`

No API endpoint shape changes are allowed in the MVP. Frontend rebuild must only reflect source changes.

## 6. Trade-Offs

### Do not copy Aether's persistent usage ledger now

Reason:

- current metrics are intentionally in-memory
- adding a ledger would be a product expansion, not a decoupling refactor
- persistent rollups need retention policy, migration, and UI time-range decisions

Decision: keep the ledger out of scope.

### Keep synchronous fanout for now

Reason:

- current log repo already buffers writes
- metrics aggregator is in-memory and cheap
- quota debit is one account update

Decision: no async worker in this task.

### Keep optional provider capability

Reason:

- avoids breaking adapter contract
- matches existing design
- lets non-LLM providers return no usage

Decision: keep optional sub-interface, improve return value only if necessary.

## 7. Risk Controls

- Run GitNexus impact before editing shared symbols:
  - `Runner.Execute`
  - `Runner.ExecuteStream`
  - `StreamExecution.Pump`
  - `accounts.Pool`
  - `AdminHandler`
  - `metrics.Aggregator`
- Refactor behind tests before changing behavior.
- Keep old endpoint contracts stable and verify with smoke tests.
- Avoid package cycles by designing interfaces before moving code.
- No provider ID branches in generic layers; grep for `adapter.ID()` and provider names before finishing.

## 8. Future Follow-Ups

If real provider integrations need Aether-scale features later, create separate tasks for:

- persistent `usage` ledger
- hourly/daily rollups
- provider quota snapshot refresh
- pricing/cost settlement
- usage retention and cleanup
