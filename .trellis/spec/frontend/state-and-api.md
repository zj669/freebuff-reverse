# State & API Layer

> Two stacked layers: Axios `apiClient` (transport) + `<resource>Api` service objects (per-resource calls) + Zustand stores (state + actions). Pages talk to stores; stores talk to services; services talk to `apiClient`.

---

## Layer Diagram

```
React component  ──> useXxxStore(s => s.list)        // selector
                 └──> useXxxStore(s => s.fetch)      // action

XxxStore (Zustand) ──> xxxApi.list()                 // service call
                   └──> set({ list, loading: false })

xxxApi (service object) ──> apiClient.get('/api/admin/...')

apiClient (axios singleton) ──> Axios instance with interceptors
```

Skipping a layer is a bug. Pages must not call `apiClient` or `xxxApi` directly.

---

## Axios `apiClient` (Singleton)

`webui/src/services/api/client.ts` exports a single instance used everywhere. The class wraps an Axios instance and adds:

1. A configurable `apiBase` and `managementKey` (set after login via `setConfig`).
2. A request interceptor that attaches `Authorization: Bearer <managementKey>`.
3. A response interceptor that surfaces server version headers and dispatches an `unauthorized` window event on 401.
4. A normalized `handleError` that converts the backend's `{ "error": "<msg>" }` shape into a typed `ApiError`.

### Skeleton

```ts
// webui/src/services/api/client.ts
import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ApiError } from '@/types';
import { REQUEST_TIMEOUT_MS } from '@/utils/constants';

class ApiClient {
  private instance: AxiosInstance;
  private apiBase = '';
  private managementKey = '';

  constructor() {
    this.instance = axios.create({
      timeout: REQUEST_TIMEOUT_MS,
      headers: { 'Content-Type': 'application/json' },
    });
    this.setupInterceptors();
  }

  setConfig(cfg: { apiBase: string; managementKey: string; timeout?: number }) {
    this.apiBase = cfg.apiBase;
    this.managementKey = cfg.managementKey;
    this.instance.defaults.timeout = cfg.timeout ?? REQUEST_TIMEOUT_MS;
  }

  private setupInterceptors() {
    this.instance.interceptors.request.use((config) => {
      config.baseURL = this.apiBase;
      if (this.managementKey) {
        config.headers.Authorization = `Bearer ${this.managementKey}`;
      }
      return config;
    });

    this.instance.interceptors.response.use(
      (resp) => resp,
      (error) => Promise.reject(this.handleError(error)),
    );
  }

  private handleError(error: unknown): ApiError {
    if (axios.isAxiosError(error)) {
      const body = error.response?.data;
      const message =
        (typeof body === 'object' && body && typeof (body as { error?: unknown }).error === 'string'
          ? (body as { error: string }).error
          : error.message) || 'Request failed';
      const apiError = new Error(message) as ApiError;
      apiError.name = 'ApiError';
      apiError.status = error.response?.status;
      apiError.code = error.code;
      apiError.details = body;
      if (error.response?.status === 401) {
        window.dispatchEvent(new Event('unauthorized'));
      }
      return apiError;
    }
    const fallback = new Error(error instanceof Error ? error.message : 'Unknown error') as ApiError;
    fallback.name = 'ApiError';
    return fallback;
  }

  get<T>(url: string, config?: AxiosRequestConfig) {
    return this.instance.get<T>(url, config).then((r) => r.data);
  }
  post<T>(url: string, data?: unknown, config?: AxiosRequestConfig) {
    return this.instance.post<T>(url, data, config).then((r) => r.data);
  }
  put<T>(url: string, data?: unknown, config?: AxiosRequestConfig) {
    return this.instance.put<T>(url, data, config).then((r) => r.data);
  }
  delete<T>(url: string, config?: AxiosRequestConfig) {
    return this.instance.delete<T>(url, config).then((r) => r.data);
  }
  getRaw(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse> {
    return this.instance.get(url, config);
  }
}

export const apiClient = new ApiClient();
```

