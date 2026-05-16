# Implementation Plan

## Pre-Implementation

- Read backend specs:
  - `.trellis/spec/backend/provider-integration-boundaries.md`
  - `.trellis/spec/backend/admin-usage-analytics.md`
  - `.trellis/spec/backend/database-guidelines.md`
  - `.trellis/spec/backend/quality-guidelines.md`
- Run GitNexus impact analysis before editing touched symbols.
- Locate existing request log, usage event, orchestration, and FreeBuff stream conversion code before editing.

## Ordered Work

1. Add phase timing storage.
   - Extend request log entry structs with phase metadata.
   - Add `phase_timings_json` to schema and SQLite migration path.
   - Update insert/list scan code.
   - Add storage round-trip tests.

2. Add admin usage exposure.
   - Extend usage event DTOs with phase timing metadata.
   - Preserve old-row compatibility.
   - Add API serialization tests.

3. Add generic timing trace.
   - Implement a small request-scoped trace helper.
   - Record session acquisition, prepare, transport TTFB, finalize, stream pump, and total timing from orchestration.
   - Export sanitized timing metadata to logs.

4. Add FreeBuff first-content timing.
   - Thread trace access into FreeBuff stream conversion.
   - Record first semantic content, not synthetic message start.
   - Add stream converter tests.

5. Verify.
   - Run targeted package tests.
   - Run `go test ./...` if the local environment allows it.

## Validation Targets

- Old request logs without phase JSON still load.
- New rows round-trip timing metadata.
- Admin usage events serialize phase data.
- First response and first content have distinct meanings.
- Token/accounting behavior is unchanged.
