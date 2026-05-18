# GitHub protocol login

## Goal

Implement a protocol-level FreeBuff GitHub auto-login path derived from the local `githublogin.har`, so FreeBuff account import can avoid the current browser-simulated GitHub login path when the normal form + TOTP OAuth flow is available.

## User Value

Operators can import GitHub-backed FreeBuff accounts faster and with less browser runtime fragility. The protocol path should still preserve the existing safety properties: credentials are supplied only at runtime, secrets are not logged, and only the resulting FreeBuff auth token plus non-secret identity metadata are stored.

## Confirmed Facts

- The task was requested with two GitHub credential triples for live testing. The raw triples are intentionally not copied into this task artifact, logs, or planned commits.
- A HAR capture exists at `githublogin.har`.
- The HAR contains 213 entries.
- Most HAR entries are noise:
  - `github.githubassets.com`: static assets.
  - `collector.github.com` and `api.github.com/_private/browser/stats`: GitHub telemetry.
  - `freebuff.com/ingest/*`: FreeBuff analytics/feature-flag telemetry.
  - `*.qq.com`, `edge.microsoft.com`, `safebrowsing.googleapis.com`, and similar hosts: unrelated browser/security/telemetry traffic.
- The sanitized core HAR login sequence is:
  1. `GET freebuff.com/api/auth/providers`
  2. `GET freebuff.com/api/auth/csrf`
  3. `POST freebuff.com/api/auth/signin/github` with `callbackUrl`, `csrfToken`, and `json`
  4. `GET github.com/login/oauth/authorize` returns `302` to `github.com/login`
  5. `GET github.com/login`
  6. `GET github.com/u2f/login_fragment`
  7. `POST github.com/session` with `authenticity_token`, login/password fields, WebAuthn support fields, `return_to`, client/integration fields, `timestamp`, and `timestamp_secret`
  8. `GET github.com/sessions/two-factor/app`
  9. `POST github.com/sessions/two-factor` with `authenticity_token` and `app_otp`
  10. `GET github.com/login/oauth/authorize`
  11. `GET freebuff.com/api/auth/callback/github` returns `302` to `freebuff.com/onboard`
  12. `GET freebuff.com/onboard`
  13. `GET freebuff.com/api/auth/session`
- Existing Go channel code supports FreeBuff GitHub account login start/poll through CLI code endpoints:
  - `internal/channels/freebuff/account_login.go`
  - `POST /api/auth/cli/code`
  - `GET /api/auth/cli/status`
- Existing automatic GitHub import is browser-driven through the Python sidecar:
  - `scripts/freebuff_auto_login.py`
  - `internal/api/freebuff_auto_login_handler.go`
- The sidecar accepts credential triples in the format `github_user----github_password----totp_secret`.
- The sidecar currently handles browser states including:
  - FreeBuff login page and GitHub redirect.
  - GitHub password form.
  - TOTP page.
  - OAuth authorize page.
  - password confirmation page.
  - passkey/trusted-device/device email verification as manual or failure states.
- The sidecar stores only the FreeBuff auth token and non-secret metadata in SQLite; it does not store GitHub password or TOTP seed.
- Current admin API requires a proxy for GitHub auto-login and runs the sidecar asynchronously as a job.
- Prior tasks established system logs for auto-login progress and account onboarding methods.
- User decision: this task should implement a standalone protocol login path. It does not need browser sidecar fallback behavior.
- User provided `https://github.com/zj669/kirox.git` as the reference project for fingerprint simulation. The implementation should study that project and reuse its applicable ideas for browser/TLS/header fingerprint modeling.
- `kirox` research findings:
  - It uses `github.com/bogdanfinn/tls-client` with Chrome TLS profiles in `internal/http/helper.go`.
  - It wraps HTTP requests with stable request header sets and explicit header ordering through `fhttp.HeaderOrderKey`.
  - It generates one browser identity per registration session in `internal/browser/identity.go`.
  - A generated identity includes Chrome version, `User-Agent`, `sec-ch-ua`, GPU vendor/model, WebGL extension list, Canvas hash/histogram, math precision values, plugin list, screen dimensions, memory, CPU cores, and platform.
  - It keeps hardware-level fingerprint values stable within a session via `FingerprintContext` in `internal/browser/fingerprint.go`.
  - It constructs browser-like request headers with UA, `sec-ch-ua`, `sec-ch-ua-mobile`, `sec-ch-ua-platform`, fetch metadata headers, `Accept`, `Accept-Language`, `Origin`, `Referer`, and cookies in `internal/core/http_helpers.go`.
  - It explicitly treats "IP or browser fingerprint detected" as a recognizable failure reason in its orchestration.
- This project already has comparable transport primitives:
  - `internal/transport/client.go` uses `tls-client`, mapped TLS profiles, `fhttp`, `HeaderOrder`, and `PseudoHeaderOrder`.
  - `channels.TransportProfile` already carries TLS profile, proxy, HTTP/3, random TLS extension order, header order, pseudo-header order, and request reuse fields.

## Requirements

