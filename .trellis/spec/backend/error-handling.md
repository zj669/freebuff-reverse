# Error Handling

> Error patterns in `freebuff-reverse`. Sentinel + wrap + boundary translation.

---

## Overview

Three error idioms used everywhere:

1. **Sentinel errors** at package level: `var ErrNotFound = errors.New("accounts: not found")`. Callers detect with `errors.Is`.
2. **Wrapped errors** with `fmt.Errorf("<package>: <stage>: %w", err)` — the prefix names the package, the stage describes what was being attempted.
3. **Boundary translation** — the HTTP handler is the only place that maps a Go error to an HTTP status. Lower layers never know about HTTP.

The standard library's `errors` and `fmt` are the only error tools. No `pkg/errors`, no custom error structs.

---

## Error Types

### Sentinel errors (one per package, exported)

| Package | Sentinel | Returned when |
|---------|----------|---------------|
| `accounts` | `ErrNotFound` | `Get`/`Update`/`Delete` finds no row (see `accounts/repo.go:13`) |
| `accounts` | `ErrNoEligibleAccount` | `Pool.ReserveSlot` finds no active+uncooled+under-cap account (see `accounts/pool.go:12`) |
| `session` | `ErrNoCapacity` | `Acquire` cannot take a slot and `WaitOnFull=false` |
| `session` | `ErrNoAdapter` | channel id is not registered |
| `session` | `ErrAccountPool` | pool is `nil` |

### Naming convention

`Err<Cause>` — short, no `Error` suffix, no full sentences. The error string must include the package name prefix for grep-ability: `"accounts: not found"`, `"session: no capacity"`.

---

## Error Handling Patterns

### 1. Wrapping with `%w`

Always wrap when crossing a function boundary. The prefix narrates the call site so a deep stack of wraps reads top-down.

```go
// internal/orchestration/runner.go:51
lease, err := r.sessions.Acquire(ctx, in.ChannelID, in)
if err != nil {
    return nil, fmt.Errorf("orchestration: acquire lease: %w", err)
}
```

Example unrolled message:
```
orchestration: acquire lease: session: create: auth flow: token rejected
```

### 2. Detecting a sentinel

Use `errors.Is`, not `==`, because the error may be wrapped.

```go
// internal/api/admin_handler.go:143
rec, err := h.accounts.Repo().Get(id)
if err != nil {
    if errors.Is(err, accounts.ErrNotFound) {
        writeJSONError(w, http.StatusNotFound, "account not found")
        return
    }
    writeJSONError(w, http.StatusInternalServerError, err.Error())
}
```

### 3. Cleanup before returning

When you've reserved a resource (lease, slot, semaphore) and then fail, **release before returning the error**. Pattern from `session/manager.go:136`:

```go
state, err := policy.CreateSession(ctx, acc, key, m.transport)
if err != nil {
    releaseSlot()
    return nil, fmt.Errorf("session: create: %w", err)
}
```

Same idea in `orchestration/runner.go:54`: on prepare/transport failure, the lease is released with `VerdictHealthy` (not `VerdictExpire`) because the session itself is fine — only this request failed.

### 4. Best-effort errors that don't fail the operation

When the failure is unrecoverable but non-fatal (e.g., async log write, JSON unmarshal of optional metadata), assign to `_` to make the intent explicit. Don't silently drop.

```go
// accounts/repo.go:144 — metadata is best-effort
_ = json.Unmarshal([]byte(meta.String), &rec.Metadata)

// logs/repo.go:107 — flush failure is logged-and-forgotten by design
_ = tx.Commit()
```

When you mark an error `_`, consider whether a log line would help debugging — usually yes for I/O, no for parse-of-optional-field.

### 5. Panics

Only `MustRegister`-style helpers panic, and only on programmer error at init time (`channels/registry.go:35`, `idgen/idgen.go:11`). Never panic inside a request path.

---

## API Error Responses

All HTTP handlers return JSON errors with this exact shape:

```json
{"error": "human-readable message"}
```

Implemented once in `api/proxy_handler.go:83`:

