# PPL-D11-T5：管理 API、审计与装配

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T5",
  "workstreamId": "PPLD11-CONTROL",
  "title": "实现 Issue/Rotate/List/Revoke 四个 admin RPC 与 HTTP 端点、VersionInfo 13-16 投影、RecordAudit、no-store 与 agent.go 依赖注入",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-d11-j05-admin-api",
  "closureId": "ppl-d11-t5-admin-api-wiring",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/station/app/subserver/dashboard/handler_ai_plugin.go",
    "apps/station/app/subserver/dashboard/handler_ai_plugin_enrollment.go",
    "apps/station/app/subserver/dashboard/handler_ai_plugin_enrollment_test.go",
    "apps/station/app/subserver/agent/service/providerplugin/enrollment_admin.go",
    "apps/station/app/subserver/agent/service/providerplugin/enrollment_admin_test.go",
    "apps/station/app/subserver/agent/service/providerplugin/projection.go"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/integration.md",
    "apps/station/app/subserver/dashboard/handler_ai_plugin.go",
    "apps/station/app/subserver/dashboard/subserver.go",
    "apps/station/app/subserver/dashboard/application/auth_service.go",
    "apps/station/app/subserver/agent/agent.go"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-d11-t5-handler-tests", "command": "cd apps/station/app && go test ./subserver/dashboard/ -run 'PluginEnrollment|Enrollment|AIPlugin' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t5-admin-tests", "command": "cd apps/station/app && go test ./subserver/agent/service/providerplugin/ -run 'Admin|Issue|Rotate|List|Revoke|Audit' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t5-build", "command": "cd apps/station/app && go build ./...", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "四个管理端点挂载在既有 ai plugin admin 路由链：在已列入 writeSet 的 handler_ai_plugin.go 的 pluginHandlers()（subserver.go 约 L316 append 该集合）内追加，不新增/修改 subserver.go；要求 Dashboard super/admin 会话；Actor JWT 与匿名返回 401/403；token 自身不能调用管理面",
    "Issue 定位支持 installation_id 或 plugin_id+version（version 必填，多世代仅 plugin_id 返回 409）；已有 active 返回 FAILED_PRECONDITION/409 引导 Rotate；Rotate 单事务换发并返回新明文一次；Revoke 支持 token_id/installation_id",
    "Issue/Rotate 响应经 connectionMaterialResponseWrapper 同类 no-store 头；plaintext_token 只在这两个同步响应出现；List/Info 仅元数据（token_prefix 不含 secret），绝不返回 hash/ciphertext/plaintext",
    "Issue/Rotate/Revoke 成功与失败均显式调用 authSvc.RecordAudit（action provider_plugin_enrollment_issue|rotate|revoke，resource=provider_plugin，detail=installation_id/token_id），审计内容无秘密；authWrapper 不被假定会自动审计",
    "ListPlugins/VersionInfo 投影填充 enrollment_required/enrolled_at_unix/enrollment_state/last_error_reason（按 §5.4 派生规则与 last_enrollment_id==active token_id 收紧 ENROLLED）；toProtoErrorCategory 为 enrollment_* 显式加 case 映射 code 12，不落 NONE",
    "Issue/Rotate/List/Revoke 应用方法挂在已装配的 ProviderPluginManager（复用 T4 注入的 token repo/verifier，不新建第二套装配）；端口在 providerplugin 子包，无 providerplugin→service 反向 import；鉴权矩阵/审计/409/no-store 有 httptest 与 -race 测试"
  ],
  "failureBehavior": [
    "本切片不做 React UI（T6）与真机 Journey（T7）",
    "不新增 TCC/动态策略或第二套鉴权平面",
    "不在响应/审计/日志中回传 token 明文、哈希或密文",
    "不改既有插件安装/上传端点的请求契约"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

控制面在后端完整闭合：管理员可经类型化 API 管理 token 并获得正确投影与审计，前端 T6 与 T7 Journey 直接消费真实端点，无需 mock。
