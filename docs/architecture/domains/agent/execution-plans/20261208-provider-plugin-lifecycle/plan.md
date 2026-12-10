# Provider 插件受管生命周期（PPL）实施计划

> **Plan ID**: PPL-20261208
> **Version ID**: provider-plugin-lifecycle-20261208-v2
> **Created**: 2026-12-08T09:10:00.000Z
> **Updated**: 2026-12-08T09:40:00.000Z
> **Owner**: Peers-Touch Agent Team

本计划只冻结实施模型，不表示实现已完成，也不授权 push、PR、发布、远程部署、数据重置或历史改写。允许任务切片内的本地 checkpoint commit（不 amend）。架构源 `docs/architecture/domains/agent/provider-plugin-lifecycle/` 已为 active v1.0（PPL-D01～D10 accepted），经两轮架构评审（首轮 4 BLOCKING/2 MAJOR 全部修复，复审 DESIGN_READY_FOR_REVIEW）；本 Plan Package 经第三轮独立 plan-model 评审，其 2 个 MAJOR（T5 i18n 检查命令改为真实存在的 `check-desktop-locales.mjs`、T3 writeSet 补六个既有调用方测试）与 MINOR（T4 测试包路径、T7 gofmt 卡格式、T2 索引测试正则、T6 跨仓分支边界）已在 v2 修订。v1  digest `6c60f403…` 为修订前冻结值；v2 以本次 `make plan-validate` 输出的 digest 为准。进入 EXECUTE 仍需用户明确启动指令，并由 Development Run 显式选择 canonical worktree 与评审 Profile；运行时操作在具体入口接受 Profile 能力、当前源码身份与 OS 租约守卫。

## 目标与完成口径

完成后必须同时成立：

1. Provider 插件（model HTTP 与 runtime 两类）的注册真源唯一为「安装台账 + 不可变包存储 + ProviderPluginManager」；Station 启动逐行对账恢复 active 安装；`PT_PROVIDER_PLUGINS` env 解析、compose 透传与旧文档配方在硬切切片删除，无第二注册器、无双轨（PPL-T2/T3/T7；PPL-O04）。
2. 管理员在 Dashboard 经 admin/super 会话上传 `provider-plugin.json` v1 zip 包即可安装、轮询作业、激活/换版、停用、重启、卸载；全程不编辑环境变量、不重启 Station；Actor JWT 与普通 Desktop 无安装权，raw 上传端点在 handler 内显式角色校验（PPL-T4/T5；PPL-O01/O07）。
3. 热换版以稳定协议 `plugin:<id>` 为锚：候选句柄提升 → 单事务按「旧活代际先 disabled、新行后 active」切换满足部分唯一索引 → 注册表/catalog 原子替换 → 有界 drain 旧句柄；失败回滚台账与注册并清理候选进程；Provider 记录 ID、Grant、会话历史不变（PPL-T3/T4；PPL-O05）。
4. 单插件故障域隔离：manifest/归档/握手/身份/能力失败只影响该版本；崩溃进入 degraded 并按预算退避重启（1/2/4/8/16s、上限 30s、10 分钟 5 次），窗口内保留注册且分派快速失败 `unavailable`，预算耗尽才注销；启动残留 staged/probing 置 interrupted/failed；Agent 子系统不因插件失败而 Start 失败（PPL-T3/T4；PPL-O02）。
5. 持久化按仓库真实机制落地：GORM 模型登记 `AllModels()` 建表，AutoMigrate 后幂等 Go 迁移创建两个部分唯一索引，`018_provider_plugin_installations.sql` 仅作带 Up/Down 标记的 DDL 快照；v1 显式单副本拓扑准入，非 single 集群模式管理面 fail-closed（PPL-T2/T3；PPL-O06）。
6. 合同正向收敛：插件只允许当前 SDK capability 白名单与协议；2026-12-08 的 LLMBox 旧二进制（`prepare_backend`/`backendProtocols` 漂移）作为安装拒绝回归 fixture；公共 SDK 不 import Station（PPL-T1/T3；PPL-O06）。
7. LLMBox 作为首个参考包完成跨仓 rebase（移除 PrepareBackend/BackendProtocols/Cli 旧契约）、manifest 与 zip 打包；在评审 Profile 经新管理面安装，完成发现 10 个授权模型、真实 one-shot/流式/工具续跑、重启对账的 exact-source Journey；未跑保持 UNPROVEN（PPL-T6；PPL-O03/O09）。
8. 卸载只删插件包/台账/注册，保留 Provider 连接、加密凭据、Grant 与历史；悬空 `plugin:<id>` 分派返回 typed `adapter_uninstalled`（PPL-T3/T4/T7；PPL-O03）。
9. 旧实现与旧文档在同一硬切变更删除或改写：`packages/sdk/go/README.md`、`provider-control-plane.md`、`provider-station-ownership/integration.md`、LLMBox 仓库 README、knowledge invariant 的 owns/规则增补；架构治理三门与 planctl 全部通过（PPL-T7；PPL-O10/O08）。
10. 每个切片都是 proto/合同 → Station 后端 → 管理面/UI → 测试/证据的纵向闭包，切片结束当日源码可构建、聚焦检查通过；禁止 mock 业务 API、伪造证据或把 UNPROVEN Journey 说成 PASS（PPL-T1–T7；PPL-O08）。

