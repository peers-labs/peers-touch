# PPL-D11-T2：SDK enroll 与握手前 handler 注入

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T2",
  "workstreamId": "PPLD11-CONTRACT",
  "title": "pluginrpc 支持 Serve 前注入初始 handlers；provider SDK 读取 enrollment token 并在业务前反向 plugin.enroll，含 -32601 重试与拒绝不进业务",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-d11-j02-sdk-enroll",
  "closureId": "ppl-d11-t2-sdk-enroll",
  "runtimeClass": "source-only",
  "writeSet": [
    "packages/sdk/go/pluginrpc/peer.go",
    "packages/sdk/go/pluginrpc/wire.go",
    "packages/sdk/go/pluginrpc/peer_test.go",
    "packages/sdk/go/provider/v1/server.go",
    "packages/sdk/go/provider/v1/enrollment.go",
    "packages/sdk/go/provider/v1/enrollment_test.go"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
    "packages/sdk/go/pluginrpc/peer.go",
    "packages/sdk/go/provider/v1/server.go",
    "packages/sdk/go/provider/v1/contract.go"
  ],
  "budgets": { "focusedCheckSeconds": 1800, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-d11-t2-sdk-tests", "command": "cd packages/sdk/go && go test ./pluginrpc/... ./provider/v1/... -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t2-sdk-build", "command": "cd packages/sdk/go && go build ./...", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t2-gofmt", "command": "cd packages/sdk/go && gofmt -l pluginrpc provider 2>/dev/null | grep . && exit 1 || true", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "pluginrpc 支持在 NewPeer/配置中携带初始 handlers，且在 go Serve() 之前完成注册；既有 Handle/OnMethod 行为不变，另一调用方 channel/service/catalog.go 无需改动即可编译",
    "provider SDK 从 PEERS_PLUGIN_ENROLLMENT_TOKEN 读取 token（不进 argv）；token 存在时在处理任何 provider.* 业务前经 peer.Call 反向调用 plugin.enroll，发送固定格式字段（含 plugin_id/version/sdk_protocol/instance_nonce）",
    "enroll 成功（收到 enrollment_id）后才放行业务 handler；无 token 的旧包保持现状可运行（由 Station 侧 mode=off 决定，SDK 不强制）",
    "对 -32601 method not found 做有限指数退避重试（≤3 次）作为纵深；收到 invalid/revoked/timeout 等业务错误或重试耗尽时返回 typed 错误并阻止业务服务，不静默继续",
    "单测覆盖：enroll 成功顺序、无 token 直通、被拒不注册业务、-32601 重试后成功/耗尽、初始 handler 在首帧前可路由；SDK 不 import 任何 Station 包"
  ],
  "failureBehavior": [
    "不在本切片实现 Station 侧 EnrollmentGate/verifier 或 HTTP",
    "不改变 provider 业务方法签名与 protocol=1 语义",
    "不把 token 写入日志/错误文本；nonce 仅结构化日志",
    "跨仓 LLMBox 升级在 T7 进行，本切片只交付 SDK 能力"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

SDK 侧能力独立可测：任何插件在业务前完成一次显式 enroll，且宿主 handler 的注册竞态从结构上消除。T4 的 Station gate 直接消费初始 handler 注入点与同一线合同。