### `ApiError` type (in `webui/src/types/api.ts`)

```ts
export interface ApiError extends Error {
  name: 'ApiError';
  status?: number;
  code?: string;
  details?: unknown;
}
```

### Rules

- One instance, exported as `apiClient`. No new Axios instances anywhere else.
- The interceptors are the only place that knows about HTTP. Stores see a `Promise<T>`; UI sees an `ApiError`.
- `Authorization` is set per-request via interceptor, not stored on `axios.defaults.headers` — that way `apiClient.setConfig({ managementKey: '' })` immediately stops sending stale credentials.

---

## Service Objects (`webui/src/services/api/<resource>.ts`)

One module per backend resource. Each exports a single object named `<resource>Api` with method-name keys matching CRUD verbs.

### `freebuff-reverse` endpoint mapping

The Go backend exposes admin endpoints in `internal/api/router.go`. Each resource maps to one
service module:

```ts
// webui/src/services/api/channels.ts
import { apiClient } from './client';
import type { Channel } from '@/types';

export const channelsApi = {
  list: () => apiClient.get<Channel[]>('/api/admin/channels'),
};
```

```ts
// webui/src/services/api/accounts.ts
import { apiClient } from './client';
import type { Account, AccountInput, BatchAccountInput, BatchAccountResult } from '@/types';

export const accountsApi = {
  list: (channelId?: string) =>
    apiClient.get<Account[]>(
      channelId ? `/api/admin/accounts?channel=${encodeURIComponent(channelId)}` : '/api/admin/accounts',
    ),
  create: (input: AccountInput) => apiClient.post<Account>('/api/admin/accounts', input),
  batchUpdate: (input: BatchAccountInput) =>
    apiClient.post<BatchAccountResult>('/api/admin/accounts/batch', input),
  update: (id: string, input: Partial<AccountInput>) =>
    apiClient.put<Account>(`/api/admin/accounts/${encodeURIComponent(id)}`, input),
  delete: (id: string) => apiClient.delete<void>(`/api/admin/accounts/${encodeURIComponent(id)}`),
};
```

Account inputs may include FreeBuff proxy binding fields when used by the FreeBuff account onboarding/edit flow:

```ts
export interface AccountInput {
  channel_id: string;
  credential: string;
  display_name?: string;
  metadata?: Record<string, unknown>;
  proxy_id?: string;
  clear_proxy?: boolean;
}
```

Pages must not write `metadata.proxy_id` directly. The typed `proxy_id` and `clear_proxy`
fields are the account-binding contract; backend responses expose `proxy_binding`.

```ts
// webui/src/services/api/sessions.ts
import { apiClient } from './client';
import type { Session } from '@/types';

export const sessionsApi = {
  list: () => apiClient.get<Session[]>('/api/admin/sessions'),
};
```

```ts
// webui/src/services/api/logs.ts
import { apiClient } from './client';
import type { LogEntry } from '@/types';

export const logsApi = {
  list: (q: { channel?: string; account?: string; limit?: number } = {}) => {
    const params = new URLSearchParams();
    if (q.channel) params.set('channel', q.channel);
    if (q.account) params.set('account', q.account);
    if (q.limit) params.set('limit', String(q.limit));
    const qs = params.toString();
    return apiClient.get<LogEntry[]>(qs ? `/api/admin/logs?${qs}` : '/api/admin/logs');
  },
};
```

```ts
// webui/src/services/api/usage.ts
import { apiClient } from './client';
import type { UsageAccount, UsageEvent, UsageQuery, UsageSummary } from '@/types';

export const usageApi = {
  summary: (q: UsageQuery = {}) =>
    apiClient.get<UsageSummary>(`/api/admin/usage/summary${buildUsageQuery(q)}`),
  accounts: (q: UsageQuery = {}) =>
    apiClient.get<UsageAccount[]>(`/api/admin/usage/accounts${buildUsageQuery(q)}`),
  events: (q: UsageQuery = {}) =>
    apiClient.get<UsageEvent[]>(`/api/admin/usage/events${buildUsageQuery(q)}`),
};
```

