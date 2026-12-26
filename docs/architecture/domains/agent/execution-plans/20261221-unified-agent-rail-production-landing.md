# 统一工作轨生产落地执行计划（Unified Agent Rail → Desktop/Station/Proto）

- **日期**：2026-12-21
- **状态**：`COMPLETED — 废弃遗留 standalone applet 清理已闭环（2026-12-21）；统一工作轨执行模型保留为本计划记录`。本计划是执行模型，不是已接受架构；开工前置条件见 §0（IA v1.10 尚为 draft，需 owner 接受或先裁决 D1–D4）。
- **2026-12-22 更新**：经 4 分区 subagent 全量功能覆盖审计，新增 [20261222-agent-prototype-coverage-and-landing.md](20261222-agent-prototype-coverage-and-landing.md)——含完整功能点覆盖矩阵（A/B/C/D）、对 D1/D2 的回源修正（纯本地 pin 会被 Station 投影覆盖；跨 agent 会话聚合为硬缺口）、Agent 建议默认与天亮决策清单；夜间已把排序/最新预览纯函数提升为 `@peers-touch/ui-composite` 单一真源。推进顺序以该文 §4 为准。
- **评审记录**：v1 由作者自查源文件后产出，但**未走独立计划评审**。owner 质疑后补做：独立审查代理出 `CHANGES_REQUIRED`，作者对全部 BLOCKING 逐条回源复核（非采信），4 条全部属实，v2 修正；v3 依据 owner 对废弃遗留 standalone applet 的裁决，把该遗留产品从「迁移保留」改为「废弃残留清理」（见 §4、VC4、§10）。
- **权威来源**：[unified-agent-work-hierarchy.md](../unified-agent-work-hierarchy.md) v1.10 §12.18–12.19（原型 brief 与真机证据）、[desktop-peer-primary-entry.md](../desktop-peer-primary-entry.md)（accepted，需按本计划定向修订）、[app-layer-must-not-restyle-primitives.invariant](../../../../knowledge/invariants/app-layer-must-not-restyle-primitives.md)、[client-settings-personalization-actor-scoped.invariant](../../../../knowledge/invariants/client-settings-personalization-actor-scoped.md)。
- **对应原型提交**：`4c20f6ec5`（feat：统一工作项/置顶闭环/注册表持久化/缩放原语统一）、`59bfda4e5`（test：resize）。均在本地分支 `docs/remove-magi-product-wording`，**未 push**。

---

## 0. 开工前置（必须先解决，否则 `PLAN_BLOCKED_BY_PRODUCT/DESIGN`）

1. **IA 接受**：owner 接受 v1.10 的「统一工作项 + 默认无勾选 + 显式管理模式 + 计数贴名/操作成列 + 小派固定首位」。本计划不重新设计这些行为。
2. **D1 置顶/排序的真值归属**（架构裁决，见 §4）：建议走 **actor 作用域个性化设置**，不在共享 `Agent` 聚合上加 `pinned`。
3. **D2 跨 Agent 会话聚合取数方式**（设计裁决）：新增服务端聚合 vs 客户端按 `ListAgents` fan-out。建议服务端聚合/复用 home 聚合。
4. **D3 外层 `primary-nav.agent` 锚点的干净切除时机**：owner 已原则同意「随生产小派 rail 落地一起删」；本计划把切除放在最后一个原子切片，并先迁移契约测试与 e2e gate。
5. **D4 物料落点**：统一行提升到 `packages/ui/composite/src/agent/`（与 `AgentTopicRail` 同层）还是 `packages/ui/web`。建议 composite。

> 在 D1/D2 未定前，不写 Proto/Station 生产代码；Slice 0 的只读核查可以先做。

## 1. 目标 / 非目标

**目标（端到端可交付）**

- Desktop 小派（Peer）rail 以生产真值呈现「跨全部自有 Agent 的统一工作项」（todo 型 `AgentTask` + 会话/话题），排序/分组与原型 `work-item-model` 一致。
- 置顶/取消置顶、建档、删除、改名、最近使用走生产持久化并跨设备/重登保持（actor 作用域）。
- 管理模式的批量完成/删除接真实 task/conversation 动作。
- 删除外壳一级 `primary-nav.agent` 锚点，迁移 `navigationOwnership` 契约与 `desktop-primary-navigation-e2e` gate，台账注册新 surface 并取得当前源证据。

