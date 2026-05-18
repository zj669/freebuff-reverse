<h1 align="center">FreeBuffReverse</h1>

<p align="center">
  <strong>Self-hosted FreeBuff gateway and operations console</strong><br>
  OpenAI-compatible and Anthropic-compatible routing with account-pool scheduling,
  session run reuse, proxy management, and traffic observability.
</p>

<p align="center">
  English •
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#account-pool-scheduling-strategy">Scheduling</a> •
  <a href="#quick-start-with-docker">Quick Start</a> •
  <a href="#api-usage">API Usage</a> •
  <a href="#configuration">Configuration</a>
</p>

---

FreeBuffReverse is a self-hosted gateway for routing OpenAI-compatible and
Anthropic-compatible client requests through FreeBuff-backed upstream sessions.
It combines a Go HTTP gateway, a SQLite-backed account/session store, a React
admin console, request/usage observability, proxy-pool management, and Docker
deployment packaging in a single repository.

The project is designed for local operation and controlled deployments where
you own the accounts, credentials, network routes, and runtime data directory.

## Features

- OpenAI-compatible `POST /v1/chat/completions` endpoint.
- Anthropic-compatible `POST /v1/messages` endpoint for Claude Code style
  clients.
- Authenticated `GET /v1/models` endpoint with FreeBuff model aliases.
- FreeBuff account pool with session scheduling, concurrency limits, quota
  awareness, and session restore on gateway startup.
- Session-level FreeBuff run id reuse to reduce request-path control-plane
  latency.
- Admin console for accounts, auth keys, active sessions, traffic logs, system
  logs, metrics, usage analytics, FreeBuff operations, and proxy pools.
- API key management with `sk-...` client keys.
- SQLite persistence with WAL mode and additive schema upgrades.
- Request logging with response classification, token usage, phase timings, and
  redaction boundaries.
- Proxy-pool import, binding, manual testing, and background health checks.
- GitHub protocol login support for FreeBuff accounts.
- Docker image that embeds the React admin UI into the Go gateway binary.

## Architecture

```text
Client SDK / Claude Code / curl
        |
        |  /v1/chat/completions, /v1/messages, /v1/models
        v
Go gateway (cmd/gateway)
        |
        +--> API key authentication
        +--> session manager and account scheduler
        +--> channel adapter registry
        +--> request, usage, metrics, and system-log repositories
        |
        v
FreeBuff channel adapter
        |
        +--> FreeBuff session lifecycle
        +--> run id preparation and finalization
        +--> OpenAI/Anthropic request and stream conversion
        +--> optional proxy transport
        |
        v
FreeBuff / CodeBuff upstream

Admin browser
        |
        |  /api/admin/*
        v
Embedded React admin console + Go admin API + SQLite
```

## Account Pool Scheduling Strategy

FreeBuffReverse uses two logical account pools over the same account table. The
split is scheduler-owned state, not a hard database partition:

- **Low-tier / unlimited pool** keeps capacity available for unlimited-quota
  models and reclaimable accounts.
- **Premium-capable pool** protects scarce premium quota and is admitted with a
  thread-pool-like core/max/queue strategy.

```text
                         +----------------------------+
                         | Incoming model request     |
                         | selection_key = model      |
                         +-------------+--------------+
                                       |
                                       v
                         +----------------------------+
                         | Resolve model quota group  |
                         +-------------+--------------+
                                       |
                +----------------------+----------------------+
                |                                             |
                v                                             v
     +----------------------+                  +-----------------------------+
     | unlimited            |                  | premium_shared              |
     | low-tier path        |                  | premium scheduler path      |
     +----------+-----------+                  +--------------+--------------+
                |                                             |
                v                                             v
     +----------------------+                  +-----------------------------+
     | Prefer low-tier      |                  | Count active premium        |
     | accounts first       |                  | accounts as busy workers    |
     +----------+-----------+                  +--------------+--------------+
                |                                             |
                v                                             v
     +----------------------+          +----------------------+------------------+
     | Borrow premium only  |          | below core premium   | below max premium |
     | when useful, mark it |          | capacity             | capacity          |
     | reclaimable          |          +----------+-----------+---------+--------+
     +----------+-----------+                     |                     |
                |                                 v                     v
                v                      +----------------------+  +------------------+
     +----------------------+          | create immediately   |  | per-model queue  |
     | Create/reuse session |          | reason:              |  | depth check      |
     | for unlimited model  |          | premium_core_create  |  +--------+---------+
     +----------------------+          +----------------------+           |
                                                                     +---+---+
                                                                     |       |
                                                                     v       v
                                                        +----------------+ +----------------+
                                                        | depth >= burst | | depth < burst  |
                                                        | threshold      | | threshold      |
                                                        +-------+--------+ +-------+--------+
                                                                |                  |
                                                                v                  v
                                                        +----------------+ +----------------+
                                                        | create burst   | | wait/reuse     |
                                                        | reason:        | | existing slot  |
                                                        | premium_burst_ | | timeout: 1.5s  |
                                                        | queue_threshold| |                |
                                                        +----------------+ +----------------+
```

