# Frontend Development Guidelines

> Coding standards for the `freebuff-reverse` admin web UI. Modeled on [router-for-me/Cli-Proxy-API-Management-Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) (React 19 + TypeScript + Vite, single-file build).

---

## Status

The frontend is currently a hand-written single `web/index.html` (~600 lines of inline CSS + vanilla JS). This is **deprecated** and will be replaced by a React + TypeScript + Vite project:

- **Source** lives in a separate top-level directory `webui/` (NOT inside `web/`).
- **Build output** is a single self-contained `web/index.html`, produced by `vite-plugin-singlefile`.
- **Go embed** picks up that one file via `web/embed.go` (`//go:embed index.html`) and bakes it into the binary.
- **Deployment artifact** is exactly one Go binary. The binary contains one HTML inside. Nothing in `webui/` (source, `node_modules`, configs) is shipped.

These specs describe the **target architecture**. New UI work should follow them; new UI work should **not** extend `web/index.html` by hand — `web/index.html` is generated, not written.

---

## Reference Project

- **Repo**: `router-for-me/Cli-Proxy-API-Management-Center` (commit ref: default branch as of 2026-05-10).
- **What we borrow**: directory layout, store/service split, component contracts, theming via CSS variables, ESLint + Prettier config, i18n shape, single-file Vite build.
- **What we don't borrow**: the domain (their endpoints are `/v0/management/api-keys` etc.; ours are `/api/admin/*`). Don't copy their API services verbatim — they target a different backend.

---

## Tech Stack Snapshot

| Concern | Choice | Pin |
|---------|--------|-----|
| Runtime | React 19 + ReactDOM 19 | `^19.2.x` |
| Language | TypeScript 5.9, strict mode | `^5.9.x` |
| Bundler | Vite 8 + `@vitejs/plugin-react` + `vite-plugin-singlefile` | `^8.0.x` |
| Routing | `react-router-dom` 7 (HashRouter — works under embedded FS) | `^7.10.x` |
| State | Zustand 5 (with `persist` middleware where needed) | `^5.0.x` |
| HTTP | Axios 1 (single instance via `apiClient` class) | `^1.13.x` |
| i18n | `i18next` + `react-i18next` | `^25.x` / `^16.x` |
| Styles | SCSS (`sass`) + CSS Modules for component-local, global SCSS for theme | `^1.94.x` |
| Lint | ESLint 9 (flat config) + `typescript-eslint` + `eslint-plugin-react-hooks` | `^9.39.x` |
| Format | Prettier 3 | `^3.7.x` |

---

## Guidelines Index

| Guide | Description | Status |
|-------|-------------|--------|
| [Directory Structure](./directory-structure.md) | `src/` layout, file naming, path alias | Filled |
| [Tech Stack & Build](./tech-stack.md) | Vite config, TS strict flags, lint/format, scripts | Filled |
| [Component Conventions](./component-conventions.md) | Props shape, variants, file co-location, accessibility | Filled |
| [State & API Layer](./state-and-api.md) | Zustand stores + axios `apiClient` + `*Api` service objects | Filled |
| [FreeBuffReverse Operations Console](./freebuffreverse-operations-console.md) | FreeBuff-only navigation, no legacy compatibility, account/session/traffic console contracts | Filled |
| [Styling & Theming](./styling-and-theming.md) | SCSS variables, CSS-vars theming, dark/light, BEM-ish class names | Filled |
| [Quality Guidelines](./quality-guidelines.md) | Strict TS rules, ESLint, a11y, review checklist | Filled |

---

## Read-Before-Coding Map

| If you're about to... | Read first |
|----------------------|------------|
| Bootstrap the React project | [Tech Stack & Build](./tech-stack.md) → "Project Bootstrap" + "Single-Artifact Build Contract" |
| Add a new page | [Directory Structure](./directory-structure.md) → "Pages" + `MainRoutes.tsx` pattern |
| Add an API call | [State & API Layer](./state-and-api.md) → "Service object shape" + the `freebuff-reverse` endpoint table |
| Change FreeBuffReverse navigation, admin pages, account pools, sessions, traffic, or settings | [FreeBuffReverse Operations Console](./freebuffreverse-operations-console.md) |
| Add a Zustand store | [State & API Layer](./state-and-api.md) → "Store conventions" |
| Add a UI primitive | [Component Conventions](./component-conventions.md) → "Props shape" + "Variants" |
| Change a color / spacing | [Styling & Theming](./styling-and-theming.md) → "Token table" |
| Verify the build is correct | [Tech Stack & Build](./tech-stack.md) → "Verification after `npm run build`" |
| Submit a PR | [Quality Guidelines](./quality-guidelines.md) → "Review Checklist" |

---

## `freebuff-reverse` Backend Surface (Authoritative)

The admin UI consumes only these endpoints — see `internal/api/router.go`:

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/admin/login` | create admin web session cookie |
| `POST` | `/api/admin/logout` | clear admin web session cookie |
| `GET` | `/api/admin/me` | read admin web session status |
| `GET` | `/api/admin/channels` | list registered channels with active session counts |
| `GET` | `/api/admin/accounts` | list accounts (optional `?channel=<id>`) |
| `POST` | `/api/admin/accounts` | create account |
| `PUT` | `/api/admin/accounts/{id}` | update account |
| `DELETE` | `/api/admin/accounts/{id}` | delete account |
| `GET` | `/api/admin/sessions` | snapshot of active sessions |
| `GET` | `/api/admin/logs` | list request logs (`?channel`, `?account`, `?limit`) |
| `GET` | `/api/admin/freebuff/models` | FreeBuff model catalog |
| `GET` | `/api/admin/freebuff/accounts` | FreeBuff accounts enriched with upstream quota/session snapshots |
| `POST` | `/api/admin/freebuff/accounts/{id}/refresh` | refresh one FreeBuff account state |
| `POST` | `/api/admin/freebuff/accounts/refresh` | refresh all active FreeBuff account states |
| `POST` | `/api/admin/freebuff/accounts/github-protocol-login` | import/login FreeBuff accounts through GitHub protocol credentials |
| `GET` | `/api/admin/freebuff/proxies` | list redacted FreeBuff proxy-pool entries |
| `POST` | `/api/admin/freebuff/proxies` | create one proxy-pool entry |
| `POST` | `/api/admin/freebuff/proxies/import` | import proxy-pool entries from pasted text |
| `POST` | `/api/admin/freebuff/proxies/{id}/test` | manually test one proxy and refresh its health metadata |
| `PUT` | `/api/admin/freebuff/proxies/{id}` | update proxy-pool entry metadata/enabled state |
| `DELETE` | `/api/admin/freebuff/proxies/{id}` | delete one proxy-pool entry |
| `GET` | `/api/admin/auth-keys` | list redacted client auth keys |
| `POST` | `/api/admin/auth-keys` | create one `sk-...` client auth key |
| `DELETE` | `/api/admin/auth-keys/{id}` | delete one client auth key |

Error response shape (every endpoint): `{ "error": "<message>" }`. Status codes are documented in `.trellis/spec/backend/error-handling.md`.

---

**Language**: documentation in English; UI default language is `zh-CN` with `en` and (optionally) `zh-TW` available via i18next.
