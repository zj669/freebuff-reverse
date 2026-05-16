# Implementation Plan

## Ordered Work

1. [x] Measure control-plane phase timings after phase 1.
2. [x] Implement request-scoped transport reuse with provider-owned, account-scoped profile keys.
3. [x] Add timeout/close tests if reuse is implemented.
4. [x] Keep a config gate if provider acceptance risk is unclear.
5. [x] Add scheduler simulation inputs and deterministic outputs.
6. [x] Replay at least two default configurations.
7. [x] Document recommended defaults and trade-offs.
8. [x] Add optional admin/debug rendering only if backend state is already available.

## Validation Targets

- Transport behavior is measured, not assumed.
- Scheduler defaults are chosen from replay/simulation data.
- Debug output remains sanitized.
