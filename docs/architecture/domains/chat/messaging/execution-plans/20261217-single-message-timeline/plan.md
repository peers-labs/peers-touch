# MPU 单时间线表统一实施计划（Messaging Projection Unification）

> **Plan ID**: MPU-20261217
> **Version ID**: single-message-timeline-20261217-v2
> **Created**: 2026-12-17T05:00:00.000Z
> **Updated**: 2026-12-17T07:30:00.000Z
> **Owner**: Peers-Touch Agent Team（Owner 2026-12-17 批准按 ADR-3 终态一次做到位）
>
> **Revision v2**：基于独立 findings-first 评审（2 BLOCKING / 4 MAJOR / 4 MINOR）修订：
> B1 baseline CHECK 必须重建表（T1 代码已如此实现，更正设计 §11.5-8）；B2 备份真实现为
> **归档格式 v6 + AAD 绑定版本**，本次不改格式/AAD，仅把权威行来源改指单表，在途行按
> 既定边界不进备份（更正 §11.6、O06、T5）；M3 收窄 T1 门为 schema/迁移测试并把 T5
> 提前恢复 core 全量绿；M4 补复合游标跨 Rust+Desktop TS+harness 合同（T3 写集加
> `apps/desktop/src`）；M5 认领并更新 MP-D33 静态门 `native_product_closure_static_test.py`；
> M6 direct_checkpoint 空态计数加已提交过滤；M8 FTS 复刻 edited/redaction 口径（已实现+测试）；
> M9 统一 SELECT 对 nullable event 列 COALESCE；M10 快照先于 DROP、T9 与受门禁的 T7 解耦。
> v1（`...-v1`，digest 见 git `96d462dbf`）为修订前冻结值。

本计划只冻结实施模型，不表示实现已完成，也不授权 push、PR、发布、远程部署或历史改写。
允许任务切片内的本地 checkpoint commit（不 amend）。架构真源为
[`../../projection-read-kernel.md`](../../projection-read-kernel.md) §6/§11
（ADR-3 终态设计）与 MP-D33/MP-D34（`../decisions.md`）。

Owner 明确要求：**全部按终态安排，不做 ADR-2 独立台阶式的半途过渡**。因此本计划在
一个 Plan Version 内完成「单表 schema + 版本化迁移 → core 统一仓储/查询（吸收 ADR-2）
→ Desktop/Mobile 双端切换 → 备份恢复兼容 → Mobile 判决全链路 → 统一排序与原生验收 →
知识治理收口」。迁移为单向破坏性变更，回滚依赖迁移前本地快照/加密备份（设计 §11.7）。

## 目标与完成口径

完成后必须同时成立：

1. 消息内容在客户端只有**一张**权威时间线表 `messaging_messages`：一条
   `(conversation_id, message_id)` 一行；发送准入即插入本地行，权威事件到达时在同一行
   UPSERT 补 event/sequence/审核/编辑字段，**不再 INSERT projection + DELETE pending**。
   `messaging_pending_messages` 与 `messaging_message_projections` 在迁移后被删除，
   所有 UNION、`pending_rank` 与端侧归并代码移除（MPU-T1/T2/T3/T4）。
2. 传输语义不回退：`messaging_command_outbox` / `messaging_command_attempts` /
   `messaging_send_intents` / `messaging_message_delivery_devices` 保持独立台账；
   MP-D33 发送幂等（设备+intent 唯一）与 MP-D34 x/N 判决口径不变（MPU-T1/T2）。
3. 旧库受控升级：baseline `20261029` 在单事务内重建为 `20261217`，完成权威行回填、
   本地在途行合并、索引/FTS 重建、行数与摘要对账；失败 ROLLBACK 且不提交；全新安装
   直接建终态 schema；迁移前生成一次性本地快照（MPU-T1）。
4. 备份/恢复跨版本可用：加密备份导出改读单表（格式 v2），恢复同时接受 v1 旧备份并映射
   进新表，v1 夹具往返测试通过（MPU-T5）。
