# FreeBuff multi-login account setup

## Goal

Add channel-aware account setup for FreeBuff with multiple login methods, including direct credential and GitHub login, using Aether-style UI/layout separation and the FreeBuff reverse proxy reference for GitHub credential generation.

## User Value

Operators can add FreeBuff accounts from the existing Accounts page without manually extracting a token when they prefer the GitHub authorization flow. The same dialog still supports the current direct credential path for users who already have a token.

## Confirmed Facts

- `webui/src/pages/AccountsPage.tsx` opens `webui/src/features/accounts/AccountFormDialog.tsx` for account create/edit.
- `webui/src/features/accounts/useAccountForm.ts` and `webui/src/features/accounts/accountValidation.ts` currently model account creation as one required `credential` field.
- `webui/src/types/account.ts` defines `AccountInput.credential` as required, and `webui/src/services/api/accounts.ts` posts it to `POST /api/admin/accounts`.
- `internal/api/admin_handler.go` currently rejects create requests unless `channel_id`, `name`, and `credential` are present.
- `internal/api/admin_handler.go` exposes `GET /api/admin/channels`; the channel view only reports runtime `has_auth_flow`, not account creation methods.
- `internal/channels/contract.go` has `AuthFlow`, but that interface is for runtime credential/session freshness, not admin onboarding UX.
- `internal/channels/freebuff/adapter.go` already encodes FreeBuff's one-account/one-session/one-model runtime constraint through `SessionPolicy`.
- Aether separates provider selection from auth method selection. Its provider account dialogs choose an auth mode after provider selection and call provider-owned OAuth/device endpoints through typed API service modules.
- Aether keeps provider auth semantics outside the generic runtime chain. Provider-specific auth kinds and OAuth/device flow details are handled in provider-owned backend modules and frontend provider feature components.
- Aether supports manual callback completion for some social/OAuth flows: the UI opens the authorization URL, the user pastes the final callback URL, and the backend parses `code`, `state`, provider-specific fields, then exchanges the code for credentials.
- The FreeBuff dashboard reference generates GitHub login with `POST https://freebuff.com/api/auth/cli/code`, a generated `fingerprintId`, and `User-Agent: ai-sdk/openai-compatible/2.0.42/codebuff`.
- The FreeBuff dashboard reference polls `GET https://freebuff.com/api/auth/cli/status?fingerprintId=...&fingerprintHash=...&expiresAt=...` every few seconds and receives an auth token either at `authToken` or `user.authToken`.
- The FreeBuff dashboard reference does not expose a local OAuth callback route. It opens the FreeBuff-provided `loginUrl`; GitHub/FreeBuff handle the browser callback upstream, and the local dashboard obtains completion by polling the CLI status endpoint.
- A live structural check of FreeBuff's CLI code endpoint shows `loginUrl` is hosted on `https://freebuff.com/login` and currently exposes `auth_code` as the only query key, not a local `redirect_uri` or `callback_url` parameter.

## Requirements

- Preserve the current direct credential account create path for every channel.
- Expose account onboarding methods from the backend channel contract so the UI can render method choices after a channel is selected.
- Model external login completion as a channel-declared mode, at minimum `poll` and `manual_callback`, so Aether-style pasted callback flows can be implemented without hardcoding provider behavior in the account page.
- Add FreeBuff account onboarding methods:
  - `credential`: current direct token entry.
  - `github`: FreeBuff CLI/GitHub authorization link flow, using poll completion unless upstream evidence shows that FreeBuff supports a caller-provided callback URL.
- Keep the generic admin handler and frontend account form provider-agnostic. FreeBuff URL grammar, fingerprint payloads, response parsing, and login state must live behind a FreeBuff-owned capability.
- For the GitHub method, the UI must support these states:
  - ready to start;
  - link generated, with open and copy actions;
  - polling/waiting;
  - success with non-secret user identity metadata;
  - expired/error with retry.
