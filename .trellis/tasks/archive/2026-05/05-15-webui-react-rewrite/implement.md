# Frontend React Rewrite — Execution Plan (parent)

> This is the parent's orchestration plan. It says **when** to start each child, **what hand-off artifact** each must produce, and **what gates** the parent verifies before declaring the rewrite done. Children own their own `implement.md` for in-task step ordering.

---

## Phase 0 — Parent planning gate (current)

- [x] Parent task created (`05-15-webui-react-rewrite`).
- [x] 5 children created and linked.
- [x] `prd.md` filled with scope, deviations, acceptance criteria, task map.
- [x] `design.md` filled with cross-cutting decisions, type contracts, theme tokens, build verification.
- [x] `implement.md` (this file) drafted.
- [ ] User reviews this triad and approves before any child runs `task.py start`.

**Gate**: do **not** start child 01 until the user OK's the parent's three planning docs.

---

## Phase 1 — Child 01: Bootstrap

Child slug: `05-15-webui-bootstrap`.

Triggers when: Phase 0 gate passed.

Hand-off artifact: a `webui/` directory that:
1. Has `package.json` (with all pinned deps from spec), `package-lock.json`, `tsconfig.json`, `tsconfig.node.json`, `vite.config.ts`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `index.html` (Vite shell), `src/main.tsx`, `src/App.tsx` (placeholder rendering a single `<div>any-reverse · webui shell</div>` so the build is visibly alive), `src/vite-env.d.ts`.
2. Builds: `cd webui && npm ci && npm run lint && npm run type-check && npm run build` exits 0 with no warnings beyond those explicitly allowed by spec.
3. After build, `ls web/` shows exactly `embed.go` and `index.html`. Open the produced `web/index.html` in a browser standalone — should render the placeholder text.
4. `go build ./cmd/gateway` from repo root still succeeds.

Cross-checks the parent runs after child 01 finishes:

```bash
cd webui && cat package.json | jq '.dependencies, .devDependencies'
# verify every entry matches the pinned versions in .trellis/spec/frontend/tech-stack.md

ls web/                                # exactly: embed.go, index.html
go build -o /tmp/anyrev-01 ./cmd/gateway && echo "go build OK"
```

Rollback point: if `vite-plugin-singlefile` fails on a hello-world (Q1 in design.md), the rewrite is blocked — open a new research task before proceeding. Do **not** work around the single-file constraint.

---

## Phase 2 — Children 02 & 03 (parallel)

After Phase 1 hand-off, children 02 and 03 may run **in parallel**. They write to disjoint subtrees (`styles/` vs `services/`+`stores/`+`types/`+`utils/`), so there's no merge conflict risk.

### Child 02: `05-15-webui-theming-styles`

Hand-off artifact:
- `webui/src/styles/{variables,themes,reset,global,mixins,components}.scss` populated per `.trellis/spec/frontend/styling-and-theming.md`.
- `variables.scss` exports the token palette (see design.md §6).
- `themes.scss` defines `:root` with dark theme as default; CSS vars (`--bg`, `--panel`, `--accent`, ...) are the contract every other style file uses.
- `main.tsx` imports `@/styles/global.scss` once.

Verification:
```bash
cd webui && npm run lint && npm run type-check && npm run build
# Visually confirm the placeholder page now uses the dark palette.
```

### Child 03: `05-15-webui-api-stores`

Hand-off artifact:
- `webui/src/services/api/{client,channels,accounts,sessions,logs,index}.ts` per `.trellis/spec/frontend/state-and-api.md`.
- `webui/src/stores/{useChannelsStore,useAccountsStore,useSessionsStore,useLogsStore,useNotificationsStore,index}.ts`.
- `webui/src/types/{channel,account,session,log,api,index}.ts` matching the wire shapes in design.md §3.
- `webui/src/utils/constants.ts` with at least `REQUEST_TIMEOUT_MS`.

