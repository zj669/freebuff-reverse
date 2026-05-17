# Design: System Logs for Auto-Login Progress

## Architecture

Add a new backend package, `internal/systemlogs`, rather than extending `internal/logs`.

Reasoning:

- `internal/logs` is request/audit logging for proxied API traffic and powers `/api/admin/logs`.
- System logs are operator events for background jobs and application subsystems.
- Keeping them separate avoids overloading fields such as `method`, `path`, `status`, and `response_class`.

## Storage

Add a SQLite table:

```sql
CREATE TABLE IF NOT EXISTS system_logs (
    id            TEXT PRIMARY KEY,
    level         TEXT NOT NULL,
    component     TEXT NOT NULL,
    event         TEXT NOT NULL,
    message       TEXT NOT NULL,
    job_id        TEXT,
    metadata_json TEXT,
    created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_logs_created ON system_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_component_time ON system_logs(component, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_job_time ON system_logs(job_id, created_at DESC);
```

`metadata_json` stores small sanitized details such as imported count, failure count, proxy id, browser, and first failure. It must not store raw credentials or full proxy URLs.

## Backend Contracts

Introduce `systemlogs.Entry`:

```go
type Entry struct {
    ID        string         `json:"id"`
    Level     string         `json:"level"`
    Component string         `json:"component"`
    Event     string         `json:"event"`
    Message   string         `json:"message"`
    JobID     string         `json:"job_id,omitempty"`
    Metadata  map[string]any `json:"metadata,omitempty"`
    CreatedAt int64          `json:"created_at"`
}
```

Suggested levels: `info`, `warn`, `error`.

Suggested auto-login component and event names:

- component: `freebuff_auto_login`
- events:
  - `job_accepted`
  - `proxy_resolved`
  - `sidecar_started`
  - `sidecar_completed`
  - `job_completed`
  - `job_failed`

Expose admin query endpoint:

```text
GET /api/admin/system-logs?component=freebuff_auto_login&job_id=<id>&level=error&limit=100
```

Return `[]systemlogs.Entry`, never `null`.

## Auto-Login Integration

Inject `*systemlogs.Repo` into `AdminHandler` through an option such as `WithSystemLogsRepo`.

The background auto-login job should append events at safe points:

- after job id creation
- after proxy id resolution, using proxy id / redacted URL only
- before sidecar process start
- when sidecar returns a parsed summary
- when the job terminal state is saved

The sidecar currently prints human logs to stdout before the JSON summary. For this task, do not parse unstructured stdout into many UI events unless it can be done safely. The minimum design records backend lifecycle events plus parsed summary / failure details.

## Frontend Contracts

Add:

- `webui/src/types/systemLog.ts`
- `webui/src/services/api/systemLogs.ts`
- `webui/src/stores/useSystemLogsStore.ts`

The UI presents system logs inside the existing FreeBuffReverse information architecture as a `System Logs` panel on `Settings`, because these are application/operator events, while `Traffic` already owns request diagnostics.

The auto-login dialog should show progress for the current `job_id` by querying `systemLogsApi.list({ component: 'freebuff_auto_login', job_id })`, or provide a visible action that filters the Settings system-log panel to that job.

## Sanitization

Before writing any system log entry:

- Do not include `req.Credentials`.
- Do not include `req.Proxy` if it contains credentials; use proxy id, redacted proxy URL, or proxy name.
- Reuse existing redaction helpers for auto-login failure strings where applicable.
- Truncate error/message fields to bounded lengths before persistence if the source is external.

## Compatibility And Migration

Fresh installs get the table from `internal/storage/schema.sql`.

Existing installs get indexes/table from additive migration logic in `internal/storage/sqlite.go`. Since the table is new, use `CREATE TABLE IF NOT EXISTS` in the startup migration path instead of only column migrations.

## Operational Notes

Retain `log.Printf` for process/container visibility, but treat persisted system logs as the UI-facing source of truth.

Do not introduce `slog` or a third-party logging dependency for this task.
