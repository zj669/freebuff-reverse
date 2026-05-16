# Design: FreeBuffReverse frontend operations console refactor

## Scope

This task may restructure the entire admin frontend because the product is now FreeBuffReverse-specific. The objective is not a decorative redesign; it is an operational information architecture refactor that removes stale channel-first duplication and makes scheduler/account/session behavior directly inspectable.

Implementation remains in the existing React/Vite frontend:

- `webui/src/router/MainRoutes.tsx`
- `webui/src/components/layout/Sidebar.tsx`
- `webui/src/pages/*`
- `webui/src/features/accounts/*`
- `webui/src/services/api/*`
- `webui/src/stores/*`
- `webui/src/types/*`
- `webui/src/i18n/*`
- page/module styles under `webui/src`

`web/index.html` is generated output and must only be changed through the frontend build.

## Proposed Information Architecture

Recommended primary navigation:

```text
Dashboard
Account Pools
Sessions
Traffic
Settings
```

Mapping from current pages:

```text
FreeBuffPage + useful OverviewPage metrics
  -> Dashboard

FreeBuffPage account table + AccountsPage management + scheduler account status
  -> Account Pools

SessionsPage + scheduler session diagnostics + linked recent requests
  -> Sessions

MonitoringPage + LogsPage + metrics details
  -> Traffic

ApiKeysPage + useful FreeBuff config controls
  -> Settings
```

Use the new route model directly. Do not keep legacy routes, redirects, shadow pages, old/new UI switches, or duplicated compatibility pages. The project is in active development and values a clean FreeBuffReverse contract over old channel-first compatibility.

## Dashboard Composition

The dashboard should answer "Can the system serve traffic right now, and where is pressure building?"

Core sections:

- pool summary:
  - premium-capable;
  - low-tier/unlimited;
  - premium hot/ready/depleted/unknown;
  - reserved/borrowed unlimited;
  - cooldown/auth/stale.
- scheduler/admission summary:
  - core/max premium limits;
  - current premium occupancy;
  - low-tier reserve;
  - premium queue state;
  - last rejection reason.
- traffic summary:
  - current RPM/TPM;
  - one-hour RPM/TPM;
  - tokens in/out;
  - success/failure/rate-limit counts;
  - average latency and first response latency.
- active pressure:
  - premium model queue rows;
  - short-remaining sessions as visibility-only diagnostics;
  - hottest accounts by RPM/TPM;
  - accounts blocked by cooldown/auth/stale quota.

## Account Pools View

This is the main operating surface for accounts. It should consolidate the current generic `AccountsPage` and FreeBuff account status table.

Table columns should include:

- account name/id;
- enabled status;
- pool;
- derived state;
- score;
- score reasons/components;
- premium remaining/limit/reset;
- current premium quota window history;
- active session count;
- active model(s);
- RPM/TPM current or one-hour values;
- priority/RPM limit/quota config;
- consecutive failures/cooldown;
- last selected time;
- last scheduler decision;
- refresh/edit actions.

Filters:

- pool;
- derived state;
- premium model/unlimited;
- score band;
- cooldown/auth/stale;
- has active session;
- search by account name/id.

Account create/edit/batch operations should stay here, adapted to FreeBuff wording. If channel selection remains technically required by backend account APIs, hide or prefill `freebuff` in the UI instead of presenting channel choice as a product concept.

## Sessions View

The sessions view should answer "Which account is this session using, and why?"

Session rows should include:

- local session ID;
- selected account name/id;
- selection key;
- model;
- quota group;
- upstream instance ID;
- account pool/state;
- account score or score band at selection time;
- selection reason;
- active request concurrency;
- max concurrency;
- health;
- created time;
- expiry/remaining time;
- borrowed/reclaimable flags;
- related recent request count or link.

The existing `details.freebuff_model` and `details.freebuff_instance_id` are useful but should become typed first-class fields when backend supports that. Until then, the service layer can normalize known `details` keys into a frontend view model.

## Traffic View

The traffic view should merge the useful parts of `MonitoringPage`, `LogsPage`, and metrics detail.