- Build a deterministic protocol login path from the sanitized HAR sequence.
- Implement the protocol login as its own path, not as a wrapper around the existing browser sidecar.
- Do not implement browser sidecar fallback in this task.
- Preserve existing sidecar files and APIs unless a narrow compatibility change is required, but the new protocol path must be independently usable and testable.
- Add a browser-like fingerprint model for protocol HTTP requests, informed by `kirox` after repository inspection.
- The fingerprint model must cover, at minimum, stable request headers, header ordering where supported by the existing transport, TLS/client profile choice, redirect/cookie behavior, and any JavaScript/WebAuthn capability fields required by GitHub forms.
- Keep fingerprint values stable for one protocol-login attempt instead of randomly changing between individual FreeBuff/GitHub requests in the same attempt.
- Prefer reusing `channels.TransportProfile` and `internal/transport` over introducing a second HTTP client stack.
- The implementation may add a narrowly scoped FreeBuff/GitHub protocol-login fingerprint type, but it should not copy Kirox-only AWS fingerprint payload or encryption code unless FreeBuff/GitHub explicitly requires equivalent payloads.
- Preserve the current credential triple input format for operator-facing workflows unless a later design decision changes it.
- Parse and reuse CSRF/authenticity tokens from HTML/JSON responses using structured parsing where practical.
- Maintain an HTTP cookie jar across FreeBuff and GitHub requests.
- Generate TOTP from the supplied secret at runtime only.
- Do not log or persist:
  - GitHub password.
  - TOTP seed.
  - generated TOTP code.
  - GitHub cookies.
  - FreeBuff auth token.
  - CSRF/authenticity tokens.
  - OAuth `code`, `state`, `auth_code`, `fingerprintHash`, or equivalent query secrets.
- Treat GitHub device verification, CAPTCHA, passkey, trusted-device flows, or unusual anti-automation interstitials as non-protocol-completable states. The implementation must return a clear failed or `awaiting_user` result, but must not try to bypass those protections.
- Reuse existing account import, account metadata, proxy, system log, and FreeBuff state refresh paths where possible.
- Provide a test harness or command path that can exercise protocol login with runtime-supplied triples without writing those triples to disk or git.
- Add tests around HAR-derived parsing and protocol state transitions without embedding real credentials.

## Acceptance Criteria

- [ ] `githublogin.har` can be reduced to a documented sanitized request sequence without static assets, telemetry, analytics, or unrelated browser security requests.
- [ ] A protocol login implementation can start at FreeBuff GitHub sign-in, follow the GitHub login form, submit TOTP, follow the OAuth callback, and obtain the same FreeBuff auth token source currently used by account import.
- [ ] The protocol login path can run independently without invoking the existing browser sidecar.
- [ ] Fingerprint simulation behavior is documented in `design.md`, including which parts are taken from or inspired by `kirox`.
- [ ] The implementation correctly identifies and reports device verification, CAPTCHA, passkey, trusted-device, or unknown GitHub challenge states without unsafe bypass behavior.
- [ ] Two provided runtime credential triples can be tested locally with no credential values committed, logged, or written to task artifacts.
- [ ] Imported account records store the FreeBuff token in the existing credential field and only non-secret identity/diagnostic metadata.
- [ ] System logs show sanitized protocol-login progress and terminal status.
- [ ] Unit tests cover token extraction, form field extraction, redirect classification, TOTP submission request construction, secret redaction, and fallback/error classification.
- [ ] Integration-style tests use local fake FreeBuff/GitHub HTTP handlers to cover a full happy path and challenge/failure branches.
- [ ] Existing browser sidecar tests continue to pass.
- [ ] `go test ./internal/channels/freebuff ./internal/api ./...` passes, or unavailable live-login verification is explicitly documented.

## Out Of Scope

- Bypassing GitHub CAPTCHA, device verification, passkey, trusted-device, or other anti-abuse controls.
- Storing GitHub passwords, TOTP seeds, GitHub cookies, or raw HAR secrets.
- Replacing the entire account onboarding UI unless the design later shows it is necessary.
- Removing Camoufox/Playwright sidecar support in the same task.
- Adding browser sidecar fallback behavior for protocol login.
- Persisting protocol login intermediate cookies across process restarts.
- Supporting arbitrary OAuth providers beyond the FreeBuff GitHub flow captured here.

## Decisions

- Protocol login is standalone for this task. No browser sidecar fallback is required.
- `kirox` is the reference project for fingerprint simulation research.

## Open Questions

- Which operator-facing entrypoint should trigger standalone protocol login: the existing GitHub Auto import action, a new `github_protocol` method, or a CLI/test-only command first?

  Recommended answer: expose it as a new explicit FreeBuff auth method / job mode, e.g. `github_protocol`, while leaving `github_auto` as the existing browser-sidecar path. This satisfies "standalone protocol login" without silently changing the behavior of the existing browser import action.

  Trade-off: replacing `github_auto` directly gives a simpler UI, but it removes the operator's ability to intentionally use the known browser path during protocol-login rollout.

## References

- HAR capture: `githublogin.har`
- Current browser sidecar: `scripts/freebuff_auto_login.py`
- Current auto-login API job handler: `internal/api/freebuff_auto_login_handler.go`
- FreeBuff account login contract: `internal/channels/freebuff/account_login.go`
- Prior onboarding task: `.trellis/tasks/archive/2026-05/05-16-freebuff-multi-login-account-setup/prd.md`
- Prior auto-login logging task: `.trellis/tasks/archive/2026-05/05-17-system-logs-auto-login-progress/prd.md`
- Fingerprint simulation reference: `https://github.com/zj669/kirox.git`