人类可读执行前后差异见 [outcome-comparison.md](./outcome-comparison.md)，计划区进入 Plan Version digest，实际结果区初始全部 UNPROVEN，仅按 current-source evidence 回填。

## Plan Version

```json
{
  "kind": "peers-touch-plan-version",
  "planId": "PPL-20261208",
  "versionId": "provider-plugin-lifecycle-20261208-v2",
  "createdAt": "2026-12-08T09:10:00.000Z",
  "workClass": "infrastructure",
  "architecture": {
    "sources": [
      "docs/architecture/domains/agent/provider-plugin-lifecycle/README.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/design.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/decisions.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/integration.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/module-layout.md",
      "docs/architecture/domains/agent/provider-control-plane.md",
      "docs/architecture/domains/agent/provider-station-ownership/design.md",
      "docs/knowledge/invariants/provider-plugin-contract-and-process-owner.md",
      "docs/knowledge/invariants/provider-execution-owner-boundary.md"
    ],
    "decisions": ["UT-D04", "MCA-D22", "PPL-D01", "PPL-D02", "PPL-D03", "PPL-D04", "PPL-D05", "PPL-D06", "PPL-D07", "PPL-D08", "PPL-D09", "PPL-D10"]
  },
  "scope": {
    "sourceClaims": [
      { "pathPrefix": "model/domain/agent", "mode": "exclusive-write" },
      { "pathPrefix": "apps/station", "mode": "exclusive-write" },
      { "pathPrefix": "packages/locales", "mode": "exclusive-write" },
      { "pathPrefix": "packages/ui/composite", "mode": "exclusive-write" },
      { "pathPrefix": "packages/sdk/go", "mode": "exclusive-write" },
      { "pathPrefix": "docs/architecture/domains/agent", "mode": "exclusive-write" },
      { "pathPrefix": "docs/architecture", "mode": "exclusive-write" },
      { "pathPrefix": "docs/knowledge", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/docker", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/acceptance/gates/agent", "mode": "exclusive-write" },
      { "pathPrefix": "docs", "mode": "shared-read" },
      { "pathPrefix": "tooling/scripts/architecture", "mode": "shared-read" },
      { "pathPrefix": "tooling/scripts/plan", "mode": "shared-read" }
    ],
    "nonGoals": [
      "插件签名验证、插件市场、远程包目录与自动拉取（PPL-D07 反转条件触发前不做）",
      "多副本/集群下的插件制品分发、共享包存储与节点 fencing（PPL-D10，另立架构模块）",
      "Channel 插件体系迁移到 ProviderPluginManager 或重构 channel/pluginpkg 行为",
      "插件进程的 OS 级沙箱（seccomp/容器隔离）；最小环境投影不等于敌意代码沙箱",
      "Desktop/Mobile 的插件安装管理界面（管理面只在 Dashboard）",
      "修改插件 stdio wire protocol v1 或 provider/runtime SDK 的 Backend 合同",
      "LLMBox 之外其它厂商插件的适配与真实厂商验收",
      "生产部署、生产数据重置、push、Pull Request、发布与历史改写",
      "跨仓 peers-provider-llmbox 的提交/PR（该仓改动为配套变更，在其自有仓库按其流程交付）"
    ]
  },
  "tasks": [
    { "id": "PPL-T1", "workstreamId": "PPL-CONTRACT", "path": "tasks/PPL-T1.md", "dependsOn": [] },
    { "id": "PPL-T2", "workstreamId": "PPL-CONTRACT", "path": "tasks/PPL-T2.md", "dependsOn": ["PPL-T1"] },
    { "id": "PPL-T3", "workstreamId": "PPL-RUNTIME", "path": "tasks/PPL-T3.md", "dependsOn": ["PPL-T2"] },
    { "id": "PPL-T4", "workstreamId": "PPL-RUNTIME", "path": "tasks/PPL-T4.md", "dependsOn": ["PPL-T3"] },
    { "id": "PPL-T5", "workstreamId": "PPL-UI", "path": "tasks/PPL-T5.md", "dependsOn": ["PPL-T4"] },
    { "id": "PPL-T6", "workstreamId": "PPL-ADAPTER", "path": "tasks/PPL-T6.md", "dependsOn": ["PPL-T1", "PPL-T4"] },
    { "id": "PPL-T7", "workstreamId": "PPL-CUTOVER", "path": "tasks/PPL-T7.md", "dependsOn": ["PPL-T5", "PPL-T6"] }
  ],
  "outcomeComparison": { "path": "outcome-comparison.md" },
  "authorization": {
    "checkpoint": { "localCommit": "allowed", "amend": "denied" },
    "delivery": { "push": "denied", "pullRequest": "denied" },
    "runtime": { "deployProfiles": [], "destructiveResetScopes": [] },
    "history": { "rewrite": "denied" }
  }
}
```

