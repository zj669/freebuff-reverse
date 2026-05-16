# FreeBuff Multi-Login Account Setup Design

## Architecture

This task should borrow Aether's useful separation without copying its full provider platform:

- The admin UI first selects a channel, then selects an account onboarding method exposed by that channel.
- The frontend account feature renders generic method kinds such as direct credential and external authorization link.
- Provider-specific upstream login grammar stays inside `internal/channels/<provider>`.
- The admin handler coordinates account creation and secret storage, but does not know FreeBuff endpoint details.
- The existing proxy runtime chain remains unchanged: account onboarding produces an `accounts.Record`; runtime requests still go through `accounts.Pool`, `session.Manager`, and the FreeBuff `SessionPolicy`.

## Proposed Backend Contract

Add a small optional channel capability next to `AuthFlow` instead of reusing `AuthFlow`.

Candidate shape:

```go
type AccountAuthMethod struct {
    ID                 string `json:"id"`
    Label              string `json:"label"`
    Description        string `json:"description,omitempty"`
    Kind               string `json:"kind"` // credential | external_link
    CompletionMode     string `json:"completion_mode,omitempty"` // poll | manual_callback
    RequiresCredential bool   `json:"requires_credential"`
    CallbackPlaceholder string `json:"callback_placeholder,omitempty"`
}

type AccountLoginStartRequest struct {
    MethodID    string         `json:"method_id"`
    ChannelID   string         `json:"channel_id"`
    Name        string         `json:"name,omitempty"` // optional for external login; backend can derive it from provider identity
    Priority    int            `json:"priority"`
    RPMLimit    int            `json:"rpm_limit"`
    QuotaTotal  int64          `json:"quota_total"`
    QuotaPeriod string         `json:"quota_period"`
    IsActive    *bool          `json:"is_active"`
    Metadata    map[string]any `json:"metadata"`
}

type AccountLoginStartResult struct {
    SessionID        string `json:"session_id"`
    LoginURL         string `json:"login_url"`
    RedirectURI      string `json:"redirect_uri,omitempty"`
    ExpiresAt        int64  `json:"expires_at"`
    PollAfterSeconds int    `json:"poll_after_seconds"`
    CompletionMode   string `json:"completion_mode,omitempty"` // poll | manual_callback
    CallbackRequired bool   `json:"callback_required,omitempty"`
}

type AccountLoginPollResult struct {
    Completed bool             `json:"completed"`
    Account   *accounts.Record `json:"account,omitempty"` // created only on completion
    UserName  string           `json:"user_name,omitempty"`
    UserEmail string           `json:"user_email,omitempty"`
    UserID    string           `json:"user_id,omitempty"`
}
```

The exact names can change during implementation. The important boundary is stable: channel adapters declare methods and own provider login I/O; the admin layer owns durable account creation and secret storage.

## Proposed Admin Routes

Extend existing admin routes with channel-scoped account login endpoints:

```text
GET  /api/admin/channels
POST /api/admin/channels/{id}/account-logins
GET  /api/admin/channels/{id}/account-logins/{sessionID}
```

`GET /api/admin/channels` should include:

```json
{
  "id": "freebuff",
  "auth_methods": [
    {
      "id": "credential",
      "label": "Credential",
      "kind": "credential",
      "requires_credential": true
    },
    {
      "id": "github",
      "label": "GitHub",
      "kind": "external_link",
      "requires_credential": false
    }
  ]
}
```

For channels without a custom onboarding capability, the backend can synthesize a default `credential` method so the frontend has one uniform rendering path.

Credential methods can additionally declare `credential_input_mode=import`. That is an Aether-style import contract: the UI submits one raw JSON/token blob, and the selected provider adapter must implement an importer that normalizes the blob into account name, credential token, and non-secret metadata. The generic admin handler may call that importer, but it must not parse FreeBuff credential JSON itself.

## External Login Completion Modes

Aether has two relevant external authorization completion patterns:

- Poll completion: open a provider authorization URL and poll a backend/session endpoint until the provider reports completion.
- Manual callback completion: open an authorization URL, let the browser land on a callback URL, then ask the user to paste that full callback URL into the admin UI. The backend parses `code`, `state`, provider-specific fields such as `login_option`, validates session state, and exchanges the code.

`any-reverse` should support both as generic method metadata:

```text
completion_mode=poll
  -> show open/copy link
  -> start timer/polling
  -> no callback textarea

completion_mode=manual_callback
  -> show open/copy link
  -> show callback URL textarea
  -> submit callback_url to backend
  -> backend parses provider-owned params and completes account creation
```

Do not parse `code`, `state`, or provider callback fields in React components. The page only captures the pasted URL. The channel-owned backend capability validates and interprets it.

## FreeBuff GitHub Flow

### Callback Semantics

FreeBuff still has a browser callback in the broader OAuth sense, but the callback lands on FreeBuff's hosted flow in the reference project. It is not an Aether-style local/manual callback flow based on the observable FreeBuff CLI API.

The observable FreeBuff dashboard flow is:

```text
any-reverse/admin UI
  -> ask FreeBuff for a CLI login code using fingerprintId
  -> open FreeBuff-provided loginUrl
  -> user completes GitHub login on FreeBuff-hosted pages
  -> GitHub callback lands on FreeBuff's side
  -> any-reverse polls FreeBuff CLI status with fingerprintId/fingerprintHash/expiresAt
  -> FreeBuff returns the auth token when the upstream callback has completed
```

