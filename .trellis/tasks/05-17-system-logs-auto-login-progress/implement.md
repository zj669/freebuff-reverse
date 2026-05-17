# Implementation Plan

## Phase 1: Backend System Log Store

- Add `internal/systemlogs` with `Entry`, `Query`, `Repo.Append`, and `Repo.List`.
- Decide whether system logs need buffering. Recommended: direct insert for this low-volume operator-event path, or a small repo-local buffer only if matching `internal/logs` is simpler. Do not block hot proxy request paths.
- Add `system_logs` table and indexes to `internal/storage/schema.sql`.
- Add startup migration logic in `internal/storage/sqlite.go` for existing databases.
- Add unit tests for empty list, append/list, filters, limit clamping, and metadata JSON round-trip.

## Phase 2: Admin API

- Inject system log repo into `AdminHandler`.
- Add `GET /api/admin/system-logs`.
- Support filters: `component`, `level`, `job_id`, and `limit`.
- Return `[]` when no logs exist.
- Add API handler tests for query filters and no nil slices.

## Phase 3: Auto-Login Event Emission

- Emit auto-login system events in `internal/api/freebuff_auto_login_handler.go`.
- Include `job_id`, `component=freebuff_auto_login`, stable event names, human-readable messages, and small sanitized metadata.
- Ensure failures from the sidecar summary, including `Failed to get IP address`, are captured in terminal system logs.
- Add tests using the existing fake sidecar script to assert progress/terminal log records are written and secrets are absent.

## Phase 4: Frontend API, Store, And UI

- Add system-log types, service object, and Zustand store.
- Add a `System Logs` panel in Settings.
- Add filters or quick actions for auto-login events and job id.
- Connect the GitHub auto-login dialog/result state to current-job logs, either by embedding a compact log list or by a clear view/filter action.
- Update `zh-CN` copy.

## Phase 5: Validation

- `go test ./...`
- `go vet ./...`
- `npm run lint`
- `npm run type-check`
- `npm run build`
- Rebuild/restart Docker if implementation is completed in this session.
- Use Chrome DevTools to verify:
  - system log panel renders
  - invalid auto-login input creates visible job logs
  - network calls use the new endpoint
  - console has no new application errors

## Risk / Rollback Points

- Schema migration is the main persistence risk. Keep it additive and idempotent.
- Log sanitization is the main security risk. Add tests that search response/log JSON for known secret substrings.
- Frontend navigation must preserve the five-route contract. Prefer Settings panel/tab over adding a top-level route.
- The current worktree already contains uncommitted proxy-pool and auto-login background-job changes. Do not revert unrelated files.
