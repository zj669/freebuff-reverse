# FreeBuff async side effects

## Goal

Move non-essential FreeBuff side effects off the request critical path while preserving request accounting, lease release correctness, and operator visibility.

This is phase 2 of `05-16-freebuff-call-latency-phase-timing`.

## Scope

- ADS enqueue/execution.
- FreeBuff finalization enqueue or bounded finalization.
- Background queue limits, timeout behavior, and sanitized process logs.
- Tests proving slow ADS/finalization no longer blocks the main request path beyond the configured bound.

Out of scope:

- Changing account/session selection.
- Premium admission and dual-pool scheduling.
- Transport reuse.

## Requirements

- ADS calls are best-effort and must not block `PrepareOutbound` or `PrepareStreamOutbound` beyond bounded enqueue cost.
- ADS failures must not fail the main model request.
- Finalization should return after enqueue or after a strict bounded fallback, without holding stream completion hostage to slow remote run accounting.
- Finalization must copy immutable data before enqueue and must not capture mutable lease/session state unsafely.
- Async workers must use bounded queues or semaphores.
- Queue full behavior must be explicit:
  - ADS may drop or coalesce and log sanitized diagnostics.
  - finalization must either run a short inline fallback or log a high-signal dropped-finalizer event.
- Async work must respect shutdown/cancellation rules and avoid goroutine leaks.
- No credentials, bearer tokens, raw prompts, or encrypted credentials may be logged.

## Acceptance Criteria

- [ ] Slow ADS transport does not materially delay outbound request preparation.
- [ ] ADS queue saturation does not block model calls.
- [ ] Slow FreeBuff finalization does not delay stream completion beyond the configured bound.
- [ ] Request logs still record main request success/failure and phase metadata.
- [ ] Async ADS/finalization errors are visible in sanitized process logs.
- [ ] Lease release and usage accounting still happen exactly once.
- [ ] Tests cover enqueue, queue full, async error logging, and shutdown/bounded behavior.

## Notes

- This phase should use phase timing from phase 1 to prove tail latency reduction.
