# Logging Guidelines

> Two-track logging in `freebuff-reverse`: process logs (stdlib `log`) for operations, request_logs (DB) for audit.

---

## Overview

There are two distinct logging channels — do not confuse them:

| Channel | Goes to | Library | Purpose |
|---------|---------|---------|---------|
| **Process log** | stderr (via `log.Printf` / `log.Fatalf`) | `log` (stdlib) | Operator-facing: startup, shutdown, HTTP access line, fatal errors. Default destination is the terminal / systemd journal. |
| **Request log** | `request_logs` table in SQLite | `internal/logs.Repo` | Audit trail of every proxied request: channel, account, status, latency, response class. Queryable from `/api/admin/logs`. |

A new feature usually only needs to add a **request log entry** through `logs.Repo.Append(...)`. Touching the process logger is reserved for lifecycle events.

---

## Process Log (stdlib `log`)

### Allowed call sites

| Call | Where | Format |
|------|-------|--------|
| `log.Fatalf` | `cmd/gateway/main.go` only, during startup | `"<subsystem>: <err>"` |
| `log.Printf` | server lifecycle + access log middleware | see below |

### Format conventions

Process log lines have no explicit level prefix today. The format is positional and grep-friendly:

```
http GET /api/admin/channels -> 200 3ms
gateway: listening on :8080
gateway: shutting down
```

| Pattern | Used for | Example |
|---------|----------|---------|
| `<subsystem>: <message>` | lifecycle | `gateway: shutting down` |
| `http <method> <path> -> <status> <latency>ms` | every HTTP request | see `cmd/gateway/main.go:104` |
| `<subsystem>: <err>` | fatal startup error | `storage: open: ...` |

### Do not

- **Do not introduce `fmt.Println` / `os.Stdout.Write`**. Use `log.Printf` so logs share the same destination and prefix (date/time).
- **Do not log inside hot per-request paths** (`orchestration.Runner.Execute`, `session.Manager.Acquire`) — they call `logs.Repo.Append` instead. The only per-request process log is the access line in `withRequestLogger`.
- **Do not configure a logger globally** (`log.SetOutput`, `log.SetFlags`). The default flags (`Ldate | Ltime`) are intentional. If you need structured logging later, introduce a new logger; don't mutate the default.

### When to add a `log.Printf`

Add a process log only when:
- It's a one-shot lifecycle event (startup, shutdown, config reload).
- It's an operator decision (e.g., "WAL mode failed, falling back to journal").
- The error is dropped (not returned to a caller) and would otherwise be invisible.

---

## Request Log (`internal/logs`)

### Schema

| Field | Type | Notes |
|-------|------|-------|
| `id` | TEXT | auto-filled by `idgen.New()` if empty |
| `channel_id` | TEXT | required |
| `account_id` | TEXT? | nullable — empty string stored as NULL via `nullString()` |
| `session_id` | TEXT? | nullable |
| `method` | TEXT | HTTP method |
| `path` | TEXT | stripped of `/channels/<id>` prefix |
| `status` | INTEGER | 0 if the request never reached upstream |
| `response_class` | TEXT | one of `ok`/`rate_limited`/`auth_expired`/`retryable`/`fatal`/`not_found`/`lease_failed`/`prepare_failed`/`transport_error` |
| `latency_ms` | INTEGER | `time.Since(started).Milliseconds()` |
| `error` | TEXT? | nullable, `err.Error()` |
| `created_at` | INTEGER | unix seconds, auto-filled if 0 |

### Append contract

`logs.Repo.Append(e Entry)` is **non-blocking** and safe to call from any goroutine.

- Buffered in memory under `r.mu`.
- A signal is sent (non-blocking) on `r.flush` channel; the background `Run(ctx)` flushes every 2 seconds or on signal.
- On `ctx.Done()`, `Run` performs one final `flushOnce()` drain.

### Required fields per outcome

