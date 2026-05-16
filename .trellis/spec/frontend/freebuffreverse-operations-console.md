# FreeBuffReverse Operations Console

## Scenario: FreeBuffReverse frontend refactors have no legacy compatibility requirement

### 1. Scope / Trigger

- Trigger: frontend work changes product information architecture, admin navigation, page ownership, or the API contracts consumed by `webui/`.
- Applies to the FreeBuffReverse pivot where the project is no longer a generic multi-channel reverse-proxy admin UI.
- This spec is mandatory before touching route structure, navigation labels, account/session/usage pages, FreeBuff scheduler UI, or generated admin API types.

### 2. Signatures

Primary navigation is exactly the FreeBuffReverse operations model:

```text
Dashboard
Account Pools
Sessions
Traffic
Settings
```

Frontend route modules may choose concrete paths, but the visible operator model must map to these five concepts:

```text
/dashboard
/account-pools
/sessions
/traffic
/settings
```

Legacy top-level concepts are not product routes:

```text
/channels
/accounts
/monitoring
/logs
/overview
/freebuff
```

During this development-stage rewrite, these legacy paths should be removed or replaced by the new route model in one change set. Do not add compatibility redirects, shadow pages, duplicated route trees, or "old UI" switches.

### 3. Contracts

- The frontend is FreeBuffReverse-specific. UI copy, page names, filters, and table columns should use FreeBuff account-pool, scheduler, session, traffic, and settings language.
- Channel-first UI is forbidden unless the visible operator concept is explicitly a FreeBuff setting. Backend implementation details such as `channel_id = "freebuff"` must not leak as a product-level filter or navigation item.
- Account management belongs in `Account Pools`, not a generic `Accounts` page.
- Request diagnostics belong in `Traffic`, not split across generic `Monitoring` and `Logs` pages.
- API key management, proxy-pool management, and FreeBuff scheduler/config controls belong in `Settings`.
- Account proxy binding is a first-class Account Pools field. Render typed `proxy_binding` summaries from the backend; do not parse `metadata.proxy_id` in page components and do not show full proxy URLs.
- Account import/edit dialogs may expose a proxy selector only for FreeBuff account onboarding/editing. Bulk import applies one selected proxy to all accounts created by that import request; individual accounts can be changed afterward from edit.
- Shared view-model normalization should join account, scheduler, session, metrics, and usage facts once. Do not have pages independently infer account pool, score, quota-window state, active session state, or scheduler reason.
- Missing backend scheduler fields must render as explicit `unknown` / `unavailable`. Do not invent account scores, selected-account reasons, or pool decisions in the browser.

### 4. Validation & Error Matrix

| Condition | Required behavior |
|---|---|
| Old route still appears in primary navigation | Fail review. Remove it or replace it with the new five-route model. |
| Page shows `channel` as a user-facing product filter | Fail review unless the screen is an internal Settings control and the label is FreeBuff-specific. |
| Implementation adds redirects from old routes for compatibility | Fail review. No compatibility redirects during this active rewrite. |
| Page computes scheduler score without backend score data | Fail review. Show `unknown` and request backend contract support. |
| Page renders full proxy URL or proxy password | Fail review. Use backend `url_redacted` only. |
| Page reads or writes `metadata.proxy_id` directly | Fail review. Use the typed `proxy_id`, `clear_proxy`, and `proxy_binding` contracts. |
| Scheduler endpoint/field is missing | Render explicit unavailable/unknown state; keep unrelated current data visible. |
| Generated `web/index.html` is hand-edited | Fail review. Edit `webui/` and run the build. |

### 5. Good/Base/Bad Cases

- Good: `Dashboard` shows pool counts, scheduler pressure, one-hour RPM/TPM, latency, error/rate-limit signals, and links to drilldown pages.
- Good: `Account Pools` merges FreeBuff account state and account management, including score, score reasons, premium window state, active sessions, RPM/TPM pressure, and batch controls.
- Good: `Account Pools` shows proxy binding name/status and edit controls without exposing proxy credentials.
- Good: `Sessions` shows selected account, model, quota group, upstream instance, account pool/state, selection score, selection reason, concurrency, expiry, and reclaimability.
- Good: `Settings` contains proxy-pool create/import/edit/delete controls alongside operational settings, not as a sixth primary navigation item.
- Base: backend score is not ready; account rows show pool/quota/runtime from existing APIs and a visible `score unavailable` state.
- Bad: keeping `/channels` in the sidebar because older code already has a `ChannelsPage`.
- Bad: putting proxy-pool management under a top-level `Proxies` route or requiring operators to edit raw account metadata JSON.
- Bad: duplicating `AccountsPage` and `FreeBuffPage` so operators see two account health stories.

### 6. Tests Required

- Router/navigation test or build-time assertion confirms only the five FreeBuffReverse primary navigation items are visible.
- Page tests or manual QA cover Dashboard, Account Pools, Sessions, Traffic, and Settings with populated and missing scheduler data.
- Type checks assert scheduler/account/session view models distinguish `unknown` from valid score/pool/reason values.
- Proxy-pool UI tests or manual QA cover Settings create/import/edit/delete, Account Pools binding display, account import proxy selection, and account edit binding changes.
- Build verification uses the normal `webui` build path and regenerates `web/index.html` only as output.

### 7. Wrong vs Correct

#### Wrong

```tsx
const NAV_ITEMS = [
  { to: '/freebuff', label: 'FreeBuff' },
  { to: '/overview', label: 'Overview' },
  { to: '/monitoring', label: 'Monitoring' },
  { to: '/channels', label: 'Channels' },
  { to: '/accounts', label: 'Accounts' },
  { to: '/sessions', label: 'Sessions' },
  { to: '/logs', label: 'Logs' },
]
```

This keeps the old generic product model and forces duplicate account/request views.

#### Correct

```tsx
const NAV_ITEMS = [
  { to: '/dashboard', labelKey: 'nav.dashboard' },
  { to: '/account-pools', labelKey: 'nav.accountPools' },
  { to: '/sessions', labelKey: 'nav.sessions' },
  { to: '/traffic', labelKey: 'nav.traffic' },
  { to: '/settings', labelKey: 'nav.settings' },
]
```

This treats FreeBuffReverse as the product and organizes pages around operator jobs.

## Design Decision: no compatibility layer during active FreeBuffReverse rewrite

**Context**: The project is still in active development, and the product scope has narrowed to FreeBuffReverse. Keeping old route/API/UI compatibility would preserve obsolete abstractions and make the scheduler/account-pool work harder to reason about.

**Decision**: Do not add backward-compatible frontend routes, duplicate legacy pages, feature flags for old UI, or compatibility adapters for old channel-first concepts. Replace the old shape with the new FreeBuffReverse shape directly.

**Consequence**: This allows larger coordinated edits across frontend and backend. Review should prefer a clean contract over preserving old names, old paths, or old response fields.