## 切片模型（7 个纵向闭包）

1. **PPL-T1 包合同与安装内核。** 管理面 proto 消息入 `model/domain/agent/provider.proto` 并生成；新 `service/providerplugin/package` 实现 `provider-plugin.json` v1 类型/Lint（身份正则、kind 分流、capability 白名单与 SDK 校验同源）与安全 zip 解压（配额、zip-slip、链接/设备拒绝、入口位）；用 2026-12-08 漂移描述符做拒绝回归 fixture。
2. **PPL-T2 安装台账持久化。** `ProviderPluginInstallation` GORM 模型登记 `AllModels()`；幂等 Go 后迁移创建 active/degraded 与 probing 两个部分唯一索引；`018` SQL 快照；仓储提供 CAS 状态推进与按 id 分组查询及测试。
3. **PPL-T3 Manager 生命周期内核。** 包存储布局与原子落版、内存作业注册表、`ProviderPluginManager`（Reconcile/List/InstallJob/Activate/Deactivate/Restart/Uninstall/Close）、候选句柄提升与热切换事务/回滚、崩溃退避预算（Manager 唯一 Exited 订阅者）、单副本拓扑准入；把 `LoadProviderPlugin` 重构为不含 env 读取与自注销的激活原语。
4. **PPL-T4 Dashboard 管理面与接线。** 6 个 typed 端点 + 1 个 raw multipart 上传（显式 admin 校验）+ 端口注入；agent.go 组合根持有 Manager 并以 Reconcile 替换 Start 的 env 加载调用（旧 env 函数本切片保留但不再被调用）；管理员鉴权矩阵与并发/切换/隔离测试。
5. **PPL-T5 Dashboard 插件管理 UI。** `dashboard/web` API client 与 `packages/ui/composite/src/ai-provider-settings` 新增插件管理区（列表/上传/作业进度/激活换版/停用/重启/卸载/错误类别/单副本提示）；全部文案入 `packages/locales`；组件测试与 check。
6. **PPL-T6 LLMBox 参考包与 exact-source Journey。** 跨仓 `../peers-provider-llmbox` rebase 当前 SDK、新增 manifest 与 `make package` zip；在评审 Profile 经 PPL-T4 管理面安装，跑通发现/真实生成/流式/工具/取消与重启对账 Journey；新增可复用 Journey 脚本/夹具到 `tooling/acceptance/gates/agent`。跨仓改动不在本 Plan Version 仓库写集内，按配套变更交付。
7. **PPL-T7 硬切、文档与知识收口。** 删除 `LoadConfiguredProviderPlugins`/env 读取与 compose 透传；改写 SDK README、provider-control-plane、provider-station-ownership/integration、LLMBox README（跨仓清单）；增补 knowledge invariant；重生成 references；跑全部受影响测试与三道架构治理门；在硬切提交上重跑 PPL-T6 Journey 关键路径；plan 结果区按证据回填。

