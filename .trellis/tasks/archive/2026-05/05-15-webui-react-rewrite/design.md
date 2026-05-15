# Frontend React Rewrite — Technical Design (parent)

> This is the parent-level design. It defines cross-cutting decisions that the 5 child tasks must follow. Child tasks may have their own design notes for child-local concerns; they must not contradict this document.

---

## 1. Architecture (mirrors `.trellis/spec/frontend/*`)

```
┌──────────────────────────────────────────────────────────────────────┐
│  webui/  (source, never deployed, never embedded)                    │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │ src/                                                           │  │
│  │  main.tsx ─┬─► App.tsx ─► <I18nextProvider>                    │  │
│  │            │             └─► <HashRouter>                      │  │
│  │            │                   └─► <MainLayout>                │  │
│  │            │                         ├── <Sidebar/>            │  │
│  │            │                         ├── <TopBar/>             │  │
│  │            │                         └── <Outlet>              │  │
│  │            │                              ├ OverviewPage       │  │
│  │            │                              ├ ChannelsPage       │  │
│  │            │                              ├ AccountsPage       │  │
│  │            │                              ├ SessionsPage       │  │
│  │            │                              └ LogsPage           │  │
│  │            └─► apiClient.setConfig({ apiBase: '', ... })       │  │
│  │                                                                │  │
│  │  pages/* ─► stores/* ─► services/api/* ─► apiClient ─► axios   │  │
│  │                                                                │  │
│  │  styles/ (variables, themes, reset, global, mixins, components)│  │
│  │  i18n/   (i18next init + locales/zh-CN.json)                   │  │
│  └────────────────────────────────────────────────────────────────┘  │
│                                                                      │
│         vite build  (singlefile + cssCodeSplit:false +               │
│                      assetsInlineLimit:100M + outDir:'../web')       │
│                                  │                                   │
│                                  ▼                                   │
└──────────────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────────┐
│  web/  (Go embed target, exactly two files)                          │
│   ├── embed.go        // unchanged: //go:embed index.html            │
│   └── index.html      // freshly built, self-contained, committed    │
└──────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  go build ./cmd/gateway
                            single Go binary
```

The frontend's only contract with the backend is HTTP over 7 admin endpoints (see `internal/api/router.go`). No shared types, no codegen, no proxy server. Same-origin in production; Vite dev proxy in dev.

---

## 2. Boundaries Between Children

Each child owns one slice of the source tree. The slice boundaries are deliberately drawn so children can be checked in isolation.

| Child | Owns (write) | Reads from (does not write) |
|-------|--------------|-----------------------------|
| 01 bootstrap | `webui/package.json`, `webui/package-lock.json`, `webui/tsconfig.json`, `webui/tsconfig.node.json`, `webui/vite.config.ts`, `webui/eslint.config.js`, `webui/.prettierrc`, `webui/.gitignore`, `webui/src/main.tsx` (minimal), `webui/src/App.tsx` (placeholder), `webui/src/vite-env.d.ts`, `webui/index.html` (Vite template), first `web/index.html` build output | spec files |
| 02 theming | `webui/src/styles/{variables,themes,reset,global,mixins,components}.scss` | spec files; current color palette in legacy `web/index.html` (read for reference only) |
| 03 api+stores | `webui/src/services/api/*` (`client.ts`, `channels.ts`, `accounts.ts`, `sessions.ts`, `logs.ts`, `index.ts`), `webui/src/stores/*` (`useChannelsStore`, `useAccountsStore`, `useSessionsStore`, `useLogsStore`, `useNotificationsStore`, `index.ts`), `webui/src/types/*` (`channel.ts`, `account.ts`, `session.ts`, `log.ts`, `api.ts`, `index.ts`), `webui/src/utils/constants.ts` | Backend Go types in `internal/{channels,accounts,session,logs}` for field name accuracy |
| 04 layout+routing | `webui/src/components/{ui,common,layout}/*`, `webui/src/router/MainRoutes.tsx`, `webui/src/i18n/index.ts`, `webui/src/i18n/locales/zh-CN.json` (skeleton only; per-feature keys added by 05), `webui/src/App.tsx` (final), `webui/src/utils/format.ts` if needed | 02 styles, 03 stores (`useNotificationsStore` for `<NotificationContainer/>`) |
| 05 pages+cutover | `webui/src/pages/{Overview,Channels,Accounts,Sessions,Logs}Page.tsx` + `.module.scss`, `webui/src/features/accounts/{AccountFormDialog,AccountFilters,useAccountForm}.tsx`, full `webui/src/i18n/locales/zh-CN.json`, **final** `web/index.html` produced by `npm run build`, deletion of any legacy artifacts | 03 stores, 04 layout & UI primitives |

