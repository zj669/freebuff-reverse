<h1 align="center">FreeBuffReverse</h1>

<p align="center">
  <strong>面向 FreeBuff 的自托管 AI 网关与运维控制台</strong><br>
  支持 OpenAI / Anthropic 兼容接口、账号池调度、session run 复用、代理池管理和流量观测。
</p>

<p align="center">
  <a href="README.md">English</a> •
  简体中文
</p>

<p align="center">
  <a href="#简介">简介</a> •
  <a href="#架构">架构</a> •
  <a href="#号池调度策略">号池调度策略</a> •
  <a href="#部署">部署</a> •
  <a href="#api-文档">API 文档</a> •
  <a href="#环境变量">环境变量</a> •
  <a href="#qa">Q&A</a>
</p>

---

## 简介

FreeBuffReverse 是一个自托管网关，用于将 OpenAI-compatible 和
Anthropic-compatible 客户端请求路由到 FreeBuff 上游 session。项目把 Go HTTP
网关、SQLite 账号/session 存储、React 管理控制台、请求/用量观测、代理池管理和
Docker 部署打包到同一个仓库里。

它适合本地运行或受控部署场景：你自己持有账号、凭据、网络线路和运行数据目录，并
通过管理后台统一维护账号池、API key、session、日志和代理状态。

## 功能特性

- OpenAI-compatible `POST /v1/chat/completions` 接口。
- Anthropic-compatible `POST /v1/messages` 接口，适配 Claude Code 这类客户端。
- 带鉴权的 `GET /v1/models` 模型列表接口，支持 FreeBuff 模型别名。
- FreeBuff 账号池：支持 session 调度、并发限制、quota 感知和网关启动时 session
  恢复。
- session 级 FreeBuff run id 复用，减少请求路径上的控制面延迟。
- 管理控制台：账号、API key、活跃 session、流量日志、系统日志、指标、用量分析、
  FreeBuff 运营面板和代理池。
- 客户端 API key 管理，生成 `sk-...` 形式的访问 key。
- SQLite 持久化，使用 WAL 模式和增量 schema 升级。
- 请求日志记录状态码、响应分类、耗时、token 用量、阶段耗时和必要的脱敏边界。
- 代理池支持导入、绑定、手动测试和后台健康检查。
- 支持 FreeBuff 账号 GitHub 协议登录。
- Docker 镜像会把 React 管理后台构建并嵌入 Go 网关二进制。

## 架构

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

## 号池调度策略

FreeBuffReverse 在同一张账号表上维护两个逻辑号池。这个拆分由调度器状态决定，不是
数据库硬分区：

- **低阶 / unlimited 池**：优先承载无限额度模型，并保留可回收容量。
- **高级 / premium-capable 池**：保护稀缺高级 quota，使用类似线程池的
  core/max/queue 调度策略。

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

高级号池的调度形态类似一个有界线程池：

| 调度概念 | 类比线程池 | 默认值 |
|---|---|---|
| `core_premium_accounts` | 核心线程数 | `ceil(active_accounts * 0.35)`，至少 `1` |
| `max_premium_accounts` | 最大线程数 | `floor(active_accounts * 0.70)`，扣除低阶保留容量后生效 |
| `unlimited_reserve_accounts` | 为低阶流量保留的 worker | `ceil(active_accounts * 0.25)`，可行时至少 `1` |
| `queue.depth_by_model[model]` | 按任务类型隔离的等待队列 | 每个高级模型独立排队 |
| `premium_burst_queue_threshold` | 队列压力达到多少后扩容 | `2` |
| `premium_queue_timeout_ms` | 等待复用现有 session 的窗口 | `1500` |

高级账号排序在硬过滤之后保持确定性：

1. 跳过未启用、被阻塞、本地不可调度、冷却中或高级 quota 已耗尽的账号。
2. 优先选择当前高级窗口已经触达且 quota snapshot 已知的账号。
3. 同一层级里优先选择剩余高级 quota 最小的正数账号，先消耗已经烧过的账号，避免先
   烧新号。