- Treat FreeBuff GitHub as a FreeBuff-hosted callback plus local polling flow. Do not add an `any-reverse` callback endpoint unless the upstream FreeBuff CLI code API provides a documented redirect/callback parameter.
- Preserve the Aether manual callback pattern in the generic UI/API contract for providers that require it: show a callback URL textarea, send the pasted URL to the backend, parse provider-owned parameters server-side, and never parse provider callback parameters in the page.
- The GitHub flow must create an `accounts.Record` with the returned FreeBuff auth token stored in the existing encrypted credential field.
- The token returned by FreeBuff must not be displayed in the UI or returned in a normal status response after account creation.
- Store only non-secret login metadata on the account, such as `auth_method`, GitHub user ID/name/email when available, and FreeBuff login fingerprint ID for diagnostics.
- For external login methods such as FreeBuff GitHub, do not ask the operator to enter an account name or raw metadata JSON. Derive the account name from the completed provider identity (`user_name`, then `user_email`, then `user_id`) and let the backend attach diagnostic metadata.
- For FreeBuff direct credential onboarding, use the Aether import-authority model: the UI shows one credential JSON/token import surface, not the full internal account form. The backend parses FreeBuff credential JSON through a FreeBuff-owned importer, derives the account name from non-secret identity fields when present, and stores only the normalized token plus non-secret metadata.
- Incomplete GitHub login sessions may be in-memory only for the MVP. They must expire and be removed on completion or timeout.
- The implementation must respect FreeBuff's runtime constraint: one account can own only one active session and one session is bound to one model. Onboarding must not bypass `SessionPolicy`.

## Acceptance Criteria

- [ ] `GET /api/admin/channels` includes account onboarding method metadata that allows the frontend to distinguish direct credential and external-link methods.
- [ ] Creating a non-FreeBuff or FreeBuff account with a direct credential still works as it does today.
- [ ] Selecting the FreeBuff channel in the create account dialog shows method choices and includes `Credential` and `GitHub` options.
- [ ] Choosing the FreeBuff credential method shows a single Aether-style credential import panel for JSON/token paste or file import; it does not show account name, priority, RPM, quota, active toggle, or metadata JSON fields.
- [ ] FreeBuff credential JSON import creates an account without manually entering a name, stores only the normalized token as the credential, and stores only non-secret identity metadata.
- [ ] Choosing the FreeBuff GitHub method hides the credential textarea and shows the authorization flow controls.
- [ ] Choosing the FreeBuff GitHub method does not show account name or metadata JSON fields; account name is derived from the completed GitHub/FreeBuff identity.
- [ ] Starting FreeBuff GitHub login calls the backend, receives a login URL/session ID/expiry, opens or exposes the login URL, and starts polling.
- [ ] After the user completes GitHub login on the FreeBuff-hosted page, polling detects completion through FreeBuff's CLI status endpoint.
- [ ] The external-login component is capable of rendering an Aether-style manual callback textarea when a channel method declares manual callback completion, even if FreeBuff's current method declares poll completion.
- [ ] When polling completes, the backend creates the account using the FreeBuff auth token and returns the created account plus non-secret identity fields.
- [ ] The frontend refreshes the account list after GitHub completion and never renders the auth token.
- [ ] GitHub login expiration, backend errors, and user retry are handled without leaving stale polling timers.
- [ ] Backend tests cover FreeBuff login start, pending poll, completed poll, account creation, token placement variants, and no-token response behavior.
- [ ] Frontend tests or targeted component/service checks cover method switching, credential validation bypass for GitHub, polling success, and retry/cleanup if the existing test setup supports it.
- [ ] `go test ./...` passes.
- [ ] The relevant `webui` lint/type/test command passes, or any unavailable command is documented with the reason.

## Out Of Scope

- A full Aether provider catalog or provider-key system.
- Persisting incomplete login sessions across process restarts.
- Refresh-token support for FreeBuff. The reference flow returns an auth token, not a refresh-token lifecycle.
- Generic OAuth implementation for every channel.
- Manual display/export of the FreeBuff auth token from the GitHub flow.
- Browser profile isolation or external proxy-node selection in this task.

## Open Question

- Should GitHub completion create the account server-side without returning the token to the browser? Recommended answer: yes. This keeps secret handling on the backend and uses the existing encrypted credential storage. The trade-off is a slightly larger backend flow service instead of a simpler frontend "poll token then create account" path.

## References

- Current account dialog: `webui/src/features/accounts/AccountFormDialog.tsx`
- Current account form model: `webui/src/features/accounts/useAccountForm.ts`
- Current backend account create: `internal/api/admin_handler.go`
- Channel contracts: `internal/channels/contract.go`
- FreeBuff adapter: `internal/channels/freebuff/adapter.go`
- Aether provider OAuth UI: `/home/zj669/repo/Aether/frontend/src/features/providers/components/OAuthAccountDialog.vue`
- Aether provider OAuth API services: `/home/zj669/repo/Aether/frontend/src/api/endpoints/provider_oauth.ts`
- FreeBuff reference auth handlers: `/tmp/freebuff-ref.TOs9MU/freebuff-reverse-proxy-dashboard/reverse-proxy-dashboard/reverse-proxy-dashboard.go`
- FreeBuff reference auth UI: `/tmp/freebuff-ref.TOs9MU/freebuff-reverse-proxy-dashboard/reverse-proxy-dashboard/web/index.html`