If a child needs to modify something outside its slice, it must update this table first and the parent must re-approve.

---

## 3. Data Contracts (Frontend ↔ Backend)

Pulled verbatim from `internal/` Go types so child 03 can write `webui/src/types/*` without guesswork. **These are the names the JSON wire uses, not the Go field names.**

### `Channel` (from `admin_handler.go:channelView`)

```ts
interface Channel {
  id: string;
  inbound_path: string;
  has_auth_flow: boolean;
  session_ttl_secs: number;
  max_per_account: number;
  max_concurrent_per_session: number;
  active_sessions: number;
}
```

### `Account` and `AccountInput` (from `admin_handler.go:accountView` + `accounts/record.go:Record` + `accounts/pool.go:Snapshot`)

```ts
interface AccountRuntime {
  account_id: string;
  session_count: number;
  cooldown_until_unix: number;
  consecutive_failures: number;
  last_used_at_unix: number;
  on_cooldown: boolean;
}

interface Account {
  id: string;
  channel_id: string;
  name: string;
  // credential is json:"-" on the backend Record — it is NEVER returned by GET.
  // It is only sent on POST/PUT. Frontend must treat it as write-only.
  priority: number;
  rpm_limit: number;
  is_active: boolean;
  metadata?: Record<string, unknown>;
  created_at: number;   // unix seconds
  updated_at: number;   // unix seconds
  runtime?: AccountRuntime;
}

interface AccountInput {
  channel_id: string;        // required on create; ignored on update
  name: string;
  credential: string;        // required on create
  priority?: number;
  rpm_limit?: number;
  is_active?: boolean;
  metadata?: Record<string, unknown> | null;
}
```

### `Session` (from `session/session.go:Snapshot`)

```ts
interface Session {
  id: string;
  channel_id: string;
  account_id: string;
  selection_key: string;
  created_at_unix: number;
  expires_at_unix: number;
  last_used_at_unix: number;
  in_flight: number;
  max_concurrency: number;
  health: 'healthy' | 'refreshing' | 'expired';
}
```

### `LogEntry` (from `logs/repo.go:Entry`)

```ts
interface LogEntry {
  id: string;
  channel_id: string;
  account_id?: string;
  session_id?: string;
  method: string;
  path: string;
  status: number;
  response_class: 'ok' | 'rate_limited' | 'auth_expired' | 'retryable' | 'fatal' | 'unknown';
  latency_ms: number;
  error?: string;
  created_at: number;        // unix seconds
}
```

### Error shape (every endpoint, `proxy_handler.go:writeJSONError` + `admin_handler.go:writeJSONError`)

```ts
interface ServerError { error: string; }   // -> mapped to ApiError by apiClient
```

---

## 4. Routing and Navigation

`createHashRouter` (spec) with the following routes:

```ts
[
  { path: '/',          element: <Navigate to="/overview" replace /> },
  { path: '/overview',  element: <OverviewPage /> },
  { path: '/channels',  element: <ChannelsPage /> },
  { path: '/accounts',  element: <AccountsPage /> },
  { path: '/sessions',  element: <SessionsPage /> },
  { path: '/logs',      element: <LogsPage /> },
  { path: '*',          element: <Navigate to="/overview" replace /> },
]
```

Sidebar items match this list in order. No protected routes — `<ProtectedRoute>` is not implemented in v1 because auth is out of scope (see PRD Deviations §2).

---

## 5. Stores Map

| Store | State | Fetch source | Polling owner | Notes |
|-------|-------|--------------|---------------|-------|
| `useChannelsStore` | `list: Channel[]`, `loading`, `error`, `fetch()` | `channelsApi.list()` | ChannelsPage & OverviewPage | read-only; channels are backend-registered |
| `useAccountsStore` | `list: Account[]`, `loading`, `error`, `fetch(channelId?)`, `create`, `update`, `remove` | `accountsApi.*` | AccountsPage | full CRUD; `credential` write-only |
| `useSessionsStore` | `list: Session[]`, `loading`, `error`, `fetch()` | `sessionsApi.list()` | SessionsPage & OverviewPage | snapshot-only |
| `useLogsStore` | `list: LogEntry[]`, `loading`, `error`, `fetch(query)` | `logsApi.list(q)` | LogsPage & OverviewPage | accepts `{channel?, account?, limit?}` |
| `useNotificationsStore` | `items: Notification[]`, `notify({kind,message})`, `dismiss(id)` | n/a | n/a | local-only; consumed by `<NotificationContainer/>` |

