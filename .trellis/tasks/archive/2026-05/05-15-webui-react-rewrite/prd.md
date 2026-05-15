# Frontend React Rewrite (parent)

## Goal

Replace the hand-written `web/index.html` (~511 lines, inline CSS + vanilla JS, deprecated by `.trellis/spec/frontend/index.md`) with a React 19 + TypeScript + Vite admin UI. Source lives in a new top-level `webui/` directory; build output is a single self-contained `web/index.html` produced by `vite-plugin-singlefile` and embedded by `web/embed.go`. Deployment artifact remains one Go binary.

This is a **parent task**. It owns the cross-cutting requirement set and the final integration verification. Implementation is delegated to 5 children (see Task Map). The parent does no direct code work outside `prd.md` / `design.md` / `implement.md` and the final cutover acceptance gate.

## Scope

In scope:

- New `webui/` source tree per `.trellis/spec/frontend/directory-structure.md` (`src/`, `package.json`, `tsconfig.json`, `vite.config.ts`, `eslint.config.js`, `.prettierrc`, `.gitignore`).
- All dependencies pinned exactly as listed in `.trellis/spec/frontend/tech-stack.md` ("Dependencies (pinned)").
- Build pipeline emitting exactly one `web/index.html` with everything (JS, CSS, assets) inlined. `web/` ends up with exactly two files: `embed.go` and `index.html`.
- API client (axios singleton), per-resource service modules, Zustand stores per `.trellis/spec/frontend/state-and-api.md`.
- 5 pages reachable via HashRouter: **OverviewPage** (additive, see Deviations) + ChannelsPage + AccountsPage + SessionsPage + LogsPage, all backed by stores, all consuming `/api/admin/*`.
- Theme: dark default matching the current palette (`--bg: #0f1115`, `--accent: #cc7154`, etc.) via CSS variables defined in `styles/themes.scss`; a light theme variant is also defined per spec but does not need a UI toggle in v1.
- i18n via `i18next` + `react-i18next`. **Single locale (`zh-CN`)** in scope; en/zh-TW deferred. The i18next infrastructure (provider, namespacing, key conventions) is still set up so future locales can be added without refactor.
- ESLint flat config (`@eslint/js` + `typescript-eslint` + react-hooks + react-refresh) and Prettier config from spec; `npm run lint` and `npm run type-check` both pass.
- `web/embed.go` content is untouched; the file stays exactly as it is today (`//go:embed index.html`).
- `webui/package-lock.json` committed; `webui/node_modules/` and `webui/dist/` gitignored.

Out of scope (explicitly):

- `useAuthStore` / login flow / `Authorization: Bearer <managementKey>` header — the `any-reverse` backend has **no auth middleware** on `/api/admin/*` (verified in `internal/api/router.go`). Spec acknowledges this. We defer auth UI until the backend grows it.
- Caching at the store layer (spec says skip in v1; data sets are tiny).
- CI workflow file. Spec's "CI Pipeline (Recommended)" is a future task.
- New backend endpoints. UI consumes only the existing 7 admin endpoints.
- Mobile / responsive design tuning beyond what falls out of the spec layout.
- Real-time updates (WebSocket / SSE). Current 5s/15s polling cadence is preserved.
- **RPM / TPM / token usage metrics on Overview page.** Backend currently has zero token tracking and no sliding-window counters — adding them needs `ChannelAdapter` extension, `Runner` changes, schema changes (`request_logs` would need `tokens_in/tokens_out` columns), and a new metrics endpoint. Documented in "Deferred Follow-ups" below.
- **Account-level quota display and quota caps** (e.g., "this account: 1M tokens / month"). Requires new `accounts` schema columns (`quota_total`, `quota_period`, `quota_used_*`), a quota accounting service, and UI surfaces. Documented in "Deferred Follow-ups" below.

## Deferred Follow-ups (NOT in this task — write here so context isn't lost)

User explicitly amended scope on 2026-05-15 to **request** these features and **defer** them out of this rewrite. They become a follow-up task (or two — split likely by backend vs frontend):

1. **Backend metrics & token tracking** — `ChannelAdapter` grows a `TokenUsage(req, resp) (in, out int, ok bool)` hook (no-op default for non-LLM channels). `Runner.Execute` records `tokens_in/tokens_out` to a new column on `request_logs`. A new in-memory aggregator maintains 1-minute and 1-hour sliding windows per `(channel_id, account_id)`. New endpoint `GET /api/admin/metrics?window=1m|1h` returns `{ channel_id, account_id, rpm, tpm }` rows.
2. **Account-level quota caps** — `accounts` table gains `quota_total INTEGER`, `quota_period TEXT` ('day' | 'week' | 'month'), `quota_used INTEGER`, `quota_period_start INTEGER`. Pool checks `quota_used >= quota_total` before reserving a slot (rejects with cooldown until period rolls over). UI in AccountsPage gets a "额度" column showing `used / total` and a period-end timestamp; CreateAccountDialog grows quota fields.
3. **OverviewPage metrics row** — once #1 ships, OverviewPage adds an RPM/TPM panel grouped by channel and by top accounts.

