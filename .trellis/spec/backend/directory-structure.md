# Directory Structure

> How `freebuff-reverse` Go backend is organized.

---

## Overview

`freebuff-reverse` is a Go HTTP gateway that proxies inbound requests to upstream "channels" (third-party services) through pluggable adapters. It follows the standard Go project layout: `cmd/` for binaries, `internal/` for all non-exported code, `web/` for static assets embedded via `embed.FS`.

- All packages live under module `freebuff-reverse` (see `go.mod`).
- No `pkg/` directory — nothing is meant to be imported by external projects.
- Each `internal/<name>` folder is a single Go package with the same name as the folder.

---

## Directory Layout

```
freebuff-reverse/
├── cmd/
│   └── gateway/
│       └── main.go              # the only entrypoint; wires deps, runs HTTP server
├── internal/
│   ├── accounts/                # upstream credential records + runtime pool
│   │   ├── record.go            # DTO + JSON tags (Credential masked via `json:"-"`)
│   │   ├── repo.go              # sql.DB-backed CRUD; defines ErrNotFound
│   │   └── pool.go              # in-memory runtime state (slot count, cooldown)
│   ├── api/                     # HTTP layer (handlers + router)
│   │   ├── router.go            # builds http.ServeMux, registers routes
│   │   ├── admin_handler.go     # /api/admin/* CRUD + listings
│   │   └── proxy_handler.go     # /channels/{id}/* proxy entry
│   ├── channels/                # adapter contract + registry (the plugin point)
│   │   ├── contract.go          # ChannelAdapter, SessionPolicy, AuthFlow interfaces
│   │   ├── types.go             # Account, Inbound/OutboundRequest, Lease, Verdict
│   │   ├── registry.go          # thread-safe map[id]ChannelAdapter
│   │   └── <provider>/          # provider-owned adapter code (URL/auth/body/session/finalize)
│   ├── idgen/                   # 12-byte hex random id generator
│   ├── logs/                    # request_logs append + batched flush
│   ├── orchestration/           # runner.go: per-request flow (lease → outbound → log)
│   ├── session/                 # session manager + per-session state
│   │   ├── manager.go           # Acquire/Release, singleflight, reaper
│   │   └── session.go           # sem-based concurrency, atomic health
│   ├── storage/                 # sql.DB factory + schema.sql (embedded)
│   │   ├── sqlite.go
│   │   └── schema.sql
│   └── transport/               # generic *http.Client wrapper used by adapters
│       └── client.go
├── web/                         # static assets served at "/" via embed.FS
├── go.mod
└── AGENTS.md
```

---

## Module Organization

### Layer rules

1. **`cmd/gateway`** owns wiring only — no business logic. It reads env vars, opens the DB, constructs each subsystem, and starts the HTTP server. New subsystems must be plugged in here.
2. **`internal/api`** is the HTTP boundary. Handlers translate `*http.Request` → domain calls and serialize results back. Never put adapter-specific logic here.
3. **`internal/channels`** holds the contract every adapter must satisfy. Channel adapter implementations (e.g., `internal/channels/freebuff/`) self-register and live under this directory — `main.go` deliberately does NOT import them (see the comment in `cmd/gateway/main.go:34`). Provider URL/auth/header/body/model/session/finalization behavior stays inside the provider package; see [Provider Integration Boundaries](./provider-integration-boundaries.md).
4. **`internal/orchestration`** is the only place that knows the full per-request flow. Handlers call `Runner.Execute`; `Runner` calls `session.Manager`, `transport.Client`, `accounts.Pool`, and `logs.Repo`.
5. **`internal/storage`** is the only package that opens DB connections; everyone else takes `*sql.DB` injected from `main.go`.

### Dependency direction

```
cmd/gateway ──> internal/api ──> internal/orchestration
                                 ├──> internal/session ──> internal/channels
                                 ├──> internal/accounts ──> internal/storage
                                 ├──> internal/logs ──> internal/storage
                                 └──> internal/transport
```

`internal/channels` is a leaf — it must not import any other `internal/*` package. Its interfaces are the seam adapters plug into.

---

## Naming Conventions

| Element | Convention | Example |
|---------|-----------|---------|
| Package name | lowercase, single word, matches folder | `accounts`, `channels` |
| File name | `<role>.go`, lowercase, no underscores except for `_test.go` | `admin_handler.go`, `proxy_handler.go` |
| Exported type | PascalCase, no stutter (`accounts.Repo`, NOT `accounts.AccountsRepo`) | `Pool`, `Manager`, `Registry` |
| Constructor | `New<Type>` returns `*Type`; `Must<Verb>` panics on error | `NewPool`, `MustRegister` |
| Sentinel error | `Err<Cause>` at package level | `ErrNotFound`, `ErrNoCapacity`, `ErrNoEligibleAccount` |
| Interface method group | small interfaces in `contract.go` | `ChannelAdapter`, `SessionPolicy`, `AuthFlow`, `Transport` |
| JSON field | snake_case via struct tag | `` `json:"channel_id"` ``, `` `json:"is_active"` `` |
| SQL column | snake_case, suffix `_at` for unix timestamps | `created_at`, `credential_enc` |

---

## Adding a New Subsystem (Checklist)

Before creating `internal/<new>/`:

1. Can this go inside an existing package? Prefer growing `accounts/`, `session/`, etc. over a new package.
2. Does it need DB access? Take `*sql.DB` as a constructor arg — don't open new connections.
3. Does it have background work? Expose `Run(ctx context.Context)` and let `cmd/gateway/main.go` start the goroutine (see `sm.Run`, `logRepo.Run` calls).
4. Does it need to be plugged into a channel adapter? Put the interface in `internal/channels/contract.go` and inject the implementation from `main.go`.
5. Wire it in `cmd/gateway/main.go` and update this file's directory tree.

---

## Examples

- **Well-organized request flow**: `internal/api/proxy_handler.go:22` → `internal/orchestration/runner.go:38` → `internal/session/manager.go:55`. Each layer adds exactly one responsibility.
- **Pluggable adapter contract**: `internal/channels/contract.go:9` defines `ChannelAdapter`; `internal/channels/registry.go:18` stores them; `main.go:33` builds the registry without knowing the concrete adapters.
- **Background worker pattern**: `internal/logs/repo.go:57` `Run(ctx)` — ticker + flush channel + ctx.Done shutdown drain. Mirror this when adding new background jobs.
