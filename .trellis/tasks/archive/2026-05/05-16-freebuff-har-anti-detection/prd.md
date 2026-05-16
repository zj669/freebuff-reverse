# HAR 风控分析 + freebuff 请求拟真改造

## Goal

对比真实 Codebuff CLI (HAR 捕获) 与当前 freebuff channel adapter 的 API 调用行为，消除可被服务端风控检测的差异点，使模拟请求与真实 CLI 行为一致。

## Requirements

### R1 — ads 广告调用链
- CreateSession 时发送完整的 ads 调用链：
  1. `POST /api/v1/ads` (provider=gravity, messages=[], surface="waiting_room")
  2. `POST /api/v1/ads` (provider=zeroclick, messages=[], surface="waiting_room")
  3. 收到 zeroclick 响应后提取 impUrl → `POST /api/v1/ads/impression`
- PrepareOutbound/PrepareStreamOutbound 时发送带 user message 的 ads 调用：
  4. `POST /api/v1/ads` (provider=gravity, messages=[{role:"user", content:"<user_message>..."}])
  5. `POST /api/v1/ads` (provider=zeroclick, messages=[同上])

### R2 — agents/validate 调用
- PrepareOutbound 阶段，在 createRun 之前发送 `POST /api/agents/validate`，body 为 55 个 agent 定义

### R3 — /api/v1/me 身份验证
- CreateSession 时先调用 `GET /api/v1/me?fields=id%2Cemail`，缓存返回的 user id/email 到 session state

### R4 — agent-runs 树结构对齐
- 创建 parent run 后追加创建一个 context-pruner child run
- child run: START → step 1 (completed) → FINISH (totalSteps=2)
- parent step 1: 在 chat/completions 之前记录，携带 childRunIds
- parent step 2: 在 chat/completions 之后记录，携带 messageId
- parent FINISH: totalSteps=3

### R5 — client_id 格式
- 移除 `any-reverse` 前缀，改为与真实 CLI 一致的格式：`p` + 10位随机字符（如 `p286fx2y2dk`）

### R6 — User-Agent 混用
- `/api/v1/ads` 和 `/api/v1/ads/impression` 使用 `Freebuff-CLI/0.0.91`
- 其余 codebuff API 端点保持 `Bun/1.3.11`
- `/api/v1/chat/completions` 保持 `ai-sdk/openai-compatible/...`

### R7 — 设备指纹轮换
- 每个账号（或每次 CreateSession）分配一组虚拟设备指纹：
  - os: mac / linux / windows（按比例随机）
  - timezone: 真实时区列表随机
  - locale: en-US 为主，混少量 zh-CN
  - browser UA: 根据 os 生成对应的 Chrome UA（版本 124-128 随机）
- ads body 中的 device 和 userAgent 使用分配的设备指纹

### R8 — cache_control（DeepSeek 模型）
- 仅 deepseek/deepseek-v4-flash 和 deepseek/deepseek-v4-pro 模型
- 在 chat/completions body 的 messages 中，对系统提示重复注入的消息块添加 `"cache_control": {"type": "ephemeral"}`

### R9 — HTTP 头补充
- 所有 codebuff.com 请求添加 `Connection: keep-alive` 和 `Host: www.codebuff.com`

### R10 — healthz 心跳
- 在 session 建立后和 chat/completions 完成后各发送一次 `GET /api/healthz`

## Non-Requirements

- PostHog 遥测不模拟（服务端不会跨系统校验 PostHog 数据）
- zeroclick.dev 外部调用不模拟（第三方广告回传）
- 不需要新增数据库表或迁移
- 不改变 session/quota 管理逻辑

## Acceptance Criteria

- [ ] HAR 重放对比：一次完整的 CreateSession → PrepareOutbound → Finalize 周期内，所有 codebuff.com API 调用序列与 HAR 记录一致
- [ ] 多账号同时请求时，设备指纹不重复（不同账号不同 device/os/browser UA）
- [ ] DeepSeek 模型的 chat/completions body 中包含 cache_control 标记
- [ ] client_id 不再包含 `any-reverse` 前缀
- [ ] agent-runs 树包含 parent + child(context-pruner) 两层，totalSteps=3
- [ ] ads 调用在 session 创建期和请求期各执行一轮（共 8 次 ads 调用 + 2 次 impression）
- [ ] 现有单元测试继续通过，新增测试覆盖 ads、validate、me 等新调用
