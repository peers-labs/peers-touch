# PPL-D11 插件 Enrollment Token 实施计划

> **Plan ID**: PPL-D11-20261209
> **Version ID**: plugin-enrollment-token-20261209-v2
> **Created**: 2026-12-09T14:40:00.000Z
> **Updated**: 2026-12-09T15:20:00.000Z
> **Owner**: Peers-Touch Agent Team

本计划只冻结实施模型，不表示实现已完成，也不授权 push、PR、发布、远程部署、数据重置或历史改写。允许任务切片内的本地 checkpoint commit（不 amend）。架构源 `docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md` 已为 **v3.2 proposed**，经四轮独立架构评审（r1 B1–B3/M1–M4、r2 N1–N5、r3 R3-B1/M1–M6、r4 R4-M1/M2），最终 `DESIGN_READY_FOR_PLAN`（0 BLOCKING/MAJOR）；设计文档已提交并开 Gitea PR #12（`8a1441abc`）。Plan Package v1 经独立 plan-model 评审（0 BLOCKING/4 MAJOR/7 MINOR），v2 修正路径失真（PM-1）、T4 装配中间态可构建（PM-2）、Dashboard locale 真校验（PM-3）、去除家目录绝对路径（PM-4）及 PM-m1/m2/m3/m5/m6/m7；v1 `planVersionDigest=07eb1554…00291` 为修订前冻结值，v2 以本次 `make plan-validate` 输出 digest 为准。进入 EXECUTE 仍需用户明确启动指令，并由 Development Run 显式选择 canonical worktree 与评审 Profile；运行时操作在具体入口接受 Profile 能力、当前源码身份与 OS 租约守卫。

## 目标与完成口径

完成后必须同时成立：

1. 插件“加入模块”的准入真源唯一：manifest `enrollment.mode=off|required`（缺省 off）→ 安装事务落台账 `enrollment_required` bool → 每进程世代一次性 `EnrollmentGate`；required 世代必须 `plugin.enroll` 校验通过且与 Describe 身份一致后才注册/ACTIVE；off 旧包走 legacy 旁路且不建 gate（PPL-D11-T1/T4；PPL-D11-O04）。
2. token 为按安装世代绑定的高熵 `ppet1_*`，持久化 **sha256 哈希 + KEK AEAD 密文双列**；Manager 重启/Reconcile 用密文 unseal 还原并经 `PEERS_PLUGIN_ENROLLMENT_TOKEN` env 注入；只存哈希的方案不得实现（PPL-D11-T3/T4；PPL-D11-O06）。
3. 管理面 proto-first 交付 Issue/Rotate/List/Revoke 四 RPC 与 `ProviderPluginVersionInfo` 字段 13–16（含 `last_error_reason`）、错误码 `PROVIDER_PLUGIN_ERROR_ENROLLMENT=12`；明文仅在同步 Issue/Rotate 响应出现一次（no-store），不进异步安装作业；List 永不返回明文/哈希/密文；管理操作显式 `RecordAudit`（PPL-D11-T1/T5；PPL-D11-O01/O07）。
4. token 生命周期与安装/卸载/换版/回滚一致：Issue 仅在无 active 时可用、已有 active 走 Rotate（单事务避开部分唯一索引）；卸载同操作终结该世代全部 token 且 verifier join 台账状态；deactivate/换版保留 token 支持回滚；按 installation 的 Revoke 同时终结 grace rotated；轮换对运行进程不生效、需显式 Restart（PPL-D11-T3/T4；PPL-D11-O05）。
5. 失败语义打通四层：类型化 `EnrollmentError{Kind}` → `categoryFromError` 最前映射 `enrollment_*` 持久化类别 → proto code 12 + `last_error_reason` → 前端枚举与中英 i18n；不新增插件状态，enroll 仅为 PROBING 子阶段（PPL-D11-T1/T4/T5/T6；PPL-D11-O02/O07）。
6. Dashboard 最小控件可用：token 列表（前缀/状态/时间）、签发/轮换（明文一次+复制）、吊销二次确认、`enrollment_state` 与 legacy 徽标/计数；文案全入 `packages/locales`，`web/src` 改动后重建并提交 `web/dist`（PPL-D11-T6；PPL-D11-O01）。
7. LLMBox 跨仓升级当前 SDK、实现 enroll、manifest 声明 `required`，以**新版本号（0.2.0，新哈希，不复用 0.1.0）**重打包；在分配的 Profile two 经扩展外部 Journey 取得 FUNCTIONAL_PASS：Rotate 明文→ENROLLED→发现模型（数量与实时 discover 一致且不低于既有基线 12，动态目录以实时为准）并真实生成→吊销后**重启**被拒→Rotate→**Restart** 恢复→卸载后旧 token 拒绝，外加 KEK「mint→重启 Station→Reconcile unseal→enroll」硬门。未运行保持 UNPROVEN（PPL-D11-T7；PPL-D11-O03/O09）。
8. 持久化按仓库真实机制：GORM 模型登记 `AllModels()`、幂等 Go 迁移建 `(installation_id) WHERE status='active'` 部分唯一索引、`019_provider_plugin_enrollment_tokens.sql` Up/Down 快照三方一致；`installation_id` 与安装表 uuid/varchar(36) 兼容（PPL-D11-T3；PPL-D11-O06）。
9. legacy 收敛可观测：Dashboard/快照暴露 live legacy 计数（probing/active/degraded 且 `enrollment_required=false`），文档写明以条件而非日历收敛；本计划**不**删除 legacy 旁路，也不处理控制面管理员密码（归 D12）（PPL-D11-T6/T8；PPL-D11-O10）。
10. 每个切片是合同→后端→管理面/UI→证据的纵向闭包，结束当日源码可构建、聚焦检查通过；禁止 mock 业务 API、伪造证据、硬编码密钥/家目录路径或 debug 打印；架构治理门与 planctl 通过（PPL-D11-T1–T8；PPL-D11-O08）。