5. 双端读取同源：core 提供统一行契约、状态归一 `normalize_delivery_state()`、时间线/
   判决/搜索查询构造与 keyset 分页；Desktop 与 Mobile 只保留连接、富化、DTO、UI 外壳
   （MPU-T2/T3/T4）。
6. 两端顺序语义统一为「按 `COALESCE(committed_at,created_at)` 时间交错 + 确定性
   tiebreak」，消除 Mobile pending 分组在后与 Desktop 交错的分叉；该可观察变更有双向
   断言（MPU-T8）。
7. Mobile 判决字段四层贯通：Rust 行 → Tauri DTO → TS 类型/映射 →（T7）UI；T6 只交付
   数据贯通，UI 文案走原型确认门禁，未确认则 T7 保持 UNPROVEN，不阻塞数据层（MPU-T6/T7）。
8. 撤回/编辑/审核/隐藏、话题线程、窄搜索、保留期/清理治理、FTS 在单表上行为不回归；
   存储治理与 direct_checkpoint 全部改指新表（MPU-T3/T4/T5）。
9. 每个切片结束于当前源码可构建、聚焦检查通过；关键迁移/合并/顺序不变量有真实
   SQLite（文件或内存）测试；禁止 mock 业务 API、伪造证据、debug 打印、硬编码密钥或
   家目录绝对路径（MPU-T1–T9）。
10. 双端 exact-source 原生 Journey 覆盖「发送在途→提交→判决/重试→撤回/编辑→搜索/
    线程」主链路并绑定当前 commit/工作区摘要；未运行的正式 Gate 保持 UNPROVEN（MPU-T8）。

人类可读执行前后差异见 [outcome-comparison.md](./outcome-comparison.md)，计划区进入
Plan Version digest，实际结果区初始全部 UNPROVEN，仅按 current-source evidence 回填。

## Plan Version

