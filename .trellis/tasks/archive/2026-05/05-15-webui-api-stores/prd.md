# 03 · API client, services, Zustand stores, types

> Child of `05-15-webui-react-rewrite`. Cross-cutting design (including wire-format types) lives in the parent's `design.md` §3. This PRD lists only what *this* task owns.

## Goal

Build the data-access layer — axios singleton, four per-resource service modules, four data stores plus one notifications store, and the typed wire shapes. Pages (child 05) and layout (child 04) consume this layer; this task ships **no UI**.

## Scope

In scope:

- `webui/src/services/api/client.ts` — `ApiClient` class wrapping a single Axios instance. Skeleton verbatim from `.trellis/spec/frontend/state-and-api.md` "Axios `apiClient` (Singleton)" but with the auth deviations from parent PRD: `setConfig` is implemented (so future auth work has the hook) but `managementKey: ''` is the default and the request interceptor adds the `Authorization` header only when `managementKey` is non-empty.
- `webui/src/services/api/channels.ts` exports `channelsApi.list()`.
- `webui/src/services/api/accounts.ts` exports `accountsApi.{list,create,update,delete}`.
- `webui/src/services/api/sessions.ts` exports `sessionsApi.list()`.
- `webui/src/services/api/logs.ts` exports `logsApi.list(q)`.
- `webui/src/services/api/index.ts` re-exports all of the above.
- `webui/src/stores/useChannelsStore.ts` — `{ list, loading, error, fetch }`.
- `webui/src/stores/useAccountsStore.ts` — `{ list, loading, error, fetch, create, update, remove }`. `remove` is named that way (not `delete`, JS reserved word) per spec.
- `webui/src/stores/useSessionsStore.ts` — `{ list, loading, error, fetch }`.
- `webui/src/stores/useLogsStore.ts` — `{ list, loading, error, fetch(query) }`.
- `webui/src/stores/useNotificationsStore.ts` — `{ items, notify({kind, message, timeoutMs?}), dismiss(id) }`. `kind` ∈ `'info' | 'success' | 'warn' | 'error'`.
- `webui/src/stores/index.ts` barrel.
- `webui/src/types/channel.ts`, `account.ts`, `session.ts`, `log.ts`, `api.ts`, and `index.ts` (barrel). Exact field names per parent design.md §3 — they are the JSON-on-the-wire names, not the Go field names.
- `webui/src/utils/constants.ts` with `REQUEST_TIMEOUT_MS = 15000` (and any other constants discovered during impl).
- `webui/src/utils/format.ts` with the time helpers used in legacy UI (`fmtTime(ts)`, `fmtDuration(secs)`). Pure functions, no React.

Out of scope:

- `useAuthStore` (deferred per parent PRD).
- Any caching / persistence (no `zustand/middleware` use in v1).
- Any UI consumption — this task creates the API/state plumbing only.

## Constraints

- Pages must not call `apiClient` or service modules. Stores are the only consumer of services. This task does not enforce that for callers (no callers yet) — it merely sets up the boundary.
- Errors from `apiClient` are `ApiError` (typed in `webui/src/types/api.ts`). Store actions `try/catch`, `set({ error })`, then **re-throw** so calling components can show notifications. See spec "Error Handling Across Layers" — Wrong vs Correct examples.
- Selectors used by future components: prefer narrow selectors (e.g., `useAccountsStore((s) => s.list)`). This task can't enforce, but document in comments where pages will consume.
- All store mutations return **new arrays/objects** (`list.map`, `list.filter`); never mutate in place.

## Acceptance Criteria

- [ ] All listed `.ts` files exist with exports matching the conventions.
- [ ] `cd webui && npm run lint && npm run type-check` exits 0.
- [ ] No file in `services/api/*` imports from `stores/*` or `react`.
- [ ] No file in `utils/*` imports from `react`, `axios`, or `zustand`.
- [ ] `types/*` files contain interfaces only — zero runtime imports.
- [ ] `apiClient` is exported as a singleton (a `const`, not a class to instantiate per call).
- [ ] `accountsApi.update(id, input)` URL-encodes `id` (matches spec example).
- [ ] `logsApi.list(q)` builds the query string with `URLSearchParams` and skips falsy fields (matches spec example).
- [ ] Store actions re-throw after setting `error`.

## Risk

- The Go backend's `Account` JSON tag `json:"-"` on `Credential` means the GET response never includes `credential`. The frontend `Account` type must NOT declare a `credential` field. `AccountInput` (used for POST/PUT) does. Getting this wrong shows as TS errors at child 05; better to nail it here.
- `logsApi.list(q)` — empty query case must produce `/api/admin/logs` with no trailing `?`. Backend tolerates `?` but spec example is the cleaner form.
- React 19 + `axios@^1.13.2` — confirm no SSR-only imports leak (Vite will fail the build if so).