人类可读执行前后差异见 [outcome-comparison.md](./outcome-comparison.md)，计划区进入 Plan Version digest，实际结果区初始全部 UNPROVEN，仅按 current-source evidence 回填。

## Plan Version

```json
{
  "kind": "peers-touch-plan-version",
  "planId": "PPL-D11-20261209",
  "versionId": "plugin-enrollment-token-20261209-v2",
  "createdAt": "2026-12-09T14:40:00.000Z",
  "workClass": "infrastructure",
  "architecture": {
    "sources": [
      "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/decisions.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/integration.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/README.md",
      "docs/architecture/domains/agent/provider-plugin-lifecycle/design.md",
      "docs/knowledge/invariants/provider-plugin-contract-and-process-owner.md"
    ],
    "decisions": ["UT-D04", "MCA-D22", "PPL-D02", "PPL-D05", "PPL-D07", "PPL-D09", "PPL-D10", "PPL-D11"]
  },
  "scope": {
    "sourceClaims": [
      { "pathPrefix": "model/domain/provider_plugin", "mode": "exclusive-write" },
      { "pathPrefix": "model/domain/agent", "mode": "exclusive-write" },
      { "pathPrefix": "apps/desktop/src/gen/proto", "mode": "exclusive-write" },
      { "pathPrefix": "packages/sdk/go", "mode": "exclusive-write" },
      { "pathPrefix": "apps/station/app", "mode": "exclusive-write" },
      { "pathPrefix": "packages/locales", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/acceptance/gates/agent", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/acceptance/gates.yaml", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/acceptance/external_journeys.yaml", "mode": "exclusive-write" },
      { "pathPrefix": "docs/architecture/domains/agent", "mode": "exclusive-write" },
      { "pathPrefix": "docs/architecture", "mode": "exclusive-write" },
      { "pathPrefix": "docs/knowledge", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/scripts/architecture", "mode": "shared-read" },
      { "pathPrefix": "tooling/scripts/plan", "mode": "shared-read" }
    ],
    "nonGoals": [
      "HTTPS enrollment 网络端点、nonce/时间戳防重放与短期 session（契约冻结，随 PPL-D10 多副本另案）",
      "服务端 EnrollmentPolicy/TCC/force-ids 与影子非阻塞 enroll 模式（v3.2 已移除；需要时另案）",
      "控制面植入去管理员密码：安装/建连接/写上游密钥/授权四步仍走管理员会话（D12 部署自动化 scoped token 独立决策）",
      "上游 bytecloud_jwt 长效化/服务账号 refresh grant（独立凭据生命周期问题）",
      "逐次 enroll 事件表/审计导出与完整轮换策略页（v1 仅 last_used_at + RecordAudit）",
      "KEK 轮换/重封自动化（仅保留 key_version 与 mismatch fail-closed）",
      "删除 legacy 免 enroll 旁路与 credential 写入路径（收敛判据达成后的后续大版本）",
      "其余公司 Profile 的批量安装（用户明确暂停；仅 Profile two 验收）",
      "Desktop/Mobile 的 enrollment 管理界面（管理面只在 Dashboard）",
      "生产部署、数据重置、push、PR、发布与历史改写（执行期另行授权）",
      "跨仓 peers-plugins/llmbox 的提交与 PR（配套变更在其自有仓库按其流程交付，不在本 Plan 写集）"
    ]
  },
  "tasks": [
    { "id": "PPL-D11-T1", "workstreamId": "PPLD11-CONTRACT", "path": "tasks/PPL-D11-T1.md", "dependsOn": [] },
    { "id": "PPL-D11-T2", "workstreamId": "PPLD11-CONTRACT", "path": "tasks/PPL-D11-T2.md", "dependsOn": ["PPL-D11-T1"] },
    { "id": "PPL-D11-T3", "workstreamId": "PPLD11-CONTRACT", "path": "tasks/PPL-D11-T3.md", "dependsOn": ["PPL-D11-T1"] },
    { "id": "PPL-D11-T4", "workstreamId": "PPLD11-RUNTIME", "path": "tasks/PPL-D11-T4.md", "dependsOn": ["PPL-D11-T2", "PPL-D11-T3"] },
    { "id": "PPL-D11-T5", "workstreamId": "PPLD11-CONTROL", "path": "tasks/PPL-D11-T5.md", "dependsOn": ["PPL-D11-T4"] },
    { "id": "PPL-D11-T6", "workstreamId": "PPLD11-CONTROL", "path": "tasks/PPL-D11-T6.md", "dependsOn": ["PPL-D11-T5"] },
    { "id": "PPL-D11-T7", "workstreamId": "PPLD11-ADAPTER", "path": "tasks/PPL-D11-T7.md", "dependsOn": ["PPL-D11-T4", "PPL-D11-T5", "PPL-D11-T6"] },
    { "id": "PPL-D11-T8", "workstreamId": "PPLD11-CLOSE", "path": "tasks/PPL-D11-T8.md", "dependsOn": ["PPL-D11-T1", "PPL-D11-T2", "PPL-D11-T3", "PPL-D11-T4", "PPL-D11-T5", "PPL-D11-T6", "PPL-D11-T7"] }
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

## 切片模型（8 个纵向闭包）

1. **T1 合同与 manifest 声明。** 两 proto 文件新增 enroll 线消息/四管理 RPC/VersionInfo 13–16/状态枚举/错误码 12 并生成；`Manifest.Enrollment.Mode`（off|required）+ lint + 与 Describe 支持一致性的合同面；类型化 enrollment 错误类别常量起点。
2. **T2 SDK enroll 与初始 handler 注入。** pluginrpc 支持在 `Serve()` 前注入初始 handlers；provider SDK 读 env token、业务前反向 `plugin.enroll`、-32601 有限重试、无 token/被拒不进业务；公共 SDK 不 import Station。
3. **T3 token 持久化与 KEK 校验。** token GORM 模型/仓储/019/幂等索引、hash+Envelope 密文双列、`PurposePluginEnrollment` 与固定 AAD、`EnrollmentVerifier`、Issue/Rotate/Revoke 事务语义与类别映射单测。
4. **T4 Manager 准入闸门与生命周期。** 安装事务 mint、ActivationSpec.Token 贯穿、per-generation EnrollmentGate、Start 后 Describe 前等待（覆盖 runtime 分支/预算对齐）、卸载终结、deactivate/换版保留、吊销 stop、Reconcile unseal。
5. **T5 管理 API 与装配。** 四 RPC handler + admin/super 鉴权 + RecordAudit + no-store + VersionInfo 投影 13–16；端口定义在 providerplugin、装配根注入避免循环；鉴权矩阵与并发测试。
6. **T6 Dashboard 最小控件与 i18n。** API client、token 列表/签发轮换一次明文/吊销、enrollment_state 与 legacy 徽标计数、kind 错误文案；locales 中英 + parity；重建提交 web/dist；组件测试。
7. **T7 LLMBox required 包与 Profile two exact-source Journey。** 跨仓 peers-plugins 升级 SDK/enroll/manifest/0.2.0 重打包；扩展外部 Journey 覆盖完整生命周期与 KEK 重启硬门；在 Profile two 跑 FUNCTIONAL_PASS；主仓适配器/注册表同步。跨仓改动按其自有流程交付。
8. **T8 知识/文档/治理收口与证据。** module-layout/knowledge invariant/导航更新、legacy 计数口径与舰队快照接线说明、全量聚焦检查与治理门、plan 结果区按证据回填、独立 plan/完成评审。

## 依赖 DAG 与原子切换

- 合同（T1）先于一切消费者；SDK（T2）与持久化/校验（T3）可在 T1 后并行；T4 汇合 T2+T3；T5 在 T4 上暴露控制面；T6 消费 T5 合同；T7 需要 T4/T5/T6 的当前源码；T8 收口全部。
- 本计划**无代码硬切删除**：legacy 分支在 v1 按设计保留。唯一“切换”是 T7 后 LLMBox required 新版本成为舰队升级目标（包版本/部署切换），回滚 = 重新安装/启用 0.1.0 legacy 包或 `git revert` 对应提交；不引入运行时全局开关。
- 迁移为**只增**：019 仅新建 token 表/索引并给安装表加可空/带默认列，回滚走 VCS revert 即可，不要求执行 SQL Down；旧二进制读取新列（`enrollment_required` 默认 false）仍按 legacy 语义运行（PM-m7）。
- 每个切片开始前从当前源码生成精确 changed-file allowlist；追加式集成面（proto、routes、locales、API client）只追加/替换本任务块，不重排他人内容。
- 所有用户可见文案进 `packages/locales`；禁止 debug 打印、mock 业务 API、伪造证据；诊断只含身份与错误类别/kind，不含 token/哈希/密文/远程响应体；提交前扫描密钥；KEK 仅来自 `PT_SECRET_KEK(_FILE)`，不得入库入日志。
- 运行时 Journey 使用显式选择的评审非 stable Profile（目标 Profile two `shuxian@10.37.118.48`，compose `pt-station-two`）与 `make station`/profile 守卫；执行前确认 KEK 跨重启稳定与资源空闲；不规避资源冲突，不做批量 Profile 安装。

## Acceptance Execution

本期为 DEVELOPMENT_ITERATION → CLOSURE 收口：各 Task 以聚焦源码检查与切片 FUNCTIONAL_CHECK 证明；T7 的 Profile two exact-source Journey 是 CLOSURE 功能证据（按 Acceptance 流程与跨仓外部 Journey 归档），正式业务 Acceptance Suite、COMPLETION 与 FULL_RELEASE 不在本计划授权内。未运行的 Gate/Journey 保持 UNPROVEN，不自动回填。

```json
{
  "closures": {
    "ppl-d11-t1-contract-manifest": [],
    "ppl-d11-t2-sdk-enroll": [],
    "ppl-d11-t3-token-persistence": [],
    "ppl-d11-t4-manager-gate-lifecycle": [],
    "ppl-d11-t5-admin-api-wiring": [],
    "ppl-d11-t6-dashboard-ui-i18n": [],
    "ppl-d11-t7-llmbox-profile-two-journey": [],
    "ppl-d11-t8-knowledge-governance-close": []
  },
  "completion": [],
  "full": []
}
```

## 审批与执行边界

本计划包通过 `make plan-validate PLAN=docs/architecture/domains/agent/execution-plans/20261209-plugin-enrollment-token/plan.md` 与独立 plan-model 评审后冻结 digest。用户已批准“产出冻结 Plan 供审阅”；**EXECUTE 启动、worktree 选择、Profile/运行时资源与任何 push/PR 仍需用户明确启动指令**，并按 `pt-dev-workflow` 与具体入口守卫确认。计划不授权 DWF-D20 破坏性/外部边界操作；T7 仅对已授权的 Profile two 做部署/验收，不重置其数据库（除非另行显式授权且满足 non-stable/租约守卫），不触碰其余公司 Profile。