## Hard Cut 与回滚

- 唯一硬切在 PPL-T7：新台账路径已由 PPL-T4 接线、PPL-T6 Journey 证明后，才删除 env 聚合与 compose 透传；不保留 env 兜底、flag 或双注册器。硬切提交必须原子自包含；回滚 = `git revert` 该 cut commit（VCS 回退恢复旧机制），不提供运行时开关。
- PPL-T4 接线后到 PPL-T7 删除前，旧 env 函数为无调用死代码（同一分支连续交付，不发布中间态）；不得在同一 Station 内让两条注册链同时生效。
- 每个切片开始前从当前源码生成消费者/旧 owner inventory 与精确 changed-file allowlist；追加式集成面（proto、routes、locales、API client）只追加/替换本任务块段落，不重排他人内容。
- 所有用户可见文案进 `packages/locales`；禁止 debug 打印、mock 业务 API、伪造测试/验收证据；诊断只含身份与错误类别，不含插件错误文本、远程响应体或凭据；提交前扫描密钥。
- 运行时 Journey 使用显式选择的评审非 stable Profile 与 canonical `make station`/profile 守卫；当前 `pt-station-c` 曾有 acceptance e2e 租约活动，执行 PPL-T6 前确认资源空闲或使用专用 Profile，不规避资源冲突。

## Acceptance Execution

本期为 DEVELOPMENT_ITERATION → CLOSURE 收口：各 Task 以聚焦源码检查与切片 FUNCTIONAL_CHECK 证明；PPL-T6 的 exact-source Journey 是 CLOSURE 功能证据（按 Acceptance 流程归档），正式业务 Acceptance Suite 与 FULL_RELEASE 不在本计划授权内。未运行的 Gate/Journey 保持 UNPROVEN，不自动回填。

```json
{
  "closures": {
    "ppl-t1-package-contract": [],
    "ppl-t2-install-ledger": [],
    "ppl-t3-plugin-manager": [],
    "ppl-t4-admin-control-api": [],
    "ppl-t5-dashboard-ui": [],
    "ppl-t6-llmbox-reference-journey": [],
    "ppl-t7-hard-cut-docs": []
  },
  "completion": [],
  "full": []
}
```

## 审批与执行边界

本计划包通过 `make plan-validate PLAN=docs/architecture/domains/agent/execution-plans/20261208-provider-plugin-lifecycle/plan.md` 与独立 plan-model 评审后冻结 digest。用户对 C 项（正式热加载机制 + 旧文档删除/更新）的选择构成范围授权；EXECUTE 启动、worktree 选择、Profile/运行时资源与任何 push/PR 仍按 `pt-dev-workflow` 与具体入口守卫另行确认。计划不授权 DWF-D20 破坏性/外部边界操作；PPL-T7 的删除仅限本计划列明的 env 注册路径与文档表述。
