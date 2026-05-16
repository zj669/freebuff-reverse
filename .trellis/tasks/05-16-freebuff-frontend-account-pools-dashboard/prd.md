# FreeBuffReverse frontend operations console refactor

## Goal

Refactor the whole admin frontend around the FreeBuffReverse product model. The project is now FreeBuff-specific, so the UI may remove or fold away generic channel-first workflows and can be reorganized into an operational console for account pools, scheduler decisions, sessions, usage, and logs.

This remains a child task of `05-16-freebuff-call-latency-phase-timing`, but its scope is no longer limited to adding a small account-pool panel to `FreeBuffPage`.

## User Value

- Operators can understand capacity from one FreeBuffReverse-native console instead of jumping between duplicated channel/account/session/monitoring pages.
- Operators can see premium and low-tier account-pool health, including account counts, per-account score, quota window state, current sessions, and scheduling reasons.
- Operators can inspect a session and immediately know which account it selected, which model it serves, whether it is premium/unlimited/borrowed, why it was chosen, and what request pressure it is carrying.
- Operators can keep useful current metrics such as RPM/TPM, hourly traffic, token consumption, request logs, first response latency, and success/failure rates.
- Operators can debug scheduler behavior without reading raw backend logs unless a deeper incident requires it.

## Confirmed Facts From Repository Inspection

- The React frontend lives under `webui/` and is built into `web/index.html`; implementation must not hand-edit generated `web/index.html`.
- The default route already redirects to `/freebuff`, and the brand already shows `FreeBuffReverse`.
- Current route structure still exposes separate generic pages:
  - `/freebuff` via `FreeBuffPage`;
  - `/overview`;
  - `/monitoring`;
  - `/channels`;
  - `/accounts`;
  - `/sessions`;
  - `/logs`;
  - `/api-keys`.
- `FreeBuffPage` currently fetches FreeBuff models/accounts and displays:
  - account count;
  - active upstream session count;
  - premium remaining count;
  - model tiles;
  - account table with active upstream session, premium quota snapshot, runtime session/failure count, and refresh actions.
- `SessionsPage` currently fetches `/api/admin/sessions` and displays local session ID, `channel_id`, `account_id`, `selection_key`, health, details, concurrency, created time, and expiry time. It already reads `details.freebuff_model` and `details.freebuff_instance_id`, but does not expose scheduler score, pool, selection reason, or a first-class account identity.
- `OverviewPage` currently uses `/api/admin/metrics` and `/api/admin/metrics/series` to show RPM/TPM totals, top accounts, and trend data. These counters are useful and should be retained in the new console.
- `MonitoringPage` currently uses `/api/admin/usage/summary`, `/api/admin/usage/accounts`, and `/api/admin/usage/events` to show usage summaries, per-account usage, recent request events, latency, first response latency, tokens, status, and response class.
- `AccountsPage` currently supports account create/edit/delete, batch operations, priority, RPM limit, quota settings, session concurrency settings, enable/disable, and account filters. This functionality remains useful, but the FreeBuff-only product should not force operators to think in generic channels.
- `ChannelsPage` is mostly legacy product shape for a FreeBuff-only project. Its session policy settings may still be useful, but should become FreeBuff scheduler/config controls rather than a top-level channel page.
- Current FreeBuff frontend types include `FreeBuffAccount`, `FreeBuffQuotaSnapshot`, and `FreeBuffUpstreamSession`, but they do not yet model scheduler-derived pools, queue pressure, account score, admission ratios, or decision reason codes.
- Current backend admin routes include FreeBuff models/accounts/refresh, sessions, metrics, usage summary/accounts/events. No inspected route currently exposes a scheduler status endpoint, account scoring endpoint, or enriched session selection reason endpoint.

## Product Direction

The target UI is a FreeBuffReverse operations console with exactly five primary navigation items:

- `Dashboard`: operational summary, pool counts, scheduler pressure, hourly RPM/TPM, latency, errors, recent decisions.
- `Account Pools`: premium-capable pool, low-tier/unlimited pool, account scoring, quota windows, runtime health, batch management, refresh/login/import.
- `Sessions`: active sessions with selected account, account pool/state, score at selection, model, quota group, concurrency, expiry, reclaimability, and reason codes.
- `Traffic`: usage/events/logs combined into request-level diagnostics with phase timing, RPM/TPM, tokens, latency, and account/session links.
- `Settings`: API keys, read-only FreeBuff scheduler/admission config display, and required FreeBuff runtime settings.

The implementation should use this five-navigation model directly. This project is still in active development, so there is no frontend or backend compatibility requirement for old channel-first UI, old routes, old response shapes, or old terminology. Do not add compatibility redirects, duplicate legacy pages, old/new API shims, feature flags for the old UI, or fallback adapters whose only purpose is preserving obsolete abstractions.

## Requirements

