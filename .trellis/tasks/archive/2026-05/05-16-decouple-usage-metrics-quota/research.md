# Research — Aether Usage / Metrics / Quota Boundaries

## Files Inspected

Aether backend:

- `/home/zj669/repo/Aether/crates/aether-usage-runtime/src/usage_mapper.rs`
- `/home/zj669/repo/Aether/crates/aether-usage-runtime/src/record.rs`
- `/home/zj669/repo/Aether/crates/aether-usage-runtime/src/write.rs`
- `/home/zj669/repo/Aether/crates/aether-usage-runtime/src/worker.rs`
- `/home/zj669/repo/Aether/crates/aether-data-contracts/src/repository/usage/types.rs`
- `/home/zj669/repo/Aether/crates/aether-data-contracts/src/repository/quota/types.rs`
- `/home/zj669/repo/Aether/crates/aether-data/schema/logical/006_usage.toml`
- `/home/zj669/repo/Aether/crates/aether-data/schema/drivers/sqlite/baseline/006_usage.sql`
- `/home/zj669/repo/Aether/crates/aether-data/src/repository/quota/sqlite.rs`

Aether frontend:

- `/home/zj669/repo/Aether/frontend/src/views/shared/Dashboard.vue`
- `/home/zj669/repo/Aether/frontend/src/api/dashboard.ts`
- `/home/zj669/repo/Aether/frontend/src/components/charts/LineChart.vue`
- `/home/zj669/repo/Aether/frontend/src/components/charts/BarChart.vue`
- `/home/zj669/repo/Aether/frontend/src/components/stats/QuotaProgressCard.vue`
- `/home/zj669/repo/Aether/frontend/src/utils/providerKeyQuota.ts`
- `/home/zj669/repo/Aether/frontend/src/features/pool/utils/quota-selectors.ts`

## Findings

Aether is decoupled, but it is decoupled for a larger product surface than `any-reverse` currently needs.

### Token counting

`usage_mapper.rs` maps provider-specific fields into a standardized usage shape.

Examples:

- OpenAI:
  - `prompt_tokens`
  - `completion_tokens`
  - `input_tokens`
  - `output_tokens`
  - `prompt_tokens_details.cached_tokens`
  - `completion_tokens_details.reasoning_tokens`
- Gemini:
  - `usageMetadata.promptTokenCount`
  - `usageMetadata.candidatesTokenCount`
  - `usageMetadata.cachedContentTokenCount`
- Claude/Anthropic:
  - `input_tokens`
  - `output_tokens`
  - `cache_creation_input_tokens`
  - `cache_read_input_tokens`

The key pattern: provider grammar is not in the generic request runner.

### Usage recording

`write.rs` and `worker.rs` show a recorder/worker path. Usage events are written via repositories and can later feed dashboards and settlement.

The key pattern: one usage event fanout path, rather than the proxy runner directly knowing every accounting destination.

### Usage storage

`006_usage.toml` and sqlite baseline define a durable `usage` ledger plus rollups such as hourly/daily stats.

This is useful later, but not necessary for the current `any-reverse` MVP. Current in-memory metrics are intentionally lightweight and acceptable.

### Quota tracking

Aether has two quota ideas:

- provider/account billing quota fields such as `monthly_quota_usd`, `monthly_used_usd`, reset metadata
- provider-specific `status_snapshot.quota.windows` for Codex/Kiro/ChatGPT Web/Antigravity/Gemini CLI display

The frontend normalizes these through `providerKeyQuota.ts`, so UI lists do not need each provider's raw quota schema.

The key pattern: provider-specific quota display grammar is normalized outside generic page rendering.

## Recommendation For `any-reverse`

Do not port Aether wholesale.

Do port the boundary style:

- adapter-owned provider token parsing
- provider-neutral usage event
- usage recorder/fanout boundary
- quota service/helper boundary
- metrics read interface
- frontend store/service boundary remains unchanged

Persistent usage history, billing settlement, and provider quota snapshots should be future tasks after provider integrations create real demand.

## FreeBuff Completion Check

After the FreeBuff task landed, the current implementation includes:

- `_ "any-reverse/internal/channels/freebuff"` imported from `cmd/gateway/main.go`
- `internal/channels/freebuff.Adapter`
- provider-owned `PrepareOutbound`
- provider-owned `PrepareStreamOutbound`
- provider-owned `RewriteStream`
- provider-owned `Finalize`
- provider-owned `TokenUsage`
- generic `Runner.ExecuteStream`
- generic `Transport.DoStream`

This does not block the decoupling task. It changes the task from a buffered-only refactor into a buffered-plus-streaming refactor. The correct implementation must not regress stream finalization or stream rewrite behavior.
