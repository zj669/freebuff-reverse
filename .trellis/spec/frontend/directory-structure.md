# Frontend Directory Structure

> Source layout for the React/TypeScript admin UI. Source lives under `webui/`; the only artifact embedded into the Go binary is `web/index.html`.

---

## Two Directories, One Artifact

The frontend has a **source root** and an **embed target**. They must stay separate so that:
- `web/` contains exactly what `go:embed` needs — nothing more (no `node_modules`, no `package.json`, no `src/`).
- The deployment artifact is one Go binary with one HTML file inside. Nothing else ships.

```
freebuff-reverse/
├── webui/                       # ← FRONTEND SOURCE (not deployed, not embedded)
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   ├── tsconfig.node.json
│   ├── vite.config.ts
│   ├── eslint.config.js
│   ├── .prettierrc
│   ├── .gitignore               # ignores node_modules/, dist/, etc.
│   ├── public/                  # static files Vite passes through (favicon)
│   ├── node_modules/            # gitignored
│   ├── dist/                    # gitignored (only used if cssCodeSplit needed; normally empty)
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── vite-env.d.ts
│       ├── assets/
│       ├── components/
│       │   ├── ui/              # Button, Card, Input, Modal, Select, ToggleSwitch, LoadingSpinner
│       │   ├── common/          # NotificationContainer, ConfirmationModal
│       │   └── layout/          # MainLayout, Sidebar, TopBar
│       ├── pages/               # ChannelsPage, AccountsPage, SessionsPage, LogsPage, ...
│       ├── features/            # multi-component feature folders, owned by one page
│       ├── router/              # MainRoutes.tsx, ProtectedRoute.tsx
│       ├── services/
│       │   ├── api/             # apiClient + per-resource <resource>Api objects
│       │   └── storage/         # localStorage helpers
│       ├── stores/              # use<Name>Store.ts (Zustand)
│       ├── hooks/               # use<Name>.ts
│       ├── utils/               # pure helpers, no React imports
│       ├── styles/              # variables.scss, themes.scss, reset.scss, global.scss, components.scss, mixins.scss
│       ├── types/               # domain types, with index.ts barrel
│       └── i18n/
│           ├── index.ts
│           └── locales/
│               ├── zh-CN.json
│               └── en.json
│
├── web/                         # ← GO EMBED TARGET (only this is deployed)
│   ├── embed.go                 # //go:embed index.html  →  var FS embed.FS
│   └── index.html               # built by `cd webui && npm run build`; committed to git
│
├── cmd/gateway/                 # Go binary entrypoint
├── internal/                    # Go business code
├── go.mod, go.sum
└── AGENTS.md
```

> **Build flow**: `cd webui && npm run build` writes one file to `../web/index.html`. The file is committed to git so a fresh clone can `go build ./cmd/gateway` without needing Node installed. Frontend devs commit `webui/src/...` changes together with the regenerated `web/index.html`.

> **Deploy flow**: `go build ./cmd/gateway` produces one binary. The binary contains `web/index.html` via `embed.FS`. Ship the binary — nothing else.

---

## What Goes Where: Quick Rules

| File | Source location (`webui/`) | Embed location (`web/`) |
|------|----------------------------|------------------------|
| TS/TSX source | `webui/src/**` | — (compiled away) |
| Component styles (SCSS) | `webui/src/**` | — (inlined into HTML) |
| Static assets <100 MB | `webui/src/assets/**` or `webui/public/**` | — (inlined into HTML) |
| `package.json` / Vite / TS config | `webui/` | — |
| `embed.go` | — | `web/embed.go` (Go source) |
| Final bundle | — | `web/index.html` (single file) |

`web/` must contain **exactly two files**: `embed.go` and `index.html`. If anything else lands there (a `dist/`, a `package.json`, an `assets/`), the Vite config is wrong.

---

## Path Alias

`webui/tsconfig.json` and `webui/vite.config.ts` define one alias scoped to `webui/src/`:

```jsonc
// webui/tsconfig.json
"baseUrl": ".",
"paths": { "@/*": ["./src/*"] }
```

```ts
// webui/vite.config.ts
resolve: { alias: { '@': path.resolve(__dirname, './src') } }
```

**Always use `@/...` for cross-folder imports** inside `webui/src/`. Relative `../../` is allowed only within the same top-level folder (e.g., inside `webui/src/components/ui/`).

The alias does not leak across the source/embed boundary — Go code does not import TS, and TS does not import Go.

---

## Naming Conventions

| Element | Convention | Example |
|---------|-----------|---------|
| React component file | PascalCase, one component per file, named export | `ChannelsPage.tsx` exports `ChannelsPage` |
| Page file | PascalCase + `Page` suffix | `LogsPage.tsx`, `AccountsPage.tsx` |
| Component-local style | `<Component>.module.scss` next to `.tsx` | `Select.module.scss` |
| Plain component-local style (no CSS modules) | `<Component>.scss` next to `.tsx` | `SplashScreen.scss` |
| Zustand store | `use<Name>Store.ts` | `useAuthStore.ts`, `useChannelsStore.ts` |
| Hook | `use<Name>.ts` | `useDebounce.ts`, `usePagination.ts` |
| API service module | `<resource>.ts` exporting `<resource>Api` | `accounts.ts` exports `accountsApi` |
| Utility | camelCase verb-or-noun | `format.ts`, `validation.ts` |
| Type module | `<domain>.ts` re-exported from `types/index.ts` | `types/account.ts` |
| Constant | `UPPER_SNAKE_CASE`, grouped in `utils/constants.ts` | `REQUEST_TIMEOUT_MS` |
| i18n key | `dot.separated.lowercase` | `channels.title`, `accounts.actions.delete` |
| CSS class (global) | kebab-case, BEM-ish (`block-element`) | `card-header`, `btn-primary` |
| CSS class (module) | camelCase via `localsConvention: 'camelCase'` | `styles.editLayout` |

