# System logs for auto login progress

## Goal

Give the operator a first-class system log view inside the admin console so background FreeBuff GitHub auto-login progress can be inspected without SSH or `docker logs`.

The immediate user problem is that automatic login now runs in the background, but progress and failure details are only visible through process logs or a final job result. Operators need to see each meaningful auto-login step, especially proxy / Camoufox / GitHub / FreeBuff stages, from the web UI.

## Confirmed Facts

- The current `/api/admin/logs` endpoint is request/audit logging backed by `request_logs`; it records proxied model/API requests, not system events.
- The backend already emits some process logs with `log.Printf`, but those are only visible through container logs and are not persisted as admin-console data.
- Auto-login has a background job API in the current working tree:
  - `POST /api/admin/freebuff/accounts/github-auto-login` returns a `job_id`.
  - `GET /api/admin/freebuff/accounts/github-auto-login/{jobID}` polls final job state.
- The latest observed auto-login failure was `Failed to get IP address`, returned by the sidecar as a failed account result after Camoufox geoip / outlet IP probing. The user explicitly said not to disable Camoufox geoip probing.
- Frontend product navigation is constrained to the five FreeBuffReverse top-level routes: Dashboard, Account Pools, Sessions, Traffic, Settings. A new sixth top-level route should not be added.
- The project uses SQLite schema initialization plus additive migrations in `internal/storage/sqlite.go`.

## Requirements

- Add a persistent system log facility separate from request logs.
- Expose admin-only API(s) for querying system logs by at least category/component, level, optional job ID, and limit.
- Record FreeBuff GitHub auto-login job progress into system logs, including:
  - job accepted / started
  - resolved proxy binding, if a proxy is selected, without exposing full proxy credentials
  - sidecar launch
  - sidecar completion summary
  - final success / partial failure / failure
  - sanitized error details such as `Failed to get IP address`
- Preserve secret hygiene:
  - no GitHub password
  - no TOTP seed
  - no FreeBuff token
  - no full proxy password
  - no raw credential input
- Surface the logs in the web UI so the operator can inspect recent system events and auto-login job progress.
- Make auto-login UI able to show logs related to the current job, or provide a clear path/filter to view them.
- Keep request logs and system logs conceptually separate in API types, storage schema, frontend services, and UI copy.
- Keep Camoufox `geoip=True` behavior unchanged.
- Keep generated `web/index.html` updated only through `npm run build`.

## Acceptance Criteria

- [ ] A new SQLite-backed system log store persists events across process restarts.
- [ ] Existing databases get the new table/indexes through startup schema/migration without manual DB reset.
- [ ] `GET /api/admin/system-logs` (or equivalent agreed endpoint) returns an empty JSON array when there are no events.
- [ ] The system-log response has stable fields for `id`, `level`, `component`, `event`, `message`, `job_id`, `metadata`, and `created_at`.
- [ ] Auto-login job execution writes multiple progress events during a run and writes a terminal event with imported/failure counts.
- [ ] Auto-login failure details visible in final job state are also visible in system logs after sanitization.
- [ ] System logs never include GitHub passwords, TOTP seeds, FreeBuff tokens, full proxy URLs with credentials, cookies, authorization headers, or raw credential input.
- [ ] The admin UI has a system-log view or panel that can refresh, filter auto-login events, and show job-related details.
- [ ] The current auto-login dialog or result area links to, filters, or embeds logs for the current `job_id`.
- [ ] Backend tests cover log persistence/querying and auto-login log emission.
- [ ] Frontend type-check, lint, and build pass.
- [ ] Full validation includes `go test ./...`, `go vet ./...`, `npm run lint`, `npm run type-check`, and `npm run build`.

## Out Of Scope

- Do not disable or bypass Camoufox geoip probing.
- Do not create a new sixth primary navigation route unless the user explicitly overrides the current FreeBuffReverse navigation contract.
- Do not merge system events into `request_logs`.
- Do not implement live WebSocket/SSE streaming unless planning later decides polling is insufficient.
- Do not expose raw container stdout/stderr wholesale; record structured, sanitized application events.

## Decisions

- Place the system-log UI in the existing Settings page. The auto-login dialog may show the current job's compact progress, but the durable log browsing surface belongs in Settings.