Verification (parent runs after child 03):
```bash
cd webui && npm run lint && npm run type-check
# Type-check is the gate — every Account.runtime field, every Session.health enum, etc.
# must be correctly typed. No runtime exercise yet (no pages to mount the stores).
```

**Parallelism rule**: if 02 and 03 are dispatched concurrently (e.g., to two implementer sub-agents), each agent's `implement.jsonl` must list only the spec files relevant to its slice. They share `tsconfig.json` (read-only) and don't touch each other's files.

---

## Phase 3 — Child 04: Layout, Routing, UI Primitives, i18n

Child slug: `05-15-webui-layout-routing`.

Triggers when: both 02 and 03 are finished and verified.

Hand-off artifact:
- `webui/src/components/ui/{Button,Card,Input,Modal,Select,ToggleSwitch,LoadingSpinner}.tsx` + `.module.scss` each.
- `webui/src/components/common/{NotificationContainer,ConfirmationModal}.tsx`.
- `webui/src/components/layout/{MainLayout,Sidebar,TopBar}.tsx`.
- `webui/src/router/MainRoutes.tsx` with the 7 routes from design.md §4 (5 real + `/` redirect + `*` redirect), but with **stub page components** (e.g., `<div>OverviewPage placeholder</div>`) until child 05.
- `webui/src/i18n/index.ts` + `webui/src/i18n/locales/zh-CN.json` (only the skeleton: namespacing + a handful of layout keys like `nav.overview`, `nav.channels`, ...).
- `webui/src/App.tsx` finalized: `<I18nextProvider>` → `<HashRouter>` → `<MainLayout>` mounting the routes.

Verification:
```bash
cd webui && npm run lint && npm run type-check && npm run build
# Then run the gateway:
go build -o /tmp/anyrev-04 ./cmd/gateway && DB_PATH=/tmp/anyrev-04.db /tmp/anyrev-04 &
# Open http://localhost:8080/ in a browser:
#   - sidebar lists all 5 tabs in Chinese (zh-CN)
#   - clicking each tab routes (hash changes), placeholder text per tab
#   - notification primitive renders a toast when manually triggered from devtools:
#     `useNotificationsStore.getState().notify({kind:'info', message:'test'})`
kill %1
```

Acceptance: layout looks like the legacy UI to a "across-the-room" glance — same dark background, same accent color on active tab, same general shape. Pixel-perfect not required.

---

## Phase 4 — Child 05: Pages + Cutover

Child slug: `05-15-webui-pages-and-cutover`.

Triggers when: child 04 is finished and verified.

This child is the largest by lines but the most mechanical — it implements the 5 pages against already-existing stores and already-existing UI primitives.

Hand-off artifact:
- `webui/src/pages/{Overview,Channels,Accounts,Sessions,Logs}Page.tsx` + `.module.scss`.
- `webui/src/features/accounts/{AccountFormDialog,AccountFilters,useAccountForm,index}.tsx` co-located feature for the Accounts page CRUD dialog.
- Full `webui/src/i18n/locales/zh-CN.json` with every UI string keyed.
- Polling cadences hooked up per design.md §5 (5s for Overview & Sessions, 15s elsewhere).
- Final `npm run build` run and the freshly-built `web/index.html` committed.

Page-specific functional requirements (cross-check against legacy `web/index.html` lines 263–423 for parity):

| Page | Must do |
|------|---------|
| OverviewPage | stat-grid (channels count, accounts count, sessions count, success rate over last 100 logs), recent-logs table (top 20). |
| ChannelsPage | table of `channelView` fields; read-only; toolbar with hint + refresh. |
| AccountsPage | table with runtime columns (`session_count`, `on_cooldown`, `consecutive_failures`); channel filter `<select>`; create + edit dialog (channel disabled when editing); delete with confirm. Metadata textarea is JSON-validated client-side. |
| SessionsPage | table of session snapshots with health badges, `in_flight/max_concurrency` display, truncated 8-char IDs to match legacy. |
| LogsPage | table of log entries; channel filter; limit input (10–500, default 100); status code colored ok/warn/bad; response_class badge. |

