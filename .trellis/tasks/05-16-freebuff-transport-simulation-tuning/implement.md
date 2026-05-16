# Implementation Plan

## Ordered Work

1. Measure control-plane phase timings after phase 1.
2. Prototype request-scoped transport reuse.
3. Add timeout/close tests if reuse is implemented.
4. Keep a config gate if provider acceptance risk is unclear.
5. Add scheduler simulation inputs and deterministic outputs.
6. Replay at least two default configurations.
7. Document recommended defaults and trade-offs.
8. Add optional admin/debug rendering only if backend state is already available.

## Validation Targets

- Transport behavior is measured, not assumed.
- Scheduler defaults are chosen from replay/simulation data.
- Debug output remains sanitized.