The reference project has local `/api/auth/login` and `/api/auth/status` handlers, but no local callback handler. Therefore the MVP should not add an `any-reverse` callback route unless FreeBuff's `/api/auth/cli/code` API exposes a redirect/callback field that the reference project did not use.

A live structural check of `/api/auth/cli/code` returned a login URL hosted at `https://freebuff.com/login` with only an `auth_code` query key. That supports `completion_mode=poll` for the current FreeBuff method. If FreeBuff later exposes a caller-provided `redirect_uri` or a visible callback URL containing `code/state`, the same external-login component can switch the method metadata to `completion_mode=manual_callback`.

Start:

```text
Admin UI
  -> POST /api/admin/channels/freebuff/account-logins
  -> admin handler validates account draft fields that are still user-managed
  -> FreeBuff login capability generates fingerprint ID
  -> POST https://freebuff.com/api/auth/cli/code
  -> store login session draft in memory
  -> return session ID, login URL, expiry, poll interval
```

Poll:

```text
Admin UI
  -> GET /api/admin/channels/freebuff/account-logins/{sessionID}
  -> FreeBuff login capability polls CLI status endpoint after FreeBuff/GitHub callback completion
  -> if pending: return completed=false
  -> if completed: return token + user identity to admin handler
  -> admin handler creates accounts.Record with credential=token and name derived from user identity
  -> return completed=true and created account without exposing token
```

Manual callback variant, if FreeBuff later proves to support it:

```text
Admin UI
  -> open FreeBuff/GitHub authorization URL
  -> user pastes final callback URL
  -> POST callback_url to the same channel login session
  -> FreeBuff capability parses callback params and exchanges provider code
  -> admin handler creates account without exposing token
```

FreeBuff reference details to preserve:

- Fingerprint ID format can use the same `enhanced-` prefix, but random bytes should come from `crypto/rand`.
- Login code endpoint: `/api/auth/cli/code`
- Poll endpoint: `/api/auth/cli/status`
- Request user agent: `ai-sdk/openai-compatible/2.0.42/codebuff`
- Token may appear as top-level `authToken` or nested `user.authToken`.

Security differences from the reference:

- Do not return `authToken` to the browser from the status endpoint.
- Do not log the token.
- Store only non-secret user metadata on the account.
- Do not expose raw metadata JSON or account-name fields in the FreeBuff GitHub login form. Account names should be derived on completion from `UserName`, then `UserEmail`, then `UserID`; provider diagnostics such as fingerprint ID remain backend-attached metadata.
- Clear completed/expired login sessions from memory.

## Frontend Design

Use the existing account feature instead of adding a separate page:

- Extend `Channel` type with `auth_methods`.
- Add an account login API service module or extend `channelsApi`/`accountsApi` through the service layer; components must not call `apiClient` directly.
- Extend `AccountFormDialog` create mode only:
  - selected channel determines available methods;
  - normal direct credential keeps the current fields and submit button;
  - provider-declared import credential methods show only one JSON/token import panel and hide account name, raw metadata JSON, priority, RPM, active toggle, and quota fields;
  - external-link poll mode hides `name`, `credential`, and raw metadata JSON, then shows open/copy/poll controls;
  - external-link manual callback mode hides `name`, `credential`, and raw metadata JSON, then shows open/copy plus callback URL textarea and complete action.
- Keep edit mode unchanged for this task. Updating an existing account credential can stay as the current textarea behavior.

Recommended component shape:

```text
AccountFormDialog
  -> shared account draft fields
  -> AccountAuthMethodSelector
  -> CredentialAccountFields | ExternalAccountLoginPanel
```

`ExternalAccountLoginPanel` should own local UI state for start/poll/manual-callback/error/expiry and call store actions or service-backed store actions. It must clear polling timers on unmount, method switch, close, and success.

## Compatibility

- Existing API clients that only read the old channel fields should continue to work because `auth_methods` is additive.
- Existing direct account creation remains available at `POST /api/admin/accounts`.
- The FreeBuff runtime adapter still receives the same account credential shape, so no account migration is required.
- The first implementation can keep incomplete login sessions in memory. Restarting the server during login invalidates the login session and the UI should show an error or allow retry.

## Trade-Offs

- Server-side account creation after GitHub completion is safer because the token never returns to the browser. It adds a small flow coordinator in the admin/backend layer.
- A fully generic OAuth framework is more flexible, but too large for this project right now. A small optional channel onboarding capability matches current project scale and preserves provider isolation.
- Polling in the handler on every frontend poll is simpler than a background goroutine and avoids server work when the UI is gone. A future background poller can be added if users need completion without an open admin UI.
- Manual callback support should be modeled in the generic external-login contract because it is an Aether-proven pattern. FreeBuff should not be forced into that mode unless its upstream API can actually return or accept a caller-controlled callback.

## Rollback

- If GitHub flow causes issues, the backend can keep exposing only the synthesized `credential` method and the UI will fall back to the current create behavior.
- No database migration should be required.
- FreeBuff runtime behavior can be validated independently by creating a direct credential account.