```go
func writeJSONError(w http.ResponseWriter, status int, msg string) {
    w.Header().Set("Content-Type", "application/json; charset=utf-8")
    w.WriteHeader(status)
    _ = json.NewEncoder(w).Encode(map[string]any{"error": msg})
}
```

### Status code matrix

| Condition | Status | Where |
|-----------|--------|-------|
| Missing required field on POST body | `400 Bad Request` | `admin_handler.go:113` |
| Invalid JSON body | `400 Bad Request` | `admin_handler.go:108` |
| Unknown id on GET/PUT/DELETE | `404 Not Found` | `admin_handler.go:145` |
| Unknown channel id on proxy request | `404 Not Found` | `proxy_handler.go:29` |
| DB error / unclassified internal failure | `500 Internal Server Error` | `admin_handler.go:148` |
| Upstream (`runner.Execute`) failure | `502 Bad Gateway` | `proxy_handler.go:56` |

### Successful response with no body

Use `w.WriteHeader(http.StatusNoContent)` and return (e.g., `DELETE`). Do not send `{}`.

### Successful response with a body

Use `writeJSON(w, status, v)` from `api/admin_handler.go:220`. Sets `Content-Type: application/json; charset=utf-8` and encodes with `json.NewEncoder`.

List endpoints must encode an empty JSON array (`[]`), never `null`. In Go, a nil slice encodes as `null`, so initialize empty list values with `[]T{}` or `make([]T, 0)` before passing them to `writeJSON`. This keeps frontend table/list consumers from treating an empty response as a non-array.

---

## Validation & Error Matrix

For new admin endpoints, follow this contract:

| Condition | Status | Body |
|-----------|--------|------|
| `id` path var empty | `400` | `{"error": "missing id"}` |
| Body fails `json.Decoder.Decode` | `400` | `{"error": "invalid json: <reason>"}` |
| Required field missing | `400` | `{"error": "<field> required"}` or `"<f1>, <f2> required"` |
| Resource not found | `404` | `{"error": "<resource> not found"}` |
| Conflict (future) | `409` | `{"error": "<reason>"}` |
| Anything from repo | `500` | `{"error": "<err.Error()>"}` |

---

## Wrong vs Correct

### Wrong: returning bare driver errors to the client

```go
// ❌ leaks "sql: no rows in result set" to API consumers
if err != nil {
    writeJSONError(w, 500, err.Error())
    return
}
```

### Correct

```go
// ✅ translate at the boundary
if errors.Is(err, accounts.ErrNotFound) {
    writeJSONError(w, http.StatusNotFound, "account not found")
    return
}
writeJSONError(w, http.StatusInternalServerError, err.Error())
```

### Wrong: comparing wrapped errors with `==`

```go
// ❌ fails the moment somebody wraps it
if err == accounts.ErrNotFound { ... }
```

### Correct

```go
// ✅ works through any depth of wrap
if errors.Is(err, accounts.ErrNotFound) { ... }
```

### Wrong: forgetting to release on a downstream failure

```go
// ❌ slot leak — pool's session_count goes up forever
acc, releaseSlot, _ := pool.ReserveSlot(channelID, max)
state, err := policy.CreateSession(ctx, acc, key, tp)
if err != nil {
    return nil, err // releaseSlot never called
}
```

### Correct

```go
// ✅ release before propagating
acc, releaseSlot, _ := pool.ReserveSlot(channelID, max)
state, err := policy.CreateSession(ctx, acc, key, tp)
if err != nil {
    releaseSlot()
    return nil, fmt.Errorf("session: create: %w", err)
}
```

---

## Common Mistakes

- **Wrapping without a prefix**: `fmt.Errorf("%w", err)` makes traces useless. Always include `"<package>: <stage>: %w"`.
- **Defining ad-hoc error strings inline** when a sentinel would let the caller branch — if more than one caller needs to detect the case, promote to `var Err<Cause> = errors.New(...)`.
- **Returning `nil, nil`**: every error path must return a non-nil error or a non-nil value. Returning both nil hides bugs.
- **Logging and returning**: pick one. Either log at the boundary (handler) or return the error and let the caller log. Doing both produces duplicate log lines.
