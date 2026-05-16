# Design: freebuff 请求拟真改造

## Overview

所有改动集中在 `internal/channels/freebuff/` 包内，不引入新包。核心思路：在现有 session/runtime 生命周期中嵌入额外的 API 调用，同时扩充 session state 存储设备指纹。

## Data Model Changes

### runtime 结构扩展

```go
// http.go — 现有 runtime 结构
type runtime struct {
    credential   string
    baseURL      string
    transport    channels.Transport
    runID        string
    adsSessionID string   // NEW: 本次对话的 ads session UUID
    parentRunID  string   // NEW: parent agent run ID
    childRunID   string   // NEW: context-pruner child run ID
    meProfile    meInfo   // NEW: /api/v1/me 缓存
    device       deviceProfile // NEW: 虚拟设备指纹
}

type meInfo struct {
    ID    string `json:"id"`
    Email string `json:"email"`
}

type deviceProfile struct {
    OS        string // "linux", "mac", "windows"
    Timezone  string // e.g. "Asia/Shanghai"
    Locale    string // e.g. "en-US"
    BrowserUA string // Chrome UA string for ads body
}
```

### Session State 扩展

```go
// 新增 state keys
stateAdsSessionID  = "freebuff_ads_session_id"  // ads 调用的 sessionId
stateDeviceOS      = "freebuff_device_os"
stateDeviceTZ      = "freebuff_device_tz"
stateDeviceLocale  = "freebuff_device_locale"
stateDeviceBrowserUA = "freebuff_device_browser_ua"
stateMeID          = "freebuff_me_id"
stateMeEmail       = "freebuff_me_email"
```

## Call Sequence Changes

### CreateSession (http.go:CreateSession)

```
Existing:
  fetchActiveSession → [reclaim if needed] → joinSession → setRuntime

New:
  fetchActiveSession
  → fetchMe()                    // R3: GET /api/v1/me
  → generateAdsSessionID()       // 生成 UUID
  → generateDeviceProfile()      // R7: 随机设备指纹
  → sendAds_beforeSession()      // R1: gravity + zeroclick (empty messages, surface="waiting_room")
    ├─ doAdsRequest("gravity", nil, "waiting_room")
    └─ doAdsRequest("zeroclick", nil, "waiting_room")
       └─ extractImpUrl → postImpression()  // R1: ads/impression
  → [reclaim if needed]
  → joinSession
  → sendHealthz()                // R10
  → setRuntime (含 adsSessionID, device, me)
```

### PrepareOutbound / PrepareStreamOutbound (adapter.go)

```
Existing:
  createRun → setRunID → buildCodebuffBody → return OutboundRequest

New:
  sendAds_withMessage()          // R1: gravity + zeroclick with user message
    ├─ doAdsRequest("gravity", [userMsg], "")
    └─ doAdsRequest("zeroclick", [userMsg], "")
       └─ extractImpUrl → postImpression()
  → sendAgentsValidate()         // R2: POST /api/agents/validate
  → createRun(parentRun)         // R4: base agent
  → createChildRun()             // R4: context-pruner child
  → recordChildStep1()           // R4: child step 1
  → finishChildRun()             // R4: child FINISH
  → recordParentStep1()          // R4: parent step 1 (with childRunIds)
  → setRunID
  → buildCodebuffBody → return OutboundRequest
```

### Finalize (adapter.go:Finalize)

```
Existing:
  recordRunStep(step 2, messageId) → finishRun

New:
  sendHealthz()                  // R10
  → recordRunStep(parent, step 2, messageId)  // R4
  → finishRun(parent, totalSteps=3)           // R4
```

### TerminateSession (http.go — release path)

```
Existing:
  releaseSession → done

New:
  releaseSession
  → sendHealthz()                // R10
  → done
```

## HTTP Client Strategy

### ads/validate 专用 transport

ads 和 agents/validate 调用使用与 session 相同的 curl transport 路径（`codebuffAPIHeaders` 已设置 curl transport hint），但需要独立的 header 构建函数：

```go
func adsHeaders(credential string) http.Header {
    h := http.Header{}
    h.Set("Authorization", "Bearer "+credential)
    h.Set("User-Agent", "Freebuff-CLI/0.0.91")  // R6: 专用 UA
    h.Set("Content-Type", "application/json")
    h.Set("Accept", "*/*")
    h.Set("Accept-Encoding", "identity")
    h.Set("Connection", "keep-alive")            // R9
    h.Set("Host", "www.codebuff.com")            // R9
    return h
}
```

### Connection/Host 头

修改 `sessionHeaders`, `codebuffHeaders`, `codebuffAPIHeaders` 统一添加 `Connection: keep-alive` 和 `Host: www.codebuff.com`。

## Device Profile Rotation

```go
var osPool = []deviceOS{
    {Name: "linux",   BrowserOS: "X11; Linux x86_64",                    Weight: 40},
    {Name: "mac",     BrowserOS: "Macintosh; Intel Mac OS X 10_15_7",    Weight: 40},
    {Name: "windows", BrowserOS: "Windows NT 10.0; Win64; x64",          Weight: 20},
}

var timezonePool = []string{
    "Asia/Shanghai", "Asia/Tokyo", "Asia/Seoul", "Asia/Singapore",
    "America/Los_Angeles", "America/New_York", "America/Chicago",
    "Europe/London", "Europe/Berlin", "Europe/Paris",
}

var localePool = []string{"en-US", "en-US", "en-US", "en-US", "zh-CN", "zh-CN", "ja-JP"}

var chromeVersions = []string{"124.0.6367.207", "125.0.6422.141", "126.0.6478.127", "127.0.6533.99", "128.0.6613.36"}
```

## cache_control 注入

在 `buildCodebuffBody` 中，当 model 为 DeepSeek 系列时，遍历 messages 对特定内容块注入 `cache_control`：

```go
func injectCacheControl(messages []any, model string) {
    if !isDeepSeekModel(model) {
        return
    }
    // 对 messages[2] 和 messages[3] 的 content blocks 注入 ephemeral
}
```

## agents/validate 静态数据

55 个 agent 定义存储为 `agents_validate.go` 中的嵌入式常量（从 HAR 提取的 397KB JSON），不做运行时构建。

## Files Changed

| File | Changes |
|------|---------|
| `internal/channels/freebuff/http.go` | ads 调用链, me, healthz, Connection/Host 头, runtime 扩展 |
| `internal/channels/freebuff/adapter.go` | CreateSession/PrepareOutbound/Finalize 流程改造 |
| `internal/channels/freebuff/model.go` | client_id 格式, cache_control 注入, device profile |
| `internal/channels/freebuff/anthropic.go` | 无需改动（已正确处理 cache_control） |
| `internal/channels/freebuff/agents_validate.go` | NEW: 55 个 agent 定义的嵌入式数据 |
| `internal/transport/client.go` | 无需改动（Connection/Host 在 adapter 层设置） |