---

## Pages

A "page" is the root component of a route. Rules:

1. **One page = one file** in `webui/src/pages/`. Co-locate its style next to it (`<Page>.module.scss`).
2. The page **does not** mount the layout — `MainLayout` does. Pages render their own header (title + toolbar) inside the layout's `<Outlet />` slot.
3. Pages read from stores via selectors and dispatch through actions. Pages **must not** call `apiClient` directly — the store owns API calls.
4. If a page grows past ~300 lines, extract sub-sections into `webui/src/features/<domain>/`.

### Initial route table (matches `freebuff-reverse` admin API)

```ts
// webui/src/router/MainRoutes.tsx
const mainRoutes = [
  { path: '/',          element: <Navigate to="/channels" replace /> },
  { path: '/channels',  element: <ChannelsPage /> },
  { path: '/accounts',  element: <AccountsPage /> },
  { path: '/sessions',  element: <SessionsPage /> },
  { path: '/logs',      element: <LogsPage /> },
  { path: '*',          element: <Navigate to="/channels" replace /> },
];
```

The router uses `createHashRouter` (not browser router), because the Go server serves the same `index.html` for any non-API path and hash routing avoids server-side route handling.

---

## Features

When a page outgrows itself (multiple sub-screens, shared local state, or a wizard flow), create `webui/src/features/<domain>/`:

```
webui/src/features/accounts/
├── AccountFormDialog.tsx
├── AccountFormDialog.module.scss
├── AccountFilters.tsx
├── useAccountForm.ts          # local hook
├── accountValidation.ts       # local helper
└── index.ts                   # barrel exporting the public API
```

Rules:
- A feature folder is **owned by one page** (or one group of related pages). Other pages must not import from it directly — promote to `components/` or `hooks/` if reuse appears.
- The `index.ts` barrel exports only the symbols the owning page needs.
- Feature-local utilities (`accountValidation.ts`) stay inside the feature; `utils/` is for app-wide helpers.

---

## Layers and Allowed Imports

```
pages           ──> features, components, stores, hooks, utils, types
features        ──> components, stores, hooks, utils, types
components/ui   ──> utils, types        (no stores, no services, no router)
components/common ──> stores, hooks, utils, types
components/layout ──> components/ui, components/common, stores, router
stores          ──> services, utils, types
services/api    ──> utils, types        (services/api → apiClient → axios)
hooks           ──> stores, utils, types
utils           ──> types only          (no React, no axios, no zustand)
types           ──> (no runtime imports)
```

Forbidden:
- `components/ui/*` importing from `stores/*` or `services/*`. UI primitives are pure.
- `utils/*` importing from `react` or any React hook. Utilities are framework-agnostic.
- `pages/*` calling `apiClient.get(...)` directly — always go through a store action.
- Any file outside `webui/src/` importing from `webui/src/`. The Go side does not consume TS.

---

## `.gitignore` Inside `webui/`

```
node_modules/
dist/
.DS_Store
*.log
```

`web/index.html` is **not** gitignored — it is the committed build output. `webui/package-lock.json` is committed (CI runs `npm ci`).

---

## Adding a New Page (Checklist)

1. Create `webui/src/pages/<Name>Page.tsx` + `<Name>Page.module.scss`.
2. Add a route in `webui/src/router/MainRoutes.tsx`.
3. Add a sidebar entry in `webui/src/components/layout/MainLayout.tsx`.
4. If the page needs server data, create or extend the matching store under `webui/src/stores/`.
5. Add i18n keys to `webui/src/i18n/locales/zh-CN.json` (and `en.json` if in scope).
6. Run `npm run build` to refresh `web/index.html` and commit both source + build output in one commit.

---

## Wrong vs Correct Layout

### Wrong: source mixed into the embed directory

```
web/                           ❌ embed dir polluted with source
├── embed.go
├── index.html
├── package.json
├── src/
└── node_modules/
```

Even if `go:embed index.html` only picks up one file, the repo signal is bad: contributors don't know what's deployable.

### Correct

```
webui/   (source, never deployed)
web/
├── embed.go        ✅ exactly two files in the embed dir
└── index.html
```

### Wrong: building into a subdirectory of `web/`

```ts
// ❌ Vite default — produces web/dist/index.html
build: { outDir: 'dist' }
```

Then `//go:embed index.html` fails because the file isn't at `web/index.html`.

### Correct

```ts
// ✅ in webui/vite.config.ts — write the bundle straight to ../web/
build: { outDir: '../web', emptyOutDir: false }
```

---

## Examples

- **Reference layout**: [router-for-me/Cli-Proxy-API-Management-Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) keeps everything under repo root because that project doesn't have a Go backend. Borrow the **inside-`src/`** structure, not the repo-root layout.
- **Embed target**: see existing `web/embed.go` (`//go:embed index.html` is already correct — do not change it during the migration).
- **Go embed docs**: `embed.FS` only reads files that exist at build time. The committed `web/index.html` is what `go build` ingests.