Required surfaces:

- usage summary by range;
- request events table;
- request logs table or unified event/log table if backend data allows;
- RPM/TPM metrics by account;
- one-hour trend chart;
- latency and first-response columns;
- first-content and phase timings when backend exposes them;
- filters by account/model/status/response class/path;
- links from request rows to account and session where IDs are present.

The current `channel` filter should be removed from user-facing traffic UI unless it is replaced by a real FreeBuff product concept. Do not keep it as a compatibility control.

## Settings View

Settings should contain:

- API keys;
- FreeBuff scheduler/admission config display;
- read-only scheduler/admission parameters for the first refactor;
- FreeBuff session policy controls that are still required by the runtime.

Scheduler/admission parameter editing is intentionally excluded from the first frontend refactor. Do not add edit controls, local draft state, frontend validation, save buttons, or write API calls for scheduler config in this task.

Do not keep a top-level `Channels` page as a normal or hidden operator destination. If a setting is still required, move the setting into `Settings` under FreeBuff wording and remove the old page.

## Data Contracts

Current APIs to preserve:

```text
GET  /api/admin/freebuff/models
GET  /api/admin/freebuff/accounts
POST /api/admin/freebuff/accounts/{id}/refresh
POST /api/admin/freebuff/accounts/refresh
POST /api/admin/freebuff/accounts/github-auto-login
GET  /api/admin/sessions
GET  /api/admin/metrics
GET  /api/admin/metrics/series
GET  /api/admin/usage/summary
GET  /api/admin/usage/accounts
GET  /api/admin/usage/events
```

Recommended new or enriched API:

```text
GET /api/admin/freebuff/scheduler
```

This endpoint should include:

- account pool summary;
- admission settings and effective limits;
- premium queue state;
- account score and score reasons/components;
- scheduler account state;
- enriched session selection state;
- hourly/current RPM/TPM as a time-series plus per-account buckets, or stable identifiers that allow joining metrics rows to accounts.
- per-model RPM/TPM buckets are optional and should render only when backend data is already available.

If backend chooses to enrich existing `/api/admin/sessions`, `/api/admin/metrics`, or `/api/admin/usage/*` instead, the frontend should normalize those responses into a FreeBuff operations view model.

## State Architecture

Avoid duplicating the same account/session facts across unrelated stores in conflicting shapes.

Recommended frontend state split:

- `useFreeBuffStore`: FreeBuff models, account pool snapshots, scheduler state, account refresh/import actions.
- `useSessionsStore`: raw or normalized active sessions.
- `useUsageStore`: usage summaries/events.
- `useMetricsStore`: RPM/TPM rows and series.
- view-model selectors/hooks: join accounts, scheduler state, sessions, usage, and metrics for page rendering.

Do not make every page independently infer account status, active sessions, premium quota, or score. Centralize normalization to reduce drift.

## Visual Design

This should feel like an operations console:

- dense table-first layout;
- compact KPI bands;
- tabs or segmented controls where they reduce route sprawl;
- detail drawer for account/session/request drilldown;
- badges for pool/state/reason/status;
- stable table columns and clipped/tooltip long IDs;
- no marketing hero sections or decorative layouts.

## Rewrite Strategy

Suggested rollout:

1. Replace navigation and route skeletons with the five FreeBuffReverse pages.
2. Build Dashboard from existing FreeBuff, metrics, usage, and sessions data.
3. Consolidate Account Pools from FreeBuff account status plus account management.
4. Enrich Sessions with account joins and scheduler data when backend contract exists.
5. Merge Monitoring/Logs into Traffic.
6. Move required FreeBuff runtime config into Settings.
7. Delete stale channel-first labels, filters, pages, and compatibility branches in the same refactor phase.

## Security

Never render:

- bearer tokens;
- GitHub credentials;
- `credential_enc`;
- raw provider request/response bodies;
- upstream auth payloads;
- raw upstream session JSON if it may contain sensitive values.

Only sanitized scheduler reason codes, score components, quota/session fields, metrics, and request metadata should reach UI components.
