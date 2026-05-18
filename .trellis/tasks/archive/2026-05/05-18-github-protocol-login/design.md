# Design: GitHub Protocol Login

## Objective

Add a standalone protocol-level FreeBuff GitHub login path based on the sanitized `githublogin.har` sequence. The new path must not depend on the current Python browser sidecar and must not implement a browser-sidecar fallback.

The path should be usable for FreeBuff account import when the account follows the normal GitHub password + TOTP OAuth flow. Non-protocol-completable states such as CAPTCHA, device verification, passkey prompts, and trusted-device checks must be detected and reported instead of bypassed.

## Ownership Boundaries

- `internal/channels/freebuff` owns FreeBuff/GitHub protocol grammar: endpoints, forms, tokens, redirects, status classification, and account-result mapping.
- `internal/transport` continues to own generic HTTP mechanics: TLS client profiles, proxy dialing, redirect behavior, header order support, and request reuse.
- `internal/api` should only coordinate operator-facing jobs and sanitized system logs. It should not parse GitHub HTML or hold provider-specific protocol state.
- `scripts/freebuff_auto_login.py` remains the browser-sidecar implementation. It is not the fallback for this task.

If a generic transport capability is missing, add the smallest provider-neutral extension there. Otherwise keep all new logic inside the FreeBuff channel boundary.

## Entry Point Decision

Open decision: which operator-facing entrypoint should trigger this path.

Recommended design:

- Add a new explicit auth method or job mode such as `github_protocol`.
- Keep the existing `github_auto` path mapped to the browser sidecar.
- Add a test or CLI harness that can run protocol login with credentials supplied at runtime.

Reasoning:

- The user requested a standalone protocol login, not removal of the sidecar.
- Keeping the entrypoint explicit avoids silently changing current operator behavior.
- It allows protocol login to be tested and rolled out independently.

## Protocol Flow

The implementation should model this state machine:

```text
freebuff_providers
  -> freebuff_csrf
  -> freebuff_signin_github
  -> github_authorize
  -> github_login_form
  -> github_u2f_fragment
  -> github_submit_password
  -> github_totp_form
  -> github_submit_totp
  -> github_authorize_after_totp
  -> freebuff_oauth_callback
  -> freebuff_onboard_or_account_page
  -> freebuff_session
  -> imported_account_result
```

The runner must keep one cookie jar for the full attempt. Redirect following should stay explicit enough to classify unexpected locations and avoid leaking query secrets to logs.

## Request Parsing

Use structured parsing where practical:

- JSON parsing for FreeBuff `providers`, `csrf`, `signin`, and `session` responses.
- HTML parsing for GitHub login, TOTP, OAuth authorize, and challenge pages.
- Form extraction must preserve hidden fields needed by GitHub, including authenticity tokens, timestamp fields, return targets, required dynamic fields, client/integration fields, and WebAuthn/JavaScript capability fields.

The parser should not depend on exact line positions from the HAR. Tests should use small local HTML fixtures that encode the required form shapes and challenge variants.

## Fingerprint Model

The fingerprint model is inspired by `https://github.com/zj669/kirox.git`, but it should be scoped to this FreeBuff/GitHub flow.

Applicable ideas from `kirox`:

- Generate one browser identity per login attempt and keep it stable until the attempt ends.
- Use Chrome-like TLS and HTTP behavior through `tls-client`.
- Send coherent browser headers: `User-Agent`, `sec-ch-ua`, `sec-ch-ua-mobile`, `sec-ch-ua-platform`, `Accept`, `Accept-Language`, fetch metadata headers, `Origin`, `Referer`, and cookies.
- Use explicit header order through `fhttp.HeaderOrderKey` where the existing transport supports it.
- Keep hardware/browser capability fields stable within a session instead of changing them per request.

Non-applicable Kirox parts for this task:

- Kirox's AWS-specific fingerprint JSON payload is not part of the captured FreeBuff/GitHub flow.
- Kirox's XXTEA encryption helper is not needed unless a future FreeBuff/GitHub request explicitly requires an equivalent encrypted payload.
- Canvas/WebGL histograms should not be posted to GitHub unless GitHub asks for such payloads in a captured form/API.

Proposed protocol-login fingerprint fields:

```go
type githubProtocolFingerprint struct {
    ChromeMajor       int
    UserAgent         string
    SecCHUA           string
    SecCHUAMobile     string
    SecCHUAPlatform   string
    AcceptLanguage    string
    Platform          string
    HardwareConcurrency int
    DeviceMemory      int
    ScreenWidth       int
    ScreenHeight      int
    WebAuthnSupport   string
    WebAuthnIUVPAASupport string
    JavaScriptSupport string
    TransportProfile  channels.TransportProfile
}
```

The exact type may change during implementation, but the behavior should not:

- One fingerprint per protocol-login attempt.
- Header values and form capability fields are internally coherent.
- TLS profile and header order are selected once per attempt.
- The selected profile should reuse existing `channels.TransportProfile` and `internal/transport` mapping.

Suggested defaults:

- Chrome-family TLS profile already supported by this repository, preferably the current default or a GitHub-compatible Chrome profile.
- Windows desktop UA and `sec-ch-ua` values matching the selected Chrome major.
- `sec-ch-ua-mobile: ?0`.
- `sec-ch-ua-platform: "Windows"`.
- `Accept-Language: en-US,en;q=0.9`.

## Failure Classification

Return typed states that the API/job layer can log and present:

- `success`
- `invalid_credentials`
- `invalid_totp`
- `awaiting_device_verification`
- `captcha_required`
- `passkey_required`
- `trusted_device_required`
- `rate_limited`
- `fingerprint_or_security_blocked`
- `proxy_or_network_error`
- `unexpected_redirect`
- `parse_error`
- `unknown_challenge`

Challenge pages must include sanitized evidence such as page kind, URL path, HTTP status, and a bounded non-secret reason. Do not include tokens, cookies, full query strings, passwords, TOTP seeds, generated OTPs, or credential triples.

## Secret Hygiene

Never log or persist:

- GitHub passwords.
- TOTP seeds.
- generated OTP codes.
- GitHub cookies.
- FreeBuff tokens.
- CSRF/authenticity tokens.
- OAuth `code`, `state`, or equivalent query secrets.
- Raw credential triples.
- Full proxy URLs when credentials are embedded.

Use existing redaction helpers where available. Add FreeBuff-specific redaction tests for protocol-login errors and system-log metadata.

## Tests

Unit tests should cover:

- FreeBuff CSRF/session JSON parsing.
- GitHub form extraction.
- hidden/dynamic field preservation.
- TOTP generation using deterministic timestamps.
- redirect classification.
- challenge classification.
- header/fingerprint stability for one attempt.
- secret redaction.

Integration-style tests should use local fake FreeBuff and GitHub handlers:

- Happy path: sign-in, password, TOTP, callback, session token.
- Invalid password.
- Invalid TOTP.
- CAPTCHA or device-verification branch.
- Unexpected redirect or malformed form.

No test fixture should contain real credentials, cookies, tokens, or HAR secrets.

## Rollout And Rollback

Rollout should be explicit through the selected entrypoint, preferably `github_protocol`.

Rollback is disabling or hiding that entrypoint. Since no sidecar fallback is implemented in this task, rollback does not mean automatic browser fallback; operators can still choose the existing sidecar-backed path if it remains exposed separately.
