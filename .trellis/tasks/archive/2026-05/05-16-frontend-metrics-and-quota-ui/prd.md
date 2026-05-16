# 03 · Frontend — metrics + quota UI

> Child of `05-16-account-metrics-and-quota`. Cross-cutting design (§7 wire-format additions, §8 UI integration) lives in the parent's `design.md`. This PRD lists only what *this* task owns.

## Goal

Surface the new backend capabilities in the existing React 19 webui:

1. **AccountsPage** gains a quota column showing `used / total + 期满 <time>`.
2. **AccountFormDialog** gains `quota_total` (number) + `quota_period` (select) inputs with the documented clear/reset semantics.
3. **OverviewPage** gains an RPM/TPM panel — two summary cards + a top-5-account table — polling `/api/admin/metrics?window=1m` on the existing 5s cadence.
4. New `useMetricsStore` + `metricsApi` + types + i18n keys.
5. Final cutover rebuild: `web/index.html` is regenerated and committed alongside source.

This task depends on **both** backend children being merged: it consumes the new fields on `/api/admin/accounts` and the new `/api/admin/metrics` endpoint.

## Scope

In scope:

### Types

- `webui/src/types/account.ts` — extend `Account` and `AccountInput`:
  ```ts
  interface Account {
    // …existing…
    quota_total: number;
    quota_period: '' | 'day' | 'week' | 'month';
    quota_used: number;
    quota_period_start: number;   // unix seconds
  }
  interface AccountInput {
    // …existing…
    quota_total?: number;
    quota_period?: 'day' | 'week' | 'month' | null;
  }
  ```
- `webui/src/types/metrics.ts` (new):
  ```ts
  export type MetricsWindow = '1m' | '1h';
  export interface MetricsRow {
    channel_id: string;
    account_id: string;
    rpm: number;
    tpm: number;
    window: MetricsWindow;
  }
  ```
- `webui/src/types/index.ts` — barrel adds `MetricsRow`, `MetricsWindow`.

### Service + store

- `webui/src/services/api/metrics.ts` (new) — `metricsApi.list({window?: MetricsWindow})`.
- `webui/src/services/api/index.ts` — re-export `metricsApi`.
- `webui/src/stores/useMetricsStore.ts` (new) — `{ list, loading, error, fetch(window?) }` following the same pattern as `useLogsStore`.
- `webui/src/stores/index.ts` — re-export.

### Pages

- `webui/src/pages/AccountsPage.tsx`:
  - Add a column between `priority` and `status`. Header `t('accounts.col.quota')`. Cell logic:
    - When `quota_total === 0`: `—`.
    - Else: `${quota_used} / ${quota_total}` on top + small dim row `${t('accounts.quota.until')} ${fmtTime(period_end_unix)}`.
  - Compute `period_end_unix` from `quota_period_start + period_duration(quota_period)` — add a helper `periodEndUnix(start, period)` to `webui/src/utils/format.ts` (pure, no React).
- `webui/src/features/accounts/AccountFormDialog.tsx`:
  - Two new fields below `is_active`:
    - `<Input type="number" label={t('accounts.form.field.quotaTotal')} value={values.quota_total} min={0} step={1}>`.
    - `<Select label={t('accounts.form.field.quotaPeriod')} value={values.quota_period} options={…}>` — options: `'day' | 'week' | 'month'`, plus a leading empty option `{ value: '', label: t('common.none') }`. Disable the select when `values.quota_total === 0`.
  - Submit behavior:
    - `quota_total = 0` (or empty) → send `quota_total: 0, quota_period: null` (clear on server).
    - `quota_total > 0` → require `quota_period !== ''`; client-side validate.
- `webui/src/features/accounts/useAccountForm.ts` — extend form state to include `quota_total`, `quota_period`. Default from `editing?.quota_total ?? 0`, `editing?.quota_period ?? ''`.
- `webui/src/features/accounts/accountValidation.ts` — add the `quota_total > 0 → quota_period !== ''` rule.
- `webui/src/pages/OverviewPage.tsx`:
  - Add a section between the existing stat-grid and "Recent logs", titled via `t('overview.metrics.title')`.
  - Two `<Card>` summary tiles: total RPM = `metrics.reduce((s,r)=>s+r.rpm, 0)`, total TPM = `metrics.reduce((s,r)=>s+r.tpm, 0)`. Show `—` when `metrics.length === 0`.
  - A `<Table>` of top-5 accounts by RPM (`metrics.slice().sort((a,b)=>b.rpm-a.rpm).slice(0,5)`): columns `channel`, `account` (mono first-8), `rpm`, `tpm`.
  - Poll `useMetricsStore.getState().fetch('1m')` in the existing 5s `setInterval`. Don't add a second interval — fold it into the existing `Promise.allSettled([…])`.

### i18n

Extend `webui/src/i18n/locales/zh-CN.json` with at minimum:

