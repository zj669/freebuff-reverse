# Implementation Plan

## Pre-Implementation

- Read session manager and FreeBuff adapter tests.
- Run GitNexus impact analysis before editing session acquisition symbols.

## Ordered Work

1. Add failing tests for full first session plus another eligible account/session.
2. Refactor acquisition candidate evaluation so all immediate-capacity sessions are checked before waiting.
3. Add create-eligible-session attempt before `wait_on_full` blocking when provider policy allows it.
4. Preserve wait behavior when no alternative exists.
5. Run existing FreeBuff active premium protection tests.
6. Run targeted session tests and `go test ./...`.

## Validation Targets

- No unnecessary wait on one saturated session.
- Existing quota/cooldown/provider constraints still apply.
- Lease release is exact once on success, wait timeout, prepare failure, and acquisition failure.