**非目标（本计划不做）**

- 不做协作引擎 `CollaborationTask`/任务树/子任务递归（见 roadmap 的双轴终态，属后续切片）。
- 不改手机端（mobile 有独立 runtime/settings scope；仅保持 proto 兼容）。
- 不重写生产 `AgentSidebar`/`AgentTopicRail` 的既有话题能力，优先复用 composite `AgentTopicRail` 与现有 store。
- 不做插件注入点（`ep.workbench.tool/ep.task.action/...`）的落地，仅保留扩展位。
- 不把原型 localStorage `agent-registry.1` 带进生产；它只是演示态。

## 2. 当前现实盘点（仓库证据，2026-12-21 核查）

### 2.1 已经就绪、可显著降低工作量的事实（修正早期估算）

| 能力 | 证据 | 结论 |
|---|---|---|
| 跨 Agent 的 **todo 任务**列表契约 | [task.proto:49-55](../../../../model/domain/agent/task.proto#L49-L55) `ListAgentTasksRequest.agent_id // optional filter; empty = all owned tasks` | 契约已含「全部自有」 |
| 服务端空 agent 过滤 | [agent_task_service.go:214-221](../../../../apps/station/app/subserver/agent/service/agent_task_service.go#L214-L221) `ListTasks(ctx, ownerActorID, agentID)`：基础 `owner_actor_id=?`，仅当 agentID 非空才加 `agent_id=?` | **跨 agent 聚合已实现且按 owner 授权**，无需新建聚合查询 |
| HTTP handler | [agent_task_handler.go:80-85](../../../../apps/station/app/subserver/agent/handler/agent_task_handler.go#L80-L85) `HandleListTasks` 取 `subjectActorID(ctx)` + body `agent_id` | 鉴权主体来自上下文，不可调用方伪造 |
| Desktop 任务 store 已是 Station 真值 | [store/tasks.ts:1-12](../../../../apps/desktop/src/store/tasks.ts#L1-L12) 注释明确「Station-backed … Replaces the prior localStorage store」 | 直接复用 |
| Desktop 列表 API 可选 agentId | [desktop_api.ts:7809-7813](../../../../apps/desktop/src/services/desktop_api.ts#L7809-L7813) `listAgentTasksRemote(agentId?)`；类型 `StationAgentTaskRow` L4788 | 传空即可拿全部 |
| Peer 身份链 | [agent.proto:667-690](../../../../model/domain/agent/agent.proto#L667-L690) `Agent.builtin_key=17`；`EnsurePersonalAssistant` L693-698；[AppSideNav.tsx:87-95](../../../../apps/desktop/src/components/AppSideNav.tsx#L87-L95) 已按 `builtinKey==='peer'` 找小派 | 小派固定第一有生产身份依据 |

> 交接摘要里「Station 需新增按全部 agent 聚合查询（`chat_task_service.go:204` 仅单 owner）」经核查**适用于另一条 `TaskRun`/会话运行时链路**（[chat_task_service.go:200-220](../../../../apps/station/app/subserver/agent/service/chat_task_service.go#L200-L220) 按 conversation 解析 task 身份），**不适用于 todo 型 `AgentTask`**。统一工作项的任务半边不需要新建 Station 查询。

### 2.2 真实缺口（v2 经评审回源修正）

1. **已存在一个跨 Agent 的 Home 聚合投影，但它是「受限最近动态」，不是完整工作轨**：[home.proto:109-122](../../../../model/domain/agent/home.proto#L109-L122) `HomeWorkProjection` 已有 `pinned_agents/recent_work/active_tasks`；[home_projection_service.go:157-212](../../../../apps/station/app/subserver/agent/service/home_projection_service.go#L157-L212) 遍历全部 owner agent 取会话并调 `ListTasks(ctx,ptid,"")` 全量任务后合并。**但不能直接当统一工作轨数据源**：`recent_work` 总量上限 `homeRecentWorkLimit=20`（L18）、每 agent 会话上限 20；`HomeRecentWork` 只有 `work_id/kind/agent_id/title/updated_at`，**无 status/progress/workspace/messageCount**；`ListAgents` 仅 page1/100 无分页。Desktop 已消费（`store/home.ts`、`pages/HomePage.tsx:71-93`、`homeRuntime`、[homeJourney.ts](../../../../apps/desktop/src/acceptance/agent/homeJourney.ts)）。→ D2 必须在「扩展 home（分页+富字段+全量分组）」与「新增专用 rail 投影」之间有据选择，不能再当未知缺口重复造。
2. **置顶/排序已有两套半成品机制，缺的是「写入 + UI 接线 + 统一排序」**：
   - L1 Station 侧：home 已读 `Agent.ConfigJSON.pinned`（[home_projection_service.go:341-349](../../../../apps/station/app/subserver/agent/service/home_projection_service.go#L341-L349) `homeAgentConfig{pinned}`，`Agent.config_json` 见 [agent.proto:677](../../../../model/domain/agent/agent.proto#L677)）并产出 `pinned_agents`，但**未找到 agent 级 pin 的生产写入方/RPC**（`agent_command.proto` 的 `PinConversationRequest` 是会话置顶，不是 agent）。
   - Desktop/Rust 侧：[agents/mod.rs:540-630](../../../../apps/desktop/src-tauri/src/application/agents/mod.rs#L540-L630) 的本地 `AgentRecord.data` 已有 `pinned/favorite/sortOrder` 与 `sort_agent_records`（pinned→favorite→sortOrder→name），并有测试 `pinned_favorite_and_order_survive_restart_with_partial_updates`（L1480）证明**本机重启保持**；但这是桌面本地记录，不跨设备。
   - **L2 personalization 不适合做跨设备 pin**：[personalization.ts:7-8](../../../../apps/desktop/src/runtimes/personalization.ts#L7-L8) 明确「These values do not sync across devices; Station-owned business configuration (L1) is a different owner」，且 [writePersonalization:47-51](../../../../apps/desktop/src/runtimes/personalization.ts#L47-L51) 只接受 `string|boolean`（有序 id 列表需 JSON 串+schema 扩展）；invariant 要求登出原子硬删。v1 计划「L2 推荐 + 跨设备/重登保持」自相矛盾，v2 撤销该推荐。
3. **UI 物料仍在原型层**：`AgentTaskRail/WorkItemRow` 在 `packages/prototypes/...`，未提升到 `packages/ui(/composite)`；ledger 注册要求 `presentationRoots` 位于 `packages/ui/` 且有 `apps/` 适配器（见 [ui-surface-authority.mjs:56-89](../../../../tooling/scripts/review/ui-surface-authority.mjs#L56-L89)，适配器还须直接消费共享符号、`protectedClasses` 非空、exportFile 导出）。
4. **外壳锚点与契约/gate 锁定，且 gate 与单测今天就不一致（评审 BLOCKING）**：
   - [AppSideNav.tsx:98-117](../../../../apps/desktop/src/components/AppSideNav.tsx#L98-L117) 仍渲染 `primary-nav.agent` → `navigateTo('agent')`；peer 锚点无条件渲染（L171-178）。
   - [navigationOwnership.test.ts:53-66](../../../../apps/desktop/src/modules/navigationOwnership.test.ts#L53-L66) 锁定 **6 项含 peer**：`['search','peer','chat','agent','moments','settings']` + `pageId="agent"` + `iconId="bot"`。
   - [primary_navigation_e2e.py:358-363](../../../../tooling/acceptance/gates/desktop/primary_navigation_e2e.py#L358-L363) 却断言 **5 项无 peer**：`["search","chat","agent","moments","settings"]`。git 证实 peer 提交未同步改 gate；该 gate 对当前 native 源大概率本就失败/长期 UNPROVEN。**VC4 不能假设「绿基线」，必须先跑基线确认。**
   - 硬编码 `[data-pt-primary-nav="agent"]` 的消费者远不止两个文件：**12 个 Playwright spec**（`apps/desktop/e2e/tests/tw-d1..d7、tw-o12-ops、tw-o12-research、agent-usability-journeys、agent-login-smoke、tw-seed-smoke`）+ 3 个 acceptance 脚本（`primary_navigation_e2e.py`、`agent/chat_conversation_scenarios.py` L420、`agent/native_agent_runner_test.py` L1299）。删除锚点必须逐文件迁移，不能只靠搜索闭包。
5. **台账未注册新 surface**：当前 34 个 surface 中只有 `desktop-agent-topic-rail`（composite `AgentTopicRail`），新统一 rail 无独立 surface。
6. **可直接复用的生产任务页**：[TasksPage.tsx:252+](../../../../apps/desktop/src/pages/TasksPage.tsx#L252) 已用 `useTaskStore` 全量任务与 create/状态/删除动作；`useTaskStore.loadTasks()` 无参即拉全部（`store/tasks.ts:116` 调 `listAgentTasksRemote()`）。VC3 应复用而非新接一套。

## 3. 五维结果对比（outcome comparison，摘要）

| ID | 维度 | 基线（当前生产） | 目标 | 主要 Task/Gate |
|---|---|---|---|---|
| OC-UX-1 | 体验 | 外层独立 Agent 入口；任务/话题分散在单 agent 视图 | 小派 rail 内一个统一工作项列表，点击即开；默认干净、管理模式才有勾选 | VC1/VC3；新 Journey |
| OC-UX-2 | 体验 | 无个人置顶（仅种子/分组） | 普通 agent 可置顶/取消并即时重排，小派固定第一且原因可见 | VC2；pin Journey |
| OC-CAP-1 | 能力 | 任务可跨 agent 取（API 已支持），UI 未聚合；会话仅按 agent 取 | 任务+会话统一跨 agent 聚合，状态/目录/进度可见 | VC1；Station/API 核查 |
| OC-ARCH-1 | 架构 | 个人排序无统一归属（Rust 本地 pinned 与 Station config_json.pinned 两套半成品）；新 UI 在原型层 | 排序先落 Rust 本地记录（D1-a）或 L1 config（D1-b）；统一行提升为 composite 唯一物料；旧外层 agent 锚点删除 | VC2/VC4/VC5；架构评审 |
| OC-TECH-1 | 技术 | 原型 localStorage 演示态 | 生产走 Station/IPC + Rust 本地记录或 L1 配置（按 D1）；proto 兼容增量；无 mock 进生产 | VC1/VC2；proto build、tsc、Rust check |
| OC-QO-1 | 质量 | 契约测试与 e2e gate 锁定旧 agent 锚点 | 契约/gate 迁移到 Peer rail 新旅程并通过；旧 gate 路径在新证据成立后删除 | VC4；`desktop-primary-navigation-e2e`、navigationOwnership |

无直接终端效果的维度（如内部存储结构）在计划中不单列用户承诺。

## 4. 关键架构裁决建议（v2 修正，需 owner/Client Platform 确认）

- **D1 置顶/排序真值归属（先定「本机」还是「跨设备」）**。v1 推荐 L2 personalization 已被回源否定：L2 **明确不同步设备、登出硬删、值仅 string|boolean**，无法满足跨设备/重登保持。真实可选：
  - **D1-a（推荐先做，Desktop 垂直切片）**：复用 Rust `AgentRecord` 已有的 `pinned/favorite/sortOrder` + `sort_agent_records` 与重启持久化（[agents/mod.rs:598-627](../../../../apps/desktop/src-tauri/src/application/agents/mod.rs#L598-L627)），补齐/接通 pin·reorder 写命令与 UI，排序与原型 `rankAgents` 对齐（systemOwned 恒第一）。优点：本机闭环已存在、改动小；代价：不跨设备、与 Station `config_json.pinned` 是两套。
  - **D1-b（跨设备 L1，后续）**：新增/接通 agent pin 写入，落到 `Agent.ConfigJSON.pinned`（home 投影已读并下发 `pinned_agents`），必要时加 `sort_order`/`last_used_at`；需走 UpdateAgent/专用命令与权限、版本（version）冲突处理。这是 Station-owned 配置，符合 L1 边界。
  - **D1-c（不推荐单独用）**：L2 personalization 存 JSON 串，仅本机、登出清除。
  - 建议：本切片按 **D1-a** 交付桌面闭环，把 **D1-b** 列为跨设备演进项；不得在未裁决前声称「多端一致」。
- **D2 统一工作项取数（基于已存在的 home 投影做选择，而非新建未知聚合）**：
  - 选项 A：扩展 `HomeWorkProjection`/其服务，去掉 20 条上限或加分页，给 `HomeRecentWork` 补 `status/progress/workspace/messageCount`，并支持按 agent 分组所需的全量集合。改动集中在一个已有聚合，但会让 home feed 承担「全量 rail」语义，需评估首页性能/负载。
  - 选项 B（推荐）：新增专用 `ListUnifiedWorkItems` rail 投影，服务端复用 `ListTasks(ptid,"")` 全量 + 按 agent 批量/分页取活跃会话，输出统一富字段行；home 投影保持轻量最近动态不变。两者共享排序/合并纯函数，避免逻辑分叉。
  - 无论 A/B，任务半边已端到端就绪（见 §2.1），VC0 需用真实数据量探针决定分页与 N+1。
- **D4（建议）**：把 `WorkItemRow`/`AgentRootRow` 的**纯展示与排序函数**提升到 `packages/ui/composite/src/agent/UnifiedWorkRail/`（含 CSS），数据/动作通过 props 注入；原型 `AgentTaskRail` 改为薄适配器。这样 ledger `presentationRoots` 与生产共用一份物料，满足「原型与桌面同物料」。注意 ledger 适配器必须直接 import 该共享符号。
- **D5（已闭环，2026-12-21）**：owner 裁决废弃的遗留独立 standalone applet 及其在 Agent 工作台内的旧顶层模块占位已全量删除，不再是迁移目标，也无待拍板范围；完成记录见 §10。

## 5. 垂直闭环（vertical closures）与依赖 DAG

> 每个 VC 都是端到端可用切片，内含契约/物料/桌面/验证，不按前后端横切。

### VC0 — 基线与探针（只读 + 跑现有 gate，1–1.5 人日）
- **先跑基线**：在当前 native/测试环境运行 `primary_navigation_e2e` 与 `navigationOwnership`，确认「gate 5 项无 peer vs 单测 6 项含 peer」的漂移是否真导致 gate 红/UNPROVEN；记录基线证据，避免在红基线上做切出。
- 只读核查：D2 选 A/B 所需的真实数据量与 N+1（会话/任务规模、`ListAgents` 100 上限）；Rust `list_agent_conversations`/任务命令空参透传；Rust `AgentRecord` pin/reorder 写命令是否已存在、桌面是否有 UI 调用；`config_json.pinned` 的 UpdateAgent 写入可行性；proto 生成与桌面 gen 流程。
- 产出：D1（a/b）、D2（A/B）最终裁决 + 修正工时与分页方案；不改生产行为。
- 完成判据：`PLAN_INVENTORY_INCOMPLETE` 清零，且有一份当前 gate 基线状态。

### VC1a — 统一工作项馈送与读模型（数据闭环，可独立验证）
- 依赖：D2 裁决。服务端聚合/扩展（若选 B/A）→ proto codegen → Rust/desktop_api → `useTaskStore`/conversation store 提供跨 agent 全量（任务半边已就绪：`tasks.ts` 无参加载）。
- 产出：桌面拿到与原型 `buildWorkItems` 同构的统一行（含 status/progress/workspace/messageCount），纯排序/分组函数可单测。
- 验证：Go 服务单测（owner 强制过滤、空 agent 全量、分页）、desktop 模型单测；不要求新 UI 完成。

### VC1b — composite 物料 + 双视角桌面接线（核心旅程）
- 依赖：VC1a、D4。把 `WorkItemRow/AgentRootRow/ManageActionBar` 与 `work-item-model/ranking` 提升为 `packages/ui/composite/src/agent/UnifiedWorkRail`（纯展示+纯函数），原型改薄适配器；桌面 Peer rail 同时接 **任务视角与 Agents 视角**（评审 BLOCKING：VC4 的「从 Peer Agents 视角进资料/扩展」依赖本切片交付 Agents 树，不能只交任务视角）。
- 可观察结果：Peer rail 两视角显示跨 agent 统一项，几何/对齐与 v1.10 原型一致，点击打开真实会话/任务；agent 根可展开、进对话/资料。
- 验证：composite 测试、`pnpm check`、一条 exact-source Journey（跨 agent 种子：计数/排序/打开/展开）、`ui-surface-authority` 草稿校验。
- 非声明：pin 写持久化（VC2）、批量真值（VC3）。

### VC2 — 置顶/排序生产闭环（按 D1 裁决）
- 依赖：VC1b、D1。
  - 若 D1-a：接通 Rust `AgentRecord` 的 pin/sortOrder 写命令与 `sort_agent_records`，桌面 pin 控件乐观更新+失败回滚；排序对齐 `rankAgents`（systemOwned 恒第一、pinned→recency→id）。验收=重启保持（已有 Rust 测试范式）+ 桌面 Journey。
  - 若 D1-b：新增 agent pin 的 L1 写入（`config_json.pinned`/排序字段 + version 冲突），home `pinned_agents` 与 rail 同源；验收=跨重启/重登/（如同步生效）跨设备。
- **不得**用 L2 personalization 承载跨设备承诺。

### VC3 — 管理模式与批量动作接真值（复用 TasksPage/store）
- 依赖：VC1b。复用 `useTaskStore` 既有动作与 [TasksPage.tsx](../../../../apps/desktop/src/pages/TasksPage.tsx) 的任务操作映射，不新接一套；完成/重开走 `updateAgentTaskStatusRemote`，删除走 `deleteAgentTaskRemote`，会话删除走 conversation discard/`pinAgentConversation` 同族删除 API。批量按稳定 key 解析、部分失败可见。
- 可观察结果：管理态批量完成/删除在 Station 真值生效并刷新投影。
- 验证：动作映射单测 + 一条批量 Journey（含部分失败语义）。

### VC4 — 导航原子切除与全量消费者迁移（破坏性切出，最后做）
- 依赖：VC1b（**含 Agents 视角**）、VC2、VC3 均在 Peer rail 具备等价能力且新 Journey 通过；VC0 已确认 gate 基线。
- 消费者迁移清单（评审补全，逐文件改，不靠搜索闭包）：
  1. 契约单测 [navigationOwnership.test.ts](../../../../apps/desktop/src/modules/navigationOwnership.test.ts)：把期望改为与目标一致的列表（移除 `agent`，保留 `peer`；注意先解决它与 gate 的历史漂移），删 `pageId="agent"/iconId="bot"` 断言，新增「Peer rail→Agents→资料」所有权断言；删除旧占位专用用例与遗留 applet 相关断言。
  2. e2e gate [primary_navigation_e2e.py](../../../../tooling/acceptance/gates/desktop/primary_navigation_e2e.py)：**同时修 L358-363 的 exact 列表**与 L409-433 旅程（改从 Peer Agents 视角进入 agent→菜单编辑→Profile→Extensions），删除旧占位断言段，并核对 L361 为何缺 peer、以基线事实为准。
  3. **12 个 Playwright spec**（`tw-d1..d7`、`tw-o12-ops`、`tw-o12-research`、`agent-usability-journeys`、`agent-login-smoke`、`tw-seed-smoke`）逐个把 `[data-pt-primary-nav="agent"]` 改为新 Peer/Agents 路径；旧占位用例一并删除。
  4. acceptance 脚本 [chat_conversation_scenarios.py:420](../../../../tooling/acceptance/gates/agent/chat_conversation_scenarios.py#L420)、[native_agent_runner_test.py:1299](../../../../tooling/acceptance/gates/agent/native_agent_runner_test.py#L1299) 同步。
  5. 删 [AppSideNav.tsx](../../../../apps/desktop/src/components/AppSideNav.tsx) agent 锚点与专属分支；全仓再搜 `primary-nav.agent`/`pageId="agent"` 归零。
  6. 兼容决策（§7）：命令面板/快捷键/`#/agent` 深链若保留路由，则只删一级锚点并保留 page 解析与 `resolveAvailablePage('agent-orchestration')`。
- 顺序铁律：新 Peer-Agents 旅程先以独立证据通过（契约单测→独立读回 oracle→产品旅程 bootstrap 三层），再删旧锚点/旧断言/旧占位；每个被迁 spec 单独跑通。
- 原子切出与回滚：切出提交自包含（建议导航切除与旧占位清理可分两个原子提交，便于分别 revert）；回滚 = `git revert <cut commit>`，不保留运行时双轨。

### VC5 — 台账注册、权威证据与收尾
- 依赖：VC1b 物料进入 `packages/ui/composite` 且有 `apps/` 适配器直接消费共享符号。
- 在 [prototypes/README.md](../../../../docs/architecture/engineering/prototypes/README.md) ledger 新增 `desktop-peer-unified-work-rail` surface（contract 文档、exportFile、非空 protectedClasses、prototype adapter=AgentFeature 薄适配、production adapter=新桌面 rail、entryChain≥2），绑定当前源 digest 与证据；`ui-surface-authority verify` 通过。
- 跑选定 Gate（CLOSURE 模式一次性跑迁移后的 primary nav + 受影响 agent gate + 12 spec 中受影响集合），未跑项标 UNPROVEN；更新 `desktop-peer-primary-entry.md` 与本计划状态。

**依赖 DAG**

```text
VC0 基线+探针/D1D2 裁决
   └─> VC1a 馈送读模型 ─> VC1b composite 物料+双视角接线 ─┬─> VC2 置顶(D1) ─┐
                                                          └─> VC3 批量真值 ─┴─> VC4 全量导航/gate/spec 切除 ─> VC5 台账/证据
```

VC2 与 VC3 在 VC1b 后可并行；VC4 必须等二者与 Agents 视角齐备。

## 6. 验证与风险（按风险选取，不堆通用用例）

| 风险 | 证据/oracle | 阶段 |
|---|---|---|
| 跨 agent 聚合的 owner 越权 | 服务端单测：`owner_actor_id` 强制过滤；空 agent_id 不返回他人任务 | VC1 |
| 会话聚合 N+1 / 分页 | Slice0 性能探针；聚合 RPC 的分页/上限 | VC0/VC1 |
| 个人置顶被误当共享 agent 属性/登出残留 | personalization actor-scope 测试 + 登出清除核查（守 invariant） | VC2 |
| 批量动作部分失败 | 失败映射与 UI 反馈 Journey；不假设全成功 | VC3 |
| 删除一级 agent 锚点断链命令面板/快捷键/深链 | 全仓引用闭包搜索 + `agent-orchestration`/`#/agent` 兼容核查 + gate | VC4 |
| gate 迁移自证 | 三层 bootstrap（契约单测→独立读回→新旅程）后才删旧路径 | VC4 |
| 原型与桌面物料漂移 | composite 单一物料 + ledger digest + `primitive-layer-guard`/`ui-surface-authority` | VC1/VC5 |

必跑源码检查（按改动面）：proto `./model/build.sh`、Station `go test ./apps/station/...`、Desktop `pnpm run check && pnpm run test`、ui-web/composite 测试、`node tooling/scripts/review/ui-surface-authority.mjs verify`、`primitive-layer-guard.mjs`（债务只减不增）。正式 Acceptance Gate 用 CLOSURE 模式一次性跑迁移后的 `desktop-primary-navigation-e2e` 及受影响 agent gate；未跑项标 UNPROVEN。

## 7. 仍需 owner 拍板的兼容点

- 命令面板 `create-agent`/全局搜索 `page-agent`/Ctrl+J/N/市场 `onOpenAgent`/Settings 事件实验室目前仍指向 agent 表面（见 v1.9 文档）。VC4 是否：(a) 保留 `#/agent` 路由与这些深链，仅移除一级锚点（推荐，低风险）；还是 (b) 全部改投 Peer Agents 视角并删 `agent` page。建议先 (a)，(b) 作为独立清理切片。
- 生产是否需要把「最近使用 `lastUsedAt`」作为服务端字段（多端排序一致），还是仅用本地/个性化时间戳。

## 8. 工时与节奏（VC0 后修正；v2 上调）

- 交接初估 12–20 人日建立在「需新建跨 agent 任务聚合」上；核查后任务半边已就绪，v1 一度下修 6–10 人日。
- **v2 评审后回调到约 9–14 人日**，因为补回了被低估的成本：跨 agent **会话**聚合/富字段（D2）、composite 物料提升与**双视角**接线、置顶两条存储路线的裁决与接线、以及 **VC4 的 12 个 Playwright spec + 3 个 acceptance 脚本迁移**和「gate/单测已漂移、需先建基线」。若选 D1-b 跨设备 L1，再加约 2–4 人日。
- 建议按 VC0→VC1a→VC1b→(VC2/VC3)→VC4→VC5 推进；VC1 已拆为 a/b 两个可关闭切片。每个 VC 结束给可核对 diff 与证据，不并行抢改同一文件。工时为规划估计，以 VC0 探针的真实数据量/命令现状为准。

## 9. 批准后下一步

1. owner 对 §0/§4/§7 裁决（至少定 D1 本机 vs 跨设备、D2 A/B、§7 深链保留与否；可先只批 VC0）。
2. 我执行 VC0：跑 gate/单测基线 + 只读探针，回填精确工时与取数/写入方案。
3. 裁决齐备后，按 `pt-plan-and-document` 冻结 Plan Version（可选）并从 VC1a 开始；生产代码改动前再次给出受影响文件与契约清单。
4. 每个切片完成后回到本计划更新证据与 digest；计划模型在持久化前再做一次 findings-first 复核。

## 10. 独立评审记录（v2）

- **触发**：owner 问「你这个计划 review 了没」。诚实结论：v1 只做了作者自查的源级核查，未做方法论要求的独立计划评审。
- **方式**：独立审查代理以怀疑视角审 v1 并回源；作者对其全部 BLOCKING 逐条亲自读源复核，不直接采信。
- **裁定**：v1 = `CHANGES_REQUIRED`；4 条 BLOCKING 经复核全部成立，已在 v2 修正：
  1. **D1 存储层错误**：L2 personalization 不同步设备/登出硬删/仅 string|boolean（[personalization.ts:7-8,47-51](../../../../apps/desktop/src/runtimes/personalization.ts#L7-L51)），v1 却承诺跨设备/重登保持。→ 改为 D1-a 复用 Rust 本地 `pinned/sortOrder`（重启保持已测试）/ D1-b L1 `config_json.pinned`（home 已读），并明确跨设备需 L1。
  2. **漏报 Home 聚合**：`HomeWorkProjection` 已聚合 `pinned_agents/recent_work/active_tasks`（home.proto + home_projection_service）。→ D2 改为「扩展 home vs 专用 rail 投影」的有据选择，并写明 20 条上限/缺富字段等限制，避免重复建设。
  3. **VC4 消费者与基线漏算**：gate L361（5 项无 peer）与单测 L56（6 项含 peer）已漂移；12 个 Playwright spec + 3 个 py 脚本硬编码 agent 锚点。→ VC0 先建基线；VC4 给出逐文件迁移清单并把 L358-363 纳入。
  4. **依赖不闭合**：VC4 旅程依赖 Peer Agents 视角，而 v1 VC1 只验收任务视角。→ VC1 拆 a/b，VC1b 明确交付双视角。
- **采纳的非阻塞项**：VC1 过大已拆；VC3 改为复用 `useTaskStore`/`TasksPage`；补 ledger 适配器直接消费符号/protectedClasses/contract 要求；记录 `rankAgents` 仅原型存在、生产无 `lastUsedAt`。
- **仍存的未决/未证实**：未实际运行 native gate，「gate 当前必红」是基于源码+git 历史的强推断（VC0 第一件事证实）；未逐一打开 12 个 spec 核对选择器上下文（VC4 逐文件迁移时处理）；D1-a 的 Rust pin 写命令是否已有 UI 调用待 VC0 确认。

### 废弃遗留 standalone applet 清理闭环（2026-12-21 完成）

- **裁决与触发**：owner 裁决该遗留独立 applet 已废弃。回源确认其在 Agent 工作台内仅剩「former top-level module」死占位，且被 `navigationOwnership` 用例与 required gate 反向锁定；独立 applet 本体横跨桌面 shell、proto、Station subserver/路由/projection/persistence、官方 applet 源码与 gate 脚本。
- **完成范围**：工作台占位、Profile 入口、surface 联合、三语键、契约用例与 required gate 旅程；桌面 artifact host、proto 源与双端生成代码、默认安装 id 与路由特判；Station subserver/readiness、对外路由、projection handler/service、官方 applet 源码与 gate server；applet 源目录、原型副本、约 30+ 个专属 gate 脚本与验收 feature；文档域专树与全部文档引用。
- **保留项与边界**：历史已发布 DB migration 文件保留不动（避免迁移序列断裂）；被共享状态机引用的 project-state 能力保留为通用项目状态能力，不随遗留 applet 删除。
- **验证**：代码、契约、proto、CI 脚本、applet 源与生成代码移除后 `go build`/`go test` 与 desktop `tsc` 基线通过；文档侧引用在本分支后续的文档清理提交中移除完毕。真实提交序列以 Git 历史为准，本文件不再保留分批清理记录。