Cutover verification (parent runs):

```bash
# 1. Build verification:
cd webui && npm run lint && npm run type-check && npm run build
cd ..
ls web/   # must be: embed.go, index.html  — and nothing else

# 2. Self-contained check:
grep -c '<script src="[^"]' web/index.html || echo "no external scripts ✓"
grep -c '<link[^>]*rel="stylesheet"[^>]*href="[^"]*\.css"' web/index.html || echo "no external stylesheets ✓"

# 3. Go build + smoke:
go build -o /tmp/anyrev-05 ./cmd/gateway
DB_PATH=/tmp/anyrev-05.db /tmp/anyrev-05 &
sleep 1
# Seed an account so AccountsPage has something:
curl -s -X POST http://localhost:8080/api/admin/accounts \
  -H 'Content-Type: application/json' \
  -d '{"channel_id":"demo","name":"smoke-01","credential":"x","priority":50,"is_active":true}'
# Hit each endpoint to confirm shape:
curl -s http://localhost:8080/api/admin/channels  | jq
curl -s http://localhost:8080/api/admin/accounts  | jq
curl -s http://localhost:8080/api/admin/sessions  | jq
curl -s http://localhost:8080/api/admin/logs?limit=10 | jq
# Open http://localhost:8080/ in a browser and click through all 5 tabs.
kill %1
```

Acceptance: PRD's full acceptance checklist passes. If any item fails, fix on child 05, do **not** open another task.

---

## Phase 5 — Parent integration & finish

Once all 5 children are `archived`:

1. `python3 ./.trellis/scripts/task.py current` confirms no active task.
2. `gitnexus_detect_changes()` from parent's verification step — should show changes confined to `webui/**` and `web/index.html`. Any unexpected file (e.g., a Go file modified) is a red flag — investigate.
3. Parent finishes (`python3 ./.trellis/scripts/task.py finish`) and archives.

Final commit message convention (single commit per child, parent does no commits of its own):

```
webui: bootstrap React 19 + TS + Vite + singlefile scaffold
```

```
webui: dark theme + global SCSS tokens
```

```
webui: apiClient + stores + types for all 7 admin endpoints
```

```
webui: layout, sidebar, hash routing, UI primitives, i18n (zh-CN)
```

```
webui: pages + cutover — replace web/index.html with built artifact
```

---

## Rollback Points

| Stage | Rollback action |
|-------|-----------------|
| After child 01 | Delete `webui/`. `git checkout web/index.html` to restore legacy UI. |
| After child 02 / 03 | Same as above — children 02/03 only add files inside `webui/src/`. |
| After child 04 | Same. Placeholder UI is the only thing in `web/index.html`; legacy UI restored by checkout. |
| After child 05 (post-cutover) | `git revert` the cutover commit. `web/index.html` reverts to legacy; `webui/` source can stay or be removed in a follow-up. |

No rollback is destructive — `webui/` is purely additive until cutover, and cutover is a single-file replacement that's one `git revert` away.

---

## Review Gates Summary

| Gate | Who runs | What it checks |
|------|----------|----------------|
| Phase 0 gate | User | Parent's prd/design/implement are correct and aligned with intent |
| End-of-child-01 gate | Parent | Hello-world builds to single `web/index.html`; `go build` works |
| End-of-child-02 gate | Parent | Build still passes; placeholder visually themed |
| End-of-child-03 gate | Parent | `npm run type-check` passes with stores & types in place |
| End-of-child-04 gate | Parent | All 5 routes render placeholders; sidebar works; build still single-file |
| End-of-child-05 gate (cutover) | Parent | Full functional smoke test against running gateway |
| End-of-parent gate | User | All acceptance criteria in PRD ticked |
