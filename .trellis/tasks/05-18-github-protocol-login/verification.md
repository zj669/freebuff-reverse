# Verification

## Automated Checks

- `go test -count=1 ./internal/channels/freebuff ./internal/api`
- `go test ./...`
- `npm run type-check` in `webui/`
- `npm run build` in `webui/`
- `git diff --check`

## Live Protocol Login

Date: 2026-05-18

Command path:

- Started local gateway on `127.0.0.1:30081` with a temporary SQLite DB.
- Logged into admin API with local test admin password.
- Called `POST /api/admin/freebuff/accounts/github-protocol-login`.
- Polled `GET /api/admin/freebuff/accounts/github-protocol-login/{jobID}`.

Input handling:

- Used one runtime-supplied GitHub credential triple.
- The raw triple was passed only through the HTTP request body.
- The raw triple is intentionally not copied into this artifact.

Sanitized result:

```json
{
  "status": "ok",
  "method_id": "github_protocol",
  "completed": true,
  "imported": 1,
  "failures": 0,
  "accounts_count": 1,
  "refreshed": false
}
```

Security checks:

- Admin account response did not expose the stored FreeBuff credential.
- System logs contained method/status/count metadata only.
- System logs did not contain the GitHub password, TOTP seed, generated OTP, FreeBuff token, GitHub cookies, or OAuth `code`/`state` values.