- Refactor global navigation and page structure for a FreeBuff-only product:
  - use exactly the five primary navigation items: `Dashboard`, `Account Pools`, `Sessions`, `Traffic`, `Settings`;
  - remove top-level `Channels` as a primary concept;
  - merge duplicated account/FreeBuff account-pool views;
  - merge or cross-link session, usage, metrics, and logs where that improves diagnostics;
  - keep API key management accessible.
- Remove old compatibility surfaces rather than preserving them:
  - no `/channels` primary route;
  - no duplicated old `AccountsPage` plus new account-pool page;
  - no duplicated old `MonitoringPage`/`LogsPage` alongside new Traffic page;
  - no old/new UI feature flag;
  - no API compatibility layer for old frontend response shapes.
- Preserve useful existing capabilities:
  - GitHub auto-login / account import flows;
  - manual account add/edit/delete;
  - batch enable/disable/priority/RPM/quota/session-concurrency updates;
  - account refresh and batch refresh;
  - RPM/TPM metrics and trend data;
  - request logs and usage events;
  - session list and health state.
- Add account-pool dashboard data:
  - premium-capable account count;
  - low-tier/unlimited account count;
  - premium hot/ready/unknown/depleted counts;
  - reserved-unlimited, unlimited-hot, borrowed-unlimited counts;
  - cooldown/auth-failed/stale counts;
  - low-tier reserve warnings;
  - max premium cap warnings.
- Add account score visibility:
  - per-account current scheduler score;
  - score components or reason summary if backend provides them;
  - current pool and derived state;
  - premium quota remaining/limit/reset;
  - current premium quota window history flag;
  - RPM/TPM or recent request pressure;
  - failure/cooldown contribution;
  - active session contribution;
  - last selected time and last decision reason.
- Add session-level scheduler visibility:
  - selected account name/id;
  - account pool/state at selection time if available;
  - selected account score or score band at selection time if available;
  - model and quota group;
  - local session ID and upstream instance ID;
  - active request concurrency;
  - max concurrency;
  - expires/remaining time;
  - borrowed/reclaimable state;
  - premium session reuse/create/queue/reject reason;
  - related recent requests.
- Preserve and improve usage/metrics visibility:
  - current RPM/TPM totals;
  - one-hour RPM/TPM view or hourly bucketed counters when backend provides them;
  - per-account RPM/TPM;
  - per-model request/token totals if backend provides them;
  - latency, first response latency, first real content timing when available;
  - success/failure/rate-limit/auth/cooldown classifications;
  - request-to-account/session links.
- Add premium admission/scheduler status visibility:
  - active account count;
  - core premium account ratio and effective core account count;
  - max premium account ratio and effective max account count;
  - unlimited reserve ratio and effective reserve account count;
  - queue create threshold;
  - queue timeout;
  - session expiry and remaining-time diagnostics where backend exposes them;
  - per-premium-model queue pressure and burst/reject state.
- Keep scheduler/admission parameter editing out of the first frontend refactor:
  - render scheduler ratios, limits, thresholds, queue timeout, and session lifetime settings as read-only values;
  - do not add edit forms, save buttons, validation flows, or frontend service methods for scheduler config mutation;
  - implement scheduler parameter editing only as a future task after the backend write contract is explicitly designed.
- Keep the UI dense and operational:
  - avoid marketing-style hero/landing sections;
  - use compact KPI bands, tables, filters, tabs, and detail drawers;
  - make warning states visually clear without hiding dense data;
  - keep text from overflowing in tables and badges.
- Use backend-provided scheduler state for pools, score, and decisions. Do not silently infer final scheduler decisions from partial account/session data.
- Sanitize sensitive data:
  - do not render bearer tokens, GitHub credentials, `credential_enc`, raw upstream auth payloads, raw request bodies, or raw upstream responses.

## Backend API Dependencies

The frontend can start from the current APIs during implementation, but the final contract should be FreeBuffReverse-native. Backend compatibility with old channel-first admin response shapes is not required.

Recommended endpoint:

```text
GET /api/admin/freebuff/scheduler
```

Recommended semantic coverage:

