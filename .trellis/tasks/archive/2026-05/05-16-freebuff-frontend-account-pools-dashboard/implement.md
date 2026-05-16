# Implementation Plan: FreeBuffReverse frontend operations console refactor

## Preconditions

- Stay in planning until the user approves starting implementation.
- Read `.trellis/spec/frontend/index.md`, `.trellis/spec/frontend/state-and-api.md`, and `.trellis/spec/frontend/quality-guidelines.md` before editing frontend code.
- Confirm backend contracts for scheduler state, account score, enriched session selection, and hourly/per-account RPM/TPM. If backend is not ready, implement explicit unavailable states and avoid fake inference.
- Run GitNexus impact analysis before editing functions/classes, per project rules.

## Phase 1: Information Architecture

- Update route/navigation plan from generic channel/admin pages to FreeBuffReverse pages:
  - Dashboard;
  - Account Pools;
  - Sessions;
  - Traffic;
  - Settings.
- Replace legacy routes directly; do not add compatibility redirects or hidden fallback pages:
  - remove `/freebuff`;
  - remove `/overview`;
  - remove `/monitoring`;
  - remove `/logs`;
  - remove `/accounts`;
  - remove `/channels`;
  - keep `/sessions` only if it is the new FreeBuffReverse Sessions page.
- Update i18n labels and remove stale channel-first user-facing copy.

## Phase 2: Shared FreeBuff View Models

- Add or update frontend types for:
  - scheduler status;
  - account pools;
  - account score;
  - score reasons/components;
  - premium queue status;
  - enriched session selection state;
  - hourly/current RPM/TPM time-series and per-account joins.
- Add API methods for scheduler state if backend exposes a new endpoint.
- Add service-layer normalizers so pages consume stable frontend view models instead of duplicating joins.
- Keep raw API client types separate from rendered view models while backend contracts are being rewritten, but do not build old/new compatibility adapters.

## Phase 3: Dashboard

- Build a FreeBuffReverse dashboard using existing data first:
  - account totals;
  - session totals;
  - premium remaining;
  - current RPM/TPM;
  - one-hour RPM/TPM trend if available;
  - success/failure;
  - latency/first response;
  - recent problematic requests.
- Add scheduler sections when backend data exists:
  - premium/low-tier pool counts;
  - admission limits;
  - premium queue pressure;
  - reserve warnings;
  - max-cap/rejection warnings.

## Phase 4: Account Pools

- Consolidate current `FreeBuffPage` account status and `AccountsPage` management.
- Keep:
  - account create/edit/delete;
  - GitHub auto-login/import;
  - batch operations;
  - refresh account/all;
  - priority/RPM/quota/session-concurrency settings.
- Add:
  - pool;
  - derived state;
  - score and score reasons/components;
  - current-window premium history;
  - premium remaining/limit/reset;
  - active sessions/models;
  - per-account RPM/TPM;
  - last selected time;
  - last scheduler decision.
- Hide or prefill `channel_id=freebuff` in account forms if backend still requires it.

## Phase 5: Sessions

- Preserve existing session health/concurrency/expiry table.
- Enrich session rows with:
  - selected account display name/id;
  - model;
  - quota group;
  - upstream instance ID;
  - account pool/state;
  - selection score;
  - selection reason;
  - borrowed/reclaimable state;
  - related recent request link/count.
- Normalize existing `details.freebuff_model` and `details.freebuff_instance_id` until backend returns first-class fields.

## Phase 6: Traffic

- Merge monitoring and logs into a single traffic diagnostics area.
- Preserve:
  - usage summary;
  - usage accounts;
  - request events;
  - logs;
  - RPM/TPM rows;
  - metrics series.
- Improve filters:
  - range;
  - model;
  - account;
  - session;
  - status;
  - response class;
  - path.
- Add phase timing/first-content columns when backend exposes them.

## Phase 7: Settings

- Keep API key management.
- Move useful runtime policy controls into FreeBuff settings if still required.
- Render scheduler/admission parameters as read-only values.
- Do not implement scheduler parameter mutation in this refactor:
  - no edit controls;
  - no local draft state;
  - no save action;
  - no write API method;
  - no validation flow for scheduler config edits.

## Validation

- Frontend build from `webui/`:
  - `npm run build`
- Type-check command if separate from build.
- Existing frontend tests if present.
- Manual browser checks:
  - desktop and mobile widths;
  - dashboard with populated data;
  - dashboard with missing scheduler endpoint;
  - account create/edit/batch/refresh;
  - GitHub auto-login/import;
  - sessions with and without enriched scheduler fields;
  - traffic filters;
  - API key management;
  - old channel-first routes are gone from navigation and route config.

## Risk Areas

- Losing useful functions while deleting legacy pages; each useful operation must move into one of the five new pages in the same phase.
- Rendering misleading pool/score/session-selection data when backend has not exposed stable scheduler facts.
- Creating conflicting account state joins across multiple pages.
- Breaking account management while moving it into Account Pools.
- Overloading the Dashboard with too many tables instead of keeping drilldowns in Account Pools/Sessions/Traffic.
- Accidentally exposing credential-bearing account/session/raw upstream fields.

## Rollback

Rollback is a git-level revert of the refactor commit/phase, not a runtime compatibility mode. Do not keep legacy routes, duplicate old pages, or old API shims as fallback code inside the final implementation.