No `useAuthStore` in v1 (deferred). No persistence middleware in v1 (no user prefs to persist yet).

Polling lives in the page component via `useEffect` + `setInterval`, not in the store. The store has no notion of "live data" — it just exposes `fetch`. Page mounting/unmounting controls the interval lifetime. Polling cadences from spec & legacy UI:

| Page | Interval (ms) |
|------|---------------|
| Overview | 5000 |
| Sessions | 5000 |
| Channels | 15000 |
| Accounts | 15000 |
| Logs | 15000 |

---

## 6. Theme Tokens (Child 02 contract)

Source palette (preserved from legacy `web/index.html` so the rewritten UI looks like the current one):

```scss
// styles/variables.scss — color tokens (referenced via CSS vars in themes.scss)
$bg-dark:        #0f1115;
$panel-dark:     #161922;
$panel-2-dark:   #1d212c;
$border-dark:    #262b38;
$text-dark:      #e6e8ec;
$muted-dark:     #8a93a6;
$accent:         #cc7154;
$ok:             #4ade80;
$warn:           #fbbf24;
$bad:            #f87171;
$info:           #60a5fa;
```

Light theme variants are defined per spec ("Styling & Theming" — read in child 02) but only the dark theme is exposed as `:root` defaults in v1. The toggle UI is not required.

CSS Modules use `camelCase` locals; global classes use kebab-case BEM-ish (`card-header`, `btn-primary`).

---

## 7. Build Output Verification (parent's job, child 05 reports)

After child 05 runs `npm run build`, the parent verifies:

```bash
# Exactly two files, no others:
ls web/
# expected:
#   embed.go
#   index.html

# Self-contained — no external refs:
grep -E '<script src="[^"]*"|<link[^>]*href="[^"]*"' web/index.html
# expected: zero matches (all script/link tags are inline)

# Go side compiles and embeds it:
go build -o /tmp/any-reverse-gw ./cmd/gateway
ls -la /tmp/any-reverse-gw   # binary exists

# Spot-run:
DB_PATH=/tmp/any-reverse-smoke.db /tmp/any-reverse-gw &
curl -s http://localhost:8080/ | head -20   # should be the React shell
kill %1
```

If any of these fail, the parent rolls back to the previous commit on this branch and re-opens child 05.

---

## 8. Compatibility, Rollout, Rollback

- **No backend changes.** Existing 7 endpoints are sufficient; old UI keeps working until the moment `web/index.html` is overwritten by child 05.
- **Rollback shape**: revert the single commit that replaces `web/index.html` (and optionally also revert the `webui/` source addition if we want a clean rollback). The old hand-written HTML is still in git history and is byte-for-byte recoverable.
- **No feature flag.** The UI is a single embedded file; switching it is one git revert.
- **No data migration.** SQLite schema untouched; nothing in `internal/` changes.

---

## 9. Open Questions / Risks

| # | Question | Mitigation |
|---|----------|------------|
| Q1 | Does `vite-plugin-singlefile` v2.3.3 produce a fully inlined HTML for our app size? | Verified in child 01 with a hello-world build before child 05 ships full UI. Acceptance gate in child 01. |
| Q2 | Does `react-router-dom@^7` `HashRouter` need `basename`? | No — gateway serves SPA at `/`, hash routes (`/#/channels`) are server-irrelevant. |
| Q3 | What happens to legacy `web/index.html` between bootstrap (child 01) and cutover (child 05)? | Child 01 lets Vite build overwrite it (the first `npm run build` produces the placeholder shell). Between then and child 05, the UI shows a near-empty page. Acceptable because there is no production deployment of this repo (the project is a development tool). |
| Q4 | Does any-reverse expose the management key the spec assumes? | No. Spec is forward-looking. PRD §Out-of-scope captures this. `apiClient.setConfig({managementKey:''})` is the no-op default. |

---

## 10. Specs Touched

Child task PRDs must cite specifically these spec sections:

- `.trellis/spec/frontend/index.md` — tech stack snapshot, endpoint table.
- `.trellis/spec/frontend/directory-structure.md` — full layout, layered import rules.
- `.trellis/spec/frontend/tech-stack.md` — canonical `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, build verification.
- `.trellis/spec/frontend/state-and-api.md` — apiClient skeleton, store conventions, error handling.
- `.trellis/spec/frontend/component-conventions.md` — props shape, variants, file co-location.
- `.trellis/spec/frontend/styling-and-theming.md` — token table, BEM-ish + CSS Modules rule.
- `.trellis/spec/frontend/quality-guidelines.md` — strict TS rules, review checklist.

The `implement.jsonl` of each child must include the relevant subset of these so sub-agents get the right context.