```json
{
  "generated_at": "2026-05-16T15:30:00Z",
  "account_pools": {
    "premium_capable_total": 10,
    "premium_hot": 3,
    "premium_ready": 4,
    "premium_unknown": 1,
    "premium_depleted": 2,
    "low_tier_total": 6,
    "reserved_unlimited": 2,
    "unlimited_hot": 3,
    "borrowed_unlimited": 1,
    "cooldown_or_failed": 0,
    "stale_quota_snapshot": 1
  },
  "admission": {
    "active_account_count": 16,
    "core_premium_account_ratio": 0.35,
    "core_premium_account_limit": 6,
    "max_premium_account_ratio": 0.65,
    "max_premium_account_limit": 10,
    "unlimited_reserve_ratio": 0.25,
    "unlimited_reserve_account_count": 4,
    "queue_create_threshold": 3,
    "queue_timeout_ms": 15000,
    "no_unlimited_reserve": false
  },
  "premium_queues": [
    {
      "model": "deepseek/deepseek-v4-pro",
      "waiting": 4,
      "oldest_wait_ms": 8120,
      "active_matching_sessions": 3,
      "can_burst_create": true,
      "status": "queued_between_core_and_max",
      "last_reason": "queue_threshold_reached"
    }
  ],
  "accounts": [
    {
      "id": "account-1",
      "display_name": "fb-001",
      "pool": "premium_capable",
      "state": "premium_hot",
      "score": 87.5,
      "score_band": "high",
      "score_reasons": [
        "matching_premium_session",
        "partial_premium_burn_down",
        "healthy_runtime"
      ],
      "quota_group": "premium_shared",
      "active_model": "deepseek/deepseek-v4-pro",
      "session_expires_at": "2026-05-16T16:00:00Z",
      "session_remaining_ms": 1800000,
      "premium_remaining": 2,
      "premium_limit": 5,
      "premium_resets_at": "2026-05-17T00:00:00Z",
      "created_premium_session_in_current_window": true,
      "rpm_1h": 32,
      "tpm_1h": 148000,
      "borrowed_unlimited": false,
      "reclaimable": false,
      "last_selected_at": "2026-05-16T15:28:00Z",
      "last_decision_reason": "reuse_matching_premium_session"
    }
  ],
  "sessions": [
    {
      "id": "local-session-1",
      "account_id": "account-1",
      "account_display_name": "fb-001",
      "selection_key": "freebuff|deepseek/deepseek-v4-pro",
      "model": "deepseek/deepseek-v4-pro",
      "quota_group": "premium_shared",
      "upstream_instance_id": "inst-1",
      "pool": "premium_capable",
      "account_state": "premium_hot",
      "selection_score": 87.5,
      "selection_reason": "reuse_matching_premium_session",
      "in_flight": 1,
      "max_concurrency": 2,
      "expires_at": "2026-05-16T16:00:00Z",
      "remaining_ms": 1800000,
      "borrowed_unlimited": false,
      "reclaimable": false
    }
  ]
}
```

Hourly RPM/TPM should be displayed as a time-series plus per-account buckets in the first frontend refactor. Per-model request/token buckets are useful when backend data is already available, but they must not block the first refactor.

## Acceptance Criteria

- [ ] Global navigation and page layout are FreeBuffReverse-native and no longer make generic channel routing a primary operator workflow.
- [ ] Primary navigation uses exactly `Dashboard`, `Account Pools`, `Sessions`, `Traffic`, and `Settings`.
- [ ] Legacy channel-first routes/pages are removed or replaced, not kept as compatibility redirects or duplicate hidden surfaces.
- [ ] Existing API key management, login/logout, account import/login, account CRUD/batch updates, account refresh, sessions, metrics, usage, and logs remain accessible.
- [ ] Duplicate account views are consolidated or cross-linked so operators do not see conflicting account health stories.
- [ ] Dashboard shows premium-capable and low-tier/unlimited pool counts, premium admission status, queue pressure, one-hour/current RPM/TPM, token rate, latency, and error/rate-limit indicators.
- [ ] Account Pools view shows each account's pool, derived state, score, score reasons/components, premium quota window state, active sessions, RPM/TPM pressure, failure/cooldown state, and last scheduler decision.
- [ ] Sessions view shows each session's selected account, model, upstream instance ID, account pool/state, selection score, selection reason, concurrency, expiry/remaining time, and borrowed/reclaimable status.
- [ ] Traffic/Logs view preserves request logs and usage events while linking rows back to account and session where IDs are available.
- [ ] Settings shows scheduler/admission parameters read-only and does not expose scheduler parameter edit/save controls.
- [ ] One-hour RPM/TPM counters and existing current metrics are retained or improved.
- [ ] RPM/TPM first implementation includes a time-series view and per-account buckets; per-model buckets are optional when backend data is already available.
- [ ] UI handles backend partial rollout: missing scheduler/score fields render as explicit unavailable/unknown states, not misleading derived values.
- [ ] No credentials, bearer tokens, encrypted credentials, raw upstream responses, or raw request bodies are rendered by frontend code.
- [ ] Type-check and frontend build pass.
- [ ] Generated `web/index.html` is updated only by the normal frontend build process if this task performs implementation.

## Out Of Scope

- Backend scheduler implementation itself.
- Scheduler/admission parameter editing UI or backend mutation API in the first frontend refactor.
- Inventing account scores purely in the browser when backend does not expose score or score components.
- Legacy frontend/backend compatibility for old channel-first routes, old UI pages, or old admin response shapes.
- Removing request logs or API key management.
- Adding broad non-operational marketing pages.

## Open Questions

- None. Resolved: hourly RPM/TPM should use a time-series plus per-account buckets first; per-model buckets are non-blocking enhancement when backend data exists.