- `common.none` = "无"
- `accounts.col.quota` = "额度"
- `accounts.quota.until` = "期满"
- `accounts.form.field.quotaTotal` = "配额上限"
- `accounts.form.field.quotaPeriod` = "配额周期"
- `accounts.form.period.day` = "日"
- `accounts.form.period.week` = "周"
- `accounts.form.period.month` = "月"
- `accounts.form.error.quotaPeriodRequired` = "配置配额时必须选择周期"
- `overview.metrics.title` = "实时吞吐"
- `overview.metrics.totalRpm` = "RPM (1m)"
- `overview.metrics.totalTpm` = "TPM (1m)"
- `overview.metrics.topAccounts` = "RPM 前 5 名账号"
- `overview.metrics.col.channel` = "渠道"
- `overview.metrics.col.account` = "账号"
- `overview.metrics.col.rpm` = "RPM"
- `overview.metrics.col.tpm` = "TPM"

Plus any key you reference in TSX. Every `t('...')` MUST resolve.

### Cutover

After the source changes pass `npm run lint` + `npm run type-check`, run `npm run build` from `webui/`. The resulting `web/index.html` is the final cutover artifact; commit it alongside the source changes when the user takes over the commit step.

Out of scope:

- Channel-level metrics breakdown panel (only account-level shown in v1).
- Configurable polling window selector (always `1m` in v1).
- Quota progress bars / visual gauges (text-only display in v1).
- Spec updates.

## Constraints

- **Layer boundaries** (carry-forward from rewrite parent design): pages → stores → services → apiClient. Pages MUST NOT import `apiClient` or `*Api` directly.
- **No Chinese literals in TSX**. Every visible string flows through `t('...')`. The locale file is the only place Chinese values live.
- **Polling cleanup**: any `useEffect` with `setInterval` MUST `clearInterval` in the cleanup function. (Pre-existing OverviewPage already does; you fold the metrics fetch in.)
- **SCSS** for any new `.module.scss` referencing `$`-tokens MUST start with `@use 'variables' as *;` (per the documented deviation in `.trellis/tasks/archive/2026-05/05-15-webui-theming-styles/research/spec-deviation-sass-additionaldata.md`).
- **TypeScript strict** + `noUnusedLocals` + `noUnusedParameters`. Prefix unused args with `_`.
- **No new npm direct deps**.
- **Narrow Zustand selectors**: never `useStore()` without a selector function; never combine slices into a single object selector.
- **`Account.quota_period` is the literal union type** — `'' | 'day' | 'week' | 'month'`. Don't widen to `string`.

## Acceptance Criteria

- [ ] `cd webui && npm run lint` exit 0.
- [ ] `cd webui && npm run type-check` exit 0.
- [ ] `cd webui && npm run build` exit 0.
- [ ] `ls web/` shows exactly `embed.go` + `index.html`.
- [ ] `grep -E '<script src="[^"]+\.js"|<link[^>]*href="[^"]+\.css"' web/index.html` returns no matches.
- [ ] `go build ./cmd/gateway` from repo root exits 0.
- [ ] `grep -P '[\x{4e00}-\x{9fff}]' webui/src/pages webui/src/features webui/src/components` (and excluding `i18n/locales/`) returns no matches.
- [ ] `grep -rn "from '@/services" webui/src/pages webui/src/features` returns no matches.
- [ ] Every `t('...')` key referenced by new code exists in `zh-CN.json`.
- [ ] Runtime smoke against a running gateway (with both Child 01 + 02 backends in):
  - `POST /api/admin/accounts` with `{quota_total:5, quota_period:"day"}` → returned account has correct quota fields.
  - AccountsPage table shows `0 / 5` + `期满 …` row for that account.
  - AccountFormDialog edit-mode pre-fills quota_total and quota_period correctly.
  - Setting `quota_total = 0` and saving clears period on the server (verify via `GET /api/admin/accounts`).
  - OverviewPage shows the new metrics section. With zero traffic both totals are `—`; with simulated traffic both update on the 5s tick.

## Risk

- **Form state mismatch when `editing.id` changes**: `AccountFormDialog` already uses the parent-supplied `key` pattern to remount on identity change (see archived child 05 PRD note). Preserve this; don't fight it.
- **`quota_period_start` is unix seconds**: be careful in `fmtTime` calls — the existing helper multiplies by 1000. Confirm by reading `webui/src/utils/format.ts` first.
- **`periodEndUnix` math**: month-add via JS `Date.setMonth(m+1)` rolls over correctly across year boundaries; verify with a unit test if you write `periodEndUnix.test.ts`. Day = `start + 86400`, week = `start + 7*86400`, month = `new Date(...).setUTCMonth(...)`.
- **Empty top-5 case**: when `metrics.length === 0`, the table should render the existing empty state (`<div className="empty">{t('common.empty')}</div>`), not a blank `<table>`.
- **`Promise.allSettled` ordering**: the existing OverviewPage uses it; adding a 5th call doesn't break that. But the resulting `useEffect` dep array still depends only on `fetch` references — verify nothing slips into stale-closure territory.

## Notes

- Coordinate with the user on whether to commit the cutover (`web/index.html` regenerated). PRD-level rule: commit source + built HTML in ONE commit. The user takes over commits in the new session.
- If this task is dispatched via `trellis-implement`, after implementation completes, run `trellis-check` against the whole `webui/` to catch regressions in the previous rewrite's acceptance criteria (parent `implement.md` Phase 4).
