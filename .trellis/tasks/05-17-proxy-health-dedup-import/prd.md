# Proxy pool health checks and deduplicated import

## Goal

Improve the FreeBuff proxy pool so operators can safely manage reusable proxies without accidental duplicates, see operational health at a glance, and rely on background heartbeat checks to identify unavailable or slow proxies before they are selected for FreeBuff account traffic.

## User Value

- Re-importing the same vendor proxy list must not silently create duplicate pool entries.
- Operators can inspect proxy address, exit IP, region, health, latency, last check time, and failure reason from the Settings proxy pool table.
- Background checks keep proxy status fresh enough for operational decisions without requiring manual testing outside the product.
- Bound FreeBuff accounts continue to use their selected proxy, but disabled or unhealthy proxy information is explicit in admin views.

## Confirmed Facts From Repository Inspection

- The existing proxy pool was introduced by `.trellis/tasks/archive/2026-05/05-17-freebuff-proxy-pool-account-binding`.
- Current backend proxy storage lives in `internal/proxypool` and persists `proxy_entries` with `id`, `name`, `proxy_url_enc`, `scheme`, `host`, `port`, `username`, `is_active`, `notes`, `created_at`, and `updated_at`.
- `internal/proxypool/url.go` already normalizes proxy URLs into canonical `scheme`, lowercase `host`, `port`, `username`, and normalized URL values.
- `internal/proxypool/import.go` currently parses lines and then calls `repo.Create` for every valid candidate; it does not check existing records or duplicate lines in the same paste.
- `internal/storage/schema.sql` has no unique key for normalized proxy identity and no columns for health, latency, last check time, last error, failure count, exit IP, or region metadata.
- `internal/api/proxy_pool_handler.go` currently returns `created`, `proxies`, and `failures` from `POST /api/admin/freebuff/proxies/import`.
- `webui/src/pages/ApiKeysPage.tsx` currently renders proxy pool columns for name, redacted URL, enabled state, notes, updated time, and actions.
- The frontend type `FreeBuffProxy` already includes `scheme`, `host`, `port`, and optional `username`, but the table does not expose address details separately.
- The gateway already has background-runner patterns (`session.Manager.Run`, `logs.Repo.Run`, channel `BackgroundRunner`) and a shared `transport.Client` that can execute requests through `channels.TransportProfile.ProxyURL`.
- The prior proxy-pool PRD explicitly marked proxy health probing, latency scoring, rotation, and automatic assignment optimization out of scope; this task intentionally reopens health probing and latency visibility, but not rotation or auto-assignment.

## Requirements

1. Deduplicate proxy imports.
   - Import must normalize each proxy URL before deciding whether it is new.
   - Import must not create another row for a proxy that already exists in the database after normalization.
   - Import must also avoid duplicate creations within the same pasted batch.
   - Import response must distinguish at least `created`, `skipped`, and `failures` so the UI can report duplicates accurately.
   - If a duplicate import line has a different display name or notes, the existing proxy record is skipped unchanged.
   - Duplicate handling must not expose full proxy credentials in frontend state, logs, or notification messages.

2. Prevent duplicate single-proxy creation.
   - `POST /api/admin/freebuff/proxies` must reject or no-op duplicates consistently with import behavior.
   - Database constraints should enforce the invariant where practical so concurrency cannot bypass application checks.
   - Existing duplicated rows from previous behavior must remain readable; migration strategy must not fail startup on databases that already contain duplicates.

3. Add proxy health and latency fields.
   - Proxy entries must expose browser-safe fields for normalized address and runtime health.
   - Required runtime fields: health/status, latency in milliseconds, last checked timestamp, last error or reason, consecutive failure count, exit IP, country, region, and city.
   - Existing `scheme`, `host`, `port`, and `username` remain available as non-secret address components.
   - Full proxy URLs remain write-only and must not be returned to the browser.