The premium path follows the same shape as a bounded thread pool:

| Scheduler concept | Thread-pool analogy | Default |
|---|---|---|
| `core_premium_accounts` | core worker count | `ceil(active_accounts * 0.35)`, at least `1` |
| `max_premium_accounts` | maximum worker count | `floor(active_accounts * 0.70)`, after reserving unlimited capacity |
| `unlimited_reserve_accounts` | reserved workers for low-tier traffic | `ceil(active_accounts * 0.25)`, at least `1` when possible |
| `queue.depth_by_model[model]` | per-task-class waiting queue | one independent queue per premium model |
| `premium_burst_queue_threshold` | queue pressure needed before spawning above core | `2` |
| `premium_queue_timeout_ms` | wait window for reuse before the caller gives up | `1500` |

Premium account ranking is deterministic after hard eligibility filters:

1. Skip inactive, blocked, locally ineligible, cooldown-limited, or depleted
   accounts.
2. Prefer accounts already touched in the current premium window with a known
   quota snapshot.
3. Within that tier, prefer the smallest positive remaining premium quota, so
   already-burned accounts are drained before fresh capacity is consumed.
4. Then sort by higher account priority and older last-use timestamp.
5. Use fresh premium accounts only after current-window premium candidates.

Unlimited requests use the opposite bias: they prefer low-tier capacity first.
If needed, they can borrow premium-capable accounts in the lowest-risk order:
never touched, outside the current premium window, current-window with known
remaining quota, and finally current-window unknown quota as last resort. Borrowed
premium accounts are marked as reclaimable so operators can see that low-tier
traffic is occupying premium-capable capacity.

## Requirements

For Docker deployment:

- Docker Engine with the Docker Compose plugin.

For local development:

- Go `1.24.1`.
- Node.js `22` and npm for the `webui` build.

## Quick Start With Docker

The default Compose file uses `ghcr.io/zj669/freebuff-reverse:latest`.

```bash
cp .env.example .env
```

Edit `.env` and set a strong `ADMIN_PASSWORD`.

```bash
docker compose up -d
docker compose ps
```

For a server that does not have the source checkout, deploy the published
image directly:

```bash
mkdir -p /opt/freebuff-reverse
cd /opt/freebuff-reverse

cat > .env <<'EOF'
ADMIN_PASSWORD=change-me-use-a-long-random-password
FREEBUFF_REVERSE_PORT=30080
FREEBUFF_REVERSE_DATA_DIR=./data
TZ=Asia/Shanghai
EOF

cat > docker-compose.yml <<'EOF'
name: freebuff-reverse

services:
  freebuff-reverse:
    image: ghcr.io/zj669/freebuff-reverse:latest
    container_name: freebuff-reverse
    restart: unless-stopped
    environment:
      LISTEN_ADDR: ":30080"
      DB_PATH: "/data/freebuff-reverse.db"
      ADMIN_PASSWORD: "${ADMIN_PASSWORD:?Set ADMIN_PASSWORD in .env before starting}"
      TZ: "${TZ:-Asia/Shanghai}"
    ports:
      - "${FREEBUFF_REVERSE_PORT:-30080}:30080"
    volumes:
      - "${FREEBUFF_REVERSE_DATA_DIR:-./data}:/data"
    healthcheck:
      test: ["CMD-SHELL", "wget -q -O /dev/null http://127.0.0.1:30080/"]
      interval: 30s
      timeout: 10s
      retries: 5
      start_period: 20s
EOF

docker compose pull
docker compose up -d
docker compose ps
```

