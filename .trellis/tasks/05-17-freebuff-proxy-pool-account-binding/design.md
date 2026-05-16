# FreeBuff proxy pool account binding design

## Scope

This is a full-stack FreeBuffReverse feature. It adds a first-class proxy pool, binds proxy choices to FreeBuff accounts, and applies the binding consistently across import and upstream request paths.

## Architecture

### Backend Storage

Add a new `proxy_entries` table rather than storing a pool list in channel config or account metadata.

Recommended fields:

- `id TEXT PRIMARY KEY`
- `name TEXT NOT NULL`
- `proxy_url_enc TEXT NOT NULL`
- `scheme TEXT NOT NULL`
- `host TEXT NOT NULL`
- `port INTEGER`
- `username TEXT`
- `is_active INTEGER NOT NULL DEFAULT 1`
- `notes TEXT`
- `created_at INTEGER NOT NULL`
- `updated_at INTEGER NOT NULL`

The project currently stores account credentials as plain `credential_enc`, so `proxy_url_enc` should follow the existing storage style unless a broader secret-encryption task is opened. Admin responses should expose only redacted proxy URLs such as `http://user:***@host:port`.

Add an additive migration in `internal/storage/sqlite.go` and table definition in `internal/storage/schema.sql`.

### Backend Domain Package

Add `internal/proxypool`:

- `Record`
- `Repo`
- URL normalization and redaction helpers
- bulk parse/validation helper for upload/paste text

Supported URL schemes for MVP:

- `http`
- `https`
- `socks5`
- `socks5h` only if `tls-client` accepts it in validation; otherwise reject with a clear error.

### Account Binding Contract

Use account metadata for the binding instead of adding an `accounts.proxy_id` column in the MVP:

```json
{
  "proxy_id": "proxy-entry-id"
}
```

Rationale:

- `accounts.Record.ToChannel()` already sends metadata to adapters.
- Existing account update paths already merge/replace metadata.
- Binding belongs to FreeBuff-specific behavior and can evolve without schema churn.

Backend account views should expose a typed binding summary, not force frontend to parse raw metadata:

```json
{
  "proxy_binding": {
    "proxy_id": "proxy-entry-id",
    "name": "HK 01",
    "url_redacted": "http://user:***@1.2.3.4:7890",
    "is_active": true
  }
}
```

If the proxy entry is missing/disabled, return an explicit status such as `missing` or `disabled` in the binding summary. Do not silently route with a stale value.

### Admin API

Recommended FreeBuff-specific routes:

```text
GET    /api/admin/freebuff/proxies
POST   /api/admin/freebuff/proxies
POST   /api/admin/freebuff/proxies/import
PUT    /api/admin/freebuff/proxies/{id}
DELETE /api/admin/freebuff/proxies/{id}
```

Account create/update contracts:

- `POST /api/admin/accounts`
  - add optional `proxy_id`.
  - if provided, validate that the proxy exists and is active.
  - persist `metadata.proxy_id`.
- `PUT /api/admin/accounts/{id}`
  - add optional `proxy_id`.
  - add optional `clear_proxy`.
  - validate and update metadata.
- `POST /api/admin/freebuff/accounts/github-auto-login`
  - add optional `proxy_id`.
  - backend resolves `proxy_id` to proxy URL, passes it to sidecar as `--proxy`, and persists the same `proxy_id` for imported accounts.

### Sidecar Import Script

Extend `scripts/freebuff_auto_login.py`:

- accept `--proxy-id`.
- when `--proxy` is supplied with `--proxy-id`, write `proxy_id` into account metadata on create/update.
- keep existing `--proxy` behavior for direct CLI usage.
- keep GitHub password/TOTP non-persistence invariant.

### Transport Application

Add proxy resolution before adapter upstream calls.

Recommended minimal boundary:

