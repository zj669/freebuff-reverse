# 04 · Layout, routing, UI primitives, i18n provider

> Child of `05-15-webui-react-rewrite`. Cross-cutting design lives in the parent's `design.md`. This PRD lists only what *this* task owns.

## Goal

Build the app shell: layout chrome (sidebar + topbar + outlet), hash routing, the reusable UI primitives that pages will compose, common widgets (notifications, confirmation modal), and the i18n provider wired to a `zh-CN` skeleton. After this task ships, clicking sidebar items routes to placeholder pages and `<NotificationContainer/>` renders toasts.

## Scope

In scope:

### Layout (`webui/src/components/layout/`)

- `MainLayout.tsx` + `MainLayout.module.scss`: holds `<Sidebar/>` on the left, `<TopBar/>` on top, `<Outlet/>` for page body. Mounts `<NotificationContainer/>` once at the layout level.
- `Sidebar.tsx` + `.module.scss`: nav list of 5 entries (`/overview`, `/channels`, `/accounts`, `/sessions`, `/logs`) using `react-router-dom`'s `NavLink`. Active item highlighted with accent color.
- `TopBar.tsx` + `.module.scss`: app title "any-reverse · 反代控制面" and a meta slot on the right (`已连接 · HH:MM:SS` — updated on a 1s interval inside TopBar itself).

### Router (`webui/src/router/`)

- `MainRoutes.tsx`: uses `createHashRouter` with the 7 routes from parent design.md §4 (5 page routes + `/` redirect + `*` redirect). Page components are **stubs** here (e.g., `() => <div>OverviewPage placeholder</div>`); real implementations come in child 05.

### UI primitives (`webui/src/components/ui/`)

Each is one `.tsx` + one `.module.scss`. Conventions per `.trellis/spec/frontend/component-conventions.md`.

- `Button.tsx` — `variant: 'primary' | 'secondary' | 'ghost' | 'danger'`, `size: 'sm' | 'md'`, `loading?: boolean`.
- `Card.tsx` — header / body / footer slots; used by the Overview stat-grid.
- `Input.tsx` — wraps `<input>`; label + error state.
- `Select.tsx` — wraps native `<select>`; same prop shape as `Input`.
- `Modal.tsx` — built on native `<dialog>`; `open`, `onClose`, `title`. (Mirrors legacy UI's use of `<dialog>`.)
- `ToggleSwitch.tsx` — controlled `boolean` value.
- `LoadingSpinner.tsx` — small inline spinner, used by stores' `loading` flag.
- `Table.tsx` — generic table primitive (since every page is a table); accepts `columns` + `rows` + optional `empty` slot. (Spec lists pages doing tables; reuse beats hand-rolling 5 times.)
- `Badge.tsx` — `variant: 'ok' | 'warn' | 'bad' | 'info' | 'muted'`. Replaces legacy `.badge` global classes.

### Common (`webui/src/components/common/`)

- `NotificationContainer.tsx` — subscribes to `useNotificationsStore`, renders stacked toasts top-right; auto-dismiss after `timeoutMs` (default 5s).
- `ConfirmationModal.tsx` — promise-based imperative API: `confirm({title, message, danger?})` returns `Promise<boolean>`. Used by AccountsPage delete in child 05.

### i18n (`webui/src/i18n/`)

- `index.ts`: i18next init with `lng: 'zh-CN'`, `fallbackLng: 'zh-CN'`, namespace `translation`. Imports `./locales/zh-CN.json`. Exposes a `useTranslation` re-export for convenience.
- `locales/zh-CN.json`: **skeleton only** — layout-level keys this task uses: `app.title`, `app.subtitle`, `app.connected`, `nav.overview`, `nav.channels`, `nav.accounts`, `nav.sessions`, `nav.logs`, `common.refresh`, `common.cancel`, `common.confirm`, `common.delete`, `common.save`, `common.loading`, `common.empty`, `common.error.generic`. Page-specific keys are added by child 05.

### Finalization

- `webui/src/App.tsx`: replace the child-01 placeholder with the real shell — `<I18nextProvider>` → `<RouterProvider router={mainRoutes}>`.
- `webui/src/main.tsx`: stays as child-01 set it up.

Out of scope:

- Real page contents.
- Theme toggle UI (light theme defined but not switchable in v1).
- Auth gate / `<ProtectedRoute>` — auth is deferred per parent PRD.

## Acceptance Criteria

- [ ] All listed files exist with named exports per spec naming rules.
- [ ] `cd webui && npm run lint && npm run type-check && npm run build` exits 0.
- [ ] `web/index.html` still single-file; `ls web/` shows exactly `embed.go` + `index.html`.
- [ ] `go build ./cmd/gateway && DB_PATH=/tmp/x.db ./gateway` — open `http://localhost:8080/`:
  - [ ] Sidebar renders with 5 zh-CN labels.
  - [ ] Default route lands on `/overview` (hash `#/overview`).
  - [ ] Clicking each sidebar item changes the hash and the page-body placeholder.
  - [ ] Active sidebar item visually highlighted (accent border or background).
  - [ ] Wallclock in TopBar updates every second.
- [ ] Devtools test: `useNotificationsStore.getState().notify({kind:'info', message:'hi'})` shows a toast that auto-dismisses.
- [ ] Devtools test: `useNotificationsStore.getState().notify({kind:'error', message:'boom'})` shows a red-tinted toast.
- [ ] `components/ui/*` files do not import `stores/*` or `services/*` (grep verification).
- [ ] All hard-coded UI text in this task is keyed through `t('...')` — no Chinese string literals in `.tsx` (except in `zh-CN.json` values).

## Risk

- Native `<dialog>` `showModal()` requires a user gesture in some browsers; the `Modal` ref dance must be done in `useEffect` keyed on `open`. Reference legacy UI's working pattern at `web/index.html` line 192–213.
- `react-router-dom@^7`'s `createHashRouter` is the v7 API. If we accidentally pull v6 patterns from old docs, the imports will fail. Stick to v7.
- `i18next` with a single locale is uncommon — make sure the `fallbackLng` matches `lng` so it doesn't try to load `en` and warn.
