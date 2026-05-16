# Account Metrics & Quota (parent)

## Origin

This task implements the **Deferred Follow-ups** documented in the archived parent task `.trellis/tasks/archive/2026-05/05-15-webui-react-rewrite/prd.md` (section "Deferred Follow-ups"). User requested these features during the previous rewrite but explicitly deferred them to keep that rewrite spec-aligned. They are now in scope.

Read the archived parent for the original user-asked context (RPM/TPM display on Overview, "额度" column on Accounts page, account-level quota caps like "1M tokens / month"). Do not modify the archived task.

## Goal

Three independently verifiable deliverables, packaged as one parent for cross-cutting integration:

1. **Backend** — add per-(channel, account) RPM/TPM sliding-window metrics + token tracking. Surface via `GET /api/admin/metrics?window=1m|1h`.
2. **Backend** — add account-level quota caps (total/period/used + period_start). Pool refuses a slot when `quota_used >= quota_total`; rolls over on period boundary.
3. **Frontend** — surface both features in the UI (AccountsPage quota column + form fields; OverviewPage RPM/TPM panel).

## Scope

In scope (every item below is owned by exactly one of the three children):

- New `ChannelAdapter.TokenUsage(req, resp) (in, out int, ok bool)` interface method (no-op default for non-LLM channels; recommend a separate optional sub-interface `TokenCounter` over a breaking interface change — see design.md).
- New columns on `request_logs`: `tokens_in INTEGER NULL`, `tokens_out INTEGER NULL`.
- New columns on `accounts`: `quota_total INTEGER NULL`, `quota_period TEXT NULL CHECK (quota_period IN ('day','week','month'))`, `quota_used INTEGER NOT NULL DEFAULT 0`, `quota_period_start INTEGER NULL`.
- New in-memory metrics aggregator. Sliding windows: 1-minute (per-second buckets, 60 wide) and 1-hour (per-minute buckets, 60 wide). One row per `(channel_id, account_id)` — only emits rows for non-zero windows.
- New endpoint `GET /api/admin/metrics?window=1m|1h` returns `[{ channel_id, account_id, rpm, tpm, window }]`.
- `Pool.ReserveSlot` extension: read account's `quota_total/used/period/period_start`; if `quota_total > 0` and `quota_used >= quota_total` and now < period end → reject with `ErrQuotaExceeded`. On a successful `MarkResult(ClassOk)`, increment `quota_used` (persisted). On `now >= period_start + period_duration`, roll: zero `quota_used`, advance `period_start`.
- Admin handler exposes `quota_*` fields in `accountView` and accepts them in create/update request bodies.
- Frontend `Account` + `AccountInput` types grow the quota fields; AccountsPage table gains a column; AccountFormDialog gains the inputs.
- Frontend `useMetricsStore` (new) + `metricsApi.list({ window })`.
- Frontend `OverviewPage` gains an RPM/TPM panel: aggregate cards (total RPM, total TPM) + a small top-5-account table.
- i18n keys added to `zh-CN.json`.
- Cutover rebuild: `npm run build` regenerates `web/index.html`.

Out of scope (explicit):

- Channel-adapter implementations for actual LLM providers (separate task; whoever adds a `freebuff` / `openai` adapter implements `TokenCounter`).
- Per-user / per-tenant quotas — these are account-level only.
- Real-time push (WebSocket / SSE). 5s polling reused.
- Quota audit / quota-history log (just current state for v1).
- Spec updates to `.trellis/spec/backend/*` and `.trellis/spec/frontend/*` — a sibling `update-spec` task should follow when this lands.

## Constraints

- **Backward compatibility on the DB schema** — existing `accounts` rows without quota set must continue to work. `quota_total IS NULL` means "no quota". The Pool must short-circuit quota checks when not configured.
- **Backward compatibility on the wire** — existing `Account` JSON consumers tolerate new optional fields. `quota_used = 0` is the default for new + existing rows.
- **Token tracking is opt-in per channel** — channels that don't implement `TokenCounter` get `tokens_in = NULL, tokens_out = NULL` in logs; aggregator treats `NULL` as zero TPM contribution but still counts the request for RPM.
- **No new backend deps** — current pins are `golang.org/x/sync` + `modernc.org/sqlite`. Stay on those.
- **No new frontend direct deps** — already have axios, zustand, react-router, i18next.
- **i18n stays single-locale (`zh-CN`)** — standing decision.
- **No git commits inside child tasks** — user runs commits between tasks in a new session.

## Acceptance Criteria

- [ ] All three children archived.
- [ ] Migration runs cleanly on a fresh DB (`storage.Open` succeeds) and idempotently on a pre-existing DB (uses `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`-equivalent strategy — see design.md §schema).
- [ ] `go build ./cmd/gateway` succeeds.
- [ ] `cd webui && npm run lint && npm run type-check && npm run build` succeeds.
- [ ] After build, `ls web/` shows exactly `embed.go` + `index.html`.
- [ ] `GET /api/admin/metrics?window=1m` returns `[]` on a freshly seeded gateway with no traffic. After 5 simulated proxy requests, the same endpoint returns one row with `rpm = 5`.
- [ ] Seeding an account with `quota_total = 5, quota_period = 'day'`, then making 6 successful proxy requests, results in the 6th request being rejected with a quota error (status 503 + JSON `{"error": "quota exceeded"}` or similar — finalize in child 02 PRD).
- [ ] AccountsPage in a browser shows the quota column with `used / total` text and a period-end timestamp (or `—` for accounts without quota).
- [ ] AccountFormDialog can set / clear quota fields. Submitting `quota_total = 0` is equivalent to clearing.
- [ ] OverviewPage shows an RPM/TPM panel; cards display `—` when metrics endpoint returns empty.
- [ ] No regressions: all webui-rewrite parent-PRD acceptance criteria still pass (lint/type-check/build/`ls web/`/go build/runtime smoke).

## Task Map

| Order | Slug | Title | Depends on |
|-------|------|-------|------------|
| 1 | `05-16-backend-token-tracking` | Backend: token tracking + RPM/TPM metrics endpoint | — |
| 2 | `05-16-backend-account-quota` | Backend: account-level quota caps | — (can run parallel with 1) |
| 3 | `05-16-frontend-metrics-and-quota-ui` | Frontend: metrics + quota UI | 1 + 2 |

Each child has its own focused PRD. Cross-cutting design (interface signatures, schema migrations, the aggregator algorithm, the UI integration points) lives in this parent's `design.md`. Sequencing and verification details live in the parent's `implement.md`.

## Notes

- The previous rewrite's archived task tree is at `.trellis/tasks/archive/2026-05/05-15-webui-*`. The webui types, stores, and i18n infra it produced are the foundation Child 03 builds on.
- The Sass spec deviation (`@use 'variables' as *;` per `.module.scss` using `$`-tokens) is documented at `.trellis/tasks/archive/2026-05/05-15-webui-theming-styles/research/spec-deviation-sass-additionaldata.md`. Child 03 must respect it.
- The user explicitly said in the previous session: "额外还要账号级额度上限（如『该账号本月 100 万 tokens』）" — captured as the `quota_period = 'month'` use case. All three periods must work.
- The user asked for: "总揽页面需要显示rpm，tpm等参数，账号池那里需要显示每个账号的额度" — both surfaces are in scope, owned by Child 03.
