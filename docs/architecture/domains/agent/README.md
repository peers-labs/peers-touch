# Agent 架构

> **Status**: active
> **Version**: v1.10
> **Created**: 2026-04-11 | **Updated**: 2026-12-17
> **Owner**: Peers-Touch Agent Team
> **Module**: `apps/station/app/subserver/agent/`, `apps/desktop/src-tauri/src/application/agent_turn/`, `apps/desktop/src-tauri/src/application/mcp/`

---

## 1. Document Scope

本目录是 Peers-Touch Agent 架构层正式入口，定义跨 Desktop embedded
WebView renderer、Desktop Rust、Station 的 Agent 能力边界、设计目标、执行计划和历史参考。

内建工具的唯一静态定义、功能模块及后台完成准入合同见
[统一工具合同](modern-chat-agent/unified-tool-contracts.md)。
原 native 客户端共用协议、dispatch 控制与受控设备能力边界见
[MCA-D31](modern-chat-agent/decisions.md#mca-d31-clients-compose-the-original-fenced-capability-owner)。

本目录不定义：

- Desktop 页面具体组件写法，见 `docs/client/desktop/`。
- Station DDD 代码规范，见 `docs/station/` 和 `docs/global/coding-guide/station/`。
- AI Agent 临时工作草稿，草稿可放 `.trae/documents/`，但不能作为唯一 source of truth。

---

## 2. 设计来源

本架构受 `external/hermes-agent` 启发，适配 peers-touch 的 Station + Tauri + Desktop 三层体系。核心理念：Agent 在运行中积累知识资产（Memory + Skill），通过信任评分和行为度量评估知识质量，通过精准归因和自动修正回收有害知识。

2026-06 起，Agent 产品体验重构以 `external/lobehub` 作为 UI / UX / Tool / Skill / MCP 能力蓝本，但实现必须遵守 Peers-Touch 的 Client ↔ Station 运行时边界与共享 Model 契约语义。

---

## 3. 文档

| 文档 | 定位 |
|---|---|
| [design.md](./design.md) | Agent 根模块的当前所有权、运行时拓扑与能力边界 |
| [desktop-peer-primary-entry.md](./desktop-peer-primary-entry.md) | **桌面小派一级入口 + 打开即会话 + 桌面能力准入闭环（accepted，2026-12-10）** — Rail 第一入口/冷启动默认 Peer、沉浸式会话；修复 mobile-only 能力全量硬门导致桌面 Peer 被 `client_capability_unavailable` 拒绝的 P0；S1–S4 切片，桌面 message/social 列二期 |
| [unified-agent-work-hierarchy.md](./unified-agent-work-hierarchy.md) | **统一 Agent 模型 + 工作树 IA（draft v1.10，2026-12-21）** — 小派与自定义 Agent 收敛为一个注册表、保留 `system-owned` 身份；含竞品调研与双轴终态 IA（UIA-D01..D06）。**§12 是阶段 A 原型 brief**：v1.2 新对话隐式通用空间/新任务必选目录并复用 `ExecutionSpaceSelect`；v1.3 输入模型 Signal→Matter→Approval、Agent 保留不 task 化；v1.4 任务/Agents 双 tab；v1.5 紧凑行/hover 卡/区分菜单；v1.6 恢复小派内「任务/Agents」两视角；**v1.7 删除原型外壳一级独立 Agent 导航项（能力收进小派 Agents 视角），生产 `AppSideNav` agent 入口因契约+e2e gate 锁定、随 desktop rail 改造一起删**；**v1.8 能力对账收口：Agents 树每个 agent 下同时列会话+任务并补齐打开对话主路径**；**v1.9 owner 裁决「对话=任务」：统一 `WorkItem` 行、默认无勾选（点击打开、动作收进「…」）、显式管理模式（复选框+底部批量操作条）**；**v1.10 根行内聚对齐（计数贴名字、固定操作列逐行对齐）+ 置顶闭环（普通 agent 真实 pin/unpin 重排，小派固定首位以禁用原因钮说明）+ 管理勾选改用物料 `Checkbox`，全控件闭环真机盘点**。owner 接受前不改生产路由/Proto |
| [web-search.md](./web-search.md) | **Agent 外网检索一级声明（WS-D01，2026-12-09）** — `web_search` Provider SPI 与外部实体 SearXNG（`EXT-SEARCH-SEARXNG`，免-key 自托管）登记；区别于社交 Search 域；[部署指南](../../../station/web-search.md) |
| [decisions.md](./decisions.md) | 当前 Agent 根模块采用的已接受决策索引 |
| [data-model.md](./data-model.md) | Agent、Conversation、Turn、Capability Binding 与 ToolCall 的权威模型 |
| [module-layout.md](./module-layout.md) | Model、Station、Desktop 与 Acceptance 的模块职责 |
| [integration.md](./integration.md) | 跨运行时集成、证据和迁移边界 |
| [next-agent/](./next-agent/README.md) | **下一版 Agent 候选（NA-20261115 / 0.7，proposed）** — OpenCode 15 项连续对比及配置到模拟使用闭环；Desktop 个人能力，Dashboard 仅 Provider/Model；17/2 功能地图；公共能力预留，生产执行等价未证明 |
| [task-workbench/](./task-workbench/) | **持续任务工作台 accepted product + architecture（2026-11-02）** — 一个任务一条连续工作线：TaskRun ↔ canonical Conversation ↔ Turn、durable 事件 replay/live、版本化 Artifact、受控文件/命令、TerminalSession、BrowserSession、Profile/Memory 与插件 readiness；实施由 [TW-20261102 执行计划](./execution-plans/20261102-task-workbench/plan.md)（D1–D7）承接 |
| [scheduled-session-wake/](./scheduled-session-wake/) | **定时会话唤醒** — 在对话中确认一次性或重复任务，到点在原会话执行；需用本机资源的任务保留原设备范围。 |
| [workspace-execution/](./workspace-execution/) | **工作区执行落点 accepted architecture（2026-11-04）** — shell/file 与 TerminalSession 的两个执行落点：本机 DESKTOP_DEVICE（现状）与 Station WORKSPACE_SANDBOX（新）。Station 不持容器特权，sibling 沙盒由独立 provisioner 按 ExecutorBackend SPI 分配，非 root/只读 rootfs/网络隔离/egress allowlist；越界由 OS 自然报错、禁止沙盒→本机回退；持久单元=workspace 卷。实施由 [WE-20261104 执行计划](./execution-plans/20261104-workspace-execution/plan.md)（WE-S1–S8，Linux 优先，Win/mac 目标 runner 后置）承接 |
| [modern-chat-agent/](./modern-chat-agent/) | **Modern Chat Agent accepted product + architecture** — LobeHub benchmark disposition、产品旅程/状态/验收，以及 Station 单一真源下跨 Desktop/未来 Mobile 的单 Agent 内核；当前最小交付由 Minimum Usable Agent Chat Plan 管理 |
| [Mobile Agent 能力提案](../../platform/client/mobile/agent-capability-design.md) | **proposed（2026-12-05）** — 手机消费原 Agent/Provider/任务/审批/成果 Owner；完整生命周期与首个可用闭环，尚未进入生产准入 |
| [agent-usability-depth/design.md](./agent-usability-depth/design.md) | **execution-active（2026-10-27）** — 参考客户端可用性水平的整体实现设计：V01–V06 任务执行深度（预算/写执行/Skill 资源/队列/恢复/产物）与 V07–V14 能力供给面真实化（Knowledge/Memory/MCP/Provider/Cron/Lark/Bot/身份）；实施 Plan 与逐条证据见 [execution-plans/20261025-agent-usability-depth](./execution-plans/20261025-agent-usability-depth/plan.md)（TD-J01…J05 原生 Journey 仍 UNPROVEN） |
| [agent-canvas-orchestration.md](./agent-canvas-orchestration.md) | **当前 Agent 编排正式设计** — 以 Agent Canvas 为入口、GoalKeeper 为目标锚点、EngineMatcher/RunPlan/AutonomyController 为运行内核的多 Agent 编排架构 |
| [provider-station-ownership/](./provider-station-ownership/) | **Model Provider 与 CLI Agent 已确认设计** — 沿用统一管理与选择入口；一次模型调用与原生执行分开；Hooks 使用同一生命周期合同；资源/成果接入既有 Owner，完整执行能力尚待实施 |
| [provider-plugin-lifecycle/](./provider-plugin-lifecycle/) | **Provider 插件受管生命周期 active 架构 v1.0（2026-12-08，两轮独立评审通过）** — 以持久化安装台账 + 不可变包存储 + Dashboard 管理员热注册取代 `PT_PROVIDER_PLUGINS` env 启动加载；定义 `provider-plugin.json` 包格式、7 个管理端点、生命周期状态机、崩溃监督与单插件故障隔离、单副本准入、旧实现/旧文档删除清单；首个参考包为 rebase 到当前 SDK 的 LLMBox；冻结执行计划 [PPL-20261208](./execution-plans/20261208-provider-plugin-lifecycle/plan.md)（待启动 EXECUTE） |
| [agent-lobehub-blueprint.md](./agent-lobehub-blueprint.md) | **当前 Agent 重构正式设计** — 以 LobeHub 为蓝本的 UI/UX、Tool、MCP、Skill、后端能力映射与目标架构 |
| [lobehub-parity-mindmap.source.md](./lobehub-parity-mindmap.source.md) | **历史 LobeHub 能力对标账本源** — 保留 BOM/Spec/Plan/Gate/Evidence/Traceability 输入；当前产品合同以 `modern-chat-agent/` 为准 |
| [modern-chat-agent/prototype/](./modern-chat-agent/prototype/) | **Modern Chat Agent 产品原型** — Peers-owned 产品状态、交互、MCA traceability 与 Owner confirmation gate |
| [prototype/](./prototype/) | **历史 LobeHub benchmark 原型审查包** — 保留来源对标、Owner checklist 和历史迁移门证据，不再作为当前产品身份 |
| [agent-self-growth-architecture.md](./agent-self-growth-architecture.md) | **peers-touch 架构设计** — 自成长生命周期、领域对象、服务拓扑、Turn 执行闭环、成长评估机制 |
| [agent-memory-architecture.md](./agent-memory-architecture.md) | **Agent Memory 架构** — Memory 分层、存储、检索、反馈与可视化 |
| [hermes-agent-self-improving-analysis.md](./hermes-agent-self-improving-analysis.md) | **Hermes 参考分析** — hermes-agent 的七层架构、工程实现细节，作为设计参考 |
| [a2a/](./a2a/) | **A2A 协议集成** — Agent-to-Agent 协议、集成、数据模型、执行阶段 |
| [orchestration-kernel/](./orchestration-kernel/) | **多 Agent 编排内核** — Policy 驱动的协作内核、Decision/Evidence/Participant/Reduction/Convergence、Workflow/Provider/Policy/Federation 边界 |
| [modules/](./modules/README.md) | **Agent 子模块设计索引** — 参考分析、Peers 专题设计与 Acceptance 边界；不独立重定义根模块 owner |
| [provider-runtime-strategy.md](./provider-runtime-strategy.md) | Provider runtime 选择与执行位置策略 |

[CLI 账号连接方案草案](./provider-cli-authentication/README.md)定义直接登录入口、
供应商授权等待和同一 Owner 的登录生命周期。状态为 draft，未实施或生效。

---

## 4. 执行计划

当前执行入口为
[持续任务工作台 D1–D7（TW-20261102，2026-11-02 冻结，D1 待实施；TW-O01…O12 全部 UNPROVEN）](./execution-plans/20261102-task-workbench/plan.md)：
以两条端到端旅程（研究/文档、代码/服务/Browser 验证）为北极星，按日交付纵向闭包——
任务/Turn/事件主链、输入队列与介入、Artifact 版本闭环、真实文件/命令/Diff、
持久 TerminalSession、真实 BrowserSession、Profile/Memory/插件 readiness 收口；
架构源为 [task-workbench/](./task-workbench/)，在 Agent 可用性深度已交付底座上演进。

后续能力计划（prepared，未启动实施）：
[工作区执行落点 WE-S1–S8（WE-20261104，2026-11-04 冻结）](./execution-plans/20261104-workspace-execution/plan.md)
——shell/file 与 TerminalSession 增加 Station WORKSPACE_SANDBOX 落点：独立 provisioner + sibling 容器、ExecutorBackend SPI 跨 OS、
非 root/网络隔离/越界 OS 自然报错/禁止回落到本机、持久单元=workspace 卷；Linux 优先，Windows/macOS 目标 runner（REMOTE_CONNECTOR）列末期；
架构源为 [workspace-execution/](./workspace-execution/)。

上一执行入口为
[Agent 可用性深度 V01–V14（V01–V14 源码门禁通过；TD-Journey UNPROVEN）](./execution-plans/20261025-agent-usability-depth/plan.md)：
以 TD-C01…TD-C06 任务结果为北极星，连续执行预算、CLIENT 写/命令工具、
Skill 资源包、运行中队列、过程恢复、真实文件产物，以及 Knowledge/Memory/
MCP/Provider/Cron/Lark/Bot/身份八条能力供给垂直；Task Depth 修订案与
[agent-usability-depth/design.md](./agent-usability-depth/design.md)
是其产品与架构输入。

上一执行入口为
[Linux Desktop 与 Agent 深度闭环 V2](./execution-plans/20261020-agent-depth-linux-desktop-v2/plan.md)：
在不增加参考工程 CUT 能力的前提下，完成 Linux 用户态 Native 安装、
类型化 AgentDefinition、Station-backed Commands & Skills 和 Turn Attribution。

[V1 Plan](./execution-plans/20261020-agent-depth-linux-desktop/plan.md)
已由 findings-first review 取代；V2 拆分 AgentDefinition/Prompt closure、补充产品
和原型确认门，并冻结 XDG 安装与 North Star 指标。

[Agent Chat Production Acceptance](./execution-plans/20261018-agent-chat-acceptance/plan.md)
已取消并于 2026-10-22 归档；已通过的 Agent Core Lifecycle 证据保留，
未执行的 Profile/Models/Topics/Conversation/Layout/Workspace Gate 仍为
`UNPROVEN`，不迁移为新 Plan 的完成证据。

本周之前的 [Lark 能力闭环计划](./execution-plans/20261015-lark-capability-closure/plan.md)
也已于 2026-10-22 取消并归档；现有实现和业务 Gate 保留，未证明能力仍为 `UNPROVEN`。

执行计划独立于架构文档，按依赖顺序排列。状态标记：`done` = 代码已实现并跑通，`code` = 代码已编写但未端到端验证，`pending` = 未开始。

| 优先级 | 状态 | 文档 | 定位 |
|---|---|---|---|
| Current | approved | [Linux Desktop 与 Agent 深度闭环 V2](./execution-plans/20261020-agent-depth-linux-desktop-v2/plan.md) | Linux `desktop-install`、类型化 Agent truth、Commands、Attribution 与 Native North Star 闭环 |
| Superseded | superseded by V2 | [Linux Desktop 与 Agent 深度闭环 V1](./execution-plans/20261020-agent-depth-linux-desktop/plan.md) | 保留首次冻结版本与 review 输入，不再作为执行入口 |
| Closed | cancelled / partial evidence retained | [Agent Chat Production Acceptance](./execution-plans/20261018-agent-chat-acceptance/plan.md) | 2026-10-22 归档；仅保留已通过的 Agent Core Lifecycle 证据，其余 Gate 不作完成声明 |
| Closed | cancelled / unproven scope retained | [Lark 能力闭环计划](./execution-plans/20261015-lark-capability-closure/plan.md) | 2026-10-22 按用户指令取消；不作为执行或 PR 完成度输入 |
| Prepared | prepared | [MCP Dual Runtime](./execution-plans/20261003-mcp-dual-runtime/plan.md) | Station-owned MCP 配置，Station-local 与 Desktop-local 双执行位置 hard cut；不覆盖当前 ADL Plan |
| Completed | completed | [Minimum Usable Agent Chat](./execution-plans/20261001-minimum-usable-agent-chat/plan.md) | Direct Model Agent Chat、Skill/MCP 注入、最终回复与重启恢复基线 |
| Historical | completed / remaining scope descoped | [Modern Chat Agent V2 Alignment Plan Package](./execution-plans/20260917-modern-chat-agent-v2-alignment/plan.md) | 2026-10-01 由 Product Owner 强制停止；未完成的外部 runtime、419-cell remediation 和 aggregate proof 全部退出首版路径 |
| Historical | superseded | [Modern Chat Agent V2 overview](./execution-plans/20260817-modern-chat-agent-v2.md) · [Legacy formal execution DAG](./execution-plans/20260817-modern-chat-agent-v2-execution.md) | 保留产品、架构、历史依赖和证据输入；不再承担 current Task 或 active execution 状态 |
| Amendment | owner approved | [Agent Delivery Recovery](./execution-plans/20260908-agent-delivery-recovery.md) | 2026-09-16 已批准 Home-first sequencing 与 C11 atomic activation；完整 G-F 不再阻塞 W2，未完成 `BASE-*` 作为 parked lane 保留 |
| V1 | accepted baseline | [First Useful Answer](./execution-plans/20260815-v1-first-useful-answer.md) | 已提供 Direct Model → Agent Profile → New Topic → 真实流式回复 → Desktop 重启读回基线；当前不再替代 V2 Home 产品推进 |
| P0-P4 | capability inventory | [agent-lobehub-rebuild](./execution-plans/20260616-agent-lobehub-rebuild.md) | LobeHub Agent 广度能力库存；不得再以模块/文件存在替代产品旅程完成，V1 完成前不启动新的横向能力批次 |
| P0 | code | [system-prompt-assembly](./execution-plans/20260411-system-prompt-assembly.md) | System Prompt 层级组装 + Context References + Prompt Caching |
| P0 | code | [skill-filesystem-and-routing](./execution-plans/20260411-skill-filesystem-and-routing.md) | Skill 文件系统、渐进式披露、Skills Guard 安全扫描 |
| P0 | code | [memory-bounded-store](./execution-plans/20260411-memory-bounded-store.md) | Memory 有界存储、冻结快照、Knowledge Salvage |
| P0 | code | [error-recovery](./execution-plans/20260411-error-recovery.md) | 错误分类与恢复 — 14 种 FailoverReason、分类管线、重试策略 |
| P0 | code | [context-compression-engineering](./execution-plans/20260411-context-compression-engineering.md) | Context Compression — 结构化摘要、迭代更新、Token Budget 尾部保护 |
| P1 | code | [background-review](./execution-plans/20260411-background-review.md) | Background Review — nudge 触发、错误处理、Credential Pool 继承 |
| P1 | code | [migration-ai-chat-to-agent](./execution-plans/20260411-migration-ai-chat-to-agent.md) | 存量 ai_chat 迁移至 agent subserver |
| P2 | pending | [dogfood-self-verification](./execution-plans/20260412-dogfood-self-verification.md) | Dogfood 自验证 — Scenario/Executor/Judge 框架、Tier 1-4 场景 |

> **状态说明**：P0/P1 计划的代码（约 8,000 行 Go）已编写在 `apps/station/app/subserver/agent/` 下，但所有验收标准均未通过端到端验证。当前首要任务是跑通第一个完整 Turn，而非继续编写新代码。

---

## 5. 核心结论

- Agent 编排 = **Agent Canvas 入口 + GoalKeeper 目标守卫 + EngineMatcher 工作引擎匹配 + RunPlan 可执行计划 + AutonomyController 自治推进 + Scheduler 调度 + Reducer 结果收口**。
- 编排入口必须保留现有 Agent 页能力：用户把已有 Agent 拖入 Canvas，输入协作目标，系统自动匹配工作引擎并运行。
- 编排内核必须避免“每一步都问继续”：阶段通过退出条件后自动推进，只有需求冲突、高风险副作用、缺失关键上下文、预算/重试超限才升级给用户。
- GoalKeeper 是编排内核一等模块：负责 GoalContract、non-goals、acceptance coverage、drift detection 和 final coverage check。
- Agent 自成长 = **知识获取 + 知识存储 + 知识应用 + 知识评估 + 知识修正** 的闭环。
- 成长可度量：Growth Score 基于 turn outcome 的行为度量（成功率、反馈比例、skill 效果、memory 信任健康度），不是 CRUD 计数器。
- 成长可归因：TurnTrace 记录每次 turn 实际使用的 memory snapshot 和 skills，反馈精准归因到具体知识资产。
- Station 承担全部后端能力，Tauri 承担通信桥接，Desktop 承担用户交互和成长可视化。
- Agent LobeHub 重构的正式设计文档必须放在 `docs/architecture/domains/agent/`，`.trae/documents/` 只能作为工作草稿。

---

## 6. 命名约定

- 架构文档放在 `docs/architecture/domains/agent/` 根目录
- 执行计划放在 `docs/architecture/domains/agent/execution-plans/`，按日期命名
- 文件名格式：`日期-英文短名.md`
