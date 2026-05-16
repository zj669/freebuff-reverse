# FreeBuff phase timing observability

## Goal

Add durable, request-scoped phase timing for FreeBuff calls so slow requests can be diagnosed by phase instead of only by total latency.

This is phase 1 of `05-16-freebuff-call-latency-phase-timing` and must land before behavior-changing optimizations.

## User Value

- Operators can distinguish session wait, FreeBuff setup, upstream TTFB, first real content delay, stream generation, stream rewriting, finalization, and async enqueue overhead.
- Later scheduler and async changes can be evaluated with before/after data.
- Existing `latency_ms` and `first_response_ms` remain stable for current consumers.

## Scope

- Request log persistence.
- Admin usage event serialization.
- Generic timing trace plumbing.
- FreeBuff stream first-content measurement.
- Tests for storage/API/stream timing behavior.

Out of scope:

- Making ADS or finalization async.
- Changing account/session selection.
- Adding premium admission policy.
- Transport reuse.

## Requirements

- Add a nullable request-log phase timing field, preferably `phase_timings_json`.
- Persist phase timings for successful, failed, streaming, and buffered calls when available.
- Expose phase timings through `/api/admin/usage/events` without breaking rows that do not have timing metadata.
- Keep existing `latency_ms`, `first_response_ms`, token fields, quota accounting, and response classification behavior unchanged.
- Add a generic request timing helper usable by orchestration and provider code without importing FreeBuff-specific types into generic packages.
- Record at least:
  - `session_acquire_ms`
  - `prepare_total_ms`
  - `transport_ttfb_ms`
  - `first_content_ms`
  - `stream_pump_ms`
  - `stream_rewrite_ms`
  - `finalize_ms`
  - `async_enqueue_ms`
  - `total_ms`
- FreeBuff-specific phases may include:
  - `freebuff_ads_ms`
  - `freebuff_ads_async`
  - `freebuff_run_setup_ms`
  - `freebuff_finalize_async`
- `first_response_ms` must continue to mean upstream response headers.
- `first_content_ms` must mean first semantic assistant content, not synthetic Anthropic `message_start`.
- Phase metadata must not include credentials, raw prompts, bearer tokens, or encrypted credential payloads.

## Acceptance Criteria

- [x] SQLite schema and migrations support old rows and new `phase_timings_json` rows.
- [x] Request log insert/list paths round-trip phase timing metadata.
- [x] `/api/admin/usage/events` includes phase timing metadata for new rows and safe empty/omitted metadata for old rows.
- [x] Streaming `/v1/messages` records `first_response_ms` and `first_content_ms` separately.
- [x] Anthropic stream conversion does not count synthetic `message_start` as first real content.
- [x] Buffered calls can record session acquisition, prepare, transport TTFB, finalize, and total timing where those phases exist.
- [x] Tests cover storage, admin API serialization, and FreeBuff first-content timing.
- [x] No sensitive values are written into timing JSON.

## Notes

- This phase is intentionally additive and should be safe to ship before any performance behavior changes.
- Implemented on 2026-05-16.
- Validation: `go test ./internal/phasetiming ./internal/storage ./internal/logs ./internal/usage ./internal/api ./internal/orchestration ./internal/channels/freebuff`; `go test ./...`.
- GitNexus `detect_changes(scope=all)` reported critical blast radius because the additive trace path touches request orchestration, FreeBuff stream rewriting, usage events, and storage initialization. No behavior-changing scheduler logic was changed in this phase.
