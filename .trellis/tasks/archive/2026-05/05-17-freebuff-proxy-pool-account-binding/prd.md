# FreeBuff proxy pool account binding

## Goal

Add a FreeBuffReverse proxy pool so operators can upload reusable proxies, choose a proxy during account import, bind the chosen proxy to each imported account, and later edit that binding. Once an account has a proxy binding, every FreeBuff upstream operation for that account must use the same proxy unless the binding is changed or cleared.

## User Value

- Operators can isolate FreeBuff accounts behind stable per-account egress identities.
- GitHub auto-login/import can use the same proxy that the account will later use for FreeBuff session creation and chat traffic.
- Proxy assignment remains visible and editable from the Account Pools console instead of being a hidden one-off import parameter.

## Confirmed Facts From Code

- Transport already supports proxying through `channels.TransportProfile.ProxyURL`; `internal/transport.Client` passes it to `tlsclient.WithProxyUrl`.
- FreeBuff adapter requests already carry transport profiles for API, login, session, chat, ads, run setup, streaming, and finalization paths.
- Account records already persist non-secret `metadata_json`; `accounts.Record.ToChannel()` exposes metadata to FreeBuff adapter methods.
- Generic account creation imports FreeBuff credential text through `AccountCredentialImporter` before persisting the account.
- FreeBuff GitHub auto-login currently accepts one request-level `proxy` and passes it to `scripts/freebuff_auto_login.py --proxy`, but the frontend type only exposes `credentials`.
- `scripts/freebuff_auto_login.py` writes accounts directly to SQLite and currently does not persist the proxy it used in account metadata.
- Account edit UI already allows modifying metadata JSON, but there is no operator-friendly proxy selector or proxy pool management UI.
- Admin frontend is now FreeBuffReverse-specific with five primary routes: Dashboard, Account Pools, Sessions, Traffic, Settings.

## Requirements

1. Add a persistent proxy pool for FreeBuffReverse.
   - Operators can add/upload multiple proxy entries.
   - Operators can list, edit, delete, enable, and disable proxy entries.
   - Proxy entries have stable IDs, display names, proxy URLs, enabled state, timestamps, and optional non-secret notes/tags.
   - Admin API responses must not expose secrets in a way that makes accidental UI/log leakage likely.

2. Support proxy selection during account import.
   - Manual credential import can optionally include a selected proxy from the proxy pool.
   - GitHub auto-login import can optionally include a selected proxy from the proxy pool.
   - The import path uses the selected proxy for the browser/login request.
   - Each imported/created account stores the selected proxy binding.

3. Bind proxy choice to account behavior.
   - FreeBuff session creation, account refresh, active-session checks, chat/stream calls, ads side effects, run setup, and finalization use the account's bound proxy.
   - Existing accounts without a binding continue to work with direct transport.
   - Changing or clearing a binding affects subsequent upstream operations for that account.

4. Support later modification.
   - Account edit UI exposes proxy binding as a first-class control.
   - Account update API accepts binding changes and persists them.
   - Existing sessions created under the old proxy may remain until normal expiration/reclaim unless implementation can safely refresh affected runtime state without disrupting active requests.

5. Add operator visibility.
   - Account Pools rows show each account's proxy binding summary.
   - Settings includes a proxy pool management surface.
   - Scheduler/account responses include enough proxy-binding metadata for the UI to render names/status without exposing credentials.

6. Preserve FreeBuffReverse contracts.
   - Do not reintroduce channel-first product concepts in the UI.
   - Keep the frontend on the React/Vite source path; `web/index.html` is generated only by `npm run build`.
   - Keep proxy credentials out of request logs, usage events, scheduler snapshots, and browser-visible raw metadata where practical.

## Acceptance Criteria

- [ ] Admin can create/list/update/delete proxy pool entries through authenticated `/api/admin/freebuff/...` endpoints.
- [ ] Admin can upload/paste a list of proxies from Settings and see validation failures per invalid line.
- [ ] Account import dialog allows choosing one proxy or direct/no-proxy before manual credential import.
- [ ] GitHub auto-login import allows choosing one proxy or direct/no-proxy; backend passes the selected proxy to the sidecar import script.
- [ ] Imported accounts persist the selected proxy binding and show that binding in Account Pools.
- [ ] Editing an existing account can change or clear the proxy binding without editing raw metadata JSON.
- [ ] FreeBuff session creation and account refresh apply the bound proxy via `TransportProfile.ProxyURL`.
- [ ] Chat, streaming, ads, run setup, and finalization keep using the same bound proxy for the account/session runtime.
- [ ] Existing accounts without proxy binding keep working and keep using direct transport.
- [ ] Disabled/deleted proxy entries do not silently route traffic through stale pool configuration; behavior is explicit and covered by tests.
- [ ] Proxy URLs or credentials are not written to request logs, usage events, scheduler account views, or frontend table cells unless intentionally redacted.
- [ ] `go test ./...` passes.
- [ ] `go vet ./...` passes.
- [ ] `cd webui && npm run type-check` passes.
- [ ] `cd webui && npm run lint` passes.
- [ ] `cd webui && npm run build` passes and regenerates `web/index.html`.
- [ ] Service starts normally with a fresh SQLite DB.
- [ ] A Python smoke script can create/import an account with a proxy binding, read the account/proxy state back, and verify scheduler/account visibility.
- [ ] Browser verification with Chrome DevTools or CDP confirms Settings proxy pool UI and Account Pools proxy binding UI render correctly.
- [ ] GitNexus impact checks are run before implementation edits, and `gitnexus detect_changes` is reviewed before commit.

## Out Of Scope

- Proxy health probing, latency scoring, rotation, or automatic proxy assignment optimization.
- Per-request proxy override from OpenAI-compatible client calls.
- Sharing one imported GitHub credential batch across multiple proxies in one request.
- External channel compatibility beyond FreeBuffReverse.
- Encrypting existing account metadata beyond the current project storage model, unless implementation introduces a dedicated proxy secret store.

## Product Decisions

- Bulk import proxy allocation is intentionally simple for the MVP: one selected proxy applies to every account created or updated by that import request. Operators can change individual account bindings afterward from account edit.