4. 然后按更高账号优先级、更早 last-used 时间排序。
5. 当前窗口候选不足时，才使用新鲜高级账号。

低阶模型走相反偏置：优先使用低阶容量。必要时可以按风险从低到高借用高级可用号：
从未触达高级窗口、当前窗口外、当前窗口内但 quota 已知，最后才使用当前窗口内但
quota 未知的账号。被低阶流量借用的高级账号会标记为可回收，便于后台观测高级容量
是否被低阶请求占用。

## 部署

### Docker 快速启动

默认 Compose 文件直接使用 `ghcr.io/zj669/freebuff-reverse:latest`。

```bash
cp .env.example .env
```

编辑 `.env`，设置一个强密码：

```text
ADMIN_PASSWORD=change-me-use-a-long-random-password
```

启动服务：

```bash
docker compose up -d
docker compose ps
```

如果服务器上没有源码仓库，也可以直接拉取已发布镜像部署：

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

更完整的 pull-only 部署模板、运行参数和 digest 固定方式见
[docs/deployment/docker.md](docs/deployment/docker.md#pull-only-deployment)。

打开管理控制台：

```text
http://127.0.0.1:30080/
```

使用 `.env` 中的 `ADMIN_PASSWORD` 登录。

默认 Compose 部署会把运行数据保存在 `./data`：

- SQLite 数据库。
- FreeBuff 账号凭据。
- 客户端 auth keys。
- 请求日志和用量记录。
- 代理池记录。

`.env` 和数据目录都应保持私有。

后续升级：

```bash
docker compose pull
docker compose up -d
```

### 首次配置

1. 登录管理控制台。
2. 添加或导入 FreeBuff 账号。
3. 如果账号需要特定网络线路，添加代理池条目并绑定账号。
4. 在 API Keys 页面创建客户端访问 key。
5. 在 OpenAI-compatible 或 Anthropic-compatible 客户端里使用生成的 `sk-...` key。

## API 文档

### 列出模型

```bash
curl http://127.0.0.1:30080/v1/models \
  -H "Authorization: Bearer sk-your-client-key"
```

### OpenAI-compatible 流式 Chat

```bash
curl -N http://127.0.0.1:30080/v1/chat/completions \
  -H "Authorization: Bearer sk-your-client-key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek/deepseek-v4-pro",
    "stream": true,
    "messages": [
      {"role": "user", "content": "用一句话介绍 FreeBuffReverse。"}
    ]
  }'
```

### Anthropic-compatible Messages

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
      {"role": "user", "content": "总结一下这个项目。"}
    ]
  }'
```

客户端 key 支持以下位置：

- `Authorization: Bearer sk-...`
- `x-api-key: sk-...`
- `api-key: sk-...`

### 内置模型

| 标准模型名 | 别名 | quota 组 | 状态 |
|---|---|---|---|
| `minimax/minimax-m2.7` | `default`, `minimax-m2.7`, `minmax2.7` | `unlimited` | 启用 |
| `deepseek/deepseek-v4-flash` | `deepseekv4flash`, `deepseek-v4-flash` | `unlimited` | 启用 |
| `moonshotai/kimi-k2.6` | `kimik2.6`, `kimi-k2.6` | `premium_shared` | 启用 |
| `deepseek/deepseek-v4-pro` | `deepseekv4pro`, `deepseek-v4-pro` | `premium_shared` | 启用 |
| `z-ai/glm-5.1` | `glm-5.1`, `glm5.1`, `zai-glm-5.1` | `premium_shared` | 禁用 |

## 环境变量

Docker 部署主要通过 `.env` 和 `docker-compose.yml` 配置。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ADMIN_PASSWORD` | Compose 中必填 | 管理控制台密码，生产环境必须使用强密码。 |
| `FREEBUFF_REVERSE_PORT` | `30080` | 映射到宿主机的端口。 |
| `FREEBUFF_REVERSE_DATA_DIR` | `./data` | 宿主机上的持久化数据目录。 |
| `SESSION_WAIT_ON_FULL` | `false` | 容量满时是否等待 session，而不是立即拒绝。 |
| `TRANSPORT_REQUEST_REUSE` | `false` | 是否启用请求级 transport 复用。 |
| `FREEBUFF_TRANSPORT_REUSE` | `false` | FreeBuff 专用 transport 复用开关。 |
| `FREEBUFF_TRANSPORT_REUSE_SCOPE` | 空 | 设置为 `request` 时启用请求级复用。 |
| `FREEBUFF_RUN_SETUP_MODE` | `session_reuse` | FreeBuff run 初始化策略。 |
| `FREEBUFF_SESSION_RUN_MAX_AGE_MS` | `3600000` | session 级 parent run id 的最长复用时间。 |
| `TZ` | `Asia/Shanghai` | 容器时区。 |