- Add a small resolver object in backend runtime wiring that can turn `account.Metadata["proxy_id"]` into a `channels.TransportProfile{ProxyURL: resolvedURL}`.
- Apply it in FreeBuff adapter at the profile construction boundary by merging account proxy profile into:
  - `CreateSession`
  - `RefreshAccountState`
  - runtime stored for `PrepareOutbound`
  - runtime stored for `PrepareStreamOutbound`
  - finalizer jobs that reuse runtime transport/profile state

The current adapter stores `runtime{credential, baseURL, transport, ...}`. Extend runtime with the bound account proxy transport profile or resolved proxy URL so later chat/ads/finalize requests use the same proxy even after session creation.

Important constraint: `TransportProfile.ReuseKey` must continue to avoid raw credential leaks. Proxy URL participates in the cache key today; redacted values must not replace real transport values in runtime.

### Frontend

Add a proxy pool management surface under Settings because proxy pool configuration is an operational setting, not a sixth top-level route.

Frontend pieces:

- new API service object or FreeBuff service methods for proxy pool endpoints.
- new types for proxy entries, redacted views, import results, and account proxy binding.
- store state for proxy list and import actions.
- Settings page card/panel for:
  - paste/upload proxies
  - create/edit/delete/enable/disable proxy entries
  - validation failures
- Account import dialog:
  - select `Direct/no proxy` or one enabled proxy before manual credential import.
  - select proxy before GitHub auto-login.
- Account edit dialog:
  - select, change, or clear proxy binding.
- Account Pools table/detail:
  - show proxy binding name/status using redacted display only.

### Data Flow

Manual credential import:

```text
UI AccountFormDialog -> POST /api/admin/accounts { credential, proxy_id }
AdminHandler validates proxy_id -> AccountCredentialImporter imports token
AdminHandler writes account metadata.proxy_id -> Account Pools renders proxy_binding
FreeBuff adapter resolves metadata.proxy_id -> TransportProfile.ProxyURL for upstream calls
```

GitHub auto-login:

```text
UI AccountFormDialog -> POST /api/admin/freebuff/accounts/github-auto-login { credentials, proxy_id }
AdminHandler validates proxy_id -> resolves proxy_url -> scripts/freebuff_auto_login.py --proxy ... --proxy-id ...
sidecar drives browser through proxy and writes metadata.proxy_id
AdminHandler reads imported accounts -> Account Pools renders proxy_binding
```

Upstream request:

```text
OpenAI-compatible request -> session.Manager selects account
FreeBuff CreateSession uses account-bound proxy profile
runtime stores bound proxy profile
PrepareOutbound / PrepareStreamOutbound / Finalize reuse runtime proxy profile
transport.Client applies ProxyURL through tls-client
```

### Compatibility / Migration

- Existing accounts with no `metadata.proxy_id` continue direct transport.
- Existing DBs get the new proxy table through additive migration.
- Deleting a proxy entry should either be blocked while accounts reference it or turn bindings into explicit `missing` state. Recommended MVP: soft-delete/disable via `is_active=false`; hard delete removes the pool entry but account binding renders `missing` and does not use proxy.
- Existing `freebuff_auto_login.py --proxy` remains valid for direct script use without a proxy ID; it just does not create a pool binding unless `--proxy-id` is provided.

### Security / Logging

- Never include full proxy URL with password in request logs, usage events, scheduler responses, or account table cells.
- Backend may return full proxy URL only from create/update response if absolutely needed; recommended approach is never return full URL after write.
- UI upload text area is operator input only and should be cleared after successful import.
- Tests must cover redaction.

### Trade-offs

- Metadata binding is lower migration cost than an `accounts.proxy_id` column, but it is less discoverable in SQL. This matches current account-specific runtime config patterns.
- Single selected proxy per import batch is predictable but less automated than round-robin assignment. Round-robin can be added later after operator expectations are clear.
- Soft disabling proxies avoids accidental destructive deletion but requires explicit missing/disabled UI states.
