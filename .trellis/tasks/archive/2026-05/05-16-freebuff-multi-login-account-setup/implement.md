# FreeBuff Multi-Login Account Setup Implementation Plan

## Checklist

1. Pre-development checks
   - Read backend/frontend Trellis specs with `trellis-before-dev`.
   - Run GitNexus impact analysis before modifying backend symbols such as `ListChannels`, `CreateAccount`, `ChannelAdapter`, and FreeBuff adapter methods.
   - Confirm webui package scripts before choosing validation commands.

2. Backend contracts
   - Add account onboarding method types in `internal/channels`.
   - Add an optional channel capability for account login methods/start/poll.
   - Include a generic external login completion mode, at least `poll` and `manual_callback`.
   - Let manual callback methods accept a pasted `callback_url` in the complete/poll request; the provider-owned backend code must parse and validate callback parameters.
   - Extend `channelView` and `ListChannels` to include `auth_methods`, synthesizing default credential support when a channel does not implement the capability.

3. Backend admin flow
   - Add channel-scoped account login routes in `internal/api/router.go`.
   - Add handlers that validate channel ID, method ID, account draft fields, quota values, and active flag.
   - Keep draft account data server-side during an external login session.
   - On completed poll, create the account through `accounts.Repo().Create`.
   - Ensure status responses do not include the FreeBuff token.

4. FreeBuff login capability
   - Implement FreeBuff method metadata: `credential` and `github`.
   - Implement GitHub start with FreeBuff CLI code endpoint and crypto-random fingerprint.
   - Implement GitHub poll with FreeBuff CLI status endpoint and both token response shapes.
   - Do not add a local OAuth callback route for FreeBuff unless upstream evidence shows that `/api/auth/cli/code` accepts a callback/redirect parameter. The reference project relies on FreeBuff-hosted callback completion plus local polling.
   - Keep the FreeBuff method declared as poll completion unless upstream evidence proves a manual callback exchange is supported.
   - Store and cleanup login sessions with mutex protection and expiry checks.
   - Add fake transport tests for start, pending, completed, expired, bad upstream status, and malformed upstream JSON.

5. Frontend types and services
   - Extend `webui/src/types/channel.ts` with auth method types.
   - Add typed start/poll API calls through service modules.
   - Add store actions if the current feature needs shared loading/error state; otherwise keep short-lived login state in the dialog component and keep all HTTP calls behind services.

6. Frontend account dialog
   - Add create-mode auth method selector after channel selection.
   - Keep direct credential behavior unchanged.
   - Add external authorization panel with start/open/copy/success/error/expired states.
   - For `completion_mode=poll`, run polling after start.
   - For `completion_mode=manual_callback`, render a callback URL textarea and submit the pasted URL to the backend.
   - Prevent direct create validation from requiring `credential` while the selected method is external.
   - Clear timers when the dialog closes, selected channel/method changes, component unmounts, or the flow succeeds.

7. Localization and styles
   - Add i18n keys for method labels, flow states, actions, and errors.
   - Add scoped CSS module rules consistent with existing account dialog styling.

8. Validation
   - Run `go test ./...`.
   - Run the applicable `webui` type/lint/test command from `package.json`.
   - Run `gitnexus_detect_changes(scope="all")` before final handoff.
   - Manually verify the create account dialog flow in the dev server if frontend tests are not enough.

## Risky Files

- `internal/channels/contract.go`: shared backend extension point.
- `internal/api/admin_handler.go`: admin API surface and account creation behavior.
- `internal/api/router.go`: route compatibility.
- `internal/channels/freebuff/adapter.go`: existing runtime adapter plus new onboarding state.
- `webui/src/features/accounts/AccountFormDialog.tsx`: existing account create/edit UI.
- `webui/src/features/accounts/useAccountForm.ts`: create input and validation behavior.
- `webui/src/features/accounts/accountValidation.ts`: credential requirement rules.
- `webui/src/types/channel.ts`: additive API contract.
- `webui/src/services/api/*`: service-layer additions.

## Validation Commands

```bash
go test ./...
```

Choose the exact web command after reading `webui/package.json`, likely one of:

```bash
npm --prefix webui run lint
npm --prefix webui run typecheck
npm --prefix webui test
```

## Open Decision Before `task.py start`

Confirm the security behavior for GitHub completion:

- Recommended: backend creates the account and never returns the FreeBuff auth token to the browser.
- Alternative: backend returns the token to the frontend and the frontend calls the existing account create endpoint. This is simpler but exposes the token in browser memory and the network response.
