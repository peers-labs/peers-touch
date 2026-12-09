# PPL-T4：Dashboard 管理面与组合根接线

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-20261208",
  "taskId": "PPL-T4",
  "workstreamId": "PPL-RUNTIME",
  "title": "新增 6 个 aiEndpoint 插件 JSON 端点与 1 个 raw multipart 上传端点、管理员鉴权矩阵，并在 agent.go 组合根接入 Manager Reconcile/Close",
  "workClass": "infrastructure",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "ppl-j04-admin-control-api",
  "closureId": "ppl-t4-admin-control-api",
  "runtimeClass": "service",
  "writeSet": [
    "apps/station/app/subserver/dashboard/handler_ai.go",
    "apps/station/app/subserver/dashboard/handler.go",
    "apps/station/app/subserver/dashboard/handler_provider_plugin_test.go",
    "apps/station/app/subserver/dashboard/subserver.go",
    "apps/station/app/subserver/agent/agent.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_index_migration.go"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/design.md",
    "docs/architecture/domains/agent/provider-control-plane.md",
    "apps/station/app/subserver/dashboard/handler_ai.go",
    "apps/station/app/subserver/dashboard/handler.go",
    "apps/station/app/subserver/agent/service/provider_management_service.go"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 3600, "cleanupSeconds": 900 },
  "checks": [
    { "id": "ppl-t4-dashboard-race-tests", "command": "cd apps/station/app && go test -race ./subserver/dashboard/... -run 'TestAIControlPlane|ProviderPlugin|Upload'", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-t4-agent-wiring-tests", "command": "cd apps/station/app && go test -race ./subserver/agent/... -run 'TestProviderPlugin|TestAgentSubServer|Reconcile'", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-t4-build", "command": "cd apps/station/app && go build ./...", "verificationClass": "SOURCE_CHECK" }
  ],
  "doneWhen": [
    "list/install-status/activate/deactivate/restart/uninstall 六个 typed 端点以 aiEndpoint 注册于 /dashboard/api/ai/provider-plugin/*，请求响应使用 PPL-T1 生成的 proto 消息；install/upload 为 server.NewHTTPHandler raw multipart（仿 dashboard-oss-bucket-upload：同一 auth 链、MaxBytesReader 200MiB、ParseMultipartForm 有界），handler 内显式 getClaims 并要求 super/admin",
    "Dashboard 子服务器经端口接口注入 ProviderPluginManager（与 aiSvc 同级装配）；业务错误映射为有界 HTTP 错误与错误类别，不回传插件 stderr/远程体/凭据",
    "agent.go 组合根构造 Manager（仓储+包存储+作业+策略+激活器），Start 中以 Manager.Reconcile 取代 LoadConfiguredProviderPlugins 调用；Reconcile 单行失败不阻断 Start；shutdown 调 Manager.Close（取消定时器、停全部句柄并 join）；PPL-T2 索引迁移在 AutoMigrate 后调用",
    "非 single 集群模式下管理端点返回 409/501 类别且 Reconcile 不改写共享活代际",
    "鉴权矩阵测试：super/admin 全操作 200/业务正确；Actor JWT 与无会话 403/401；已撤销管理员会话经 private-response 边界 401；raw 上传同样拒绝非管理员；超大归档与 zip-slip 返回有界错误",
    "旧 LoadConfiguredProviderPlugins 本切片后无生产调用方（函数体保留至 PPL-T7 删除）；全仓 go build 与受影响 race 测试通过"
  ],
  "failureBehavior": [
    "不实现 Dashboard Web UI（PPL-T5）",
    "不删除 env 函数/compose/文档（PPL-T7）",
    "不执行真实 Station 部署或远程操作；端点测试用 httptest 与 fixture 插件",
    "不为管理面新增 Actor 侧路由或 Desktop 入口"
  ],
  "updatedAt": "2026-12-08T09:10:00.000Z"
}
```

## 完整闭环

管理控制面在服务端闭合：管理员经 HTTP 即可驱动 PPL-T3 的全部生命周期，鉴权与既有 Dashboard AI 控制面同级，Agent 启动从 env 加载切换为台账对账（旧代码尚未删除的过渡仅存在于同一分支连续交付内）。PPL-T5 提供界面，PPL-T6 用真实包验证 API。
