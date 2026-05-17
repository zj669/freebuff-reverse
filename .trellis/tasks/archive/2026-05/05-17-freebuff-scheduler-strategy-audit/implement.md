# Implementation Plan

## Phase 1: Context Refresh

- Read this task's `prd.md` and `design.md`.
- Read the archived scheduler/session/frontend PRDs listed in `design.md`.
- Read backend/frontend FreeBuffReverse specs.

## Phase 2: Backend Audit

- Inspect premium scheduler admission:
  - core ratio;
  - max ratio;
  - per-model queue/burst;
  - bounded wait and 429 translation.
- Inspect premium account ordering:
  - current-window touched first;
  - smallest positive remaining quota;
  - known quota over unknown;
  - fresh account preservation.
- Inspect low-tier scheduling:
  - low-tier first;
  - premium overflow order;
  - no current-window premium history first;
  - touched premium last.
- Inspect session manager:
  - existing same-key reuse before creation;
  - saturation fallback to another account/session;
  - wait-on-full fallback;
  - low-tier reclaim and premium preservation.

## Phase 3: API/UI Audit

- Inspect `/api/admin/freebuff/scheduler` response.
- Verify account score/status/reasons are backend-owned.
- Verify session selection score/reason/pool/state/reclaimability are backend-owned.
- Verify Account Pools and Sessions pages do not calculate scheduler score locally.

## Phase 4: Tests And Validation

- Run targeted backend tests:
  - `go test ./internal/channels/freebuff ./internal/session ./internal/accounts ./internal/api -count=1`
- Run full backend tests:
  - `go test ./... -count=1`
  - `go vet ./...`
- Run frontend checks:
  - `npm run type-check`
  - `npm run build`
- Run `git diff --check`.

## Phase 5: Report Or Fix

- If all requirements are implemented, report evidence.
- If narrow gaps are found, implement and add tests.
- If a gap requires redesign, record it with severity and recommended task split.
