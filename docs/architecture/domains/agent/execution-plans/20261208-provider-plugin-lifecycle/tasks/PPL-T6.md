# PPL-T6：LLMBox 参考包与 exact-source Journey

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-20261208",
  "taskId": "PPL-T6",
  "workstreamId": "PPL-ADAPTER",
  "title": "跨仓 rebase peers-provider-llmbox 到当前 SDK、新增 provider-plugin.json 与 zip 打包，并在评审 Profile 完成安装-发现-真实生成-重启对账 exact-source Journey",
  "workClass": "infrastructure",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "ppl-j06-llmbox-live",
  "closureId": "ppl-t6-llmbox-reference-journey",
  "runtimeClass": "service",
  "writeSet": [
    "tooling/acceptance/gates/agent",
    "apps/station/app/subserver/agent/service/providerplugin"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/integration.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/design.md",
    "apps/station/app/subserver/agent/service/provider_plugin.go",
    "packages/sdk/go/README.md"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 7200, "cleanupSeconds": 1200 },
  "checks": [
    { "id": "ppl-t6-llmbox-unit-race", "command": "cd ../peers-provider-llmbox && GOWORK=off go test -race ./...", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-t6-manager-regression", "command": "cd apps/station/app && go test -race ./subserver/agent/service/providerplugin/...", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-t6-llmbox-live-opt-in", "command": "cd ../peers-provider-llmbox && LLMBOX_LIVE=1 GOWORK=off go test ./llmbox/ -run TestLiveIndependentDiscoveryGenerationContinuationAndCancellation -timeout 8m", "verificationClass": "ACCEPTANCE_PROOF" }
  ],
  "doneWhen": [
    "配套跨仓变更（仓库为 peers-lark 的同级目录 peers-provider-llmbox，按该仓流程提交，不属于本 Plan Version 写集）：backend.go 删除 BackendProtocols 字段与 prepare_backend capability、删除 PrepareBackend 方法、移除 GenerateRequest.Cli 条件；测试同步移除 PrepareBackend 用例；GOWORK=off go test -race ./... 通过；make build VERSION=0.1.0 恢复",
    "新增 provider-plugin.json（schemaVersion 1、kind model、id llmbox、version 0.1.0、linux/amd64 入口 bin/peers-provider-llmbox、protocol 1..1、五项白名单 capabilities）与 Makefile package target，产出含 manifest 与可执行入口的 dist/peers-provider-llmbox-0.1.0.zip；该包通过 PPL-T1 安装内核与 PPL-T3 探测",
    "在显式选择的评审非 stable Profile（确认 pt-station-c acceptance 租约空闲或使用专用 Profile）以 canonical make station 路径运行当前源码 Station，经 PPL-T4 API/PPL-T5 UI 上传安装包，list 投影为 active、capabilities/protocols 正确",
    "创建 protocol=plugin:llmbox 的 Station Provider 连接：Base URL https://llmbox.bytedance.net，凭据 bytecloud_jwt（gdpa-cli login -p cn 获取，不落盘不打印）；模型发现返回 10 个授权模型且上下文窗口/协议完整",
    "exact-source Journey 证据：responses 与 anthropic 各至少一次真实 one-shot 标记往返、流式 delta 重建等于最终内容、工具调用-续跑闭环、首 delta 后取消不破坏插件；Station 重启后由台账 Reconcile 自动恢复 active 且全程未设置 PT_PROVIDER_PLUGINS",
    "Journey 脚本/夹具与证据清单落入 tooling/acceptance/gates/agent（或既有 Evidence Store 约定位置），证据绑定当前 commit 与 workspace digest；失败/无凭据时保持 UNPROVEN/BLOCKED，禁止伪造"
  ],
  "failureBehavior": [
    "不使用 mock 网关或硬编码 SK；JWT/SK 只在运行时内存与 Station 加密凭据 owner 中",
    "跨仓 peers-provider-llmbox 是 peers-lark 的同级独立 Git 仓库：配套 rebase/打包在该仓专用分支进行，只创建本地 checkpoint commit，不 push、不建 PR（与本 Plan 授权一致）；该仓当前分支与工作树清洁度在切片开始时核实并记录",
    "跨仓 peers-provider-llmbox 的 commit/PR 不在本计划授权内自动推送",
    "若并行 acceptance 占用目标 Profile，停车等待或改用专用 Profile，不规避资源租约",
    "真实厂商 Journey 不替代正式 Acceptance Suite/FULL_RELEASE；PPL-O09 仅在证据齐全时由结果区回填 PASS"
  ],
  "updatedAt": "2026-12-08T09:10:00.000Z"
}
```

## 完整闭环

这是整个架构的真实性闭包：rebase 后的首个第三方包证明「包格式 → 受管安装 → 热注册 → 连接/凭据 → 真实模型执行 → 重启对账」全链在当前源码成立。它同时为 PPL-T7 的旧路径删除提供删除前证据（bootstrap 式三层证据中的独立 oracle：真实网关与 gdpa 凭据是新机制之外的权威）。