```json
{
  "kind": "peers-touch-plan-version",
  "planId": "MPU-20261217",
  "versionId": "single-message-timeline-20261217-v2",
  "createdAt": "2026-12-17T05:00:00.000Z",
  "workClass": "infrastructure",
  "architecture": {
    "sources": [
      "docs/architecture/domains/chat/messaging/projection-read-kernel.md",
      "docs/architecture/domains/chat/messaging/decisions.md",
      "docs/architecture/domains/chat/messaging/data-model.md",
      "docs/architecture/domains/chat/messaging/design.md",
      "docs/knowledge/README.md"
    ],
    "decisions": ["MP-D33", "MP-D34", "MPU-ADR3"]
  },
  "scope": {
    "sourceClaims": [
      { "pathPrefix": "packages/messaging-core", "mode": "exclusive-write" },
      { "pathPrefix": "apps/desktop/src-tauri", "mode": "exclusive-write" },
      { "pathPrefix": "apps/desktop/src", "mode": "exclusive-write" },
      { "pathPrefix": "apps/mobile/src-tauri", "mode": "exclusive-write" },
      { "pathPrefix": "apps/mobile/src", "mode": "exclusive-write" },
      { "pathPrefix": "packages/locales", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/acceptance", "mode": "exclusive-write" },
      { "pathPrefix": "docs/architecture", "mode": "exclusive-write" },
      { "pathPrefix": "docs/knowledge", "mode": "exclusive-write" },
      { "pathPrefix": "docs/client", "mode": "shared-read" },
      { "pathPrefix": "docs/global", "mode": "shared-read" },
      { "pathPrefix": "tooling/skills", "mode": "shared-read" },
      { "pathPrefix": "tooling/scripts/plan", "mode": "shared-read" }
    ],
    "nonGoals": [
      "合并 messaging_command_outbox / attempts / send_intents / delivery_devices 台账（它们是传输/判决事实，不是内容表）",
      "wire/proto、Station、加密/MLS/直连会话协议的任何变更",
      "严格 CQRS 的投影可整体重建改造（保留本地未确认行，不做权威日志重建）",
      "长期双写/双读并存或特性开关过渡（本计划一次切到终态）",
      "Mobile 判决 UI 的绕过原型门禁直接上线（T7 必须先确认原型对照）",
      "Desktop 视觉重设计或新增功能（仅存储/查询统一与既有判决态对齐）",
      "push、PR、合并、发布、远程部署、Profile 数据重置与历史改写（执行期另行授权）",
      "Station 端 PostgreSQL 存储迁移（本计划仅客户端 SQLite）"
    ]
  },
  "tasks": [
    { "id": "MPU-T1", "workstreamId": "MPU-CORE", "path": "tasks/MPU-T1.md", "dependsOn": [] },
    { "id": "MPU-T2", "workstreamId": "MPU-CORE", "path": "tasks/MPU-T2.md", "dependsOn": ["MPU-T1"] },
    { "id": "MPU-T3", "workstreamId": "MPU-DESKTOP", "path": "tasks/MPU-T3.md", "dependsOn": ["MPU-T2"] },
    { "id": "MPU-T4", "workstreamId": "MPU-MOBILE", "path": "tasks/MPU-T4.md", "dependsOn": ["MPU-T2"] },
    { "id": "MPU-T5", "workstreamId": "MPU-RECOVERY", "path": "tasks/MPU-T5.md", "dependsOn": ["MPU-T1"] },
    { "id": "MPU-T6", "workstreamId": "MPU-MOBILE", "path": "tasks/MPU-T6.md", "dependsOn": ["MPU-T4"] },
    { "id": "MPU-T7", "workstreamId": "MPU-MOBILE", "path": "tasks/MPU-T7.md", "dependsOn": ["MPU-T6"] },
    { "id": "MPU-T8", "workstreamId": "MPU-PROOF", "path": "tasks/MPU-T8.md", "dependsOn": ["MPU-T3", "MPU-T4", "MPU-T5", "MPU-T6"] },
    { "id": "MPU-T9", "workstreamId": "MPU-CLOSE", "path": "tasks/MPU-T9.md", "dependsOn": ["MPU-T8", "MPU-T6"] }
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

## 切片模型（9 个纵向闭包）

1. **T1 终态 schema 与版本化迁移内核。** core 新增 `messaging_messages` 规范 DDL/索引、
   baseline `20261217`、`20261029→20261217` 单事务重建/回填/对账/FTS 重建、
   `normalize_delivery_state()` 与完整状态字面量审计；合成旧库测试（全新/仅 pending/
   仅 projection/重叠/幂等/对账失败回滚）。
2. **T2 core 统一仓储与查询构造（吸收 ADR-2）。** 准入插入、提交提升 UPSERT、状态/
   重试/错误更新、单表时间线 keyset 分页、判决分页、窄搜索、线程查询的纯 SQL/函数；
   统一行结构与具名读取；真实 SQLite 生命周期测试。
3. **T3 Desktop 切换。** `apps/desktop/src-tauri` 全部生产 SQL（store.rs/engine.rs）
   改指单表并委托 core；提交路径由「插 projection+删 pending」改为「UPSERT 提升」；
   治理/清理/重置与测试夹具同步；Desktop messaging 测试全绿。
4. **T4 Mobile 切换。** adapter.rs/lifecycle.rs/agent_action.rs/attachment_stages.rs/
   search.rs 改指单表并委托 core；移除 pending_rank 分组；Mobile messaging 测试全绿。
5. **T5 备份/恢复与检查点兼容。** recovery/sqlite.rs 导出 v2/导入兼容 v1、
   direct_checkpoint.rs 改读单表；v1 备份夹具往返测试。
6. **T6 Mobile 判决数据四层贯通。** commands.rs Tauri DTO 暴露 `delivery_state/
   last_error_code/attempt` 等，mobile TS 类型与映射补齐；Rust+TS 检查通过（无 UI 改动）。
7. **T7 Mobile 判决 UI（原型门禁）。** 出原型对照图并取得 Owner 对「这一版」的确认后，
   接 i18n en/zh-CN 与组件；未确认则仅交付 T6，本切片保持 UNPROVEN。
8. **T8 统一排序与双端 exact-source Journey。** 排序对等/迁移生命周期 FUNCTIONAL_CHECK；
   Desktop/Mobile 真实客户端+Station 聚焦 Journey；证据绑定当前 commit/digest。
9. **T9 知识/治理/收口与独立评审。** knowledge invariant（迁移单向/快照/回滚）、
   README/导航、module governance、plan 结果区按证据回填、独立 findings-first 评审与
   修复闭环。

## 依赖 DAG 与原子切换

- T1 先于一切；**T5（recovery/direct_checkpoint 改指单表）紧接 T1、与 T2 并行**，
  目的是让 core 全量测试最早恢复绿色（T1 的门只跑 schema/迁移测试，core 全量在 T5 后转绿）；
  T2 提供统一仓储/查询；T3/T4 在 T2 后并行切换两端；T6 依赖 T4；T7 依赖 T6 且受原型确认
  外部门禁；T8 汇合 T3/T4/T5/T6；**T9 只依赖 T8+T6，不被 T7 门禁阻塞**（UI 未确认时
  T7 保持 UNPROVEN，治理/知识收口照常完成）。
- 这是**一次协调的大爆炸式存储切换**，在同一特性分支内分提交推进：T1 翻转
  `ensure_messaging_schema` 后，T3/T4 切换完成前，两端 App 级测试会短暂为红；这是
  预期的跨切片中间态，**不得在 T3/T4 完成前宣称交付或开 PR**。每个切片只对自己的
  crate/写集跑聚焦检查并保证该闭包可证伪；全量双端绿在 T8 前恢复。
- 不做双写/开关/长期并存。唯一的「回滚缓冲」是迁移前本地 `.bak` 快照与既有加密备份。
- 每个切片开始前从当前源码生成精确 changed-file allowlist；只改本任务块，不重排他人
  内容；共享大文件（store.rs/adapter.rs）按函数区段提交以降低冲突。
- 所有用户可见文案进 `packages/locales`；禁止 debug 打印、mock 业务 API、伪造证据；
  诊断不含密钥/明文消息体；提交前扫描密钥。
- 运行时 Journey 使用显式选择的评审非 stable Profile 与 `make`/profile 守卫；不规避
  资源冲突，不做批量 Profile 操作，不重置 stable。

## Acceptance Execution

本期为 DEVELOPMENT_ITERATION → CLOSURE 收口：T1–T7 以聚焦源码/结构检查与切片
FUNCTIONAL_CHECK 证明；T8 的双端 exact-source Journey 是 CLOSURE 功能证据；正式业务
Acceptance Suite、COMPLETION 与 FULL_RELEASE 不在本计划授权内。未运行的 Gate/Journey
保持 UNPROVEN，不自动回填。

```json
{
  "closures": {
    "mpu-t1-schema-migration": [],
    "mpu-t2-core-repository-query": [],
    "mpu-t3-desktop-cutover": [],
    "mpu-t4-mobile-cutover": [],
    "mpu-t5-recovery-backup": [],
    "mpu-t6-mobile-verdict-data": [],
    "mpu-t7-mobile-verdict-ui": [],
    "mpu-t8-unified-order-journey": [],
    "mpu-t9-governance-close": []
  },
  "completion": [],
  "full": []
}
```

## 审批与执行边界

Owner 已在 2026-12-17 明确指令「全部按终态安排、现在立马、整合在一个 plan、用 dev
skill 驱动并完善」，构成对本计划**执行**的授权：可在选定的非主 worktree
`peers-android`（linked worktree，分支 `acceptance/mobile-agent-pr2-20261209` 或其
续作特性分支）内本地提交并推进 T1–T9。push/PR/合并/发布、真实 Profile 部署与任何
数据重置仍需单独授权；T7 的 UI 上线仍需 Owner 对原型对照的明确确认。计划不授权
DWF-D20 破坏性/外部边界操作。