完整 Docker 部署说明见 [docs/deployment/docker.md](docs/deployment/docker.md)。

## 本地开发

### 后端

```bash
ADMIN_PASSWORD=admin \
DB_PATH=./data/freebuff-reverse.db \
LISTEN_ADDR=:30080 \
go run ./cmd/gateway
```

运行测试：

```bash
go test ./...
```

### 前端

前端源码位于 `webui/`。Vite 会把 `/api` 和 `/channels` 代理到本地 `30080`
端口的后端服务。

```bash
cd webui
npm ci
npm run dev
```

构建嵌入式单文件前端：

```bash
cd webui
npm run build
```

构建产物会写入 `web/index.html`，并由 Go 二进制嵌入。

### Smoke Test

```bash
SERVICE_BASE=http://127.0.0.1:30080 \
ADMIN_PASSWORD="$(grep '^ADMIN_PASSWORD=' .env | cut -d= -f2-)" \
python3 scripts/verify_freebuff_service.py
```

smoke 脚本会在当前 SQLite 数据库里创建测试配置。如果不希望污染主数据目录，请使用
一次性数据目录。

## 项目结构

```text
cmd/gateway/               Go 网关入口和启动装配
internal/api/              管理 API、鉴权、路由和代理处理器
internal/channels/         Channel adapter 合约和注册表
internal/channels/freebuff/ FreeBuff provider adapter
internal/session/          Session 租约和生命周期管理
internal/accounts/         账号仓储和账号池
internal/logs/             请求日志和分析
internal/metrics/          运行指标聚合
internal/proxypool/        代理记录、导入、解析和健康检查
internal/storage/          SQLite schema 和连接初始化
webui/                     React + TypeScript 管理控制台源码
web/                       生成的嵌入式单文件 UI
scripts/                   Smoke test 和本地工具脚本
docs/                      部署和运维文档
```

## Q&A

### 为什么有两个号池？

高级模型的 quota 更稀缺，低阶模型通常更适合消耗无限池容量。调度器通过低阶池和高级
池的逻辑拆分，尽量避免低阶流量提前烧掉高级账号，同时允许在必要时临时借用可回收
高级容量。

### 为什么高级号池要按模型分别排队？

高级 session 是模型绑定的。如果所有高级模型共享一个全局队列，一个模型的排队压力
会错误触发另一个模型扩容。因此调度器使用 `queue.depth_by_model[model]` 按模型独立
评估突发创建。

### 为什么需要 `session_reuse`？

FreeBuff 控制面 run 创建成本较高。`session_reuse` 会在 FreeBuff 上游 session 生命周期
内复用一个 parent run id，减少每次请求首字前的控制面开销。

### 生产环境需要注意什么？

- 不要在没有 TLS 和可信反向代理的情况下公开暴露服务。
- 使用强 `ADMIN_PASSWORD`。
- 给不同客户端创建不同的 `sk-...` key。
- 不要公开 `.env`、SQLite 数据库、WAL/SHM 文件、HAR 文件和日志。
- 不要让多个 gateway 容器同时写同一个 SQLite 数据库路径。

## 许可证

当前仓库还没有 `LICENSE` 文件。正式开源或接受外部贡献前，请先补充许可证。

## 免责声明

本项目不隶属于 FreeBuff、CodeBuff、Anthropic、OpenAI 或任何上游提供方。请只在你
有权使用的账号、凭据和网络线路下运行。
