# Proxy pool health checks and deduplicated import implementation plan

## Pre-Implementation

- [ ] Load `trellis-before-dev` for backend and frontend specs.
- [ ] Run GitNexus impact checks before editing target symbols where tooling is available:
  - `proxypool.Record`
  - `proxypool.Repo.Create`
  - `proxypool.ImportProxyRecords`
  - `AdminHandler.ImportFreeBuffProxies`
  - `ApiKeysPage`
- [ ] Confirm current dirty worktree and avoid reverting unrelated user changes.

## Backend Storage and Domain

- [ ] Extend `internal/storage/schema.sql` `proxy_entries` definition with:
  - `proxy_key`
  - `health_status`
  - `latency_ms`
  - `last_checked_at`
  - `last_error`
  - `failure_count`
  - `exit_ip`
  - `country`
  - `region`
  - `city`
- [ ] Extend `applyAdditiveMigrations` with the same columns.
- [ ] Add partial unique index creation after additive migrations.
- [ ] Extend `proxypool.Record` with proxy key and health fields.
- [ ] Add normalized proxy key generation based on normalized full proxy URL.
- [ ] Add duplicate sentinel, duplicate lookup, and create/update duplicate handling in `proxypool.Repo`.
- [ ] Add health update methods in `proxypool.Repo`.

## Import and API

- [ ] Change `proxypool.ImportProxyRecords` to return created records, skipped duplicate records, and failures.
- [ ] Preserve line-level failure behavior for invalid URLs.
- [ ] Add same-batch duplicate detection.
- [ ] Extend `importProxiesResp` with skipped count and skipped proxy details.
- [ ] Return `409` from single create when the normalized proxy already exists.
- [ ] Extend `proxyEntryView` with health fields.
- [ ] Update backend tests for:
  - duplicate single create
  - duplicate import against existing DB rows
  - duplicate import within the same pasted text
  - import response counts
  - health update persistence

## Heartbeat Worker

- [ ] Add `internal/proxypool/checker.go`.
- [ ] Add a standard-library proxy probe transport for heartbeat checks.
- [ ] Implement `Checker.Run(ctx)` using ticker, timeout, bounded concurrency, and context cancellation.
- [ ] Probe `http://ip-api.com/json/?fields=status,message,country,regionName,city,query` through each enabled proxy by default.
- [ ] Record healthy/unhealthy status, latency, last check time, sanitized error, failure count, and parsed exit-region metadata.
- [ ] Wire checker into `cmd/gateway/main.go`.
- [ ] Add conservative env configuration if needed:
  - `PROXY_HEALTHCHECK_INTERVAL`
  - `PROXY_HEALTHCHECK_TIMEOUT`
  - `PROXY_HEALTHCHECK_CONCURRENCY`
  - `PROXY_HEALTHCHECK_URL`

## Frontend

- [ ] Update `webui/src/types/freebuff.ts` proxy and import result interfaces.
- [ ] Update `webui/src/services/api/freebuff.ts` normalization for skipped fields.
- [ ] Update `webui/src/stores/useProxyPoolStore.ts` to upsert created proxies and preserve skipped details.
- [ ] Update `webui/src/pages/ApiKeysPage.tsx` proxy columns:
  - address
  - enabled/health status
  - latency
  - last checked
  - last error
- [ ] Add region/exit IP to the Settings proxy table.
- [ ] Make proxy table rows open the existing edit form while keeping action buttons isolated.
- [ ] Update `webui/src/i18n/locales/zh-CN.json` and any other existing locale files.
- [ ] Rebuild `web/index.html` from `webui`.

## Verification

- [ ] `go test ./...`
- [ ] `go vet ./...`
- [ ] `cd webui && npm run type-check`
- [ ] `cd webui && npm run lint`
- [ ] `cd webui && npm run build`
- [ ] Start or reuse local service and run Chrome DevTools E2E:
  - import the 10-proxy list once
  - re-import the same list
  - verify row count does not increase
  - verify notification shows skipped duplicates
  - verify health fields render without exposing credentials
- [ ] Run GitNexus detect-changes before completion if tooling is available.

## Rollback Points

- Storage changes are additive; rollback means code ignores extra columns.
- If checker causes operational noise, disable by configuration or remove only the `go checker.Run(ctx)` wiring while keeping schema and API fields.
- If frontend build fails late, backend changes remain testable through API while UI changes are corrected.
