Active task: .trellis/tasks/05-15-webui-api-stores/

You are a Codex agent executing one slice of a larger frontend rewrite. Read this prompt fully before doing anything.

## What to read FIRST (mandatory, in this order)

1. `.trellis/tasks/05-15-webui-api-stores/prd.md` — your PRD, the source of truth.
2. `.trellis/tasks/05-15-webui-react-rewrite/design.md` — parent design, especially §3 (Data Contracts — exact wire-format JSON field names you MUST match), §5 (Stores Map — every store and its action shape), §2 (boundaries — your slice).
3. `.trellis/spec/frontend/state-and-api.md` — authoritative apiClient skeleton, service object contract, store conventions, error handling rules. Copy the canonical apiClient class verbatim.
4. `.trellis/spec/frontend/directory-structure.md` — layer import rules: `services/api/* → utils, types only`; `utils/* → types only (no react, axios, zustand)`; `stores → services, utils, types`.
5. Backend Go reference files (for cross-checking JSON field names, NOT for copying logic):
   - `internal/api/admin_handler.go` (channelView, accountView, createAccountReq shapes — these define the JSON wire response)
   - `internal/accounts/record.go` (Account Record JSON tags — note `Credential` is `json:"-"`)
   - `internal/accounts/pool.go` (Pool.Snapshot JSON tags = AccountRuntime wire shape)
   - `internal/session/session.go` (Session Snapshot JSON tags)
   - `internal/logs/repo.go` (logs.Entry JSON tags + Query shape)

## What you must write

Inside `webui/src/services/api/`:
- `client.ts` — exports a singleton `apiClient` (class-wrapping-axios). Copy the canonical skeleton from `state-and-api.md`. NOTE: per parent PRD `Out-of-scope` section, `setConfig` is implemented but `managementKey` defaults to `''`; the request interceptor adds `Authorization: Bearer <key>` only when key is non-empty. The `unauthorized` window event dispatch on 401 stays.
- `channels.ts` — exports `channelsApi.list()`.
- `accounts.ts` — exports `accountsApi.{list,create,update,delete}`.
- `sessions.ts` — exports `sessionsApi.list()`.
- `logs.ts` — exports `logsApi.list(q)`.
- `index.ts` — re-export barrel.

Inside `webui/src/stores/`:
- `useChannelsStore.ts` — `{ list, loading, error, fetch }`.
- `useAccountsStore.ts` — `{ list, loading, error, fetch, create, update, remove }` (NOT `delete` — JS reserved word).
- `useSessionsStore.ts` — `{ list, loading, error, fetch }`.
- `useLogsStore.ts` — `{ list, loading, error, fetch(query) }`.
- `useNotificationsStore.ts` — `{ items, notify({kind, message, timeoutMs?}), dismiss(id) }`. `kind` is `'info' | 'success' | 'warn' | 'error'`. Auto-generate ids (a counter or `crypto.randomUUID()`).
- `index.ts` — re-export barrel.

Inside `webui/src/types/`:
- `channel.ts` — `Channel` interface (parent design.md §3).
- `account.ts` — `Account`, `AccountInput`, `AccountRuntime` interfaces. **Account must NOT declare `credential`** (backend sets `json:"-"` so it's never returned). `AccountInput.credential` is required on create.
- `session.ts` — `Session` interface; `health` is a union literal.
- `log.ts` — `LogEntry` interface; `response_class` is a union literal.
- `api.ts` — `ApiError` interface extending `Error`.
- `index.ts` — barrel.

Inside `webui/src/utils/`:
- `constants.ts` — `export const REQUEST_TIMEOUT_MS = 15000;` and `export const STORAGE_KEY_AUTH = 'any-reverse.auth';` (the latter is unused in v1 but the spec's apiClient skeleton imports it — define it to keep types clean; or omit if your apiClient implementation doesn't import it).
- `format.ts` — pure functions: `fmtTime(unixSecs: number): string` (matches legacy `toLocaleString('zh-CN', { hour12: false })`), `fmtDuration(secs: number): string` (legacy logic: `<60 → s`, `<3600 → m`, else `Nh`).

## Hard rules — staying in your lane

- WRITE only inside `webui/src/{services,stores,types,utils}/`.
- DO NOT modify: `cmd/`, `internal/`, `web/`, `.trellis/`, `webui/src/styles/` (sibling 02's slice), `webui/src/{components,pages,features,router,i18n}/` (sibling 04 / 05's slices), `webui/src/{main,App}.tsx`, `webui/src/vite-env.d.ts`, `webui/package.json`, `webui/vite.config.ts`, `webui/tsconfig.json`, `webui/eslint.config.js`.
- DO NOT run git commands. Do not commit.
- DO NOT add new npm dependencies. `axios`, `zustand` are already in package.json.
- READ access to anything is fine.

## Type contract — exact wire field names (must match)

Refer to parent design.md §3 for the full table. Highlights:
- `Channel.session_ttl_secs`, `Channel.max_per_account`, `Channel.max_concurrent_per_session`, `Channel.active_sessions`, `Channel.has_auth_flow`.
- `Account.created_at`, `Account.updated_at`, `Account.is_active`, `Account.rpm_limit`, `Account.channel_id`. NO `credential` on `Account`.
- `Session.account_id`, `Session.channel_id`, `Session.selection_key`, `Session.created_at_unix`, `Session.expires_at_unix`, `Session.last_used_at_unix`, `Session.in_flight`, `Session.max_concurrency`, `Session.health`.
- `LogEntry.channel_id`, `LogEntry.account_id`, `LogEntry.session_id`, `LogEntry.response_class`, `LogEntry.latency_ms`, `LogEntry.created_at`.
- `AccountRuntime.account_id`, `AccountRuntime.session_count`, `AccountRuntime.cooldown_until_unix`, `AccountRuntime.consecutive_failures`, `AccountRuntime.last_used_at_unix`, `AccountRuntime.on_cooldown`.

If you get a field name wrong, every page that consumes it will silently render `undefined` — child 05 will fail. The wire format is the source of truth; cross-check by reading the Go JSON tags.

## How to verify before declaring done

From `/home/zj669/repo/any-reverse/webui`:
1. `npm run lint` — must exit 0.
2. `npm run type-check` — must exit 0.
3. `npm run build` — must exit 0 (note: build will fail if there's any unused import or unused export — strict mode + `noUnusedLocals`).
4. From repo root: `ls /home/zj669/repo/any-reverse/web/` — must show exactly `embed.go` and `index.html`.
5. Static grep checks:
   - `grep -r "from 'react'" /home/zj669/repo/any-reverse/webui/src/utils/` — MUST return nothing (utils may not import react).
   - `grep -r "from 'axios'" /home/zj669/repo/any-reverse/webui/src/{stores,utils}/` — MUST return nothing (only services/api/client.ts imports axios).
   - `grep -r "apiClient" /home/zj669/repo/any-reverse/webui/src/stores/` — should show only inside store actions, never as a re-export.

## Output expectation

When done, write a one-paragraph summary as your final message:
- Files created.
- Exit status of each verification command.
- Any deviations.

Do NOT proceed to the next child task. The orchestrator will archive your task.

## Anti-patterns to avoid

- Don't make `useAccountsStore.fetch` swallow errors — `set({ error })` then `throw`.
- Don't combine multiple slices into one selector that returns a new object (breaks shallow equality).
- Don't cache responses in service modules — caching, if any, lives in stores.
- Don't import from `@/stores` inside `@/services/api/*` — only the other direction is allowed.
- Don't add a `useAuthStore` — explicitly deferred (parent PRD §Out-of-scope).