Capture all three as a sibling parent task (`05-XX-account-metrics-and-quota`) when ready to work on it. **Do not** sneak any of this into the current rewrite — keeping this rewrite strictly spec-aligned is what makes it reviewable in one sitting.

## Deviations From Spec (documented up front)

1. **OverviewPage** is **added** on top of spec's initial route table. Spec lists `/channels /accounts /sessions /logs` only; the existing UI has an Overview tab (stat-grid + recent logs). User explicitly asked to preserve it. Default route redirects `/` → `/overview`. Spec's `MainRoutes` example is therefore extended, not replaced.
2. **Auth store deferred** (see Out of scope). `apiClient.setConfig()` is still implemented but is called once on app boot with `{ apiBase: '', managementKey: '' }` so HTTP works with same-origin paths and no Authorization header.
3. **i18n single locale.** Only `webui/src/i18n/locales/zh-CN.json` ships in v1. `en.json` may be created as a stub if necessary to satisfy types, but is not maintained.
4. **No `webui/public/`** directory unless we have a non-inlinable asset. Spec lists it as an option; we don't need it (favicon can be inlined or omitted).

## Constraints

- Single-artifact build. `ls web/` after build must show exactly `embed.go` and `index.html`. Anything else means a Vite misconfiguration.
- `go build ./cmd/gateway` from repo root must succeed with no Node toolchain present (the committed `web/index.html` is what `go:embed` consumes).
- TypeScript strict mode + `noUnusedLocals` + `noUnusedParameters` + `noFallthroughCasesInSwitch` — do not weaken.
- Pages **must not** call `apiClient` or service modules directly. Always go through a Zustand store action.
- `components/ui/*` **must not** import from `stores/*` or `services/*`. UI primitives are pure.
- `utils/*` **must not** import React or axios.
- Polling cadences preserved: 5s on Overview & Sessions tabs, 15s on Channels/Accounts/Logs.

## Acceptance Criteria

- [ ] `webui/` directory exists with the layout in `.trellis/spec/frontend/directory-structure.md`.
- [ ] `cd webui && npm ci && npm run lint && npm run type-check && npm run build` succeeds without warnings (lint warnings tolerated only where explicitly allowed by spec).
- [ ] After build, `ls web/` shows exactly `embed.go` and `index.html`. No `dist/`, no `assets/`, no separate JS/CSS files.
- [ ] `web/index.html` is self-contained: opening it in a browser standalone (no server) renders the shell; no `<script src="...">` or `<link href="...">` with external URLs.
- [ ] `go build ./cmd/gateway` from repo root succeeds. The resulting binary serves the new UI at `/`.
- [ ] Manual smoke test against a running `gateway`:
  - [ ] Overview tab loads, shows stat-grid + recent logs; 5s polling visible in Network panel.
  - [ ] Channels tab renders empty state (no adapters registered) without errors.
  - [ ] Accounts tab can create / edit / delete an account; backend SQLite reflects changes.
  - [ ] Sessions tab renders empty state without errors.
  - [ ] Logs tab loads with `?limit=` and `?channel=` filters working.
  - [ ] All API errors (e.g., backend down) surface as user-visible messages, not silent failures.
- [ ] All 5 children are `archived` (Trellis sense), the parent has run `gitnexus_detect_changes` to confirm no unexpected impact.
- [ ] The committed `web/index.html` is the freshly-built artifact; `git status` shows no dirty source under `webui/`.

## Task Map (Children)

Children are linked in `task.json.children`. Execution order is partial; 02 and 03 can run in parallel after 01, but 04 needs both, and 05 needs 04.

| Order | Slug | Title | Depends on |
|-------|------|-------|------------|
| 1 | `05-15-webui-bootstrap` | Bootstrap `webui/` scaffold + Vite single-file build | — |
| 2 | `05-15-webui-theming-styles` | Theming & global SCSS styles | 01 |
| 3 | `05-15-webui-api-stores` | API client, services, Zustand stores, types | 01 |
| 4 | `05-15-webui-layout-routing` | Layout, routing, UI primitives, i18n provider | 02 + 03 |
| 5 | `05-15-webui-pages-and-cutover` | Pages (Overview/Channels/Accounts/Sessions/Logs) + cutover | 04 |

Each child has its own PRD (and design.md / implement.md if marked complex). This parent's `implement.md` describes only the orchestration: when to start each child, what hand-off artifacts each must produce, and the final cutover gate.

## Notes

- Reference repo: `router-for-me/Cli-Proxy-API-Management-Center`. We borrow structure and conventions; we do **not** copy their API services (different backend).
- The deprecated `web/index.html` (511 lines hand-written) must not be modified between now and cutover. If a hotfix to the old UI is needed before this rewrite lands, do it on a separate task and rebase this one.
