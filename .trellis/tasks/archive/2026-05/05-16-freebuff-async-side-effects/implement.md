# Implementation Plan

## Pre-Implementation

- Ensure phase timing observability is implemented or stubbed enough to record async enqueue cost.
- Run GitNexus impact analysis before editing FreeBuff adapter/finalizer symbols.

## Ordered Work

1. Add bounded async worker infrastructure for FreeBuff side effects.
2. Move ADS calls to async enqueue.
3. Add ADS queue full/drop logging and tests.
4. Refactor finalization to copy immutable payload and enqueue bounded work.
5. Add finalization queue full fallback behavior.
6. Add tests for slow ADS, slow finalization, queue saturation, and lease/accounting correctness.
7. Verify with targeted tests and `go test ./...`.

## Validation Targets

- Main request path pays enqueue cost, not ADS remote call latency.
- Stream completion is not blocked by slow run finalization.
- Async workers are bounded and do not leak goroutines under load.
