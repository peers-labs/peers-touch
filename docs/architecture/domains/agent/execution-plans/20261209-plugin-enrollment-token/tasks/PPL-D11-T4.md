# PPL-D11-T4：Manager 准入闸门与 token 生命周期接线

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T4",
  "workstreamId": "PPLD11-RUNTIME",
  "title": "安装事务 auto-mint、ActivationSpec.Token 贯穿 env、per-generation EnrollmentGate 与 Start 后 Describe 前等待，绑定卸载/停用/换版/吊销/Reconcile",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-d11-j04-manager-gate",
  "closureId": "ppl-d11-t4-manager-gate-lifecycle",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/station/app/subserver/agent/service/providerplugin/support.go",
    "apps/station/app/subserver/agent/service/providerplugin/manager.go",
    "apps/station/app/subserver/agent/service/providerplugin/enrollment_gate.go",
    "apps/station/app/subserver/agent/service/providerplugin/enrollment_gate_test.go",
    "apps/station/app/subserver/agent/service/providerplugin/manager_enrollment_test.go",
    "apps/station/app/subserver/agent/service/providerplugin_activator.go",
    "apps/station/app/subserver/agent/service/provider_plugin.go",
    "apps/station/app/subserver/agent/agent.go",
    "apps/station/app/infrastructure/pluginruntime/supervisor.go"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/integration.md",
    "apps/station/app/infrastructure/pluginruntime/supervisor.go",
    "apps/station/app/subserver/agent/service/provider_plugin.go",
    "apps/station/app/subserver/agent/service/providerplugin/manager.go"
  ],
  "budgets": { "focusedCheckSeconds": 3000, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-d11-t4-build-all", "command": "cd apps/station/app && go build ./...", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t4-manager-tests", "command": "cd apps/station/app && go test ./subserver/agent/service/providerplugin/... -run 'Enrollment|Gate|Manager|Activator|Install|Uninstall|Reconcile' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t4-runtime-tests", "command": "cd apps/station/app && go test ./subserver/agent/service/ -run 'ProviderPlugin|LoadProvider' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t4-gofmt", "command": "cd apps/station/app && out=$(gofmt -l subserver/agent/service infrastructure/pluginruntime); test -z \"$out\"", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "安装 Create 扩为单事务：写 installation 世代行 +（mode=required）active token 行（hash+ciphertext），enrollment_required 取 manifest 裁决；明文不进作业 DTO/JobRegistry/日志；幂等重放不重新 mint",
    "ActivationSpec 增 Token；构造 ProviderPluginConfig 时把 unseal 明文（Reconcile/启动从 ciphertext Open）写入 ProcessConfig.Env 的 PEERS_PLUGIN_ENROLLMENT_TOKEN，并加入既有 env 投影白名单为第 7 个变量；不从 hash 反推",
    "supervisor ProcessConfig 支持初始 HostHandlers（NewPeer 注入，先于 go Serve()）；为每个进程世代创建 EnrollmentGate（chan+sync.Once+不可变 claim/error），plugin.enroll handler 调 EnrollmentVerifier 并关闭 gate",
    "LoadProviderPlugin 在 Start 返回后、Describe 与 registerModelProjections 之前 gate.Wait(min(10s, initialize 剩余预算))；runtime 提前返回分支同样经过 gate；通过后比对 gate claim 与 Describe plugin_id/version；失败停进程并返回 typed EnrollmentError，不注册目录",
    "legacy（enrollment_required=false）不创建/不等待 gate，保持现有 initialize/Describe；required 无可用 token 或缺 KEK fail-closed，不回退 legacy",
    "卸载在 per-id 锁内停进程后同终结操作吊销并删除 token；deactivate/换版保留 token；吊销联动 stopHandleLocked 且下次 spawn 不用该 token；Rotate 后仅下次 spawn/Restart 用新密文",
    "端口 EnrollmentVerifier/GateFactory 定义在 providerplugin 子包；service 包的 PluginActivator（service/providerplugin_activator.go）经构造注入（不再空结构），不反向 import；本切片同时在真实装配根 subserver/agent/agent.go（约 L167-173）构造 verifier/gateFactory 并传入 NewPluginActivator，保证切片结束 `go build ./...` 全仓可编译；测试覆盖 once/世代隔离/超时/错 token/跨代/卸载拒绝/回滚复用/预算对齐"
  ],
  "failureBehavior": [
    "本切片只做最小可编译装配；HTTP handler/审计/管理 RPC 与 Dashboard UI 归 T5/T6",
    "不实现跨仓 LLMBox 改造与真机 Journey（T7）",
    "不改变 D04 换版事务顺序与 D05 退避预算，只在其前插入 gate 阶段",
    "不为已运行进程热更新 env；轮换生效走显式 Restart"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

Station 运行时准入闭环在本切片成立：一个 required 插件从安装事务到进程启动、enroll、Describe、注册全链路受 gate 裁决，且重启/卸载/换版的 token 行为正确。T5 仅需把这些能力暴露为管理 API。
