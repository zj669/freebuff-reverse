# Backend Development Guidelines

> Coding standards for `freebuff-reverse` — a Go HTTP gateway proxying inbound traffic to pluggable channel adapters with session pooling and request-log auditing.

---

## Project Snapshot

- **Language**: Go 1.24.1, module `freebuff-reverse`.
- **Layout**: `cmd/gateway` (single binary entrypoint) + `internal/*` (all logic) + `web/` (embedded static).
- **Storage**: SQLite via `modernc.org/sqlite` (CGo-free), embedded schema, WAL journal mode.
- **Concurrency**: `sync.Mutex`/`RWMutex`, `sync/atomic`, `golang.org/x/sync/singleflight`, no `sync.Map`.
- **HTTP**: stdlib `net/http` + Go 1.22 `ServeMux` path variables (`{id}`). No third-party router.
- **Extension point**: `internal/channels/contract.go` — adapters implement `ChannelAdapter`, `SessionPolicy`, optional `AuthFlow` and self-register via `Registry.Register`.

---

## Guidelines Index

| Guide | Description | Status |
|-------|-------------|--------|
| [Directory Structure](./directory-structure.md) | Layout, package boundaries, dependency direction, naming | Filled |
| [Database Guidelines](./database-guidelines.md) | SQLite + embedded schema, repo pattern, query conventions | Filled |
| [Error Handling](./error-handling.md) | Sentinel + wrap pattern, boundary translation, JSON error shape | Filled |
| [Logging Guidelines](./logging-guidelines.md) | Two-track logs (process vs request_logs), what NOT to log | Filled |
| [Deployment Guidelines](./deployment-guidelines.md) | Docker image, Compose env, persistent data, browser sidecar runtime | Filled |
| [Admin Usage Analytics](./admin-usage-analytics.md) | `/api/admin/usage/*`, request log metadata, account usage rollups, SPA fallback | Filled |
| [FreeBuffReverse Backend Contracts](./freebuffreverse-contracts.md) | FreeBuff-only admin contracts, no legacy compatibility, scheduler/account/session response rules | Filled |
| [Provider Integration Boundaries](./provider-integration-boundaries.md) | Third-party provider/adapter isolation, sync vs stream paths, retry/finalization boundaries | Filled |
| [Aether-Style Runtime Architecture](./aether-style-runtime-architecture.md) | Aether-derived account, proxy, token usage, stream conversion, and local/remote execution boundaries | Filled |
| [Quality Guidelines](./quality-guidelines.md) | Lease lifecycle, concurrency rules, review checklist | Filled |

---

## Read-Before-Coding Map

| If you're about to... | Read first |
|----------------------|------------|
| Add a new `internal/<pkg>/` | [Directory Structure](./directory-structure.md) → "Adding a New Subsystem" |
| Add a column or table | [Database Guidelines](./database-guidelines.md) → "Migrations" + "Column conventions" |
| Add an HTTP endpoint | [Error Handling](./error-handling.md) → "Status code matrix" + [Quality Guidelines](./quality-guidelines.md) → "Validation & Error Matrix" |
| Add or change admin monitoring, request-log metadata, or usage rollups | [Admin Usage Analytics](./admin-usage-analytics.md) + [Database Guidelines](./database-guidelines.md) |
| Change Docker, Compose, deployment docs, runtime env wiring, or mounted paths | [Deployment Guidelines](./deployment-guidelines.md) + [Database Guidelines](./database-guidelines.md) |
| Add or change FreeBuffReverse admin API shapes, scheduler/account-pool responses, account scores, selected-session-account fields, or frontend-facing compatibility behavior | [FreeBuffReverse Backend Contracts](./freebuffreverse-contracts.md) |
| Add a channel adapter or third-party provider integration | [Provider Integration Boundaries](./provider-integration-boundaries.md) + [Quality Guidelines](./quality-guidelines.md) → "Forbidden Patterns #1" + read `internal/channels/contract.go` |
| Add provider streaming, finalization, or account fallback | [Provider Integration Boundaries](./provider-integration-boundaries.md) → "Sync and stream paths are separate" + [Quality Guidelines](./quality-guidelines.md) → "Lease lifecycle" |
| Change account selection, quota, token counting, route classification, proxy transport, stream conversion, or local/remote execution | [Aether-Style Runtime Architecture](./aether-style-runtime-architecture.md) + [Provider Integration Boundaries](./provider-integration-boundaries.md) |
| Add a background worker | [Directory Structure](./directory-structure.md) → "Background worker pattern" + [Quality Guidelines](./quality-guidelines.md) → "Required Patterns #5" |
| Touch session/lease code | [Quality Guidelines](./quality-guidelines.md) → "Lease lifecycle" + [Error Handling](./error-handling.md) → "Cleanup before returning" |

---

## Frontend

Frontend conventions live in `../frontend/`. Do not infer frontend conventions from these backend guidelines; read the frontend index before touching `webui/` or generated `web/index.html`.

---

**Language**: All documentation in English; commit messages and PR descriptions in Chinese are fine for this project.