For the full pull-only deployment template, runtime knobs, and digest pinning,
see [docs/deployment/docker.md](docs/deployment/docker.md#pull-only-deployment).

Open the admin console:

```text
http://127.0.0.1:30080/
```

Log in with the `ADMIN_PASSWORD` from `.env`.

The default Compose deployment stores persistent runtime state under `./data`:

- SQLite database.
- FreeBuff account credentials.
- Auth keys.
- Request logs and usage records.
- Proxy-pool records.

Keep `.env` and the configured data directory private.

Upgrade later with:

```bash
docker compose pull
docker compose up -d
```

## First-Time Setup

After the gateway is running:

1. Log in to the admin console.
2. Add or import FreeBuff accounts.
3. Add proxy-pool entries if your accounts require specific network routes.
4. Create a client auth key from the API keys page.
5. Use the generated `sk-...` key from an OpenAI-compatible or
   Anthropic-compatible client.

## API Usage

### List Models

```bash
curl http://127.0.0.1:30080/v1/models \
  -H "Authorization: Bearer sk-your-client-key"
```

### OpenAI-Compatible Streaming Chat

```bash
curl -N http://127.0.0.1:30080/v1/chat/completions \
  -H "Authorization: Bearer sk-your-client-key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek/deepseek-v4-pro",
    "stream": true,
    "messages": [
      {"role": "user", "content": "Write a short haiku about observability."}
    ]
  }'
```

### Anthropic-Compatible Messages

```bash
curl -N http://127.0.0.1:30080/v1/messages \
  -H "x-api-key: sk-your-client-key" \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek/deepseek-v4-pro",
    "max_tokens": 256,
    "stream": true,
    "messages": [
      {"role": "user", "content": "Summarize this project in one sentence."}
    ]
  }'
```

Supported client key locations:

- `Authorization: Bearer sk-...`
- `x-api-key: sk-...`
- `api-key: sk-...`

## Supported FreeBuff Models

The model catalog is provider-owned and exposed at `/v1/models` and
`/api/admin/freebuff/models`.

Current built-in model profiles include:

| Canonical model | Aliases | Quota group | Status |
|---|---|---|---|
| `minimax/minimax-m2.7` | `default`, `minimax-m2.7`, `minmax2.7` | `unlimited` | enabled |
| `deepseek/deepseek-v4-flash` | `deepseekv4flash`, `deepseek-v4-flash` | `unlimited` | enabled |
| `moonshotai/kimi-k2.6` | `kimik2.6`, `kimi-k2.6` | `premium_shared` | enabled |
| `deepseek/deepseek-v4-pro` | `deepseekv4pro`, `deepseek-v4-pro` | `premium_shared` | enabled |
| `z-ai/glm-5.1` | `glm-5.1`, `glm5.1`, `zai-glm-5.1` | `premium_shared` | disabled |

## Configuration

The Docker path is configured through `.env` and `docker-compose.yml`.

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | required in Compose | Admin console password. Use a strong value. |
| `FREEBUFF_REVERSE_PORT` | `30080` | Host port mapped to the gateway. |
| `FREEBUFF_REVERSE_DATA_DIR` | `./data` | Host-mounted persistent data directory. |
| `SESSION_WAIT_ON_FULL` | `true` | Wait for session capacity instead of rejecting immediately. |
| `SESSION_CREATE_MAX_PARALLEL_GLOBAL` | `128` | Maximum concurrent session creations across all models. |
| `SESSION_CREATE_MAX_PARALLEL_PER_KEY` | `32` | Maximum concurrent session creations for one selection key. |
| `SESSION_CREATE_MAX_PARALLEL_PER_MODEL` | `32` | Maximum concurrent session creations for one model label. |
| `SESSION_CREATE_MAX_PARALLEL_PER_GROUP` | `96` | Maximum concurrent session creations for one quota group label. |
| `FREEBUFF_MODEL_MAX_ACCOUNT_RATIO` | `0.35` | Per-model account fair-share cap before burst allowance. |
| `FREEBUFF_MODEL_BURST_ACCOUNT_RATIO` | `0.10` | Extra per-model burst allowance when other models are not pressuring the queue. |
| `TRANSPORT_REQUEST_REUSE` | `false` | Enables request-scoped transport reuse. |
| `FREEBUFF_TRANSPORT_REUSE` | `false` | FreeBuff-specific transport reuse toggle. |
| `FREEBUFF_TRANSPORT_REUSE_SCOPE` | empty | Set to `request` for request-scoped transport reuse. |
| `FREEBUFF_RUN_SETUP_MODE` | `session_reuse` | FreeBuff run setup strategy. |
| `FREEBUFF_SESSION_RUN_MAX_AGE_MS` | `3600000` | Maximum session-level parent run id age. |
| `TZ` | `Asia/Shanghai` | Container timezone. |

For the full deployment guide, see
[docs/deployment/docker.md](docs/deployment/docker.md).

## Local Development

### Backend

```bash
ADMIN_PASSWORD=admin \
DB_PATH=./data/freebuff-reverse.db \
LISTEN_ADDR=:30080 \
go run ./cmd/gateway
```

Run backend tests:

```bash
go test ./...
```

### Frontend

The source frontend lives in `webui/`. Vite proxies `/api` and `/channels` to
the local gateway on port `30080`.

```bash
cd webui
npm ci
npm run dev
```

Build the single-file embedded UI:

```bash
cd webui
npm run build
```

The frontend build writes the generated single-file artifact to `web/index.html`,
which is embedded by the Go binary.

### Smoke Test A Running Gateway

```bash
SERVICE_BASE=http://127.0.0.1:30080 \
ADMIN_PASSWORD="$(grep '^ADMIN_PASSWORD=' .env | cut -d= -f2-)" \
python3 scripts/verify_freebuff_service.py
```

The smoke script creates test configuration in the configured SQLite database.
Use a disposable data directory if you do not want test state in your main
deployment.

## Project Layout

```text
cmd/gateway/              Go binary entrypoint and startup wiring
internal/api/             Admin API, auth, router, proxy handlers
internal/channels/        Channel adapter contracts and registry
internal/channels/freebuff/ FreeBuff provider adapter
internal/session/         Session leasing and lifecycle manager
internal/accounts/        Account repository and pool
internal/logs/            Request logs and analytics
internal/metrics/         Runtime metrics aggregation
internal/proxypool/       Proxy records, import, resolver, health checks
internal/storage/         SQLite schema and connection setup
webui/                    React + TypeScript admin console source
web/                      Generated embedded single-file UI
scripts/                  Smoke tests and local utility scripts
docs/                     Deployment and operations documentation
```

## Observability

The admin console and backend repositories expose:

- Active account and session snapshots.
- Request logs with status, response class, latency, token usage, and phase
  timings.
- Usage summaries by account and model.
- Time-series metrics for traffic monitoring.
- System logs from long-running operations such as protocol login and health checks.

Sensitive values such as credentials, auth keys, and proxy passwords should stay
redacted at API and log boundaries.

## Security Notes

- Do not expose the gateway publicly without TLS and a trusted reverse proxy.
- Set a strong `ADMIN_PASSWORD`; the default `admin` fallback is only for local
  development.
- Create separate client `sk-...` keys for each client or integration.
- Keep `.env`, SQLite databases, WAL/SHM files, HAR captures, and logs out of
  public artifacts.
- Do not run multiple gateway containers against the same SQLite database path.
- Review request logs before sharing them; they may contain prompt metadata or
  upstream error previews.

## Troubleshooting

Check container health and recent logs:

```bash
docker compose ps
docker compose logs --tail=200 freebuff-reverse
```

Check the embedded UI:

```bash
curl -fsS http://127.0.0.1:30080/ >/dev/null
```

Common issues:

| Symptom | Check |
|---|---|
| Admin login fails | Confirm `ADMIN_PASSWORD` in `.env` and restart the container after changing it. |
| Client gets `401` | Create an auth key in the admin console and send it as `Bearer`, `x-api-key`, or `api-key`. |
| Requests cannot acquire a session | Check FreeBuff account state, scheduler snapshot, quota status, and proxy binding health. |
| Upstream calls are slow | Enable request transport reuse and use `FREEBUFF_RUN_SETUP_MODE=session_reuse`. |
| Docker pull is slow | Check network throughput and registry availability; the default image no longer ships browser automation dependencies. |

## Contributing

1. Keep provider-specific behavior inside the owning channel adapter.
2. Preserve the Go gateway as a single binary with an embedded generated UI.
3. Add focused tests for request conversion, session scheduling, storage, API
   contracts, and stream rewriting changes.
4. Run the relevant checks before opening a pull request:

```bash
go test ./...
cd webui && npm run type-check && npm run lint && npm run build
```

## License

No `LICENSE` file is currently included in this repository. Add a license before
publishing the project as open source or accepting external contributions.

## Disclaimer

This repository is not affiliated with FreeBuff, CodeBuff, Anthropic, OpenAI, or
any upstream provider. Use it only with accounts, credentials, and network
routes that you are authorized to operate.
