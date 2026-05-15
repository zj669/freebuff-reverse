# 05 · Pages (Overview/Channels/Accounts/Sessions/Logs) + cutover

> Child of `05-15-webui-react-rewrite`. Cross-cutting design lives in the parent's `design.md` (data contracts §3, polling cadences §5, build verification §7). This PRD lists only what *this* task owns.

## Goal

Implement the five admin pages against the already-existing stores (child 03) and UI primitives (child 04), and run the cutover: a final `npm run build` whose `web/index.html` is committed and verified against a running gateway. After this task ships, the rewrite is feature-complete.

## Scope

### Pages (`webui/src/pages/`)

Each is one `.tsx` + one `.module.scss`. All consume stores via narrow selectors; none call `apiClient` directly.

- `OverviewPage.tsx` — stat-grid Cards (channels count, accounts count, active-session count, success rate over last 100 logs) + a top-20 "recent logs" `Table`. Polls overview data on a 5s interval (`setInterval` in a `useEffect`, cleared on unmount). The success-rate computation: `logs.filter(l => l.response_class === 'ok').length / logs.length`.
- `ChannelsPage.tsx` — read-only `Table` of `channelView` fields. Toolbar shows hint text "渠道由后端代码注册，此处只读" and a refresh button. 15s polling.
- `AccountsPage.tsx` — channel-filter `Select`, "+ 新建账号" button, `Table` of accounts with runtime columns. Row actions: edit (opens `AccountFormDialog`) and delete (uses `ConfirmationModal`). 15s polling.
- `SessionsPage.tsx` — `Table` of session snapshots. Truncate `id` and `account_id` to first 8 chars for display, full value in title attribute. Health badge: `'healthy' → ok`, `'expired' → bad`, others `→ warn`. 5s polling.
- `LogsPage.tsx` — channel-filter `Select`, limit `Input` (numeric, 10–500, default 100), `Table` of log entries. Status code colored: `0 || >=500 → bad`, `>=400 → warn`, else `ok`. Response class badge mapping per legacy UI (`web/index.html` lines 384–388). 15s polling.

### Features (`webui/src/features/accounts/`)

A feature folder for AccountsPage's CRUD dialog. Per `.trellis/spec/frontend/directory-structure.md` "Features".

- `AccountFormDialog.tsx` + `.module.scss` — `<Modal>` containing the form: channel `Select` (disabled when editing), name `Input`, credential `<textarea>`, priority `Input`, RPM `Input`, is_active `ToggleSwitch`, metadata `<textarea>` with JSON validation. On submit, calls `useAccountsStore.getState().create(...)` or `.update(...)` based on whether an id was passed. Re-throws errors so AccountsPage can `notify.error(...)`.
- `useAccountForm.ts` — controlled form state hook + JSON parse for metadata (returns `null` if input is empty/blank, throws with friendly message on invalid JSON).
- `accountValidation.ts` — pure validators: `name` non-empty, `credential` non-empty on create.
- `index.ts` — barrel exposing `AccountFormDialog`.

### i18n

- Extend `webui/src/i18n/locales/zh-CN.json` with **every** UI string used in the 5 pages and the features folder. Suggested namespaces: `overview.*`, `channels.*`, `accounts.*`, `sessions.*`, `logs.*`, plus `accounts.form.*` for the dialog. **No Chinese string literals in `.tsx`** — verified by spot-grep in the acceptance check.

### Cutover

- After all pages compile and `npm run lint && npm run type-check` pass, run `npm run build`. Commit the resulting `web/index.html` together with the source changes in one logical commit (`webui: pages + cutover`).
- Manual smoke test against a running gateway (see Acceptance Criteria below).
- Update `AGENTS.md` and the project `CLAUDE.md` if anything in the trellis or gitnexus section becomes inaccurate (e.g., new file counts). Treat this as light housekeeping, not a mandatory deliverable; if nothing changed in those files' truth claims, leave them alone.

Out of scope:

- New backend endpoints. The 7 existing admin endpoints are sufficient.
- CI workflow files (recommended in spec, deferred to a follow-up task).
- Removing `webui/` from git or any other cleanup of the source tree. `webui/` is permanent.
- Documenting the rewrite in a separate README. The Trellis spec is the documentation.

## Acceptance Criteria

### Build & embed

- [ ] `cd webui && npm run lint && npm run type-check && npm run build` exits 0.
- [ ] `ls web/` shows exactly `embed.go` and `index.html`. Nothing else.
- [ ] `web/index.html` contains no external `<script src="…">` or external `<link href="…">` for JS/CSS — all inlined.
- [ ] `go build ./cmd/gateway` from repo root succeeds.
- [ ] Binary serves the new UI at `GET /`.

### Functional smoke test (gateway running)

Seed: `curl -X POST http://localhost:8080/api/admin/accounts -H 'Content-Type: application/json' -d '{"channel_id":"demo","name":"smoke-01","credential":"x","priority":50,"is_active":true}'`.

- [ ] Overview tab renders 4 stat cards with numeric values and a recent-logs table (or empty state). Network panel confirms `GET /api/admin/{channels,sessions,accounts,logs?limit=100}` every 5s.
- [ ] Channels tab shows the empty state ("尚未注册任何 channel adapter").
- [ ] Accounts tab shows `smoke-01` in the table. Edit dialog opens, channel is disabled, save persists. Delete asks for confirmation, then removes from list and from SQLite.
- [ ] Sessions tab shows empty state.
- [ ] Logs tab shows the POST and DELETE entries with correct response_class badges. Channel filter narrows results. Limit input applies on next refresh.
- [ ] An induced error (kill the gateway, then click "Refresh") shows an error notification, not a silent failure.
- [ ] No Chinese string literals in any `.tsx` file (run `grep -P '[\x{4e00}-\x{9fff}]' webui/src/**/*.tsx` — expected: no matches).

### Code quality

- [ ] No page imports from `services/api/*` directly.
- [ ] No `useEffect(() => { setInterval(...) }, [])` without a cleanup function.
- [ ] No page over 300 lines (refactor into `features/<domain>/` if it grows beyond — already handled for Accounts).
- [ ] `gitnexus_detect_changes()` after commit shows changes confined to `webui/**` and `web/index.html`.

## Risk

- **Race between polling and unmount**: pages mounting `setInterval` must clear it in `useEffect` cleanup. A missed cleanup leaks intervals on every navigation. Test by clicking Overview → Logs → Overview repeatedly and checking devtools Performance > Calls.
- **Account delete inside a polling page**: optimistic `set({list: list.filter(...)})` in the store, but the next poll may put the row back if backend hasn't processed yet. With SQLite synchronous writes this is fine, but worth verifying.
- **JSON metadata validation**: legacy UI parses metadata on submit; copy the same UX — show a friendly inline error, don't lose the user's input.
- **i18n key drift**: easy to add `t('foo.bar')` in TSX but forget to add the key to `zh-CN.json` — leads to the literal key showing in the UI. Add a grep step to find `t('` keys without a matching JSON entry (manual eyeballing is fine for one locale; would be CI'd later).
- **Final commit hygiene**: source + built `web/index.html` must land in one commit so `git diff --exit-code web/index.html` (future CI rule) is true. If the build is run on a stale source tree, the committed HTML drifts.
