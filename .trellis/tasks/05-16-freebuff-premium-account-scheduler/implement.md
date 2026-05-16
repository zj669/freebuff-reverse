# Implementation Plan

## Pre-Implementation

- Complete or stub phase timing/reason-code plumbing.
- Read FreeBuff model grouping, quota snapshot, upstream session repo, session manager, and account pool code.
- Run GitNexus impact analysis before editing scheduler/acquisition/provider symbols.

## Ordered Work

1. Add scheduler config shape and defaults.
2. Add state derivation from accounts, runtime sessions, quota snapshots, and upstream session records.
3. Implement current-window premium history detection.
4. Implement premium admission core/max/queue/burst/reject behavior.
5. Implement premium burn-down account selection.
6. Implement low-tier pool and unlimited overflow borrowing.
7. Implement borrowed unlimited reclaim for admitted premium.
8. Add quota reset refresh and small-account-pool defaults.
9. Add reason-code logging/state exposure.
10. Add tests for all admission, pool transition, selection, and failure-classification paths.
11. Verify with targeted tests and `go test ./...`.

## Validation Targets

- Premium capacity is protected without starving unlimited models.
- Fresh premium accounts are preserved under normal premium demand.
- Low-tier traffic can still start when premium demand reaches max.
- Capacity rejection is explicit `429`.
- Scheduler decisions are explainable from logs/admin state.
- Session remaining lifetime is reported for visibility but does not block active matching premium session reuse.