| Outcome | account_id | session_id | status | response_class | error |
|---------|-----------|-----------|--------|----------------|-------|
| upstream success | yes | yes | upstream status | adapter classification | empty |
| upstream classified failure | yes | yes | upstream status | adapter classification | empty |
| transport error (network) | yes | yes | 0 | `"transport_error"` | `err.Error()` |
| prepare failed | yes | yes | 0 | `"prepare_failed"` | `err.Error()` |
| lease/auth failed | empty | empty | 0 | `"lease_failed"` | `err.Error()` |
| unknown channel | empty | empty | 0 | `"not_found"` | error message |

See the dispatch in `internal/orchestration/runner.go:77`.

---

## What to Log

### Process log: yes
- Server `listening on <addr>` at startup.
- Server `shutting down` on signal.
- Every HTTP request (method, path, status, latency) via the `withRequestLogger` middleware.
- Any `log.Fatalf` during `main()` setup (DB open, schema apply).

### Request log: yes
- Every call to `orchestration.Runner.Execute`, including early returns (unknown channel, lease failure).
- Both successful and failed upstream calls (with appropriate `response_class`).

### Don't log
- **Credentials**: `Account.Credential`/`credential_enc`. The JSON tag `json:"-"` on `Record.Credential` (see `accounts/record.go:9`) intentionally hides it; never round-trip it through `log.Printf("%+v", rec)`.
- **Full request/response bodies**: only the body preview (capped by `WithBodyPreviewBytes`, default 4096 / configured 8192) is passed to the adapter for classification — and even that is never written to logs. The full body lives only in memory for the duration of the proxy call.
- **Authorization headers**: when adding new logs that include `*http.Header`, scrub `Authorization`, `Cookie`, `X-Api-Key`, and anything the adapter declares sensitive.
- **PII from query params**: `request_logs.path` excludes the raw query string by design — keep it that way. If a future feature needs to log query terms, hash them first.

---

## Structured Logging

There is no structured logger today. If a future task introduces one (e.g., `log/slog`):

- Choose `log/slog` from the standard library — no third-party deps.
- Keep the existing access-log line format as a backward-compatible handler output, or migrate it explicitly.
- Pass `*slog.Logger` through constructors, never use the package-level default.

Until then: keep new code on `log.Printf` for lifecycle events and `logs.Repo.Append` for per-request audit.

---

## Wrong vs Correct

### Wrong: logging credentials

```go
// ❌ leaks the credential into the journal
log.Printf("acquired account: %+v", acc)
```

### Correct

```go
// ✅ id + name only
log.Printf("acquired account id=%s name=%s", acc.ID, acc.Name)
```

### Wrong: blocking on logs in the request path

```go
// ❌ direct synchronous DB insert per request
_, _ = db.Exec(`INSERT INTO request_logs ...`)
```

### Correct

```go
// ✅ enqueue; the batched flusher commits
logRepo.Append(logs.Entry{ChannelID: in.ChannelID, ...})
```

### Wrong: replacing access logs with `fmt.Println`

```go
// ❌ wrong destination, no timestamp
fmt.Println("GET /foo")
```

### Correct

```go
// ✅ go through stdlib log so flags + destination stay consistent
log.Printf("http %s %s -> %d %dms", r.Method, r.URL.Path, status, ms)
```

---

## Common Mistakes

- **Forgetting to set `response_class`**: empty string means a missing classification. Always pass one of the known strings (`channels.ResponseClass.String()` for upstream cases, or a literal like `"lease_failed"` for pre-upstream failures).
- **Logging the same event twice**: if you `log.Printf` *and* `logs.Repo.Append`, you have two sources of truth that will drift. Pick the right channel based on whether the event is operator-facing or audit.
- **Adding fields to `logs.Entry` without updating `flushOnce`**: the INSERT statement and the parameter list in `logs/repo.go:87` must stay in lockstep with the struct.
