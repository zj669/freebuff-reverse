# Proxy pool health checks and deduplicated import design

## Scope

This is a cross-layer FreeBuffReverse change spanning:

- `internal/proxypool`: proxy identity, repository behavior, import semantics, health checker.
- `internal/storage`: additive SQLite columns and indexes.
- `internal/api`: proxy admin response contracts and duplicate status mapping.
- `cmd/gateway`: background checker startup and runtime config.
- `webui/src`: typed proxy model, Zustand store, Settings proxy table, i18n, generated `web/index.html`.

The feature does not change account proxy binding, session scheduling, or upstream request routing. It adds better proxy-pool hygiene and visibility.

## Data Model

Extend `proxy_entries` additively:

```sql
proxy_key TEXT,
health_status TEXT NOT NULL DEFAULT 'unknown',
latency_ms INTEGER,
last_checked_at INTEGER,
last_error TEXT,
failure_count INTEGER NOT NULL DEFAULT 0,
exit_ip TEXT,
country TEXT,
region TEXT,
city TEXT
```

Create a partial unique index:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_proxy_entries_proxy_key_unique
ON proxy_entries(proxy_key)
WHERE proxy_key IS NOT NULL;
```

`proxy_key` is a deterministic hash of the normalized full proxy URL. The hash avoids using full credentials as a public unique key while still distinguishing same host/port proxies with different credentials. Existing rows from older databases may have `NULL` keys, so startup remains safe even if historical duplicate rows exist.

Fresh inserts and updates compute `proxy_key` after `NormalizeProxyURL`. Application-level duplicate detection checks both keyed rows and legacy rows by comparing normalized URL values, so old rows still prevent new duplicates.

## Import Contract

Current response:

```json
{
  "created": 10,
  "proxies": [],
  "failures": []
}
```

New response:

```json
{
  "created": 0,
  "skipped": 10,
  "proxies": [],
  "skipped_proxies": [
    {
      "line": 1,
      "reason": "duplicate",
      "proxy": { "...": "redacted proxy entry view" }
    }
  ],
  "failures": []
}
```

Rules:

- Valid unique candidates create enabled proxy records.
- Existing duplicates are skipped unchanged.
- Same-batch duplicates are skipped unchanged after the first occurrence.
- Invalid lines remain in `failures`.
- Browser-visible skipped details use redacted entry views only.
- Single create uses the same duplicate detector and returns `409` with `{ "error": "proxy already exists" }`.

## Health Checker

Add `proxypool.Checker` with:

```go
type Checker struct {
    repo *Repo
    transport channels.Transport
    cfg CheckerConfig
}

func (c *Checker) Run(ctx context.Context)
```

Default config:

- Probe URL: `http://ip-api.com/json/?fields=status,message,country,regionName,city,query`
- Interval: one minute
- Timeout: ten seconds
- Concurrency: five workers

The checker lists active proxies on each tick, probes enabled entries through `TransportProfile.ProxyURL`, and updates runtime fields:

- Success: `health_status="healthy"`, `latency_ms=<duration>`, `last_checked_at=now`, `last_error=NULL`, `failure_count=0`, plus parsed `exit_ip`, `country`, `region`, and `city` when returned by the probe.
- Failure or non-2xx/3xx status: `health_status="unhealthy"`, `latency_ms=NULL`, `last_checked_at=now`, sanitized `last_error`, `failure_count += 1`.
- Disabled proxies are ignored by the worker. Manual disable does not erase the last known health state.

The probe target is intentionally a normal proxy exit/geo validation endpoint, not the product upstream. It verifies that the proxy path can perform HTTP requests and gives operators useful region metadata for routing decisions.

Production health checks use `proxypool.ProbeTransport`, a small standard-library HTTP transport for HTTP/HTTPS/SOCKS proxy probing. Do not reuse the channel TLS-client transport for proxy heartbeat checks: a bad or exhausted proxy can trigger library-level failures outside the checker's recovery boundary, and health checks must never crash the gateway.

## API Shape

Extend `proxyEntryView`:

```go
HealthStatus  string `json:"health_status"`
LatencyMS     *int64 `json:"latency_ms,omitempty"`
LastCheckedAt int64  `json:"last_checked_at,omitempty"`
LastError     string `json:"last_error,omitempty"`
FailureCount  int    `json:"failure_count"`
ExitIP        string `json:"exit_ip,omitempty"`
Country       string `json:"country,omitempty"`
Region        string `json:"region,omitempty"`
City          string `json:"city,omitempty"`
```

Existing fields remain stable. Full proxy URLs remain write-only. `url_redacted` remains the only URL-like field returned to the browser.

## Frontend

Update `FreeBuffProxy` and `FreeBuffProxyImportResult` to include health fields and skipped counts.

Settings proxy table changes:

- Keep name and ID column.
- Keep redacted URL, but add or combine address details using `scheme`, `host`, `port`, and `username`.
- Add health badge: `unknown`, `healthy`, `unhealthy`; disabled remains a separate enabled-state badge or combined label.
- Add region and exit IP column from `country`, `region`, `city`, and `exit_ip`.
- Add latency column with `-` when unknown.
- Add last checked column using existing `fmtTime`.
- Add last error/reason column with compact wrapping.
- Make proxy table rows clickable so selecting a row opens the edit form; action buttons stop propagation.

Import notification changes from created/failed to created/skipped/failed.

## Compatibility and Migration

- All schema changes are additive.
- `applyAdditiveMigrations` adds new columns for existing databases.
- The unique index is partial on non-null `proxy_key`, allowing historical rows without keys to coexist.
- Existing duplicate rows remain visible and editable; this task does not merge or delete them.
- New imports and single creates do not add further duplicates.

## Risks

- Probe endpoint outage can mark many proxies `unhealthy`. This is acceptable for a health signal but should remain visible through the stored failure reason.
- Historical duplicates without `proxy_key` reduce the strength of database-level enforcement for those exact old rows. Application duplicate detection still prevents new duplicates.
- Frequent health checks can create load against proxy vendors and the probe endpoint. The default interval/concurrency must stay conservative and configurable.
