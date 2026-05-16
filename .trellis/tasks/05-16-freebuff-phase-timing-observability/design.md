# Technical Design

## Data Model

Add an additive nullable request log column:

```sql
phase_timings_json TEXT
```

The value is a JSON object with stable snake_case keys and integer millisecond values. Boolean flags may be used for async/enqueue behavior.

Example:

```json
{
  "session_acquire_ms": 12,
  "prepare_total_ms": 822,
  "freebuff_ads_ms": 0,
  "freebuff_ads_async": true,
  "freebuff_run_setup_ms": 610,
  "transport_ttfb_ms": 3412,
  "first_content_ms": 3920,
  "stream_pump_ms": 18422,
  "stream_rewrite_ms": 71,
  "finalize_ms": 2,
  "total_ms": 22910
}
```

Keep `latency_ms` and `first_response_ms` semantics unchanged.

## Timing Trace

Create a small request-scoped timing helper in generic code. It should:

- record duration by phase name;
- record first-occurrence timestamps relative to request start;
- export a defensive JSON-safe map;
- be safe for stream callbacks and provider code to update.

The trace can be carried through context or an existing request-scoped orchestration object. Generic orchestration owns generic phases. FreeBuff owns FreeBuff-specific phases.

## First Content

For Anthropic stream conversion, `first_content_ms` should be set when the converter emits the first meaningful content delta, such as text, thinking, or tool input. Synthetic `message_start` and other framing-only events must not count.

For OpenAI-compatible streams, record the first meaningful upstream `data:` delta when the existing stream pipeline can identify it safely.

## Admin API

The admin usage event response should include phase timings as metadata. Old rows should serialize as `{}` or omit the field consistently.

## Compatibility

- Storage migration is additive.
- Existing API consumers should continue to receive current fields.
- Existing request log rows remain readable.
- Timing JSON must be sanitized and must not contain prompts, credentials, tokens, or raw upstream payloads.