4. Add heartbeat checks for proxy availability.
   - A backend worker must periodically check enabled proxies through their configured proxy URL.
   - Health means the proxy can reach a normal proxy exit/geo validation endpoint through its configured proxy URL.
   - The default probe target is `GET http://ip-api.com/json/?fields=status,message,country,regionName,city,query`.
   - Each check records success/failure, measured latency, last check time, and a sanitized failure reason.
   - Successful checks parse and persist browser-safe exit metadata where available.
   - Checks must be bounded by timeout and limited concurrency so one bad proxy list cannot stall the gateway.
   - Disabled proxies are not probed automatically.
   - Startup and shutdown must integrate with the existing gateway context lifecycle.

5. Update admin UI.
   - Settings proxy pool table must show address, status/health, region, exit IP, latency, last checked time, and failure reason in a compact operational layout.
   - Clicking a proxy row must open that proxy in the edit form.
   - Import notification must report created/skipped/failed counts.
   - Re-importing the same proxy list in the browser must leave row count unchanged and show skipped duplicates.
   - The UI must keep showing redacted proxy URLs only.

6. Preserve current proxy binding behavior.
   - Existing account-bound proxy transport behavior remains unchanged except for visibility of proxy health.
   - This task does not add automatic proxy rotation, automatic reassignment, or scheduler preference based on latency.
   - Health state may be shown to operators, but unhealthy proxies are not automatically deleted.

## Acceptance Criteria

- [ ] `POST /api/admin/freebuff/proxies/import` returns `created`, `skipped`, `proxies`, `skipped_proxies` or equivalent duplicate detail, and `failures`.
- [ ] Re-importing the same 10-proxy list through the Settings UI does not increase the number of proxy rows.
- [ ] A batch containing the same proxy twice creates at most one row and reports the later duplicate as skipped.
- [ ] `POST /api/admin/freebuff/proxies` cannot create a second active row for the same normalized proxy identity.
- [ ] Fresh databases include proxy health columns and any required normalized uniqueness support.
- [ ] Existing databases with duplicate proxy rows still start successfully after migration.
- [ ] `GET /api/admin/freebuff/proxies` returns runtime health and location fields without exposing proxy passwords.
- [ ] Enabled proxies are checked periodically in the background with a bounded timeout.
- [ ] Successful checks record `healthy` status, latency, exit IP, and region metadata where the probe returns them.
- [ ] Failed checks record `unhealthy` status, update failure count, and store a sanitized error.
- [ ] Disabled proxies are not automatically checked.
- [ ] Settings proxy table displays address, health/status, region/exit IP, latency, last checked time, and last error/reason.
- [ ] Clicking a proxy row opens the edit form for that proxy without triggering action buttons.
- [ ] Import success/warn notification displays created/skipped/failed counts.
- [ ] Backend tests cover normalized URL duplicate handling, same-batch duplicate handling, import response shape, and health-state persistence.
- [ ] Frontend type-check and UI tests or focused component/store tests cover new response fields and import counts where existing test patterns allow.
- [ ] `go test ./...` passes.
- [ ] `go vet ./...` passes.
- [ ] `cd webui && npm run type-check` passes.
- [ ] `cd webui && npm run lint` passes.
- [ ] `cd webui && npm run build` passes and regenerates `web/index.html`.
- [ ] Browser E2E with Chrome DevTools confirms duplicate import no longer creates duplicate rows.

## Notes

## Out Of Scope

- Automatic proxy rotation.
- Automatic assignment of accounts to the fastest proxy.
- Deleting or merging historical duplicate rows created before this task, unless required to add a safe uniqueness guard.
- Per-request proxy override from OpenAI-compatible client calls.
- Exposing full proxy credentials in any admin API response.

## Open Questions

- None.

## Product Decisions

- Duplicate imports skip existing proxies and never modify existing record name, notes, enabled state, health state, or timestamps. Operators must edit existing records explicitly if they want metadata changes.
- Proxy heartbeat uses a normal exit/geo validation endpoint by default. A proxy is `healthy` when it can reach the probe URL through the configured proxy path within timeout and the probe does not report failure.
