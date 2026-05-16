# Implementation Plan: freebuff 请求拟真改造

## Pre-flight

- [ ] 验证 HAR 文件 `capture-20260516-142803.har` 可访问
- [ ] 提取 agents/validate 的 55 个 agent 定义 JSON 到 `agents_validate.go`
- [ ] 运行 `git stash` 暂存当前未提交改动，确保基线干净

## Step 1 — HTTP 公共头修复（R6, R9）

**Scope**: `internal/channels/freebuff/http.go`

- [ ] `sessionHeaders()`: 添加 `Connection: keep-alive`, `Host: www.codebuff.com`
- [ ] `codebuffHeaders()`: 添加 `Connection: keep-alive`, `Host: www.codebuff.com`  
- [ ] `codebuffAPIHeaders()`: 添加 `Connection: keep-alive`, `Host: www.codebuff.com`
- [ ] 新增 `adsHeaders(credential string) http.Header`: User-Agent=`Freebuff-CLI/0.0.91`，含 Connection/Host/Content-Type

**验证**: `go test ./internal/channels/freebuff/... -run TestHeaders -count=1`

## Step 2 — Device Profile + client_id（R5, R7）

**Scope**: `internal/channels/freebuff/model.go`

- [ ] 新增 `deviceProfile` 结构体
- [ ] 新增 `osPool`, `timezonePool`, `localePool`, `chromeVersions` 池
- [ ] 新增 `generateDeviceProfile() deviceProfile`
- [ ] 新增 `buildBrowserUA(dp deviceProfile) string`
- [ ] 修改 `clientID()`: 移除 `any-reverse-` 前缀，改为 `p` + 10位随机字符
- [ ] 新增 `generateAdsSessionID() string`

**验证**: `go test ./internal/channels/freebuff/... -run TestClientID -count=1`

## Step 3 — runtime 结构扩展（R3, R7）

**Scope**: `internal/channels/freebuff/http.go`, `internal/channels/freebuff/adapter.go`

- [ ] runtime 结构新增: `adsSessionID`, `parentRunID`, `childRunID`, `meProfile`, `device`
- [ ] `setRuntime()` / `runtimeFor()` 适配新字段
- [ ] `sessionState()` 新增 state keys: `stateAdsSessionID`, `stateDevice*`, `stateMe*`
- [ ] `CreateSession()` 中调用 `fetchMe()` 并在 setRuntime 前生成 device/adsSessionID

**验证**: `go test ./internal/channels/freebuff/... -run TestCreateSession -count=1`

## Step 4 — /api/v1/me 调用（R3）

**Scope**: `internal/channels/freebuff/http.go`

- [ ] 新增 `fetchMe(ctx, tp, baseURL, credential) (meInfo, error)` 
- [ ] GET `/api/v1/me?fields=id%2Cemail`，headers 使用 `sessionHeaders`
- [ ] 在 `CreateSession()` 中 fetchActiveSession 之后调用

**验证**: `go test ./internal/channels/freebuff/... -run TestFetchMe -count=1`

## Step 5 — ads 调用链（R1）

**Scope**: `internal/channels/freebuff/http.go`, `internal/channels/freebuff/adapter.go`

- [ ] 新增 ads body 结构体 + 构建函数，包含 provider/messages/sessionId/device/surface/userAgent
- [ ] 新增 `doAdsRequest()`: POST `/api/v1/ads`，content-type=application/json
- [ ] 新增 `postAdImpression()`: POST `/api/v1/ads/impression`（从 zeroclick 响应提取 impUrl）
- [ ] 新增 `sendAdsBeforeSession()`: gravity + zeroclick（messages=[], surface="waiting_room"）+ impression
- [ ] 新增 `sendAdsWithMessage()`: gravity + zeroclick（带 user message, 无 surface）+ impression
- [ ] `CreateSession()` 中 joinSession 之前调用 `sendAdsBeforeSession()`
- [ ] `PrepareOutbound()` / `PrepareStreamOutbound()` 中 createRun 之前调用 `sendAdsWithMessage()`

**验证**: HAR 对比，确认 ads 调用数量和 body 结构一致

## Step 6 — agents/validate 调用（R2）

**Scope**: `internal/channels/freebuff/agents_validate.go` (NEW), `internal/channels/freebuff/adapter.go`

- [ ] 创建 `agents_validate.go`，嵌入 55 个 agent 定义的 JSON 常量
- [ ] 新增 `sendAgentsValidate()`: POST `/api/agents/validate`，无 Authorization header，UA=Bun/1.3.11
- [ ] `PrepareOutbound()` / `PrepareStreamOutbound()` 中 ads 之后、createRun 之前调用

**验证**: `go test ./internal/channels/freebuff/... -run TestAgentsValidate -count=1`

## Step 7 — agent-runs 树结构（R4）

**Scope**: `internal/channels/freebuff/http.go`, `internal/channels/freebuff/adapter.go`

- [ ] 新增 `createChildRun()`: POST `/api/v1/agent-runs`，agentId="context-pruner"，ancestorRunIds=[parentRunID]
- [ ] 新增 `finishChildRun()`: child run FINISH, totalSteps=2
- [ ] 新增 `recordParentStep1()`: 记录 parent step 1，携带 childRunIds
- [ ] `PrepareOutbound()` 中流程调整为:
  1. createRun(parent) → parentRunID
  2. createChildRun(parentRunID) → childRunID
  3. recordChildStep1() + finishChildRun()
  4. recordParentStep1(childRunID)
  5. 返回 OutboundRequest
- [ ] `Finalize()` 中 parent FINISH 的 totalSteps 改为 3

**验证**: HAR 对比 agent-runs 创建和 step 记录顺序，check totalSteps

## Step 8 — cache_control 注入（R8）

**Scope**: `internal/channels/freebuff/model.go`

- [ ] 新增 `isDeepSeekModel(model string) bool`
- [ ] 在 `buildCodebuffBody()` 中，当为 DeepSeek 模型时调用 `injectCacheControl(messages)`
- [ ] `injectCacheControl()`: 对 messages[2] 和 messages[3] 的 content blocks（array 类型）注入 `"cache_control": {"type": "ephemeral"}`

**验证**: 单元测试验证 DeepSeek 模型 body 含 cache_control，非 DeepSeek 不含

## Step 9 — healthz 心跳（R10）

**Scope**: `internal/channels/freebuff/http.go`, `internal/channels/freebuff/adapter.go`

- [ ] 新增 `sendHealthz()`: GET `/api/healthz`，无 Authorization，UA=Bun/1.3.11
- [ ] `CreateSession()` 中 joinSession 之后调用
- [ ] `Finalize()` 中 finishRun 之前调用

**验证**: HAR 对比 healthz 调用时机

## Step 10 — 集成测试

**Scope**: `internal/channels/freebuff/adapter_test.go`, `internal/channels/freebuff/http_test.go`

- [ ] 更新现有测试适配 runtime 新字段
- [ ] 新增测试覆盖 ads 调用链 mock
- [ ] 新增测试覆盖 agents/validate mock
- [ ] 新增测试覆盖 agent-runs 树结构
- [ ] 新增测试覆盖 cache_control 注入
- [ ] 新增测试覆盖设备指纹随机性
- [ ] `go test ./internal/channels/freebuff/... -count=1` 全部通过

## Rollback

每个 step 独立可回滚，通过 git commit 分割。若某 step 引入问题：
- 回滚到上一个 commit，后续 step 不受影响
- ads/validate/me 调用失败不阻塞主流程（log warning + 继续）
