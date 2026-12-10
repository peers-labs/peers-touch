# PPL-T7：硬切、文档与知识收口

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-20261208",
  "taskId": "PPL-T7",
  "workstreamId": "PPL-CUTOVER",
  "title": "原子删除 PT_PROVIDER_PLUGINS env 注册路径与 compose 透传，改写全部旧安装文档与知识不变量，重生成治理索引并在硬切源码上回归",
  "workClass": "refactor",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "ppl-j07-hard-cut",
  "closureId": "ppl-t7-hard-cut-docs",
  "runtimeClass": "service",
  "writeSet": [
    "apps/station/app/subserver/agent/service/provider_plugin.go",
    "apps/station/app/subserver/agent/service",
    "tooling/docker/compose.yml",
    "packages/sdk/go/README.md",
    "docs/architecture/domains/agent/provider-control-plane.md",
    "docs/architecture/domains/agent/provider-station-ownership/integration.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle",
    "docs/architecture/domains/agent/README.md",
    "docs/architecture/references.md",
    "docs/knowledge/invariants/provider-plugin-contract-and-process-owner.md",
    "docs/knowledge/README.md"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/integration.md",
    "docs/global/architecture-document-standard.md",
    "tooling/scripts/architecture/document-index.mjs"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 3600, "cleanupSeconds": 1200 },
  "checks": [
    { "id": "ppl-t7-station-full-tests", "command": "cd apps/station && test -z \"$(gofmt -l .)\" && go test ./app/subserver/agent/... ./app/subserver/dashboard/...", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-t7-plugin-race", "command": "cd apps/station/app && go test -race ./subserver/agent/service/... -run 'TestProviderPlugin|TestProviderManagement|TestAIControlPlane'", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-t7-governance-gates", "command": "node tooling/scripts/architecture/diagram-render.mjs --check && node tooling/scripts/architecture/document-index.mjs --check && node tooling/scripts/architecture/module-governance.mjs validate", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-t7-plan-validate", "command": "make plan-validate PLAN=docs/architecture/domains/agent/execution-plans/20261208-provider-plugin-lifecycle/plan.md", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "删除 LoadConfiguredProviderPlugins、PT_PROVIDER_PLUGINS 读取与 ProviderPluginConfig env 形态；LoadProviderPlugin 激活原语只服务 Manager；tooling/docker/compose.yml 删除变量透传与过时注释；全仓代码与仓库模板 grep 无生产引用（计划/设计文档中作为被替换历史的点名除外）",
    "packages/sdk/go/README.md 的 PT_PROVIDER_PLUGINS 安装章节改写为 Dashboard 受管安装并指向新模块；provider-control-plane.md L13-14 的 startup loader 唯一路径表述改写并链接 provider-plugin-lifecycle；provider-station-ownership/integration.md L251-253 接入点更新（L177 旧契约退出结论保留）；agent README 新模块状态由 draft 按评审/实现事实更新",
    "跨仓 peers-provider-llmbox/README.md 的 /opt/peers/plugins + env JSON 配方在配套变更中改写为包构建+Dashboard 安装（在任务证据中记录跨仓 commit）",
    "knowledge：修订或新增 provider 插件生命周期 invariant（台账唯一真源、Manager 唯一 Exited 订阅、单插件隔离、单副本准入、安装授权），owns 覆盖新 providerplugin 包与迁移/端点路径，并登记 docs/knowledge/README.md 索引；不复制架构正文",
    "运行 document-index 生成器更新 references.md；diagram/document-index/module-governance/planctl 四门通过；受影响 Go 测试与 gofmt 通过",
    "硬切原子提交后在当前源码重跑 PPL-T6 Journey 关键路径（安装已存在台账的恢复/一次真实生成），证明删除 env 后新路径独立成立；回滚路径明确为 git revert 该 cut commit；outcome-comparison 结果区由 Development Run 按证据回填，本切片不自签 PASS"
  ],
  "failureBehavior": [
    "不保留 env 兜底、feature flag 或双注册器；如发现仍有真实消费者，停止删除并回到计划修订（DESIGN/PLAN_AMENDMENT）",
    "不改写 Git 历史、不 push、不发 PR；不清理用户运行时本地 station.env（仅在报告中提示人工移除曾追加的 PT_PROVIDER_PLUGINS）",
    "知识条目遵循 append-only/状态治理；不删除既有仍有效的 invariant 规则",
    "硬切后 Journey 若失败，按缺陷流程修复或 revert cut commit，不得带红完成"
  ],
  "updatedAt": "2026-12-08T09:10:00.000Z"
}
```

## 完整闭环

计划的单一硬切闭包：旧机制与其文档在新机制经真实 Journey 证明后同变更退出，仓库只保留一套 Provider 插件生命周期真源，治理索引与知识层同步。切片完成意味着 C 项需求（正式机制 + 旧实现/文档不留包袱）在代码与文档层面全部落地，后续只剩 Delivery 阶段的提交/PR 与正式 Acceptance 授权。
