# Implementation Plan

## Pre-Implementation Gate

- Confirm the operator-facing entrypoint decision before running `task.py start`.
- Load `trellis-before-dev` before editing code.
- Run GitNexus impact analysis before editing any function, method, or class.
- Do not write runtime credential triples to files, logs, shell history helpers, test fixtures, or commits.
- Keep `scripts/load_test.py` and any unrelated untracked files out of this task.

## Ordered Work

1. Set the task active only after planning review:

   ```bash
   python3 ./.trellis/scripts/task.py start 05-18-github-protocol-login
   ```

2. Map the implementation surface:
   - FreeBuff channel account import/login code.
   - Current admin auto-login handler and job model.
   - Existing system log helpers.
   - Existing transport profile creation and header-order support.

3. Add protocol-login domain types under the FreeBuff channel boundary:
   - request input with runtime GitHub username, password, TOTP secret, proxy, and method metadata.
   - result type with terminal status, sanitized reason, FreeBuff token result, and non-secret identity metadata.
   - typed errors or status constants for challenge/failure classification.

4. Add a narrowly scoped GitHub protocol fingerprint builder:
   - one stable identity per attempt.
   - Chrome-like UA and `sec-ch-ua` values.
   - browser request headers and header order.
   - coherent JavaScript/WebAuthn support fields for GitHub forms.
   - `channels.TransportProfile` reuse instead of a new HTTP stack.

5. Add protocol HTTP helpers:
   - cookie jar creation.
   - explicit redirect handling and sanitized redirect logging.
   - HTML form parsing.
   - FreeBuff JSON parsing.
   - sanitized error construction.

6. Add TOTP generation in Go:
   - runtime-only seed handling.
   - deterministic test seam for timestamp injection.
   - no logging of seed or generated code.

7. Implement the protocol state machine:
   - FreeBuff providers/csrf/signin.
   - GitHub authorize/login form.
   - optional GitHub `u2f/login_fragment` priming request from the HAR.
   - password submit.
   - TOTP form and submit.
   - OAuth authorize/callback.
   - FreeBuff onboard/session extraction.

8. Wire the selected operator entrypoint:
   - preferred: new explicit `github_protocol` method/job mode.
   - preserve `github_auto` sidecar behavior unless the user explicitly chooses replacement.
   - write sanitized system-log events for accepted, started, challenge, failed, and completed states.

9. Add tests:
   - unit tests for parsing, fingerprint stability, TOTP, redirects, and redaction.
   - fake-server integration tests for success and challenge branches.
   - existing sidecar tests remain unchanged and passing.

10. Add a local live-test harness:
    - accept credential triples only via stdin or environment variables supplied at runtime.
    - do not print credentials, OTPs, cookies, tokens, or full OAuth callback URLs.
    - print only sanitized status and account metadata.

## Validation Commands

Run targeted checks first:

```bash
go test ./internal/channels/freebuff
go test ./internal/api
```

Then run the full backend test set:

```bash
go test ./...
git diff --check
```

Before committing:

```bash
gitnexus detect_changes --scope all
```

If the CLI wrapper is unavailable, use the GitNexus MCP `detect_changes` tool with `scope=all`.

## Live Verification

Use the runtime-supplied credential triples only after unit/fake-server tests pass.

Expected live outcomes:

- For normal password + TOTP accounts: `success` and FreeBuff account token acquisition.
- For accounts requiring device verification, CAPTCHA, passkey, or trusted-device approval: typed challenge status with sanitized reason.

A live challenge state is not a test failure if it is correctly classified and no secret is logged.

## Review Gates

- Planning review: PRD, design, and implementation plan accepted.
- Code review: transport changes are minimal and provider grammar stays in FreeBuff-owned code.
- Security review: no secrets in tests, logs, task docs, or git diff.
- Behavior review: no browser sidecar fallback path is introduced.

## Rollback

- Disable or hide the explicit protocol-login entrypoint.
- Keep existing `github_auto` sidecar-backed flow available as a separate operator choice if it remains exposed.
- Do not silently retry protocol failures through the sidecar, because fallback is explicitly out of scope for this task.