Usage pages must follow the same direction as other pages:

```text
MonitoringPage -> useUsageStore.fetch(query) -> usageApi.summary/accounts/events -> apiClient
```

Do not have a page call multiple `usageApi` methods directly; the store owns fan-out,
loading/error state, and response normalization.

### Service object contract

| Method name | HTTP verb | Notes |
|-------------|-----------|-------|
| `list(...)` | GET | optional filter args; always returns an array |
| `get(id)` | GET | returns one record or rejects with 404 |
| `create(input)` | POST | returns the created record (server fills id, timestamps) |
| `update(id, input)` | PUT | full replace; backend treats omitted fields per its rules |
| `patch(id, input)` | PATCH | only when backend offers PATCH (none today) |
| `delete(id)` | DELETE | returns `void` (backend sends 204) |
| `<verb>Raw(...)` | any | only when the consumer needs the raw `AxiosResponse` (e.g., downloads) |

For `list(...)` services, normalize legacy or buggy `null` responses to `[]` at the service boundary before data reaches stores or table components. Stores may keep an additional `Array.isArray(...)` guard when an older browser session could already hold bad runtime state.

Service modules **must not**:
- Hold state.
- Cache responses (caching is the store's job).
- Call other service modules.
- Read from Zustand or React contexts.

### FreeBuff Proxy Pool APIs

FreeBuff proxy pool calls live in the FreeBuff service module, with state owned by a
dedicated store such as `useProxyPoolStore`:

```ts
export const freebuffApi = {
  listProxies: () => apiClient.get<FreeBuffProxy[]>('/api/admin/freebuff/proxies'),
  createProxy: (input: FreeBuffProxyInput) =>
    apiClient.post<FreeBuffProxy>('/api/admin/freebuff/proxies', input),
  importProxies: (input: { text: string }) =>
    apiClient.post<FreeBuffProxyImportResult>('/api/admin/freebuff/proxies/import', input),
  updateProxy: (id: string, input: Partial<FreeBuffProxyInput>) =>
    apiClient.put<FreeBuffProxy>(`/api/admin/freebuff/proxies/${encodeURIComponent(id)}`, input),
  testProxy: (id: string) =>
    apiClient.post<FreeBuffProxy>(`/api/admin/freebuff/proxies/${encodeURIComponent(id)}/test`),
  deleteProxy: (id: string) =>
    apiClient.delete<void>(`/api/admin/freebuff/proxies/${encodeURIComponent(id)}`),
};
```

The browser-visible proxy model must use redacted URLs only:

```ts
export interface FreeBuffProxy {
  id: string;
  name: string;
  url_redacted: string;
  scheme: string;
  host: string;
  port?: number;
  username?: string;
  is_active: boolean;
  notes?: string;
  health_status: 'unknown' | 'healthy' | 'unhealthy' | string;
  latency_ms?: number;
  last_checked_at?: number;
  last_error?: string;
  failure_count: number;
  exit_ip?: string;
  country?: string;
  region?: string;
  city?: string;
  created_at: number;
  updated_at: number;
}
```

Rules:

- Settings and account dialogs call store actions, not `freebuffApi` directly.
- `FreeBuffProxyInput.proxy_url` is write-only UI input. Do not store full URLs in Zustand after create/import succeeds.
- Settings proxy table may render `scheme`, `host`, `port`, health fields, and `exit_ip`/region metadata, but must never reconstruct or display the full credential-bearing proxy URL.
- Account Pools renders `Account.proxy_binding`, not raw metadata.
- Disabled/missing bindings render explicit status labels and must not be converted to direct/no-proxy in the frontend.

### Channel Account Onboarding APIs

When a channel supports more than one account setup method, follow the Aether-style separation:

- The channel list response exposes method metadata after channel selection.
- Feature components render those methods generically.
- HTTP calls stay inside `webui/src/services/api/*`.
- Long-lived UI state such as polling timers stays in the feature component or a feature-specific store action, not in service modules.
- Provider-specific details such as FreeBuff GitHub fingerprint fields must not be hardcoded into page-level components.
- Credential import methods are still generic UI: if method metadata declares `kind='credential'` plus `credential_input_mode='import'`, create mode renders only file/text import controls and one credential JSON/token textarea. The page must not ask for account name, raw metadata JSON, priority, RPM, active toggle, or quota in that onboarding surface; the provider importer/backend derives name and non-secret metadata.
- Account create mode is onboarding only. It may collect channel/auth method, credential text/file, and a display name only for non-import credential fallback. It must not collect priority, RPM, quota, active state, or raw metadata JSON. Bulk scheduling and quota changes belong to the account-pool batch panel backed by `POST /api/admin/accounts/batch`.

Recommended service shape:

```ts
export interface AccountAuthMethod {
  id: string;
  label: string;
  description?: string;
  kind: 'credential' | 'external_link';
  completion_mode?: 'poll' | 'manual_callback';
  requires_credential: boolean;
  callback_placeholder?: string;
  credential_input_mode?: 'import';
  credential_placeholder?: string;
  credential_import_hint?: string;
  credential_drop_title?: string;
  credential_drop_hint?: string;
}

export interface AccountLoginStartInput {
  method_id: string;
}

export interface AccountLoginCompleteInput {
  callback_url?: string;
}

export const channelAccountLoginsApi = {
  start: (channelId: string, input: AccountLoginStartInput) =>
    apiClient.post<AccountLoginStartResult>(
      `/api/admin/channels/${encodeURIComponent(channelId)}/account-logins`,
      input,
    ),
  poll: (channelId: string, sessionId: string) =>
    apiClient.get<AccountLoginPollResult>(
      `/api/admin/channels/${encodeURIComponent(channelId)}/account-logins/${encodeURIComponent(sessionId)}`,
    ),
  complete: (channelId: string, sessionId: string, input: AccountLoginCompleteInput) =>
    apiClient.post<AccountLoginPollResult>(
      `/api/admin/channels/${encodeURIComponent(channelId)}/account-logins/${encodeURIComponent(sessionId)}/complete`,
      input,
    ),
};
```

The UI must not parse provider callback params such as `code` or `state`; it only captures the full pasted callback URL for manual callback methods and sends it to the service layer. The UI must not receive or render provider auth tokens from external login polling or completion responses. Successful polling/completion should return the created account and non-secret identity metadata.

External login forms must not ask for raw account metadata JSON, scheduling fields, quotas, active state, or account names when the provider can return an identity. For those flows, `AccountLoginStartInput` carries only `method_id`; the backend should derive the final account name from provider identity fields, preferring user display name, then email, then provider user ID.

The single index barrel re-exports everything:

```ts
// webui/src/services/api/index.ts
export * from './client';
export * from './channels';
export * from './accounts';
export * from './sessions';
export * from './logs';
```

---

## Zustand Stores (`webui/src/stores/use<Name>Store.ts`)

One store per coherent state slice. Stores own:
- The cached data.
- Loading / error flags.
- Actions that wrap service calls.

### Skeleton

```ts
// webui/src/stores/useAccountsStore.ts
import { create } from 'zustand';
import type { Account, AccountInput, BatchAccountInput, BatchAccountResult } from '@/types';
import { accountsApi } from '@/services/api';

interface AccountsState {
  list: Account[];
  loading: boolean;
  error: string | null;

  fetch: (channelId?: string) => Promise<void>;
  create: (input: AccountInput) => Promise<Account>;
  batchUpdate: (input: BatchAccountInput) => Promise<BatchAccountResult>;
  update: (id: string, input: Partial<AccountInput>) => Promise<Account>;
  remove: (id: string) => Promise<void>;
}

export const useAccountsStore = create<AccountsState>((set, get) => ({
  list: [],
  loading: false,
  error: null,

  fetch: async (channelId) => {
    set({ loading: true, error: null });
    try {
      const list = await accountsApi.list(channelId);
      set({ list, loading: false });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : 'Failed to load accounts' });
      throw err;
    }
  },

  create: async (input) => {
    const created = await accountsApi.create(input);
    set({ list: [...get().list, created] });
    return created;
  },

  batchUpdate: (input) => accountsApi.batchUpdate(input),

  update: async (id, input) => {
    const updated = await accountsApi.update(id, input);
    set({ list: get().list.map((a) => (a.id === id ? updated : a)) });
    return updated;
  },

  remove: async (id) => {
    await accountsApi.delete(id);
    set({ list: get().list.filter((a) => a.id !== id) });
  },
}));
```

### Store conventions

| Aspect | Convention |
|--------|------------|
| File name | `use<Name>Store.ts`, named export `use<Name>Store` |
| State fields | `list` / `item` for data, `loading: boolean`, `error: string \| null` |
| Action naming | `fetch`, `create`, `update`, `remove` (not `delete` — reserved word in JS) |
| Async errors | re-thrown after `set({ error })` so pages can show a notification |
| Mutations | always go through `set({ list: get().list.map/filter(...) })` — never mutate in place |
| Initial state | first object passed to `create()` |
| Cross-store calls | allowed sparingly: `useAuthStore.getState().logout()` for "log me out on 401" |
| Persistence | use `zustand/middleware`'s `persist` only for genuine user prefs (theme, language, remembered API key) |

### Selectors in components

```tsx
// ✅ narrow selector — re-renders only when the count changes
const count = useAccountsStore((s) => s.list.length);

// ✅ stable function reference — Zustand returns the same function across renders
const fetch = useAccountsStore((s) => s.fetch);

// ❌ subscribes to whole store, re-renders on every change
const store = useAccountsStore();
```

For multiple slices, write multiple selector calls — don't combine into a single `(s) => ({a, b})` selector, which returns a new object every render and breaks shallow equality.

---

## Auth Store + Connection Lifecycle

The auth store is the special case. Responsibilities:

1. Store `apiBase` + `managementKey`, persisted via `persist` middleware.
2. Call `apiClient.setConfig({...})` on login and on hydration from persistence.
3. Listen for the `unauthorized` window event (dispatched by the apiClient interceptor) and clear credentials.

Skeleton:

```ts
// webui/src/stores/useAuthStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { apiClient } from '@/services/api/client';
import { STORAGE_KEY_AUTH } from '@/utils/constants';

interface AuthState {
  apiBase: string;
  managementKey: string;
  isAuthenticated: boolean;
  login: (creds: { apiBase: string; managementKey: string }) => Promise<void>;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      apiBase: '',
      managementKey: '',
      isAuthenticated: false,

      login: async ({ apiBase, managementKey }) => {
        apiClient.setConfig({ apiBase, managementKey });
        // Probe the server to validate creds. Reuse any GET endpoint that requires auth.
        await apiClient.get('/api/admin/channels');
        set({ apiBase, managementKey, isAuthenticated: true });
      },

      logout: () => {
        apiClient.setConfig({ apiBase: '', managementKey: '' });
        set({ apiBase: '', managementKey: '', isAuthenticated: false });
      },
    }),
    { name: STORAGE_KEY_AUTH },
  ),
);

if (typeof window !== 'undefined') {
  window.addEventListener('unauthorized', () => {
    useAuthStore.getState().logout();
  });
}
```

Note: `freebuff-reverse` does not currently have a `/login` endpoint — auth is just "do you have the right management key". The login flow is therefore a credential capture + probe, not a real authentication exchange.

---

## Error Handling Across Layers

| Layer | Responsibility |
|-------|----------------|
| `apiClient` | Convert axios errors to `ApiError`; dispatch `unauthorized` on 401. |
| Service module | Pass through. No catching. |
| Store action | `try/catch`, set `error`, re-throw so the page can react. |
| Component | Call the action inside `try/catch` if it wants a notification; otherwise let the store-level error flag drive UI. |

```tsx
try {
  await useAccountsStore.getState().create(input);
  notify.success(t('accounts.created'));
} catch (err) {
  notify.error(err instanceof Error ? err.message : t('common.unknownError'));
}
```

---

## Caching

The reference project keeps a 30-second cache per config section. For `freebuff-reverse`, the data sets are small enough that caching is **not** required in v1. If/when traffic warrants it:

- Cache at the store level, never in `services/api/*`.
- Key by the request shape (e.g., `Map<string, { data, timestamp }>`).
- Invalidate on `create`/`update`/`remove`.
- Use a constant for TTL (`CACHE_EXPIRY_MS` in `utils/constants.ts`).

Do not add caching until a measured need shows up; premature cache invalidation is more painful than re-fetching a 20-row list.

---

## Wrong vs Correct

### Wrong: page calls service directly

```tsx
// ❌ skips the store; state isn't shared, and other pages won't see updates
import { accountsApi } from '@/services/api';

function AccountsPage() {
  useEffect(() => { accountsApi.list().then(setLocal); }, []);
}
```

### Correct

```tsx
// ✅ store owns the data; other components on the page see the same list
import { useAccountsStore } from '@/stores';

function AccountsPage() {
  const accounts = useAccountsStore((s) => s.list);
  const fetch = useAccountsStore((s) => s.fetch);
  useEffect(() => { fetch(); }, [fetch]);
}
```

### Wrong: service module caches

```ts
// ❌ state in a stateless layer
let cached: Account[] | null = null;
export const accountsApi = {
  list: async () => cached ?? (cached = await apiClient.get('/api/admin/accounts')),
};
```

### Correct

```ts
// ✅ stateless service; cache (if any) lives in the store
export const accountsApi = {
  list: () => apiClient.get<Account[]>('/api/admin/accounts'),
};
```

### Wrong: returning a new object from a selector

```tsx
// ❌ object is fresh every render → unnecessary re-renders
const { list, loading } = useAccountsStore((s) => ({ list: s.list, loading: s.loading }));
```

### Correct

```tsx
// ✅ two narrow selectors — Zustand's identity check works
const list = useAccountsStore((s) => s.list);
const loading = useAccountsStore((s) => s.loading);
```

### Wrong: catching in the store and swallowing

```ts
// ❌ page can't tell what happened
fetch: async () => {
  try { ... } catch (err) { set({ error: String(err) }); }
}
```

### Correct

```ts
// ✅ set the error flag AND re-throw
fetch: async () => {
  try { ... }
  catch (err) {
    set({ error: err instanceof Error ? err.message : 'Failed' });
    throw err;
  }
}
```

---

## Common Mistakes

- **Forgetting to call `apiClient.setConfig` on hydration**: `persist` restores `apiBase` and `managementKey` into the store, but the Axios instance has empty defaults until `setConfig` is called. Wire this in the store's `onRehydrateStorage` hook or via an explicit `restore` action invoked from `App.tsx`.
- **Reading from `useStore.getState()` inside a render**: that's a one-shot read with no subscription — the component won't update. Use the hook form (`useStore((s) => s.x)`) in render code; `getState()` is for outside React (event handlers, store-to-store calls).
- **Putting derived data in the store**: if `activeCount` is just `list.filter(a => a.isActive).length`, derive it in the component or a memoized helper, not in store state. Stored derived data goes stale.
- **Mutating store state**: never `state.list.push(x)`. Always return new arrays/objects from `set`. Zustand uses shallow equality for selector subscriptions.
