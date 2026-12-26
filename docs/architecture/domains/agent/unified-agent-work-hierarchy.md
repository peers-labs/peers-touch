# 统一 Agent 模型与工作树信息架构（Unified Agent Registry + Work Tree IA）

> **Status**: draft（架构提案未接受；**阶段 A 原型施工以 §12 v1.10 brief 为唯一权威**）
> **Version**: v1.10
> **Created**: 2026-12-17 | **Updated**: 2026-12-21
> **Owner**: Agent + Desktop + Product（提案：shuxian）
> **Related**: [desktop-peer-primary-entry.md](./desktop-peer-primary-entry.md)（accepted，需定向修订）、[agent-unified-architecture-roadmap.md](./agent-unified-architecture-roadmap.md)、[task-workbench/data-model.md](./task-workbench/data-model.md)、[data-model.md](./data-model.md)、[decisions.md](./decisions.md)、`docs/client/common/ui-identity/`

> **修订记录**
>
> - **v1.10（2026-12-21，owner 裁决：行内聚对齐 + 置顶必须闭环 + 物料架构盘点）**：owner 真机截图指出「这么远、还不对齐」「置顶没有取消？也没有置顶功能，只是个 icon」「每个功能点确认是不是闭环」「有没有用物料架构盘」。据此：① **重排 Agent 根行**：数量徽标紧贴名字（`名字 14` 成组，名字不再 `flex:1` 撑开峡谷），右侧固定操作列（置顶/对话/更多）每个槽位等宽且右缘对齐，所有 agent 行的 pin/chat/menu 坐标逐列一致（真机断言误差 ≤1px），拉宽到 440 也不产生大空当。② **置顶闭环**：普通 Agent 的 pin 是真实 `IconButton`（hover 显现、已置顶松绿常显、`aria-pressed`、文案随状态变 置顶/取消置顶）+ 菜单首项，状态进 `agents[].pinned` 并经 `rankAgents` 真实重排（置顶带按最近使用排序）；**小派（systemOwned）按 owner 裁决固定首位不可取消**，其 pin 改为带原因的物料禁用钮（`availability.reason` → title/AT 说明「默认助手，固定在首位」），菜单不出现置顶项，杜绝死 icon。③ **物料纠偏**：管理态自造 `role=checkbox` 按钮替换为物料 `Checkbox`（`@peers-touch/ui`，与 composite `AgentTopicRail` 同一原语），删除 `.pa-wi-check` 自绘样式；pin 全部用 `IconButton/Menu`（`pin`/`pin-off` 字形齐备），未新增任何 `.pt-*` app 覆写（物料守卫本文件净增 0）。④ 完成全 rail 控件闭环盘点与真机验证（30 项断言 + agent 建档/资料流 7 项）。详见 §12.19。
> - **v1.9（2026-12-21，owner 裁决：对话=任务、默认无勾选、管理模式）**：owner 明确「对话和任务没有实质区别」「默认不要显示勾选，谁没事进来就删/挪」「勾选必须有下一步」。据此：① 新增统一工作项读模型 `work-item-model.ts`（`WorkItem`，稳定键 `task:<id>`/`topic:<id>`，合并 task ledger 与 conversation topics，按状态/时间排序，`groupWorkItemsByAgent` 分组），扁平「任务」视角与 Agents 树都渲染同一个 `WorkItemRow`，不再有 `#` 会话叶 vs 勾选任务叶的视觉/交互区分；点击行打开对应线程（topic 走 `conversation.select`，task 切到所属 agent 会话）。② **默认行无勾选框**：仅保留克制的状态点（blocked/waiting/done），主操作=点开；完成/重开/打开目录/删除收进 hover「…」菜单（删除带确认）。③ 新增显式**管理模式**：头部 `list-checks` 开关进入后才出现复选框，底部 `ManageActionBar` 给出明确下一步（已选 n 项 + 标记完成/删除/完成退出），选择态用 `Set<稳定 key>`、批量按 id 解析，避免索引漂移；窄栏操作条改两行布局避免被缩放手柄遮挡。④ 清理被取代的 `check-control.tsx`、`buildAgentTaskTree` 及其测试与失效 CSS。owner 同时确认 §12.17 的高级表面插件化分工与生产随 rail 改造节奏。详见 §12.18。
> - **v1.8（2026-12-20，整合收口·会话归位）**：删除外层 Agent 一级入口后做能力对账，补齐小派相对完整 Agent 表面的两处断链：① **Agents 视角在每个 agent 根下同时列出其「会话」与「任务」**（会话用 `#` 叶、按 updatedAt 倒序；任务仍为勾选紧凑行），点击会话经 `conversation.select(id, ownerId)` 跨 agent 打开真实线程；搜索同时匹配会话标题/任务标题/agent 名并自动展开命中组；根计数改为「会话+任务」总数。② 恢复旧花名册「点 agent 进对话」主路径：agent 名按钮、hover 对话图标、菜单「打开对话」均调用 `selectAgent`；任务菜单新增「打开所属 Agent 对话」。分工：点根行/箭头=展开折叠，打开会话/对话=显式动作。至此 Agent 表面的管理（建档/资料/删除）、会话、任务、Workbench、身份/扩展都能在小派内到达。仍待 owner 拍板的边缘项见 §12.17。**注：其中「会话/任务两种叶子+常驻勾选」已在 v1.9 统一为单一工作项与管理模式。**
> - **v1.7（2026-12-20，外层入口收敛·原型先行）**：删除**原型外壳一级导航轨**里与小派并列的独立 Agent 项（`DesignDirections.RAIL_NAV` 移除 `{key:'agent'}` 及仅用的 `Bot` 图标）；一级轨现为 搜索 / 小派 / 消息 / 动态 / 商店 / 设置。Agent 能力由小派 rail 内的「Agents」视角承接（v1.6）。`railTab='agent'` pane 与 `state=agent` 深链保留，因为该 pane 还承载 computer-use / event-bus 表面，且命令面板/全局搜索/市场/快捷键仍经此直达。**生产桌面 `AppSideNav` 的 `primary-nav.agent` 本轮刻意保留**：它被 `navigationOwnership.test.ts`（2026-12-11 owner 锁定顺序契约）与必需 gate `desktop-primary-navigation-e2e`（点击 agent→workbench→资料→`#/agent`）锁定，而生产小派尚未落地 Agents 视角；owner 已决定**随 desktop 统一 rail 改造一起删除并迁移契约/gate**，避免已验收主路径提前断链。详见 §12.16。
> - **v1.6（2026-12-20，owner 纠正口径）**：澄清「agents 入口不要了」指的是**去掉外壳一级导航里独立的 Agent 模块入口、把能力收进小派**，**不是删掉小派 rail 内的 Agents 视角**。v1.5 误删该视角，本版恢复：小派同一 rail 顶部保留 **任务 / Agents** 两个视角切换——任务=跨 agent 紧凑聚合列表；Agents=`buildAgentTaskTree` 的 agent 根（小派第一→pinned→最近）+ 其任务二级叶，任务叶复用 v1.5 的紧凑 `TaskRow`（单行+hover 卡+任务菜单），agent 根用独立的 agent 菜单（资料/删除，小派无删除）。`+` 按视角语境新建任务/Agent。详见 §12.15；v1.5「取消 Agents 入口」的表述以此为准更正。
> - **v1.5（2026-12-19，owner 收口）**：**取消「Agents」一级 tab/入口**，小派 rail 只保留**单一跨 agent 聚合任务列表**，按 agent 浏览的能力统一收进小派（agent 仅以任务行 chip、搜索匹配 agent 名、新建任务第一步的 agent 选择器存在，不再是导航轴）。rail 头部由「任务/Agents Segmented + 加号菜单（新增任务/新增 Agent）」改为「任务标题 + 搜索 + 直接新建任务」；删除 `AgentTaskTreeRail`、`buildAgentTaskTree` 与相关 i18n/CSS。多 agent 实体、左侧 `AgentRoster` 头像栏、agent 建档/资料与任务分派**保留**（在多 agent 入口 `state=agent` 仍可达；小派专属入口 `state=peer` 本就 `peerLocked` 隐藏 roster）。详见 §12.14；**注意：其中「删除 rail 内 Agents 视角」已在 v1.6 更正恢复，仅「去掉外层独立 Agent 模块入口」的方向保留**。
> - **v1.4（2026-12-19，owner 明确 IA）**：把小派 rail 收敛为 **任务 / Agents 两个一级 tab**。任务 tab = 跨所有 agent 的任务扁平列表（每行带 agent 与目录 chip，落实 §12.12.6「Matter 归 owner、agent 是执行者维度」）；Agents tab = agent 一级树、任务二级。加号菜单固定为「新增任务（上）+ 新增 Agent」；新建任务**第一步选 agent**，排序为小派恒第一、其余 Pinned 优先、再按最近使用（`AgentRecord.lastUsedAt`）。栏宽拖拽与聊天、Workbench 共用同一统一缩放原语 `ResizeHandle` + `useResizable`（见 §12.12.7 与 `ui-system/specs/layout.md` 选用规则）。详见 §12.13（**双 tab 已在 v1.5 取消**）。
> - **v1.3（2026-12-19，owner 讨论 + Warren 源码对照）**：确立**小派输入模型 Signal → Matter → Approval**，身份直接复用既有 `ActorKind.ACTOR_KIND_AGENT`（不引入「数字分身 twin」）；并对「Agent 是否 task 化」给出裁决——**Agent 保留为一等实体（能力 + 身份 + 授权），不 task 化；被 task 化的是「委派关系」（ExecutionStep / 子任务 / 子会话）**，IA 上 Agent 从顶级导航轴降为「执行者/筛选维度」。这与生产 proto 已有的 `TaskRun` / `ExecutionStep.agent_id` / `Agent` 三层一致。详见 §12.12。
> - **v1.2（2026-12-17，owner 反馈驱动）**：厘清「普通会话 vs 任务」的新建差异——**任务必须选择工作目录/执行空间，普通会话不选目录、隐式落入通用空间**；加号由「直接建对话」改为菜单二选一（新对话 / 新任务）。任务目录选择**不复造控件**，抽取并复用 composer 既有的执行空间基建 `ExecutionSpaceSelect`（`ComposerExecutionSpace` 的受控菜单内核），同一 `WORKSPACE_CHOICES`（本机目录 / 独立 Worktree / 任务目录 / 远端沙箱）。任务节点以目录 chip 回显，对话节点无 chip。详见 §12.11。
> - **v1.1（2026-12-17，owner 确认）**：① 头部对齐既有 ChatRail「消息/联系人」范式——紧凑图标+文字 Segmented + 同行搜索/加号（见 `NavRailHeader`），搜索真实过滤两视图，时间线隐藏重复的新建/搜索（保留批量）。② owner 确认**取消「任务/对话」两个并列组，合并为单一统一工作列表**：轻待办可勾选（`toggleDone` 真实写 ledger），重工作显示进度/步骤，对话为带 fork 的执行线；按「置顶→需关注→进行→计划→完成」稳定排序，完成项置底划线。数据层任务/对话仍区分（§5/§6 不变），只是不在 IA/新建层二选一。详见 §12.10。
> - **v1.0（2026-12-17）**：补「可直接驱动原型」的施工 brief（§12）。冻结 P0 切片与唯一 IA 口径：**P0 在单个 Agent 内做「工作树 / 时间线」双视图，Agent 即隐式 Project 容器**；跨 Agent 的 Project 根轴（UIA-D05）顺延 P1。给出真实数据映射、节点点击语义、交互/状态规格、组件与文件落点、可执行验收。消解 v0.1/v0.2 的根轴并存矛盾：§4.1/4.2 的「Agent 为根」在 P0 有效，但其含义是「单 Agent 工作区容器」，不是终态的跨 Agent 根。
> - **v0.2（2026-12-17）**：完成 TRAE / 豆包工作 / Manus / ChatGPT / Claude 官方 IA 调研（见 §11）。据竞品校准新增 **UIA-D05（终态根轴应为 Project/Task，Agent 是维度而非唯一根）**、UIA-D06（导航树保持浅层，递归归执行层），并在 §4.5 给出双轴修订 IA。v0.1 的「Agent 为树根」降级为「按 Agent 过滤的视图」。
> - v0.1：初稿（统一 Agent 模型 + 工作树）。

***

## 0. 一句话主张

把「小派（Peer）」与「智能体（Agent）」从**两套面**收敛为**一个 Agent 注册表、一类对象、一套列表/会话/任务投影**：小派是其中固定置顶、`system-owned`、不可删的默认成员；同时把 Agent 下现在扁平、按时间分组的话题/任务列表，升级为**以工作树（Agent → 任务/目标 → 子任务/子会话）为主、时间线可切换**的信息架构。

本文件是 **draft 提案**，不是已接受架构。它与 2026-12-10 owner 已接受的
[desktop-peer-primary-entry.md](./desktop-peer-primary-entry.md) §2 决策 1 在
「peer 与 agent 是否复用同一套对象/列表语义」上存在直接张力；在 owner 正式修订该决策前，
不得据此改动生产路由或 Proto。产品方向（统一模型但保留小派特殊身份、树为主时间线可切换、
先出方案）已于 2026-12-17 由 owner 在方案选择中确认。

***

## 1. 背景与已验证问题

### 1.1 「两个东西太像」是真实的重复，不是错觉

| 声明                                                                                                            | 证据等级               | 证据                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原型里 `state=peer` 与 `state=agent` 共用同一 `AgentFeature` + `ConversationPane` + 话题/钢琴轨                            | verified\_fact     | `packages/prototypes/shared/ui-system/agent/AgentFeature.tsx`（`peerLocked` 仅改变选中与入口）、`agent/conversation/ConversationPane.tsx`                       |
| 原型里小派与普通 Agent 共用同一 `AgentRecord` 结构与渲染，`systemOwned` 是关键判别字段；`peerLocked` 是 `AgentFeature` 的选中/锁定策略而非另一种数据类型 | verified\_fact     | `agent-data.ts:17-29`（`SEED_AGENTS` 中小派 `systemOwned: true`，其余为种子内容差异）、`types.ts:20-24`、`AgentFeature.tsx`（`peerLocked` 仅影响默认选中与入口）                  |
| 生产侧仍有两条独立路由/页面                                                                                                | verified\_fact     | `apps/desktop/src/pages/PeerChatPage.tsx`、`apps/desktop/src/pages/AgentChatPage.tsx`、`components/agent/workbench/AgentWorkbench.tsx`                 |
| 小派是每账号系统预置、带 `builtin_key=peer` 的 Personal Assistant，不可由用户删除                                                  | verified\_fact     | `model/domain/agent/agent.proto`（`Agent.builtin_key`）、Station `EnsurePersonalAssistant`（`agent_mutation_tool.go`）、`desktop-peer-primary-entry.md` §1 |
| 小派默认绑定含 `message.*/social.*` 等社交/消息/联邦身份能力，普通自定义 Agent 不继承该默认集                                                | verified\_fact     | `desktop-peer-primary-entry.md` §1.1、`personalAssistantAgentTools`                                                                                   |
| 现有任务模型是「单 Agent 待办卡 + 扁平子任务」，并通过 `topic_key` 关联会话                                                             | verified\_fact     | `model/domain/agent/task.proto:11-33`（`AgentSubtask` 仅一层、`AgentTask.topic_key`）                                                                      |
| 会话具备血统/线程层级字段（`Conversation.parent_id`、话题 `fork.rootTopicId`）                                                 | verified\_fact     | `model/domain/agent/agent.proto` `Conversation.parent_id=9`、`types.ts` `TopicRecord.fork`                                                            |
| 中间栏当前是时间分组的扁平话题列表（置顶/今天/昨天/本周/本月），不是任务树                                                                       | verified\_fact     | `packages/prototypes/shared/ui-system/agent/TopicRail.tsx`、`AgentFeature.tsx` 分组渲染                                                                   |
| 架构路线图已把「任务树」列为协作引擎产物                                                                                          | accepted\_decision | `agent-unified-architecture-roadmap.md` §2（Collaboration Engine：CollaborationTask、任务树）                                                               |

**推断（inference）**：重复感的根源不是两套渲染组件，而是**同一类「可对话的 Agent」被拆成了两个入口面、两套选中/列表语义**，但底层会话、话题、任务、工具合同高度同构。继续保留两套并列 IA，会持续产生双份交互修复与认知负担（本轮钢琴轨缺陷就同时存在于 peer 与 agent 两条 state，靠共用组件才一次修掉）。

### 1.2 但「合并成完全无差别 Agent」会抹掉真实硬边界

以下差异是后端身份、能力准入与产品承诺，不是 UI 分层：

1. **身份与归属**：Peer 是账号级系统助手（`builtin_key=peer`、`EnsurePersonalAssistant`），与用户的社交/消息/联邦身份绑定；自定义 Agent 是用户创建、可删、可配置 workspace/沙箱/工具绑定的「员工」。
2. **能力集合与执行归属**：Peer 有默认工具集（含平台相关的 `message.*/social.*`），其准入受 `desktop-peer-primary-entry.md` 的「本轮可执行集合」裁决约束；自定义 Agent 的能力来自显式绑定。
3. **入口承诺**：已接受决策要求冷启动「打开就是小派」、一级 Rail 固定第一入口。这是**入口姿态**承诺，不应因模型统一而丢失。

因此正确的合并粒度是 **统一对象模型与投影，保留类型/治理差异与默认姿态**，而非抹平身份。

***

## 2. 目标与非目标

### 2.1 目标

1. **一个 Agent 概念**：Peer 与自定义 Agent 同属 Agent 注册表，用稳定的类型/归属字段区分（系统内置 vs 用户拥有），不再有两套互不复用的列表与选中语义。
2. **两种进入姿态**：保留「小派沉浸式单助理（冷启动直达）」与「智能体多 Agent 工作台」两种**布局姿态**，但二者消费同一套 Agent/话题/任务数据与组件。
3. **工作树为默认导航结构**：在 Agent 之下以「目标/任务 → 子任务 → 关联会话/话题」的树组织工作；时间线作为等价的备选视图保留。
4. **节点身份真实可定位**：树的每个节点都映射到真实的 Task / Conversation / Topic 实体 id，点击即定位，不产生无锚点的视觉节点。
5. **先原型验证 IA，再契约落地**：在确定性 seed 原型上验证统一模型与工作树的可用性；IA 被接受后再按 proto-first 演进持久化层级。

### 2.2 非目标（本期不做）

- 不改变 Peer 的系统预置、不可删除、社交/消息能力归属与 fail-closed 准入裁决。
- 不合并 Station 的 Agent / AgentTask / TaskRun / Conversation 领域模型，不把 TaskRun 变成用户可见树节点。
- 不在本提案内定义执行排期、迁移批次或具体组件实现（属执行方法论与 Plan）。
- 不替换时间线视图，不做多人协作任务树（CollaborationTask 多 Agent 编排是另一领域）。
- 不改动移动端既有 Agent 消费合同；移动端是否采用同一 IA 另立提案。

***

## 3. 统一概念模型

### 3.1 Agent Registry（一个根，两种成员）

```text
AgentRegistry（账号/设备作用域的投影）
├── Peer（小派）            kind=builtin_peer, systemOwned=true,  pinned=true, undeletable
└── UserAgent（workspace-runner / archivist / review-bot …）
                            kind=user, systemOwned=false, 可编辑/可停用/可删除
```

- `kind`（或复用既有 `builtin_key` / `system_owned`）是**治理与能力策略的判别字段**，不是第二套 UI 类型。
- 列表/树渲染、会话、钢琴导航、任务、产物全部走同一组件；差异只通过 `kind` 驱动的少量策略（是否显示删除/编辑、默认工具、默认进入姿态、空态文案）表达。
- 「置顶」是排序/固定状态，不是另一种实体。小派天然置顶且不可取消固定（或允许取消置顶但不可删除，具体在产品评审定）。

### 3.2 两种进入姿态（Posture，不是两个领域）

| 姿态                             | 入口                | 布局                                      | 选中语义                                |
| ------------------------------ | ----------------- | --------------------------------------- | ----------------------------------- |
| 沉浸 Peer（posture=focus）         | 一级 Rail「小派」、冷启动默认 | 单 Agent 会话 + 可折叠历史/工作树栏；默认隐藏 Agent 管理列表 | 锁定 Peer，但仍可在栏内切换到其他 Agent（窄屏路由到智能体） |
| 多 Agent 工作台（posture=workbench） | 一级 Rail「智能体」      | Agent 栏 + 工作树/时间线栏 + 会话栏三栏              | 用户显式选择 Agent                        |

这与 `desktop-peer-primary-entry.md` 的实质承诺（第一入口、冷启动直达、沉浸式）**兼容**；需要修订的是其「二者不得复用同一套……强制选中语义」中把**对象/列表复用**也一并禁止的措辞——应改为「入口路由与默认选中姿态独立；对象模型、列表与任务投影统一」。

***

## 4. 目标信息架构（IA）

### 4.1 三栏演进

```text
┌───────────────┬───────────────────────────┬──────────────────────────────┐
│ Agent 栏      │ 工作区栏（可切换视图）     │ 会话/工作区                   │
│ 搜索/新建     │ [ 工作树 | 时间线 ]       │                              │
│ ─  默认 ─    │                           │  当前任务/会话内容            │
│ ● 小派 (固定) │ ▼ 目标：发布说明           │                              │
│ ─ 我的 Agent ─│   ├─ 收集素材 (3/4)       │                              │
│ ● workspace… │   │  └─ 会话：素材整理      │                              │
│ ● archivist  │   ├─ 起草                 │                              │
│ ● review-bot │   └─ 评审 → 会话：CR      │                              │
└───────────────┴───────────────────────────┴──────────────────────────────┘
```

> 上图为非规范的 IA 结构草图（仅表达包含关系与视图切换），不是 Step 5a 意义上的 canonical 架构图；设计被接受后再按 `*.diagram.json` + 渲染 SVG 出正式模块/视图图。

- **Agent 栏**：统一列表，小派位于「默认」组并置顶；其余在「我的 Agent」。保留状态点（在线/停用）与新建入口。
- **工作区栏**：标题随当前 Agent；顶部一个轻量视图切换 `工作树 / 时间线`，记住每个 Agent 的上次选择（设备本地 UI 状态）。
- **会话栏**：不变；树/时间线节点点击都在这一定位。

### 4.2 工作树节点模型（投影契约，proposal）

树是**读模型投影**，不新增第二份真值。建议的统一节点：

```ts
type WorkTreeNodeKind = 'agent' | 'task' | 'subtask' | 'conversation' | 'topic';

interface WorkTreeNode {
  id: string;                 // 全局稳定；kind 前缀避免跨实体撞 id
  kind: WorkTreeNodeKind;
  agentId: string;
  title: string;
  status?: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress?: number;          // task/subtask
  children: WorkTreeNode[];   // 递归；conversation/topic 为叶子或线程父
  source: {
    entity: 'AgentTask' | 'AgentSubtask' | 'Conversation' | 'Topic';
    entityId: string;
  };
  // 点击行为由 source 决定：定位到真实会话/话题/任务，不允许纯装饰节点
  locator?: { conversationId?: string; topicId?: string; taskId?: string };
  updatedAt?: string;
}
```

组装规则（原型与未来 Client 投影一致）：

1. Agent 为根。
2. `AgentTask` 作为一级目标节点；其 `AgentSubtask` 作为子节点（现状一层）。
3. `AgentTask.topic_key` 关联的 Conversation/Topic 挂为任务下的会话节点；一个任务可关联多个会话时全部列出。
4. 没有任务归属的零散 Topic/Conversation，挂到一个系统分组「未归类对话」下（或在时间线视图呈现），保证不丢内容。
5. `Conversation.parent_id` / `TopicRecord.fork.rootTopicId` 用于表达会话线程/分叉，作为会话节点下的次级层级，**不**与任务分解混为同一种父子语义。

> 关键纪律（来自同类树形导航改造的教训）：**先冻结节点 id 与点击锚点规则再做树**。树节点点击必须落到真实存在的会话/话题/任务；导航树与内容锚点不得各造一套 id。

### 4.3 工作树与时间线的关系

- **工作树（默认）**：回答「这件事拆成什么、进展如何、对应哪些对话」，承载任务状态/进度/勾选。
- **时间线（保留）**：回答「最近在聊什么」，沿用现有 置顶/今天/昨天/本周/本月 分组与排序。
- 二者是同一批实体的两种投影，切换不改变选中会话；在时间线点击某话题，可在树中高亮其所属任务（反向定位），反之亦然。
- 视图偏好与展开/折叠状态是**设备本地 UI 状态**，不入 Station 真值。

### 4.4 与钢琴请求轨的关系

钢琴轨是「单个会话内的用户请求 turn 导航」，工作树是「跨任务/会话的工作组织」，二者层级不同、不互相替代。本轮已修复的钢琴轨点击/滚动契约（几何索引 + 导航 pin）保持不变；树节点跳转会话后，会话内钢琴轨仍按该会话自身 turn 工作。

***

### 4.5 竞品校准后的双轴 IA（v0.2 修订，优先于 4.1 的单根草图）

调研（§11）显示头部用户级 Agent 产品**没有一个以 Agent 为导航根**：TRAE 以「项目 → 并行任务」为左栏，Manus/ChatGPT/Claude 以 Project 为上下文容器，豆包工作以「新工作任务」为脊柱、伙伴/小队在任务内 `@` 调用。因此 v0.1 的「Agent → 任务树」应收紧为**双轴模型**：

- **工作轴（默认根）**：`Project/目标（共享指令+资料+工作区） → Task（带状态/进度/队列） → 子任务/检查项 → 会话/运行线`。导航树保持浅（建议 ≤3 层）。
- **Agent 轴（维度/过滤）**：每个 Task 有 `ownerAgentId` 与 `participantAgentIds`；Agent 栏是切换/过滤与 `@` 分派入口。「按 Agent 看它名下的任务树」是工作轴的一个**过滤投影**，不再是唯一根。小派在 Agent 轴中固定置顶。

```text
工作区栏（主视图：按项目）          Agent 栏（维度/切换，可折叠）
▾ Q3 发布项目（指令/资料/工作区）    ● 小派（默认·置顶）
  ├─ 任务：博客初稿      ●完成       ○ workspace-runner
  │   └─ 会话/产物                  ○ archivist
  ├─ 任务：邮件(并行×4)  ◐进行       ○ review-bot
  │   ├─ 子任务：主题/正文/CTA
  │   └─ 参与 Agent：writer+reviewer
  └─ 未归类对话                     [+ 新建 Agent]
视图切换：[ 按项目树 | 按 Agent | 时间线 ]
```

含义：

1. **Task 是持久脊柱，Conversation 是任务内执行线**。这与 Peers 已 accepted 的 TaskWorkbench「TaskRun ↔ canonical Conversation」一致，应让 IA 直接落到该合同，而不是从 Topic 反推任务。
2. **跨 Agent 任务可表达**：一个 Task 可由多 Agent/小队协作（对标豆包小队、Manus Parallel Tasks、TRAE 主子 Agent）。单 Agent 树无法表达这种现实。
3. **Project 承载共享上下文**：主指令、知识库/文件、技能、连接器、工作区；对应 Peers 的 Workspace + Artifact + Memory，需要在 IA 中显式成节点，而不只是底层资源。
4. **深层递归不进导航**：规划器对子任务的无限分解发生在执行/计划视图；导航只呈现可管理的浅层结构与状态汇总（父节点进度由子项 rollup）。

***

## 5. 来源真值与所有权

| 状态                                       | 真值所有者                                   | 说明                                    |
| ---------------------------------------- | --------------------------------------- | ------------------------------------- |
| Agent 身份、`builtin_key/system_owned`、能力绑定 | Station（`agent.proto` / capability）     | Peer 的系统预置与准入仍归 Station，客户端不得改写       |
| AgentTask / AgentSubtask / 状态 / 进度       | Station（`task.proto`）                   | 任务生命周期真值；原型 `useTaskLedger` 仅为确定性本地模拟 |
| Conversation / Topic / Turn / fork 血统    | Station（`agent.proto`、TaskWorkbench 合同） | 会话与线程层级真值                             |
| 工作树的**组装/分组/排序/视图偏好/展开态**                | Client 投影（Desktop Renderer；原型为控制器）      | 派生读模型，不复制、不回写业务真值                     |
| 跨端共享的层级语义                                | Model（proto-first）                      | 仅当递归层级成为跨端合同才提升为 proto                |

禁止关系：

- 禁止在 Client/原型里新建一套与 `AgentTask`/`Conversation` 并行、可被写回的「树节点表」作为第二真值。
- 禁止把 `TaskRun`（运行时根）直接暴露为用户树节点。
- 禁止用树视图改变 Peer 的能力/准入/社交归属。
- 禁止在未修订 §9 决策前，让生产 `PeerChatPage` 与 `AgentChatPage` 合并路由或共享强制选中语义。

***

## 6. 数据模型与契约差距

### 6.1 现状（verified\_fact）

- `AgentTask` 有 `repeated AgentSubtask subtasks`，但 `AgentSubtask` 只有 `id/title/status/completed_at`，**无 `parent_id`**，即任务树目前只有「任务 → 一层子任务」。
- `AgentTask.topic_key` 是到话题的弱关联字符串，尚无强类型 `conversation_id`/`topic_id` 链接合同。
- `Conversation.parent_id` 表达会话父子（线程/分叉），与任务分解是不同轴。
- 原型 `TopicRecord` 有 `fork` 血统，但无 `parentTaskId`。

### 6.2 两阶段演进（架构方向，非执行计划）

- **阶段 A（IA 验证，不改 Proto）**：在原型用现有 seed（Task + flat subtask + topic + fork）在投影层组装 `WorkTreeNode` 树，验证信息架构与交互；允许「未归类对话」分组。此阶段树是纯前端派生。
- **阶段 B（合同固化，仅在 IA 被接受且确有跨端/持久递归需求时）**：按 proto-first 评估二选一：
  1. 给 `AgentTask`/新 `WorkItem` 增加递归 `parent_id`（统一任务分解树），或
  2. 引入强类型 `AgentTaskConversationLink`（任务↔会话多对多）并保留 subtask。
     选型需在数据模型文档与 ADR 中基于真实查询/同步需求决定，不在本提案预设。

任何阶段都不得编辑生成的 `.pb.go`/`_pb.ts`；Proto 变更走 `model/build.sh` 活动路径。

***

## 7. 关键决策与备选（ADR-lite，状态 proposed）

### UIA-D01：统一 Agent 对象模型，保留 Peer 类型差异

- **Context**：peer 与 agent 在组件/会话层已同构，却维护两条路由与两套选中语义，重复成本已实际发生（钢琴轨双 state）。
- **Decision**：统一注册表与渲染投影；用 `kind/builtin_key/system_owned` 保留治理差异；保留沉浸/工作台两种姿态。
- **Alternatives**：
  - 维持两面（现状）：保留入口清晰度，但重复与认知负担持续；本轮缺陷即为例证。
  - 完全抹平为无差别 Agent：最省概念，但破坏 Peer 系统身份、社交能力归属与冷启动承诺，风险不可逆。
- **后果**：正面是一套组件/测试/修复；负面是需要修订既有 accepted 决策、厘清默认策略差异。**反转条件**：若证据表明两类用户心智与能力边界无法用 `kind` 策略收敛，则回退为「共享底层组件、保留独立 IA」。

### UIA-D02：工作树为默认，时间线保留为切换视图

- **Decision**：树承载目标分解与进度，时间线承载最近对话；二者同为实体投影并可互相定位。
- **Alternatives**：树直接替换时间线（丢失时间效率）；树只挂待办、话题维持纯时间线（同一 Agent 下两套并列结构，统一感不足）。
- **后果**：需要维护视图切换与双向高亮；收益是两类任务心智都不丢。**反转条件**：原型验证显示树视图显著降低「找到最近对话」效率且切换成本高，则改为可配置默认或双栏并存。

### UIA-D03：先投影派生验证，再决定是否递归 Proto

- **Decision**：阶段 A 不改 Proto，用派生树验证 IA；阶段 B 视证据决定递归 `parent_id` 或任务-会话链接。
- **Alternatives**：直接上递归 Proto（在 IA 未验证前承担迁移与跨端成本）。
- **后果**：阶段 A 有一次性投影组装成本，但可快速证伪；避免把未经验证的 IA 固化为合同。

### UIA-D04：树节点必须是真实实体锚点

- **Decision**：每个树节点携带 `source.entityId` 与 locator，点击定位真实 Task/Conversation；禁止纯装饰分组节点伪装成可导航项。
- **理由**：同类树形改造中「视觉节点与真实锚点不一致」是主要链路断裂来源。

### UIA-D05（v0.2，竞品校准）：以 Project/Task 为工作根，Agent 作为维度而非唯一根

- **Context**：TRAE SOLO、Manus、ChatGPT Projects、Claude Projects、豆包工作的官方 IA 均以 Project/任务为组织根，Agent/伙伴是可切换或在任务内 `@` 调用的角色；豆包小队/Manus Parallel/TRAE 子 Agent 还允许一个任务跨多 Agent。v0.1 以 Agent 为树根无法表达跨 Agent 任务，也与行业收敛方向相悖。
- **Decision**：默认导航按「项目 → 任务 → 子任务/会话」组织；Task 带 `ownerAgentId/participantAgentIds`；提供「按 Agent」过滤视图。小派仍在 Agent 维度固定置顶并保留沉浸入口。
- **Alternatives**：坚持 Agent 单根（贴合用户初始表述与 Peers 的 Agent 社交身份，但无法承载多 Agent 协作，且与全部调研对象相反）；纯 Project 根、弱化 Agent（削弱 Peers「Agent 即社交 actor」的差异化）。
- **后果**：需要把 Project/Workspace 提升为显式 IA 节点并定义任务-项目- Agent 关系；正面是与 TaskWorkbench 合同和行业心智一致。**反转条件**：原型证明 Peers 用户的工作强绑定单一 Agent、跨 Agent 任务占比极低，则可把「按 Agent」提为默认，但仍保留 Project 轴。

### UIA-D06（v0.2）：导航树保持浅层，递归分解归执行层

- **Decision**：导航树建议 ≤3 层（项目/分组 → 任务 → 子任务/检查项或会话）；Agent 规划器的深层递归子任务在计划/执行视图呈现，父任务进度由子项 rollup。
- **理由**：调研中可导航的层级都很浅，深层分解发生在主/子 Agent 执行架构内（TRAE SOLO Coder、Manus Planner/Execution）。过早引入递归 `parent_id` 合同会放大迁移与同步成本。
- **后果**：阶段 B 的 Proto 可能只需任务-项目链接 + 扁平子任务增强，而非全递归 WorkItem。

***

## 8. 质量 outcomes 与可证伪证据

本提案的核心主张必须能用真实产品行为证伪，而非静态代码：

1. **统一不丢身份**：在同一 Agent 栏中，小派不可删、默认置顶、冷启动直达沉浸会话；自定义 Agent 可管理；Peer 的能力/准入行为与现状一致（回归 `desktop-peer-primary-entry.md` 的 S 切片证据）。
2. **树可用**：在含多任务、多层子任务、任务关联会话、未归类话题的 seed 上，完成「从 Agent 找到任务 → 展开子任务 → 点击会话节点 → 会话栏定位」的完整 Journey，`FUNCTIONAL_PASS`，并留存真机截图/录像。
3. **时间线不退化**：切换到时间线后，能按时间找到最近话题；树↔时间线双向定位正确。
4. **锚点真实**：随机抽取树节点点击，100% 命中对应真实会话/任务，无空锚点/错跳。
5. **双端/双姿态一致**：peer focus 与 agent workbench 消费同一投影，钢琴轨/滚动/跳转在两种姿态下均通过既有钢琴测试与真机 Journey。
6. **性能**：大树（如 ≥200 节点 / ≥50 任务）展开与切换无明显卡顿；具体阈值在原型性能 Gate 中测量后写入，不在此臆造数字。

验收模式遵循项目 Acceptance 分级；本阶段以 DEVELOPMENT\_ITERATION 的精确源 Journey + 焦点检查为限，不宣称 COMPLETION。

***

## 9. 与既有 accepted 决策的关系（需 owner 动作）

- 本提案**不自动生效**。它与 [desktop-peer-primary-entry.md](./desktop-peer-primary-entry.md) §2 决策 1 的「两个不同路由/面、不得复用同一入口或同一套强制选中语义」存在部分冲突。
- 建议的最小修订（在 owner 接受本 IA 后）：把该决策的隔离对象从「对象模型/列表/渲染」收窄为「**一级入口路由与冷启动默认姿态**」；明确允许统一 Agent 注册表与共享投影。修订应在 `decisions.md` 增加新决策 ID，并把旧表述标记为被部分修订（append-only，不删除历史）。
- 在该修订与正式架构评审通过前：原型可以按本方案迭代验证；**生产 `PeerChatPage`/`AgentChatPage` 路由与 Station 合同保持现状**。

***

## 10. 建议的评审与落地门（不含排期）

1. owner 评审本 draft，确认 UIA-D01/D02 与对 §9 既有决策的修订意向。
2. 用 `pt-architecture-design-methodology` 的独立 findings-first 评审复核证据台账与边界。
3. 在 `packages/prototypes/shared/ui-system` 做阶段 A 可交互原型（统一 Agent 栏 + 工作树/时间线切换），跑 §8 Journey 与截图。
4. IA 接受后：更新本文件为 active、在 `decisions.md` 登记 UIA-D01..D04、定向修订 `desktop-peer-primary-entry.md`，再交给 `pt-architecture-execution-methodology` 产出执行计划。
5. 若进入阶段 B，补 `data-model.md` 的递归层级/链接合同与 Proto 变更。

> 本文是 IA 与架构边界提案；具体组件写法、视觉规范遵循 `docs/architecture/platform/client/ui-system/design.md` 与北极星 Peers UI 体系，不在此重复。

***

## 11. 竞品 IA 调研（2026-12-17，官方文档为主）

> 方法：以官方帮助/文档（P0）为主、权威媒体实测（P1/P2）为辅，跨产品交叉验证；均为**文档/公开信息调研，未做真机走查**，结论用于校准 IA，不构成量化结论。数据时效以 2026 年公开页面为准，快速迭代产品需在原型阶段复核。

### 11.1 关键事实（均来自官方/一手）

- **TRAE SOLO（中国版文档更新于 2026-06）**：三栏为「任务管理面板｜AI 对话面板｜工具面板」；左栏展示**当前项目内所有任务及状态**，一个项目下可并行多个独立任务；任务可新建/重命名/删除/隐藏面板。任务的复杂拆解在执行层由「主 Agent SOLO Coder + 自定义子 Agent（默认含 Search）」完成，子 Agent 承接边界清晰的专业任务。来源：TRAE 文档《SOLO 模式概览》《内置智能体 Agent》、火山引擎《多任务并行》。
- **豆包 / 豆包工作（帮助中心更新于 2026-12-03）**：消费级豆包与「豆包工作（doubao.com/work）」分离；工作侧以「新工作任务」为脊柱，提供**系统内置工作伙伴 / 个人自定义伙伴 / 工作小队**；任务对话框内 `@` 一个或多个伙伴/小队分派，小队由队长拆子任务并按 8 种协作模板（路由/专家会诊/圆桌/并行/投票/接力/生产评审/红蓝对抗）协同。2025-09 起新增目标模式（硬性条件+逐项自检+不达标返工）、计划模式（先审计划）、任务队列（新指令排队）。来源：豆包工作《使用伙伴和小队》《使用工作任务模式》、媒体实测。
- **Manus**：侧栏 **Projects（可置顶、拖拽排序）→ Tasks**，另有 All / Non-project / Favorites / Scheduled 过滤；Project = 主指令 + 知识库 + 技能 + 连接器的共享上下文，任务继承；任务可拖拽移入 Project（“projects as folders”）。**Parallel Tasks**：主任务把目标拆成多个独立并行任务，各有独立会话与结果，可在主任务统一查进度/一致性/群发变更。隐私：Project 共享但任务默认私有。来源：Manus 官方文档 Projects / Parallel Tasks。
- **ChatGPT**：**Projects = “folders with a brain”**，容纳多个 chats、文件、自定义指令与项目级记忆，可把已有 chat 拖入、可共享；**GPTs 是独立的专才人格**，与 Project 正交。来源：OpenAI Academy / 官方指南（P1/P2）。
- **Claude**：Projects 提供跨会话常驻知识与指令；Code 侧 Project 由 coordinator 为每个任务启动并行 cloud thread，可手机查看/引导；Skills（按需流程知识）、Subagents、Projects（常驻上下文）分工明确。来源：Claude Code Docs、Anthropic 博客。
- **树状层级的现实参照**：Taskade 以「同步树状层级」组织文档/项目/任务/Agent 团队；Wujie Harness 以 **Issue 为核心工作单元，assignee 可以是 member、agent 或 squad**。说明树/工作项范式存在，但 Agent 通常是**执行者/负责人**而非容器根。

### 11.2 同维度对比矩阵

| 维度         | TRAE SOLO      | 豆包工作        | Manus          | ChatGPT      | Claude              | **Peers 本提案 v0.2**                       |
| ---------- | -------------- | ----------- | -------------- | ------------ | ------------------- | ---------------------------------------- |
| 导航根        | 项目→任务          | 工作任务（+伙伴）   | Project→Task   | Project→Chat | Project→Thread      | **项目→任务（默认）/按 Agent 过滤**                 |
| Agent 定位   | 主/子 Agent（执行层） | 伙伴/小队，任务内 @ | 单一 Agent+并行子任务 | GPT 人格（正交）   | Subagent/Skills     | 注册表 + owner/participant                  |
| 任务是否一等公民   | 是（状态/并行）       | 是（队列/目标/计划） | 是（独立会话+结果）     | Tasks 较新     | Thread              | 是（对齐 TaskRun↔Conversation）               |
| 层级深度       | 导航扁平，拆解在 Agent | 小队拆子任务      | 主任务→并行任务       | 文件夹式         | coordinator→threads | 导航 ≤3 层，递归归执行层                           |
| 项目级上下文     | 项目/工作区         | 项目/知识/技能    | 主指令+KB+技能+连接器  | 指令+文件+记忆     | 知识+指令               | Project↔Workspace/Artifact/Memory        |
| 多 Agent 协作 | 主子 Agent       | 小队 8 模板/@多人 | 主任务管并行任务       | GPTs 切换      | 并行 agents           | owner+participants（复用 CollaborationTask） |
| 组织/运营动作    | 重命名/删除/切换      | 队列/目标/计划    | 置顶/拖拽/过滤/收藏/定时 | 拖拽入项目/共享     | 手机 steer 后台         | 待补：过滤/置顶/拖拽/队列/定时（见 §11.3）               |
| 默认助手特殊性    | SOLO Agent 默认  | 内置伙伴+消费豆包   | Manus 默认 Agent | 默认 ChatGPT   | 默认 Claude           | 小派 system-owned 置顶 + 沉浸入口                |

### 11.3 调研暴露的本设计不足与补齐项

1. **根轴偏差（已由 UIA-D05 修正）**：v0.1 以 Agent 为根与全行业相反，且无法表达跨 Agent 任务；改为 Project/Task 根 + Agent 维度。
2. **Task 脊柱不够硬（已在 §4.5 修正）**：应直接以 Task/TaskRun 为导航与状态单位，Conversation 为执行线，而非把 Topic 与 Task 平级派生。
3. **递归树过度设计（UIA-D06）**：导航保持浅层，深层分解放计划/执行视图。
4. **缺 Project 级上下文节点**：需把 Workspace/主指令/知识库/技能显式纳入树。
5. **缺任务运营闭环**：状态/负责人过滤、置顶/收藏、拖拽排序与移入项目、任务队列、计划/目标模式（审批门 + 自检返工）、定时/自动化、后台运行与跨设备完成提醒、并行任务实时进度 rollup。这些在原型阶段应至少验证「状态过滤 + 拖拽归类 + 队列」。
6. **缺多 Agent 协作的 IA**：任务需 owner/participants，并能展开各 Agent 的子任务/产出；与既有 CollaborationTask/委派合同对齐，避免另造。
7. **迁移与空状态缺失**：存量扁平 Topic 的「拖拽进 Project/Task」、未归类桶、首次空态引导、树的键盘/无障碍与搜索，需要在原型方案中补齐。
8. **可见性/共享未定义**：Manus 项目共享但任务默认私有；Peers 是联邦/社交体系，Project/Task 的跨节点可见性、分享与小派社交身份的关系需要单独的权限模型，不能只做本地树。
9. **移动端约束**：Claude/豆包都强调手机查看与干预后台任务；Peers 有 Mobile，任务脊柱 + 完成通知应作为跨端核心，而非桌面专属（本提案暂不展开移动 IA，但数据合同需允许）。
10. **Peers 差异化要保留**：竞品均为中心化单账号；Peers 的联邦身份、Agent 即社交 actor、Station 跨设备与本地沙箱是独有维度。因此「按 Agent」视图与小派的社交身份不应被 Project 轴淹没——这正是双轴而非单轴的理由。

### 11.4 来源

- TRAE 文档：[SOLO 模式概览](https://docs.trae.ai/ide/solo-mode)、[内置智能体 Agent](https://docs.trae.ai/ide/built-in-agent)、火山引擎[多任务并行](https://www.volcengine.com/docs/86677/2210095?lang=zh)、[智能体概述](https://www.volcengine.com/docs/86677/1964121)
- 豆包工作：[使用伙伴和小队](https://www.doubao.com/work/docs/zh-cn/articles/559204524686-workmates)、[使用工作任务模式](https://www.doubao.com/work/docs/zh-cn/articles/047323472965-work-task-mode)、[豆包工作任务功能须知](https://www.doubao.com/legal/DoubaoAgentModeNotice)、媒体实测（重庆晚报/海报新闻，2025-09）
- Manus：[Projects](https://manus.im/docs/features/projects)、[Parallel Tasks](https://manus.im/docs/features/parallel-tasks)
- ChatGPT：OpenAI Academy ChatGPT 102 资源指南（Projects/GPTs，2025-12）
- Claude：[Claude Code Projects](https://code.claude.com/docs/en/claude-projects)、Anthropic [Skills explained](https://claude.com/blog/skills-explained)
- 树/工作项范式：Taskade 2026 指南（P2）、Wujie Harness 文档（Issues，assignee=member/agent/squad）、飞书开放平台 Agent\@Agent

> 置信度：TRAE/豆包/Manus/Claude 的 IA 结构为官方文档 \[CONFIRMED]；ChatGPT 细节来自官方学院 PDF 与二手指南 \[MAJORITY]；Taskade/Wujie 仅作范式旁证 \[SINGLE-SOURCE]。产品迭代快，进入原型前应对上述页面做一次时效复核。

---

## 12. 阶段 A 原型施工 Brief v1.0（P0，可直接开工）

> 本节是**原型阶段的唯一施工权威**，消解 v0.1（Agent 单根）与 v0.2（Project 根）的并存矛盾。架构终态仍以 §4.5/UIA-D05 为准；P0 只是在数据现状下对「树交互」做最小可证伪切片。

### 12.1 一句话切片

在 `AgentFeature` 中栏，把现有扁平、按时间分组的 `TopicRail` 升级为带 **[工作树 | 时间线]** 切换的导航；工作树在**当前选中的单个 Agent 作用域内**，用两类**真实数据**组装一棵 ≤3 层的树：`TopicRecord` 的 fork 血统 + `useTaskLedger` 的 `Task/TaskStep`。每个可点节点都落到既有真实表面（会话或任务卡）。**不改 Proto、不改生产路由、不新建第二真值、不做跨 Agent Project。**

关键口径：**P0 把「当前 Agent」当作隐式 Project/工作区容器**。这不是否定 UIA-D05，而是因为原型当前没有 Project 实体、Task 也没有 `agentId/topicId`（已核实 `task-types.ts`、`useTaskLedger.ts`），硬上跨 Agent Project 只能造假数据。跨 Agent 的 Project 根轴顺延 P1（§12.8）。

### 12.2 P0 范围

**In（必须真实可用）**

1. 中栏顶部视图分段切换 `工作树 / 时间线`，默认 `工作树`；选择按 Agent 持久化。
2. 工作树：`当前 Agent → 任务组 / 对话组 → 任务或根话题 → 步骤或 fork 子话题`，最多 3 层。
3. 话题/fork 节点点击复用现有 `onSelect(topicId)`，真实切换 `ConversationPane`；选中态与 `selectedTopicId` 双向同步。
4. 任务节点展示状态点 + 进度 + 步骤状态；点击有真实可见反馈（定位/高亮既有任务卡）。
5. 时间线视图**原样保留**现有 `TopicRail`（置顶/今天/昨天/…分组），不重写。
6. 树↔时间线切换不丢选中；从时间线选中话题后切回树，自动展开其祖先并高亮。
7. 展开态、视图偏好为设备本地 UI 状态（localStorage），不进真值。

**Out（明确不做，归 P1 或架构阶段）**

- Project 实体、跨 Agent 项目根、`ownerAgentId/participantAgentIds`、多 Agent 协作树。
- Task ↔ Conversation 的强关联嵌套（现无 `topicId` 合同；P0 中任务组与对话组是**同级兄弟**，不伪造归属）。
- 拖拽归类/移动、新建 Project/任务的写流程、递归深层任务树、任务勾选写回。
- 移动端 IA、生产 `PeerChatPage/AgentChatPage` 路由合并、任何 Proto 改动（受 §9 决策门约束）。

### 12.3 冻结的树结构与层级

```text
当前 Agent（根行：名称 + kind 徽标；小派显示「默认/内置」且无删除动作）
├─ 任务（group，可折叠，trailing=进行中计数）
│  ├─ Task A  ●进行中  40%          ← 点击=定位任务卡
│  │  ├─ step 1  done               ← 纯展示叶子，不可点
│  │  └─ step 2  active
│  └─ Task B  ✓完成
└─ 对话（group，可折叠，trailing=话题数）
   ├─ 根话题 T1
   │  └─ fork 子话题 T1-f1           ← 直接挂 rootTopicId，保持浅层
   └─ 根话题 T2 …
```

层级深度：Agent(0) → 组(1) → 任务/根话题(2) → 步骤/fork(3)，**到第 3 层为止**（UIA-D06）。组节点是纯折叠容器，不承担导航；所有导航叶子必须有真实 source。

### 12.4 数据映射（基于已核实的现状字段）

| 树节点 | 来源（现状） | 组装规则 | 点击行为 |
|---|---|---|---|
| Agent 根 | `SEED_AGENTS`/`AgentRecord`（`agent-data.ts`，`systemOwned`） | 当前 `selectedAgent` | 不导航；仅标题/徽标 |
| 任务组 | `Task[]`（`tasks/task-types.ts` `Task`，`useTaskLedger`） | 按新增可选 `Task.agentId` 过滤当前 Agent | 折叠 |
| Task | `Task.id/title/status/progress/steps` | 一个 Task 一节点；`status`→状态点 tone，`progress`→trailing 进度 | 选中该任务并在既有任务表面定位/高亮（见 12.5） |
| TaskStep | `TaskStep.id/title/status` | 作为 Task 子节点 | 纯状态展示，**不是按钮**（避免死交互） |
| 对话组 | `scopedTopics: TopicRecord[]`（已按 `agentId` 过滤） | 全部话题 | 折叠 |
| 根话题 | `TopicRecord`（无 `fork` 或父缺失） | 顶层 | 现有 `onSelect(id)` |
| fork 子话题 | `TopicRecord.fork.{rootTopicId,sourceTopicId}` | 父 id 取 `fork.rootTopicId ?? fork.sourceTopicId`；挂到对应根话题下（不做链式递归，保证浅层） | 现有 `onSelect(id)` |

**唯一需要的 seed 数据改动**：给原型 `Task` 增加可选 `agentId?: string`，在 `task-data.ts` 为现有 `SEED_TASKS` 补归属——工作/工程类归 `agent-dogfood`（workspace-runner），生活/社交类归 `agent-assistant`（小派）。这是**原型确定性 seed 作用域**，不是业务合同；`useTaskLedger` 仍返回全量任务供右工作台使用，树选择器只过滤。无 `agentId` 的任务在树中不显示（避免串到错误 Agent）。

### 12.5 交互与状态规格

- **视图切换**：中栏头部 segmented control（`工作树`/`时间线`），用 `agent.workTree.view` / `agent.topicTimeline` 两个 i18n key；切换只改中栏投影，不改会话选中。
- **默认与持久化**：默认 `tree`。localStorage key `peers.ui-system.agent.worktree-ui.v1`，值 `{ [agentId]: { view: 'tree'|'timeline', expanded: string[] } }`，读取需 try/catch 与 schema 兜底（与 `CONVERSATION_STORAGE_KEY` 同风格）。
- **展开**：用 `ui/web` 的受控 `Tree expanded/onExpandedChange`；首次进入默认展开「任务」「对话」两个组，话题的 fork 默认折叠。切换 Agent 时恢复该 Agent 的展开集。
- **选中同步**：话题选中直接用 `selectedTopicId`；当外部（时间线/搜索/钢琴）改变话题时，effect 确保其祖先链在 `expanded` 中。任务选中用组件内 `selectedTaskId`（P0 本地态即可），若右工作台已有任务选中机制则复用，不新造页面。
- **任务点击反馈（不允许无反馈）**：优先复用 `TaskLedger` 现有展开/选中；若现无 open/select 回调，P0 在树内展开该 Task 的 steps 并给节点 `aria-current`/高亮，同时把右工作台任务卡滚动/置为 active（最小实现：设置 ledger 的本地 selected id；实现前先读 `TaskLedger.tsx` 确认是否已有选中态）。
- **键盘/无障碍**：直接继承 `Tree` 的 roving/键盘能力；组节点 `aria-expanded`；视图切换用 `role="tablist"` 或既有 segmented 模式；图标按钮带 `label`。
- **空态**：当前 Agent 无任务 → 任务组显示一行轻提示（非死按钮）；无话题 → 对话组提示「还没有对话，从输入框开始」。文案走 i18n。
- **视觉**：遵循北极星 Peers UI（松绿 `#2f6a50` 仅用于选中/进行态强调），复用 `Tree`/`Tag`/状态色 token，不新造配色；尺寸/间距用 `--pt-space-*`。

### 12.6 组件与文件落点

- 新增 `agent/work-tree/buildWorkTree.ts`：纯函数 `buildWorkTree(input)`，输出 `{ nodes: WorkTreeNode[]; topicParentById: Map<string,string> }`，不碰 React/DOM，便于单测。
- 新增 `agent/work-tree/buildWorkTree.test.ts`：fork 归属、Agent 过滤、无根/孤儿话题、id 唯一性、每个导航节点 source 可解析。
- 新增 `agent/work-tree/WorkTreeRail.tsx`：用 `@peers-touch/ui/web` 的 `Tree`（`navigation.tsx`，`TreeNode {id,label,children,icon,trailing}`）+ 状态/trailing；props 显式声明、**禁止 spread 透传**（surface 门要求）。
- 改 `agent/AgentFeature.tsx` 的 `renderTopicRail`：按视图态在 `WorkTreeRail` 与现有 `TopicRail` 间切换；传入 `scopedTopics`、过滤后的 tasks、`selectedTopicId`、现有 `onSelect`。
- 改 `tasks/task-types.ts`（加 `agentId?`）、`tasks/task-data.ts`（seed 归属）。
- 改 `prefs.ts`：`zh/en` 增 `agent.workTree.*`（viewTree/viewTimeline/tasks/conversations/emptyTasks/emptyTopics 等），不允许硬编码中文。
- 样式追加到现有 `agent/agent.css`（沿用 `pa-*`/`pt-*` 命名），不新增散落 css。
- 遵守铁律：无 `console/print`、无 mock（只用既有确定性 seed）、不编辑生成文件。

### 12.7 可执行验收（DEVELOPMENT_ITERATION，证据闭环）

**Vitest（jsdom）**

1. fork 话题按 `rootTopicId` 挂到根话题下；无根话题为顶层。
2. 任务只出现 `agentId===当前Agent` 的项；无 agentId 任务不串显。
3. 任意导航叶子的 `source` 都能解析到真实 topic/task id（无空锚点、无重复 key）。
4. 视图偏好/展开态读写 localStorage 且坏数据回退默认。

**真机 Playwright（真实 Chromium + :3200，截图存 `.local/reports/`）**

5. 小派进入：默认「工作树」，可见任务/对话两组与 ≥1 话题；切「时间线」出现原分组；切回树状态保持。
6. 点根话题 → 中栏/会话切换且树选中一致；点 fork 子话题 → 选中对应支线。
7. 经树打开「OAuth 授权长弧 · 60 轮压力」（内部 id `topic-piano-stress`，即钢琴键 RequestIndex 几何压力样本；2026-12-22 起用户可见名改为与 OAuth 正文一致，不再用「钢琴磁吸」黑话）→ 钢琴轨滚动跟随 0→59、点第 30 根精准定位（回归本轮锚点收窄修复）。
8. 点任务节点 → 有可见高亮/定位反馈，步骤状态正确渲染。
9. 刷新后视图选择与展开态保留；切换 Agent 后各自记忆互不串。
10. 无 pageerror；`tsc` 对改动文件 0 新增错误；focused vitest 全绿。

### 12.8 P1 / 架构阶段再议

跨 Agent Project 根与共享上下文、Task↔Conversation 强链接（proto 或 seed link）、拖拽归类、多 Agent owner/participant、递归树与执行计划视图、移动端 IA、生产路由合并（需先按 §9 修订 `desktop-peer-primary-entry.md` 并在 `decisions.md` 登记）。

### 12.9 留待 owner 的一个产品判断（不阻塞 P0）

默认视图是否为「工作树」。P0 用「可切换 + 按 Agent 记忆 + 默认树」仅用于快速证伪 UIA-D02；看完真机原型后可改为默认时间线或双栏并存，不需要改数据层。

### 12.10 v1.1 修订：统一工作列表 + ChatRail 式头部（owner 已确认方向）

**头部（已实现）**：中栏顶部只有一行 `NavRailHeader`，1:1 对齐社交 ChatRail 的 `sk-rail-header`：紧凑 `Segmented`（`list-tree`/`history` 图标 + 文字，`autoIconOnly={false}` 防止 238px 窄栏把文字收成图标）+ 同行搜索、加号两个 quiet tile。搜索展开为内嵌 `TextField`，查询同时过滤工作树（`filterWorkTreeModel` 剪枝并自动展开命中分支）与时间线（外部过滤 `searchedTopics`）。加号在两个视图都调用同一个 `conversation.create()`，**不弹「任务/对话」类型选择**。（**v1.2 修订**：加号改为「新对话 / 新任务」菜单，见 §12.11；统一列表本身不变。）时间线 `AgentTopicRail` 新增可选 `hideCreateAndSearch`（默认 false，生产不受影响），避免重复的新建/搜索，批量选择保留。

**统一列表（已实现，取代 §12.3 的两组结构）**：取消 `任务` / `对话` 两个 group 节点，`buildWorkTree` 直接产出一个扁平 `WorkTreeNode[]`（节点仍可带 step/fork 子层，深度 ≤3）：

- 轻/中量任务（`depth !== 'heavy'`）渲染为**可勾选方框**，点击真实调用 `taskLedger.toggleDone`；完成后松绿填充 + 删除线并沉底。
- 重任务渲染状态点 + 百分比 trailing，点击展开 steps。
- 对话渲染 `#` glyph，点击 `onSelectTopic` 进入会话；fork 仍按 `rootTopicId` 挂一层。
- 稳定排序 rank：置顶对话(0) → 受阻/等待(1) → 进行中(2) → 计划(3) → 完成/取消(4)，同 rank 保持确定性 seed/placement 顺序。
- 内部仍用 `kind: 'task' | 'topic'` 与 `source.entity` 区分来源真值，只是不再作为用户可见分组或新建分类。

**仍未做（需后续契约/数据，不伪造）**：重任务与具体对话的强关联（`Task.topicId`/`topic_key` 落地）、任务内「开始执行」即建/跳转会话、跨 Agent Project 根。当前重任务点击只展开步骤；要让它「带对话」，需在阶段 B 建立任务↔会话链接（§6.2），不得在 seed 里编造语义不相关的映射。

### 12.11 v1.2 修订：普通会话隐式通用空间，任务必选目录（复用执行空间基建）

**差异模型（owner 明确）**：统一列表不等于统一新建语义。两类工作的交互差异落在「是否需要绑定工作目录」：

| 维度 | 普通会话（conversation/topic） | 任务（task/goal） |
|---|---|---|
| 入口 | 加号菜单 →「新对话（通用空间）」 | 加号菜单 →「新任务（选择目录）」 |
| 工作目录 | **不选择、不展示**；隐式落入通用/公有目录（沿用 `executionSpaceId` 默认值，业务常用方式，不新增 UI） | **必选**一个执行空间（本机目录 / 独立 Worktree / 任务独占目录 / 远端沙箱） |
| 新建形态 | 直接创建 topic，无对话框 | `NewTaskDialog`：目标 + 目录，目标为空或无目录时确认禁用 |
| 列表回显 | 仅 `#` 标题，**无目录 chip** | 标题下显示目录 chip（短目录名，hover 看完整路径/能力说明） |
| 数据字段 | 会话级 `executionSpaceId`（composer 既有） | `Task.workspaceId`（写入 ledger，`createGoal(title,{agentId,workspaceId})`） |

**基建复用（owner 反馈：可复用的基建不要推翻重造）**：目录/沙箱选择**不再自绘 radio 卡片**，而是复用 composer 已有的执行空间选择体系：

- 新增并导出共享受控组件 `ExecutionSpaceSelect`（`packages/ui/composite/src/composer/composer-resource-controls.tsx`），它是原 `ComposerExecutionSpace` 内联菜单的受控内核；`ComposerExecutionSpace` 改为组合它（保持底部向上弹 `placement="top"`、单行、`选择空间 + 使用空间` 两步绑定的原行为不变）。
- `NewTaskDialog` 直接使用 `ExecutionSpaceSelect`（`placement="bottom"`、`fullWidth`、`showDetail` 双行显示名称+路径/沙箱说明），与 composer 共用同一份 `WORKSPACE_CHOICES`（`agent/conversation/composer-data.ts`）与 `execution.space.*` action id / 勾选语义。
- 目录 chip 的短名由纯函数 `buildWorkTree.resolveWorkspace` 从 `detail` 解析（绝对路径取末段；虚拟空间取 `·` 后缀），完整 `detail` 进 `title`；对话节点不产出 `workspaceLabel`。
- 更重的任意目录浏览 `ComposerResourcePicker`（根目录/面包屑/文件树）仍是独立能力，本轮不接入任务弹窗；阶段 B 需要「浏览其他目录」时再复用它，而不是在任务流里重写文件浏览器。

**验收证据（2026-12-17，真实 Chromium）**：`work-tree` 单测 10/10（含目录解析、对话无 chip、未知 id 无 chip）；work-tree+conversation 47/47；ui 包 tsc 0 错、ui-system tsc 维持 13 个既有基线错误；Playwright 22/23（唯一 FAIL 为脚本误在「小派」视图断言 workspace-runner 的 4 个 seed chip，切到 `workspace-runner` 后实测 4/4 chip 正确），无 pageerror。截图：`.local/reports/new-menu.png`、`new-task-dialog.png`、`space-menu.png`、`task-with-dir.png`、`runner-task-chips.png`、`composer-space-menu.png`。

### 12.12 v1.3 修订：小派输入模型（Signal → Matter → Approval）与 Agent 的定位

> 本节由 owner 提出的两个问题驱动：①「给小派的设计理念——输入是什么」；②「小派会把工作安排给其它 agent，不确定该把 agent task 化还是保留 agent」。外部对照为内部 Copilot 运行时 **Warren**（多 agent 编排 + 小豆主动代办；源码为 owner 本机另仓 `some-projects/warren`，非本仓依赖，仅作模型对照）。结论均锚定 Peers 既有 proto，不新增平行身份/任务概念。

#### 12.12.1 外部对照得到的关键事实（只取模型，不搬实现）

Warren 的 Copilot「小豆」表面从 GUI / 飞书 / CLI 收消息，但真正的基本单元不是聊天句，而是 **Initiative（一件事）**：携带 `source{label,url}`、`quote`（原话）、`digestKeys`（来源消息 id）、`finding/reason`、`plan/checklist/planSheet{scope,doneWhen,excludes,rollback}`、阶段 `understand→decide→execute→done` 与 `approval`；计划一改就要重新授权，以所有者名义对外的动作先问。它的身份是 daemon 按登录账号绑定、模型不能自报；其 roster 中「持久 Agent（Wawa/Sasa，有人设/技能）」与「每次 `call_agent` 的一次性子调用（新会话、只知道请求里写的内容、记忆按调用不按成员）」是明确分层的（见 Warren `packages/shared/src/copilot.ts`、`ORCHESTRATION.md`、`builtin-skills/warren-leader-loop/SKILL.md`）。

可借鉴的是**输入分层与持久 agent / 一次性执行的区分**；不可照搬的是它的 `ownerRef/twinRef`「数字分身同身份」模型——Peers 的既定决策更适合联邦（见下）。

#### 12.12.2 身份既定：小派是 `ACTOR_KIND_AGENT`，不是主人的分身

Peers 早已定义身份，本节直接复用，**不引入 twin / ownerRef 并行概念**：

- `model/domain/actor/actor.proto`：`ActorKind.ACTOR_KIND_AGENT = 7`——「可对话的非人类 actor，由消息发布授权支撑；与 APPLICATION/SERVICE 的区别是 AGENT 拥有一条与 owner 的普通会话图边，但永不 E2EE（service-plaintext）」。`ActorRef{ptid,acct,kind}`、`ActorOrigin(local/remote_cached)`、`signing_public_key` 提供联邦签名与来源校验。
- `model/domain/agent/agent.proto`：`Agent{agent_id, owner_actor_ptid, builtin_key, identity_prompt, agent_config_prompt, provider_id, model_name, ...}`；`EnsurePersonalAssistant` 注释明确「认证主体即 owner，不接受调用方传入 actor/definition」；`builtin_key/core_revision` 是 Station 拥有的产品身份，普通 Create/Update 不可改（小派即 `builtin_key=peer` 的 Personal Assistant）。
- `docs/architecture/domains/bot/README.md`：agent 形态 = hidden `ACTOR_KIND_AGENT` + owner-scoped 生命周期 + `MessagePublishingGrant` + 单向 service 呈现。

**含义**：小派是 owner 名下一个**独立签名的 AGENT Actor**，不是 owner 本人。它对外以自己的 agent 身份签名发布，能发什么由 `MessagePublishingGrant` / 会话 `message_permission` / `ActorVisibility` 界定，而不是「冒充主人」。`Actor` 本体不带 owner 字段，归属链是 `Agent.owner_actor_ptid` + grant + 会话图边——Matter 的授权必须引用这条既有链，不能在输入里临时塞 `owner_id`。

#### 12.12.3 输入模型：Signal → Matter → Approval

小派的最小输入不是一句 prompt，而是「**一条由可验证 ActorRef 发出、带出处的信号**」；小派把它理解成「一件事」，把经确认的计划作为唯一行动授权。

| 层 | 是什么 | 关键字段（映射既有契约） | 不变量 |
|---|---|---|---|
| **Signal 信号** | 原始、不可变、带出处的入站事件 | `source: ActorRef`（`kind`+`origin`）、channel、raw text / `quote`、attachments、来源 ref、ts、trigger | 只如实记录，不做判断；签名/来源由运行时核验，不信载荷自报 |
| **Matter 事项** | 对信号的结构化解释与可演进计划 | 目标/验收、`workspace_id`、`owner_actor_ptid`、assignee/executor、阶段、scope/doneWhen/excludes/rollback | AI 的 finding/plan 与原始 quote 分层存储，绝不覆盖原话 |
| **Approval 授权** | 计划版本化授权 + 爆炸半径 + 对外发布许可 | plan revision、decision、grant 范围、blast radius（R0–R3 思路） | 计划被改写需重新同意；对外/越界动作默认先问；授权不跨计划版本复用 |

Signal 的来源用 `ActorKind` 即可区分信任域，无需新身份体系：主人 `PERSON` 的直接指令（最高信任）、联邦外部 `PERSON/GROUP/ORG` 入站、其它 `AGENT` 的 agent-to-agent 委派、`SERVICE/NODE/APPLICATION` 的系统/设备/定时信号。**触发者（source actor）与执行者（executor agent）是两个不同字段**——外部联系人 @小派 办事时，触发者是外部 actor，执行者是小派。

与 §12.11 的关系：「新对话隐式通用空间 / 新任务必选目录」正是同一 Matter 的**不同阶段与授权强度**，不是两类输入：

- 新对话 = Matter 停在 `understand/discuss`，不绑目录、不产生对外动作；
- 新任务 = Matter 进入 `decide/execute`，必须绑 `workspace_id` 且带完成标准（acceptance/evidence）。

Warren 的「主动巡视发现信号 → 生成 proposed Matter」是 Signal 来源之一（schedule/message trigger），但默认**只提议不执行**；这是后续增强，不进当前 P0。

#### 12.12.4 核心裁决：Agent 保留为一等实体，不 task 化

**结论：保留 Agent；把「委派」task/step 化，而不是把 Agent 变成任务。** 这不是折中，而是三类不同生命周期对象的必然分层，且生产 proto 已经这样落地。

| 对象 | 生命周期 | 持有什么 | Proto 锚点 |
|---|---|---|---|
| **Actor** | 永久身份 | 联邦 handle、签名公钥、kind、visibility、origin | `actor.proto` `Actor` / `ActorRef` |
| **Agent** | 长期可复用能力/人设 | identity/config prompt、model/provider、skills、权限、owner、`builtin_key`、长期记忆 | `agent.proto` `Agent`（`owner_actor_ptid`） |
| **Matter / TaskRun** | 一件事的生命周期 | goal、acceptance、`workspace_id`、owner、状态、canonical conversation、labels | `orchestration.proto` `TaskRun` |
| **ExecutionStep / Run / Conversation** | 一次执行尝试 | `agent_id`/`role`/`eligible_executors`、依赖、产物、attempt、子会话 | `orchestration.proto` `ExecutionStep`；`agent.proto` `Conversation{agent_id,actor_ptid,task_id,parent_id}`、`child_conversation_id` |

**为什么不能把 Agent task 化（决策链）**：

1. **身份与签名不可随任务销毁**：Agent 对应一个联邦可解析、可验签的 `ACTOR_KIND_AGENT`；任务是会关闭的一次性工作。若 agent = task，每个任务都要重建身份/密钥/handle，联邦里就不存在稳定的「小派/专家」可被 @、可被信任。
2. **跨任务的长期状态无处安放**：人设 prompt、技能、模型配方、授权、记忆/画像、声誉都跨任务复用（Warren 的 roster agent 与 Peers `Agent` 都如此）。把这些塞进任务会导致每个任务重复携带、且无法沉淀。
3. **生产契约已明确分工**：`TaskRun` 是工作根，`ExecutionStep.agent_id` 才是执行者；「一个 Chat task 拥有至多一个 canonical conversation」，委派产生 `parent_id` / `child_conversation_id` 子执行。把 Agent 拍平成 Task 等于推翻既有 orchestration 契约。
4. **IA 问题与数据模型问题要分开**：owner 感到「agent 入口太多、想统一到小派」，这是**导航/信息架构**决策（v1.1 已把统一列表作为主面、Agent 降为维度），不要求删除 Agent 实体。

**真正要 task 化的是「委派关系」**：小派作为 leader/planner 把工作拆成 `ExecutionStep`，每步指派一个 agent（或通用 harness），产生子任务/子会话并回传结论。委派是有状态、有依赖、有轮次、可追溯的工作结构，天然是 task/step，而不是一个新的 agent 定义。

#### 12.12.5 小派委派的两种执行者（都保留）

- **持久专家 Agent（durable specialist）**：如 `workspace-runner`、对抗评审、特定领域 agent。是有 `Agent` 记录、可带技能/记忆/可选 AGENT Actor 身份的复用能力；被指派到多个 step，跨调用可在其自身会话中续接记忆。对应 Warren roster 的 Wawa/Sasa。
- **一次性执行体（ephemeral executor / Call）**：为某个子步骤临时起的执行，可用通用 harness（不携带人设）或新起子会话，上下文自包含、默认全新；通过 `ExecutionStep` + child Conversation 建模，带 `attempt` 与产物。对应 Warren `call_agent`「每次新会话、记忆按调用」。

小派自身是 `builtin_key=peer` 的持久编排者（leader），既可以自己执行，也可以派发给上述两类；是否允许小派把活派给「另一个联邦 AGENT Actor」由 grant/ACL 决定。

#### 12.12.6 对当前原型的直接修正含义

- 现状原型 `Task.agentId` 注释已写明「Prototype-only owning agent scope; not a Station contract」，工作树按 `selectedAgentId` 过滤；因此在 `state=peer`（小派锁定）视图里，挂在 `agent-dogfood/workspace-runner` 名下的 4 个重任务不可见——这正是「把 Agent 当数据分区」的副作用。
- 目标口径（与 UIA-D05 一致）：**Matter 归 owner，执行者是 agent 维度**。小派统一列表应展示 owner 名下全部 Matter（无论执行者是谁），任务节点带**执行者 chip**（小派 / workspace-runner / 一次性），按 agent 过滤只是视图筛选而非数据切分。这样 §12.11 的目录 chip 与「委派给专家」能在同一棵树里共存。
- P0 原型可做的最小对齐（仅原型数据/投影，不改 proto）：把 seed 任务的归属从「agent 分区」改为「owner 不变 + `assigneeAgentId`」，`peerLocked` 视图不再按 agentId 剔除，而是展示全部并渲染 assignee chip；`agentId` 保留为兼容字段。是否本轮就改，由 owner 决定；文档先冻结口径。

#### 12.12.7 Proto / 落地映射与阶段边界

- 本节是**架构口径与设计提案**，不触发 proto 变更：`TaskRun` / `ExecutionStep` / `Agent` / `Actor` 已能表达 Signal→Matter→Approval 与委派分层。
- **栏宽拖拽全产品共用同一低层缩放原语**：所有可拖边界（小派 rail、聊天 catalog、Agent Workbench 的 `ResizablePanel`、样本面板）统一用 `@peers-touch/ui` 的 `ResizeHandle` + `useResizable`（指针捕获/键盘/双击复位/Esc 回滚/边界/ARIA，`resize-handle.tsx`）。`ResizablePanel` 已改为该原语的组合（几何+手柄），不再自带第二套指针逻辑；聊天完整窗框几何仍由 `useDrawerAssembly` 拥有，仅把交互外壳换成 `ResizeHandle` 并以适配器满足 `ResizeController`。旧的 `DrawerRailResizer` / 临时 `useRailResize` 已删除，选用规则见 `ui-system/specs/layout.md`。
- 未来若补「Signal 一等记录」，应在 `model/domain/agent/` 或 orchestration 域按 Proto-First 新增（如 `Signal`/`Matter`/`Approval` 消息），并复用 `ActorRef`/`owner_actor_ptid`/`workspace_id`，不得在前端自创身份或任务模型。
- 与 [data-model.md](./data-model.md)、[task-workbench/data-model.md](./task-workbench/data-model.md)、[orchestration.proto](../../../../model/domain/agent/orchestration.proto) 的字段对齐在进入实现阶段时做一次专项核对；`Agent.agent_id` 与其 AGENT `Actor.ptid` 的精确绑定字段以 bot/identity 域为准，本节不臆造。

#### 12.12.8 待 owner 拍板的开放点

1. 持久专家 Agent 在统一后的 IA 里的可见度：从任务节点的「委派/执行者」入口进入专家详情/团队面（推荐），还是完全收进小派后台、用户不直接选 agent？
2. 原型是否现在就按 §12.12.6 把 `agentId` 分区改成 `owner + assignee` 投影（让 workspace-runner 的重任务在小派树可见）。
3. 主动巡视/外部 Signal 自动成「提议 Matter」是否列入下一原型切片（默认只提议、不执行）。

#### 12.13 v1.4 修订：小派 = 任务 / Agents 双 tab（owner 明确）

**IA 口径**：小派 rail 顶部 Segmented 固定两个一级 tab：

| Tab | 内容 | 数据口径 |
|---|---|---|
| **任务** | 任务**扁平列表**，展示所有 agent 的任务（跨 agent 聚合，不再按选中 agent 分区） | `buildTaskList`：`taskLedger.tasks` 全量，状态排序（阻塞→进行→计划→完成，与统一树同一 `taskStatusRank`），每行带 **agent chip**（头像+名）与目录 chip |
| **Agents** | **agent 一级树、任务二级** | `buildAgentTaskTree`：`rankAgents` 排序后的 agent 为根（头像/名/pin/任务计数），其任务为子节点；默认展开全部 agent |

**新增入口**：加号菜单固定两项且「新增任务」在上、「新增 Agent」在下。新增 Agent 复用既有建档面（`openNewProfile` → AgentProfile create-profile）。

**新建任务的 agent 选择（第一步）**：`NewTaskDialog` 字段顺序为 Agent → 目标 → 工作目录。agent 列表由 `rankAgents` 排序：

1. 小派（`systemOwned`）恒第一；
2. 其余按 `pinned` 优先；
3. 同档按 `AgentRecord.lastUsedAt` 最近使用倒序；
4. 时间相同按 id 稳定排序。

创建任务时写入 `agentId` 并 `touchAgentUsage` 更新该 agent 的 `lastUsedAt`，下一次选择器/Agents 树顺序随之变化（原型内存态；持久化属后续）。头像统一由 `AgentMark` 渲染（base `Avatar` 以正确显示 initial/emoji 种子字；共享 `AgentAvatar` 的 bot fallback 优先级会覆盖 children，故此处直接用底层 `Avatar`）。

**复用与边界**：列表/树均用通用 `Tree`/`ScrollArea` 与既有 `CheckControl`；栏宽拖拽沿用 §12.12.7 的统一 `ResizeHandle`（与聊天/Workbench 同一原语）。旧的「工作树/时间线」Segmented 与 `WorkTreeRail` 不再作为小派主 rail 视图（组件与单测保留），窄屏折叠条仍用共享 `TopicRail`；对话（会话）仍由外壳聊天一级入口与任务右侧工作区承接。

**验收证据（2026-12-19，真实 Chromium）**：Tasks tab 聚合 12 条任务且含 workspace-runner/小派 chip；Agents tab 根顺序 `小派, workspace-runner, review-bot, archivist`、任务二级嵌套；加号菜单 action 顺序 `new-task → new-agent`；新建弹窗首字段为 Agent 且默认小派，下拉顺序符合排序；选 archivist 建任务后再次打开下拉，archivist 升到 review-bot 之前；新建任务出现在聚合列表并带对应 agent chip；新增 Agent 进入「为 Agent 命名」建档面；无 pageerror。新增纯模型/排序单测（`agent-ranking.test.ts` 4 例、`task-rail-model.test.ts` 5 例）；agent+work-tree+conversation 56 测试通过，ui-system tsc 维持 13 个既有基线错误。

> **v1.5 变更说明**：上述双 tab（尤其 Agents 一级树）在同日经 owner 复核后取消，权威口径以下一节 §12.14 为准；本节保留为决策历史，不再作为施工依据。

#### 12.14 v1.5 修订：取消 Agents 入口，全部统一到小派单一任务轨（owner 收口）

**决策**：Agent 是**执行者/归属维度**，不是小派 rail 的一级导航轴（与 §12.12.6 一致）。v1.4 引入的「Agents」tab 把 agent 重新抬成导航入口，与「整体统一到小派」相悖，故删除该入口及其树形视图。

**唯一 rail 结构**：

- 头部 `NavRailHeader` 不再有 `Segmented` 模式切换，也不再有「新增 Agent」菜单项；左侧为静态标题「任务」（`list-todo` 图标 + `agent.nav.tabTasks`），右侧依次为搜索、`+`（直接打开 `NewTaskDialog`，`actionId=agent.nav.new-task`）。
- 主体常驻 `TaskListRail`：`buildTaskList` 的跨 agent 扁平、状态排序列表；每行保留 agent chip（头像+名）与目录 chip；搜索同时匹配任务标题与 agent 名，等价覆盖「按 agent 找任务」。
- 新建任务仍在第一步选择 agent（`rankAgents` 排序：小派恒第一 → pinned → 最近使用），`handleCreateTask` 写 `agentId` + `touchAgentUsage` 并同步 `selectedAgentId`。

**删除清单（无平行残留）**：`AgentTaskTreeRail`、`buildAgentTaskTree`/`AgentTaskGroup`/`BuildAgentTaskTreeInput`/`agentNodeId`、`NavRailHeader` 的 `RailPrimaryMode/mode/onModeChange/onNewAgent`、i18n key `agent.nav.tabAgents/modeSwitch/newAgent/newMenu/newConversation/newTask`（中英同步）、CSS `.pa-nav-tabs/.pa-nav-subnav/.pa-agent-root*`、对应 2 个树模型测试用例。

**保留的边界（刻意不删）**：多 agent 数据模型、`AgentRoster` 头像栏及其建档/资料/删除、`NewTaskDialog` 的 agent 选择器与 `rankAgents/touchAgentUsage` 全部保留。它们是 agent 的**管理与分派**面，不是 rail 的「Agents 入口」：小派专属入口 `state=peer` 经 `peerLocked` 已隐藏 roster；多 agent 原型入口 `state=agent` 仍可经头像栏管理 agent。若后续要求连头像栏/多 agent 切换也彻底移除、产品上只留小派一个 agent（常驻 peerLocked 形态），属于更大的数据/IA 收敛，需另开决策。

**验收证据（2026-12-19，真实 Chromium）**：`state=peer` 与 `state=agent` 两入口的 rail 头部均只有「任务」标题 + 搜索 + `+`，无「Agents」tab/分段控件；`+` 直接打开新建任务弹窗且首字段为 Agent（默认小派）；统一列表仍展示跨 agent 任务与 chip、搜索可按 agent 名过滤；`state=agent` 左侧 agent 头像栏与建档能力保持不变；无 pageerror。`task-rail-model` 3 例、`agent-ranking` 4 例、work-tree 10 例通过；ui-system tsc 仍为 13 个既有基线错误（本次改动文件 0 新增）；`agent/hooks.test.ts` 3 个 `bounded overlay size` 失败为未改动的几何公式旧断言，属既有基线。

**行密度与行内操作（同日 owner 反馈 refinement）**：任务行不再把 agent 名、超长工作目录名、进度全部平铺（旧版每行 3–4 行、目录 chip 换行导致排版散乱）。现收敛为**单行**：勾选 + 任务名（截断）+ hover/focus 才显现的「…」；agent、工作目录（含完整路径）、状态、进度条、更新时间全部移入 **hover 浮动卡**（复用 portal `Tooltip` 富内容 + `pa-task-hovercard` 卡片样式，定位带视口钳制/翻转）。两类列表的「…」菜单**功能严格不同**：任务菜单 = 标记完成/重新打开、打开工作目录（真实调用 `workbenchState.openFileLocation` 在 Workbench 文件工具打开）、删除任务（ledger 新增 `removeTask` + 删除确认 Dialog）；agent 菜单 = Agent 资料、删除 Agent（系统所有的小派无删除）。真机验证：行高约 30–34px、行内 chip 数为 0；hover 卡正确显示 agent/目录全路径/状态/20% 进度；任务菜单三项与 agent 菜单两项无重合；菜单内完成使该行加 `is-done`+删除线并沉底；删除确认后 12→11；打开目录唤起 Workbench 并定位到对应 worktree 路径；无 pageerror。

**死代码清理（同日）**：旧「工作树/时间线」双视图的 `WorkTreeRail.tsx` 在单轨化后已无任何挂载点，删除；其唯一仍被复用的 `CheckControl/StatusDot` 抽到独立 `check-control.tsx`。一并删除零引用的 `useWorkTreePreference.ts`（旧 tree/timeline localStorage 偏好）、只服务旧视图的 CSS（`.pa-wt-label/stack/text/dir/chips/agent/glyph/metric`）与 i18n key（`workTree.viewTree/viewTimeline/treeLabel/tasks/topics/switchLabel`，中英同步），以及新读模型中被数值 `progress` 取代的 `TaskRailRow.metric`。`buildWorkTree.ts` 与其 10 个单测**有意保留**：`task-rail-model` 仍复用其中 `resolveWorkspace/taskNodeId/taskStatusRank/taskTone/WorkTreeTone`，树聚合函数作为纯投影模型留待多 agent 树/协作复用。删除后 ui-system tsc 仍为 13 个既有基线错误（本次文件 0 新增），work-tree/ranking 17 测试通过。

#### 12.15 v1.6 修订：恢复小派内的 Agents 视角（纠正 v1.5 的过度删除）

**口径澄清**：owner 说的「agents 入口不要了」指**外壳一级主导航里那个与小派并列的独立 Agent 模块入口**（原型 `DesignDirections` 的 `RAIL_NAV.agent`、生产桌面 `AppSideNav` 的 `primary-nav.agent`），目标是把 Agent 能力**统一收进小派**；**并不要求删除小派 rail 内部的 Agents 视角**。v1.5 把后者误删，导致小派只剩任务，本版恢复。

**最终 IA（小派一个 rail、两个视角）**：

- 头部恢复 `任务 / Agents` 分段切换（`RailPrimaryMode='tasks'|'agents'`，状态在 `AgentFeature.railMode`）。
- **任务视角**：`TaskListRail` 跨 agent 紧凑单行聚合（v1.5 成果保留：hover 卡、任务菜单）。
- **Agents 视角**：新增 `AgentTaskRail` + 恢复 `buildAgentTaskTree`。agent 根按 `rankAgents` 排序（小派恒第一→pinned→最近使用），显示头像/名/pin/任务计数与 agent「…」菜单（`Agent 资料`、`删除`，系统所有的小派无删除，删除带确认 Dialog）；其下任务为二级叶，直接复用导出的 `TaskRow`，因此任务叶同样具备紧凑行、hover 卡与任务专属菜单——两类菜单功能不重合。
- `+` 按当前视角语境动作：任务视角打开 `NewTaskDialog`，Agents 视角进入新建 Agent 建档面（`openNewProfile`）；搜索对当前视角生效（Agents 视角按 agent 名/任务标题过滤并自动展开命中组）。
- 小派专属入口 `state=peer`（`peerLocked`，原本隐藏独立 `AgentRoster` 列）现在也能在 rail 内切到 Agents 视角管理/查看所有 agent，不再依赖 `state=agent`。

**外层入口收敛（进展见 §12.16）**：原型一级导航的独立 Agent 项已在 v1.7 删除；生产 `AppSideNav` 的 `primary-nav.agent` 因契约/gate 锁定且小派 Agents 视角未落地，经 owner 决定随 desktop 统一 rail 改造一起删除/迁移。

**验收证据（2026-12-20，真实 Chromium，`state=peer`）**：头部含「任务/Agents」两段，默认任务 12 行；切到 Agents 后 4 个 agent 根顺序 `小派, workspace-runner, review-bot, archivist`、12 个任务叶；workspace-runner 菜单为 `Agent 资料/删除`（小派仅资料）；Agents 内搜 `runner` 仅命中 workspace-runner 组；`+` 在两视角分别为 `agent.nav.new-task` / `agent.nav.new-agent`；切回任务正常；无 pageerror。`task-rail-model` 5 例（含恢复的 2 个树分组用例）通过，agent 目录 70 通过、仅 3 个既有 hooks geometry 基线失败；ui-system tsc 仍 13 个既有基线错误、本次文件 0 新增。

#### 12.16 v1.7：删除原型外壳一级 Agent 入口；生产入口随 rail 改造收敛

**已执行（原型）**：从 `DesignDirections.tsx` 的 `RAIL_NAV` 移除 `{ icon: Bot, key: 'agent' }` 并清理仅用的 `Bot` 导入。原型一级轨 target 由 `peer/chat/agent/moments/...` 变为 `peer/chat/moments/market/settings`（搜索与设置为固定槽）。Agent 能力的主入口变为小派 rail 内的「Agents」视角（§12.15），信息架构上不再有与小派并列的独立 Agent 一级模块。

**刻意保留（不是漏删）**：

- `railTab='agent'` pane 与 `state=agent` / `next-agent` URL 深链：该 pane 同时承载 `surface=computer-use` 的 `ComputerUsePrototypeScene` 与 `surface=event-bus` 的 `PluginEventPrototype`，不能随导航项一起删。
- 命令面板 `create-agent`、全局搜索 `page-agent`、`MarketPane onOpenAgent`、Settings「事件实验室」、replay navigation、Ctrl/Cmd 快捷键等**次要/上下文直达路径**仍 `setRailTab('agent')`；它们不是一级导航轨入口，且指向仍存在的表面。是否把这些也统一改投小派 Agents 视角，留待后续入口收敛。
- 生产桌面 `AppSideNav` 的 `primary-nav.agent` **本轮不删**（owner 2026-12-20 确认）：`apps/desktop/src/modules/navigationOwnership.test.ts` 以源码契约锁定一级顺序 `['search','peer','chat','agent','moments','settings']` 与 bot 锚点；必需验收 gate `tooling/acceptance/gates/desktop/primary_navigation_e2e.py`（GATE_ID `desktop-primary-navigation-e2e`，desktop-shell capability 的 required gate）点击 `[data-pt-primary-nav="agent"]` 并断言 `[data-pt-agent-workbench]`、agent 菜单/资料/chat-frame 与 `#/agent`（旧的独立工作台旅程已收敛为当前 Peer Agents 旅程）。在生产小派 Agents 视角落地前硬删会使该 required gate 失败并让通用多 agent 主路径仅余快捷键/搜索可达。**收敛条件**：desktop 落地统一小派 rail（含 Agents 视角）时，同一变更内删除 `AppSideNav` agent 锚点、更新 `navigationOwnership` 顺序契约、把 e2e gate 的 agent 步骤迁移到小派 Agents 视角（或改投 `peer`）。

**验收证据（2026-12-20，真实 Chromium，`state=peer`）**：`nav.sk-rail [data-rail-target]` = `[peer, chat, moments, market, settings]`，`[data-rail-target="agent"]` 计数 0、peer 项仍在；小派内 Agents 视角仍渲染 4 个 agent 根；无 pageerror。ui-system tsc 维持 13 个既有基线错误、`DesignDirections.tsx` 0 新增；agent 目录 70 通过（3 个既有 hooks geometry 基线失败）。

#### 12.17 v1.8：Agent 能力向小派的对账结果与待拍板项

**已在小派内有明确归宿（本轮补齐断链）**：

| 原 Agent 表面能力 | 小派内新位置 |
|---|---|
| Agent 列表/选择（花名册点行进对话） | Agents 视角 agent 根；名字/对话图标/菜单「打开对话」`selectAgent` |
| 历史会话/话题（原 WorkTree/TopicRail） | Agents 视角每个 agent 根下的 `#` 会话叶，点击 `conversation.select(id, ownerId)` 开线程 |
| 任务列表/状态/进度 | 任务视角 + Agents 树根下勾选叶；hover 卡详情 |
| 新建 Agent / 建档 | Agents 视角 `+` → `openNewProfile`；菜单资料/删除 |
| Agent 资料 + 身份(SOUL/AGENTS) + 扩展(Skills/MCP) | agent 菜单「Agent 资料」→ `AgentProfile`（peer 模式对任意 agent 可用） |
| 删除 Agent（确认） | agent 菜单（系统所有的小派无删除） |
| 打开工作目录 / Workbench（文件/浏览器/终端/分支/记忆/总结） | 任务菜单「打开工作目录」→ Workbench 文件工具；对话内 Workbench 全工具 |
| 新建任务（选 agent+目录） | 任务视角 `+` → `NewTaskDialog` |
| 任务完成/重开/删除 | 任务行勾选 + 任务菜单（删除带确认） |
| 搜索（会话/任务/agent 名） | rail 搜索，两视角共用，Agents 下跨三类命中并自动展开 |

真机（`state=peer`）：Agents 视角 13 个会话叶 + 12 个任务叶、4 个 agent 根，根计数为会话+任务总数（14/9/1/1）；点会话加载真实线程（约 16 个消息节点）；搜索关键词命中会话并只展开对应 agent 组；无 pageerror。tsc 仍 13 个既有基线、本次 0 新增；agent 目录 70 通过（3 个既有 hooks geometry 基线失败）。

**拿不准、需 owner 拍板（未擅自实现）**：

1. **会话在 rail 里的组织形态**：本版采用「会话 + 任务」都挂在 Agents 树的 agent 根下（最贴近原 Agent 入口的树形形态，已实现）。备选：① 头部再加第三个「对话」视角，做跨 agent 的会话流；② 会话仍只归外壳「消息」模块、Agents 树只留任务（v1.3 旧口径）。若更想要独立「对话」tab 或回退会话叶，可快速调整。
2. **置顶(Pin)切换**：原型里 `AgentRecord.pinned` 仅种子/排序展示，旧花名册也没有「置顶/取消置顶」操作入口；当前 Agents 菜单未加。是否补一个 pin 开关（并持久化到 `lastUsedAt` 同级偏好）？
3. **高级/小众表面的归属**：`computer-use`、`event-bus`(PluginEventLab)、`AgentCapabilityInventoryPanel`、多 agent 协作编排(Warren 式 supervisor/fan-out/投票)目前只在 `state=agent`/URL/命令面板可达。按「高级能力插件化、不进原生主路径」的方向，建议这些走 §插件注入点提案（`ep.workbench.tool`/`ep.task.action`/`ep.agent.collaboration`），而不是搬进小派核心 rail；是否认可此分工？
4. **生产 desktop 收敛节奏**：`AppSideNav` agent 入口与 `navigationOwnership`/e2e gate 仍锁定，按 v1.7 决策随生产小派 rail 落地一并迁移；本轮仅原型。

#### 12.18 v1.9 落地：对话=任务的统一工作项 + 默认无勾选 + 显式管理模式

**owner 裁决（2026-12-21）**：① 对话与任务没有实质区别；② 默认不要显示勾选，进入即面对删除/挪动不合理；勾选必须有清晰的下一步；③ 高级表面插件化分工认可；④ 生产随 rail 改造节奏认可。

**实现**：

- 新增 [work-item-model.ts](../../../../packages/prototypes/shared/ui-system/agent/work-tree/work-item-model.ts)：`WorkItem { key:'task:<id>'|'topic:<id>', kind, title, agent, done, tone, taskStatus, rank, time, progress/workspace/messageCount... }`；`buildWorkItems` 合并 task ledger 与 conversation topics，统一按 `taskStatusRank` + 时间倒序 + 稳定索引排序与查询；`groupWorkItemsByAgent` 按 `rankAgents` 顺序分组。
- 新增 [WorkItemRow.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/WorkItemRow.tsx)：默认渲染为干净行——无复选框，左侧仅在 blocked/waiting/done 时显示 7px 状态点；整行点击 `onOpen`（topic→`conversation.select(id,agentId)`，task→切到所属 agent 会话）；hover 才显现「…」菜单（打开 / 标记完成·重新打开 / 打开工作目录[任务] / 删除，删除走确认 Dialog）；hover 富卡统一展示 agent、目录、状态、进度/消息数、更新时间。
- 管理模式：[NavRailHeader](../../../../packages/prototypes/shared/ui-system/agent/work-tree/NavRailHeader.tsx) 新增 `list-checks` 管理开关；进入后每行出现复选框，底部 [ManageActionBar](../../../../packages/prototypes/shared/ui-system/agent/work-tree/WorkItemRow.tsx) 显示「已选 n 项」+「标记完成 / 删除 / 完成」。选择态为 `Set<string>`（稳定 key），批量经 `itemByKey` 解析后按 id 调用 `toggleDone/removeTask/conversation.discard`，不依赖索引；切换视角或退出自动清空选择。操作条在 238px 窄栏改两行布局，避免被右侧缩放手柄遮挡。
- [TaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/TaskRail.tsx) 与 [AgentTaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/AgentTaskRail.tsx) 均改为消费 `WorkItem[]` + `WorkItemRow`，两视角观感/交互完全一致；Agent 根行保留 agent 专属菜单（打开对话/资料/删除）。
- 删除被取代的 `check-control.tsx`、`buildAgentTaskTree/AgentTaskGroup` 及其 2 个测试、旧 `.pa-wt-check/.pa-wt-dot/.pa-topic-row` CSS；新增 `work-item-model.test.ts` 3 例。

**验收证据（2026-12-21，真实 Chromium，`state=peer`）**：默认「任务」视角 25 个统一工作项、`[data-pt-work-check]`=0、无旧 hash 叶；头部有管理入口。进入管理后 25 个复选框、操作条显示「已选 0 项」且完成/删除禁用；选 2 个任务→「已选 2 项」、2 行高亮；批量完成后该行 `is-done`；批量删除后两个 key 均从 DOM 移除、计数归零；退出管理后复选框与操作条消失。Agents 视角 4 个 agent 根、统一工作项（删除 2 项后 23）、默认无复选框。单行菜单：任务=`打开/标记完成/删除`（完成即时 is-done），对话=`打开/删除`。无 pageerror。ui-system tsc 维持 13 个既有基线错误、本次 0 新增；agent 目录 73 通过（新增 3 模型测试），仅 3 个既有 hooks geometry 基线失败。截图：`v19-unified-default.png`、`v19-manage-bar.png`、`v19-agents-unified.png`。

#### 12.19 v1.10 落地：根行内聚对齐、置顶闭环、物料原语纠偏（owner 真机评审）

**owner 裁决（2026-12-21）**：① 根行「名字—数量—置顶—操作」太远且不对齐；② 置顶 icon 是死的，没有置顶/取消置顶闭环；③ 每个功能点必须确认闭环；④ 必须按物料架构（`packages/ui` 原语）盘点，不得在 app 层重造。布局二选一裁决为「**计数贴名字、操作成列**」；小派裁决为「**固定首位、不可取消**」。

**根因（真机几何测量，非观感猜测）**：

- `.pa-agent-node__name` 旧规则 `flex:1 1 auto` + 按钮 `width:100%`，名字吸收全部剩余空间，把 pin/计数/操作整组顶到最右；栏越宽、名字越短，名字与计数间的峡谷越大（owner 截图在拉宽栏下最明显）。
- pin 仅在 `agent.pinned` 时渲染为一个非交互 `<Icon>`（[AgentTaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/AgentTaskRail.tsx) 旧 L65），无 onClick、无菜单动作；`pinned` 只影响种子排序，没有任何写入路径。未置顶行缺 pin 槽，计数列左右错位。
- 管理态勾选是手写 `role=checkbox` + 自绘方框，属于 app 层重造 primitive；物料已有 `Checkbox`（composite `AgentTopicRail` 选择态即用 `Checkbox presentation="row"`）。

**实现**：

- [AgentTaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/AgentTaskRail.tsx) 的 `AgentRootRow` 改为 `头像 · 名字 · 计数` 左成组、右侧 `.pa-agent-node__actions` 固定操作列（pin / 对话 / 更多）。名字改 `flex:0 1 auto; min-width:0`，仅在极窄栏省略号；计数紧跟名字（真机 name→count 间隙恒为 6–7px）。操作列 `margin-left:auto`，三个 `IconButton` 同为 compact 28px 槽位，四行的 pin/chat/menu x 坐标完全一致（断言 ≤1px）。
- 置顶闭环：普通 agent 渲染物料 `IconButton`（`actionId=agent.rail.pin.<id>`、`aria-pressed`、label 在 置顶/取消置顶 间切换；未置顶 hover 显现、已置顶松绿常显），溢出菜单首项为同一动作；`AgentFeature.toggleAgentPin` 写入 `agents[].pinned`（systemOwned 防护），`rankedAgents` 重算顺序——置顶带内按 `lastUsedAt` 降序。小派（systemOwned）固定首位，**2026-12-22 起不再渲染 `agent.rail.pin-fixed.<id>` 禁用内联钮**：该禁用钮受物料 disabled 透明度影响会在静止态常驻（覆盖行 `opacity:0` reveal 规则），而对话/菜单仍透明占位，宽 rail 下成为孤立、看似“居中”的图钉；固定身份已由系统 P 标记与首位排序表达，菜单亦不含置顶项。i18n `agent.agentRow.pinFixedReason` 保留为语义文案。
- [WorkItemRow.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/WorkItemRow.tsx) 管理态改用物料 `Checkbox`（`checked/onCheckedChange`），外包 `.pa-wi-check-slot` 仅做定位与点击隔离；删除自绘 `.pa-wi-check*` CSS。
- i18n 新增 `agent.agentRow.pin/unpin/pinFixedReason`（中英双字典同步）；[agent.css](../../../../packages/prototypes/shared/ui-system/agent/agent.css) 重排根行几何与 pin 显隐/激活色（松绿 token，不写死颜色、不覆写 `.pt-*`）。
- 物料守卫：本轮未新增 `.pt-*` app 选择器（pin reveal 用 `.pa-agent-node:hover`），`primitive-layer-guard` 的 agent.css `.pt-*` 计数与改动前同为 146（全分支既有未入 baseline 债务，含无关 plugin-market，未擅自 `--update` 基线）。

**闭环盘点（本 rail 面，代码 + 真机）**：任务/Agents Segmented、搜索过滤/Esc 关闭、管理开关/物料勾选/批量完成·删除/退出、行点击打开、行菜单（打开/完成·重开/打开工作目录/删除+确认）、agent 根（展开折叠/名字进对话/对话钮/菜单 对话·资料·置顶·删除+确认）、`+` 新建任务弹窗、Agents 视角 `+` 建档（填名→创建→入列）、菜单进资料→返回，均有真实 handler 与可见结果；pin 为新增闭环。

**验收证据（2026-12-21，真实 Chromium + Playwright，`state=peer`，1600×1000 与 1440×900）**：`/tmp/verify-v11-closure.mjs` → `V11_CLOSURE_PASS`（30 项）：默认与拖宽至 440 下 name→count 间隙均 7px、操作列右缘/pin/chat x 四行对齐误差 0；reviewer 置顶后顺序 `[小派, reviewer, dogfood, archivist]`、按钮 `aria-pressed=true`/label=取消置顶，取消后复原；菜单置顶/取消同样生效；小派 pin `aria-disabled=true` 且 title=「「小派」是默认助手，固定在首位，不能取消置顶。」、点击不移位、菜单仅 `打开对话/Agent 资料`；管理态 25 个物料 checkbox、无 `.pa-wi-check`，选 2 →「已选 2 项」；按行完成→该行 `is-done`、重新打开→清除；打开工作目录→`[data-pt-wb-panel]` 出现；搜索「钢琴」→2 项；新建任务弹窗打开；全程无 pageerror。`/tmp/verify-v11-agent-flow.mjs` → `V11_AGENT_FLOW_PASS`（7 项，含新建「测试员小甲」入列、资料菜单往返）。tsc ui-system 仍 13 个既有基线错误、本次文件 0 新增；agent vitest 71 passed / 3 既有 hooks geometry 基线失败。截图：`.local/reports/v11-agents-default.png`、`v11-agents-wide.png`、`v11-pin-active.png`、`v11-manage-material-check.png`、`v11-rail-hover-reviewer.png`、`v11-rail-pinned-reviewer.png`、`v11-rail-hover-peer.png`。

**遗留与边界**：① 新统一 rail（`AgentTaskRail/WorkItemRow`）尚未在 prototype ledger 注册为独立 surface——注册要求 `packages/ui` 物料 presentationRoot + `apps/` 生产适配器，属生产落地切片；**生产落地执行模型见 [execution-plans/20261221-unified-agent-rail-production-landing.md](execution-plans/20261221-unified-agent-rail-production-landing.md)（含源级现状核查：跨 agent `AgentTask` 列表后端已就绪，主要缺口在跨 agent 会话富聚合、pin 写入/接线（Rust 本地记录或 L1 config 两套半成品）、物料提升与含 12 个 spec 的导航/gate 切除）**。本轮反馈绑定的是未注册 draft 原型面，未伪造写入已确认的 `desktop-agent-topic-rail`（composite `AgentTopicRail` 本轮未改）。② ~~置顶/建档为内存 mock，刷新复位~~ **v1.10 同日补齐原型层持久化**：新增 [agent-registry-storage.ts](../../../../packages/prototypes/shared/ui-system/agent/agent-registry-storage.ts)，以版本化 key `peers.ui-system.agent.registry.1`（与 `conversations.1` 同一范式、try/catch、损坏回退种子、强制保留 systemOwned 小派）持久化整个注册表；`AgentFeature` 懒加载恢复 + 变更写入，pin/建档/删除/改名/最近使用在刷新后保持（`/tmp/verify-v11-persist.mjs` → `V11_PERSIST_PASS`：置顶顺序、新建「持久化小甲」、删除 archivist 均扛过 reload），纯函数 6 例测试。这仍是**设备本地演示态**，不是生产真值；跨设备/多端一致性与权威存储随生产 AgentRegistry（Proto + Station）落地。任务 ledger 仍为内存 mock，故任务完成态刷新复位（与本轮前一致），如需也持久化应与任务存储一起做，避免半套状态。③ 默认 238 栏下长 agent 名（workspace-runner/review-bot）按北星压缩语法省略号（有 title），拖宽即全文；紧凑槽位用物料最小 compact 28px，未从 app 层缩 primitive。④ WorkItemRow 点击面仍是自定义 span（键盘可经「…」菜单到达打开），下一阶段可按 composite 范式迁移为物料 `Button fullWidth` 行。

#### 12.20 v1.11 落地：hover 卡去重父级身份 + 以最新动态为主体（owner 真机评审）

**owner 裁决（2026-12-22）**：Agents tab 下话题卡又重复显示父级 Agent「P 小派」，而该信息已由树上的父根行表达，属多余信息；卡片必须尽可能展示最新信息，不能只有静态「对话 / N 条消息」。

**信息去重原则（按当前 IA 上下文判定，而非全局隐藏归属）**：同一身份在卡片锚定的上下文里已可见时，卡片不再重复；跨 Agent 聚合、缺少归属上下文时保留。因此：

- Agents 视角（`AgentTaskRail`，卡片锚在某个 agent 根之下）给 `WorkItemRow` 传 `showAgentIdentity={false}`，hover 卡不渲染头像 + agent 名行；任务视角 `TaskListRail` 跨 agent 聚合，默认 `showAgentIdentity=true`，保留归属。
- 归属、目录、状态、进度、消息数等元数据仍保留，但降级为标题之下的次级信息与卡脚；卡片主体新增「最新动态」。

**最新动态投影（读模型，不新造数据源）**：

- [work-item-model.ts](../../../../packages/prototypes/shared/ui-system/agent/work-tree/work-item-model.ts) 新增纯函数 `latestMessagePreview(messages)`（取最后一条有正文的消息；助手未答时即最后一条用户提问，流式开始后随增长正文更新）与 `toPlainPreview`（剥离 markdown 围栏/链接/强调/标题/列表符号，但保留 `client_id`、`oauth-scope` 等标识符字符与连字符；折叠空白、截断 160 字加省略号）；`WorkItem` 增加 `latestPreview?` / `latestRunning?`，`buildWorkItems` 增加 `latestByKey`（按 `topic:<id>` 索引）。
- [AgentFeature.tsx](../../../../packages/prototypes/shared/ui-system/agent/AgentFeature.tsx) 用 `conversation.sessions[sessionKey(agentId, topicId)]` 投影 `latestByKey`，依赖 `conversation.sessions`，故流式 chunk 到达即重算，卡片实时更新；`latestRunning = Boolean(session.running)`。
- 任务的最新动态取 `Task.nextStep`（[task-rail-model.ts](../../../../packages/prototypes/shared/ui-system/agent/work-tree/task-rail-model.ts) 透传），不再只显示静态状态。
- [WorkItemRow.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/WorkItemRow.tsx) 卡片在标题下渲染 `[data-pt-work-card-latest]` 两行截断摘录；运行态卡脚状态改显 i18n `agent.workItem.running`（中「进行中」/英「Running」）并加松绿脉冲点（`prefers-reduced-motion` 关动画）。样式仅在原型作用域 [agent.css](../../../../packages/prototypes/shared/ui-system/agent/agent.css) 新增 `.pa-task-card__latest/__pulse`，未改共享物料。

**验收证据（2026-12-22，真实 Chromium + Playwright，`state=peer`）**：Agents 视角 hover `topic-piano-stress` / `topic-piano-density`，卡内 `.pa-task-card__agent` 计数 0、`[data-pt-work-card-latest]` 文本与可见会话最后一条实质消息逐字一致（`hover-card-latest.png`、`hover-card-agents-narrow-900.png`）；任务视角卡保留「P 小派」归属与 nextStep 预览（`hover-card-tasks.png`）。在 piano-density 发送唯一探针后重悬停，卡片预览由旧结论变为引用该探针的新流式回复、`data-running="true"`（`hover-card-after-send.png`），证明随 session 实时更新。900 宽下卡片 `right=539 < 900`、`documentElement.scrollWidth=900` 无横向溢出；全程 0 pageerror。新增 `work-item-model.test.ts` 6 例与 `WorkItemHoverCard.test.tsx` 4 例；agent 全量 109 passed / 3 既有 `hooks.test.ts` geometry 基线失败；ui-system tsc 仍 12 个既有基线错误，本次改动文件 0 新增。台账 `desktop-agent-topic-rail` feedback `feedback-b35d9065bd7d41e7d41ff823` 走 ui-review(rev16) → Agent philosophy admit。

**边界**：最新预览是设备本地会话投影，生产落地时应由跨 agent 会话富聚合（见 §12.19 遗留①的执行模型）提供「每个话题最后一条实质消息 + 运行态」的权威字段，前端不自行推断；本规则（上下文冗余去重 + 最新动态为主体）随 `AgentTopicRail` 物料化一并迁入生产卡片。

#### 12.21 v1.12 落地：Agent 详情同页替换会话区，返回精确回到来源会话（owner 真机评审）

**owner 裁决（2026-12-22）**：Agent「资料/详情」不要做成另一页；应在同一页只替换会话区、保留左侧任务/Agents 树。点返回必须回到打开详情前所在的那个 Agent 的那个具体会话，不能跳到第一个；切换不得是卸载重挂式的“刷新”。

**旧实现的两个违背点**：① `surface==='profile'` 时 `renderTopicRail()` 被 `isChat` 条件卸载，profile 占满 rail 右侧全部宽度，视觉上像跳到独立页（owner 截图）；② `renderSurface()` 在 profile 与 chat 间二选一，进入 profile 会卸载 `ConversationWorkspace/ConversationPane`，返回时重挂、滚动与局部状态复位；返回仅 `setSurface('chat')`，依赖 `selectedByAgent[agentId]` 的默认选中，跨 Agent 打开资料或持久化选中缺失时会落到该 Agent 的第一个话题。

**实现（[AgentFeature.tsx](../../../../packages/prototypes/shared/ui-system/agent/AgentFeature.tsx)）**：

- **同页替换、rail 常驻**：rail 渲染条件由 `isChat` 改为 `isChat || isProfile`；profile 渲染在 `.pa-conversation` 会话列内，几何上紧贴 rail 右缘（实测 1440 宽 rail right=298、profile left=298；900 宽 profile right=900、`scrollWidth=900` 无溢出）。
- **显式来源上下文**：`openProfile(id)` 在改 `selectedAgentId/surface` 前把 `{ agentId: selectedAgentId, topicId: conversation.topicId }` 存入 `profileReturnRef`；`closeProfile()` 先 `setSelectedAgentId(back.agentId)` 再 `conversation.select(back.topicId, back.agentId)`，最后回 chat。这样即使资料属于另一个 Agent、或 `openProfile` 改写了选中 Agent，返回仍精确落到来源会话；新建 Agent（`openNewProfile`）清空该快照，保持其原创建流。
- **保活而非重挂**：会话区改为常驻的 `.pa-conversation__keep` 包裹层，profile 打开时仅 `display:none`，`ConversationWorkspace` 及其消息滚动节点不卸载（真机在滚动节点打探针，往返后探针仍在）；进入前记录 `.pa-message-list.scrollTop`，返回后 `requestAnimationFrame` 恢复，实测 1500→1500。CSS 仅加 `.pa-conversation__keep/__detail` 高度链与 `> * { flex:1; min-height:0 }`，未改共享物料。

**验收证据（2026-12-22，真实 Chromium + Playwright，`state=peer`，1440×1000 / 900×900）**：在「OAuth 授权长弧·60 轮压力」滚到 scrollTop=1500 后开小派资料：rail 宽 238 仍在、profile 左缘=298 紧贴 rail、chat 包裹 `display:none` 但 `.pa-message-list` 仍挂载且探针保留；点返回后标题/`is-current=topic:topic-piano-stress` 不变、scrollTop=1500、profile 卸载。跨 Agent：先开 `dogfood real worktree`（agent-dogfood），再开小派资料并返回，仍回到 `topic:topic-dogfood`。900 宽 profile 298→900 无横向溢出，返回标题正确；全程 0 pageerror。截图 `.local/reports/audit/profile-inline.png`、`profile-back-restored.png`、`profile-cross-back.png`、`profile-inline-900.png`。agent vitest 109 passed / 3 既有 geometry 基线；ui-system tsc 12 既有基线、AgentFeature 0 新增。台账 feedback `feedback-1759b76f15b47919d9b1f44a`。

**边界**：保活与来源快照是原型编排层的本地状态；生产落地时详情应作为统一 rail 的“会话区内叶”（与 §12.19/§12.20 同一生产切片），由路由/视图栈持有来源位置，而非依赖组件保活；跨端返回语义需由生产导航契约保证。

#### 12.22 v1.13 落地：抽取唯一通用 `CatalogRailHeader`，chat / 小派同一头部框架（owner 真机评审）

**owner 裁决（2026-12-22）**：小派 rail 的搜索不得是覆盖在 tabs/图标之上的浮动胶囊；整个目录 rail 头部框架必须与通用聊天 rail 一致，且**只允许一份实现**，不能 chat、agent 各写一套相同的头部/搜索几何。

**根因**：聊天 `ChatRail` 与小派 `NavRailHeader` 各自维护了一套 52px 头行、tabs、搜索按钮与展开输入；小派为规避高度变化曾把搜索做成 `.pa-nav-search-pop` 绝对定位浮层，导致背后 tabs/图标透出，与聊天的“同一行内替换”不一致。这是同一 concern 的两个真相，违反单一真源。

**实现（单一真源在 composite）**：

- 新增 [CatalogRailHeader.tsx](../../../../packages/ui/composite/src/catalog-rail/CatalogRailHeader.tsx) + `catalog-rail-header.css` + 单测，从 `@peers-touch/ui-composite` barrel 导出。契约：固定 `height:52px; padding:12px 2px 4px`（内容 36px，对齐北星锁定的 `.sk-chat-subnav` 36px / 选中钮 28px / 12px）；idle 为可选 `Segmented` tabs（flex-1）+ 内置搜索 tile + `actions` 槽；search open 时**同一 `<header>` 内**把 tabs/actions 替换为 `TextField` + close tile，非 absolute/fixed 浮层，故头盒与列表首行零位移；Esc/close 走 `onCloseSearch`；compact 仅在 idle 用 `compactNode`，search open 始终优先字段（容器开搜索前先展开 compact rail）。
- 统一测试/ e2e 钩子：根类 `pt-catalog-rail-header` + 调用方 `className`（`sk-rail-header` / `pa-nav-header`）；默认值属性统一为 `data-rail-search-value`（与 north-star 锁定的聊天 oracle 同名，agent 不再用另一套属性名）；`searchActionId/closeActionId`、`tabsClassName` 透传，保留 `sk.rail-search*`、`agent.nav.search*`、`sk-chat-subnav`、`pa-nav-subnav` 等既有权限/几何钩子。
- [NavRailHeader.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/NavRailHeader.tsx) 改为薄配置层，只提供任务/Agents tabs、管理与新建 `actions`、`agent.nav.*` id 与 `pa-nav-tile` 配色；删除本地头部/搜索几何与 `.pa-nav-search-pop*` 浮层及 keyframes。
- [ChatRail.tsx](../../../../packages/prototypes/shared/ui-system/chat/ChatRail.tsx) 改为消费同一组件；删除重复的 `.sk-rail-header/.sk-rail-tabs/.sk-rail-search*/sk-rail-search-in` 几何（保留 `.sk-chat-subnav` 宽度契约与 `.sk-rail-new` 表面配色）。
- 旧浮层符号 `pa-nav-search-pop` / `pa-nav-search-in` 与 `sk-rail-search-in` 全仓零活引用；`visibleSearch` 本地变量删除。

**验收证据（2026-12-22，真实 Chromium + Playwright，1440×900 与 900×900）**：chat 与 `state=peer` 小派头部均为 `pt-catalog-rail-header`，高恒 52；subnav 高 36、选中钮高 28、字号 12 两边一致；搜索 `<input data-rail-search-value>` 都在同一 header 内（input top18/bottom42，两边完全相同）、`position:static`、纵向落在 header 盒内；无 `.pa-nav-search-pop`、无 `[data-chat-search-dropdown]`。开合前后 chat 首行 `rowTop=87.5`、agent `rowTop=54` 均不变（零位移）。chat 输「种子交换」过滤为 1 行（种子交换群），Esc 与 X 均关闭并清空；agent 输不存在串工作项 0、输「周末」命中 1，Esc 关闭恢复 25 项。900 宽两边 `scrollWidth=clientWidth` 无横向溢出；干净加载 0 个 4xx/5xx、0 pageerror。截图 `.local/reports/audit/catalog-header-chat-idle.png`、`catalog-header-chat-search.png`、`catalog-header-agent-idle.png`、`catalog-header-agent-search.png`、`catalog-header-agent-900.png`、`catalog-header-chat-contacts-search.png`。composite vitest **172 passed**（含新增 8 个 CatalogRailHeader 用例）；agent 套件 109 passed / 3 个既有 `hooks.test.ts` geometry 基线失败（与本次无关）；ui-system tsc 仍 12 个既有基线错误、`NavRailHeader/ChatRail` 0 新增；composite tsc 0 错误。官方 `north-star.suite.json` 经 `evaluate-specimens.mjs` 对 3201 实跑（177 场景）：本次头部契约相关的稳定 oracle 全部 OBSERVED——`rail-header-slim`（两 tab/一个新建/无 `.sk-conv-search`/无 `[data-chat-search-dropdown]`）、`contact-rail-search-chats`（「种子交换」过滤为 1 行）、`rail-search-contact-new`、`search-entry-unified`，以及 `conversation-rail`/`rail-layout-left-right` 中的头部 `exists/flex/alignItems` 断言。三条 ERROR（`conversation-rail` 的 `subnav-tabs-equal-width`、`rail-layout-left-right` 的 grid 子选择器、`contact-rail-search`）经真机定位为**早于本次重构的套件选择器漂移**：共享 `Segmented` 的 cramp 测量节点 `.pt-segmented__measure` 现为根的第一个子节点，使套件的 `.pt-button:first-child` 失配、`.pt-button:nth-child(2)` 误点到「消息」而非「联系人」（实测两 tab 仍等宽 104/104；改用 `[data-action-id='segment.contacts']` 后联系人搜索 fr-1 命中/fr-2 隐藏/分区打平全部成立）；`.sk-chat-feature > .sk-conv-rail` 则因更早的 rail 包裹/grid 重构失效。`selection.tsx` 与套件文件均不在本次改动范围；这批位置/grid 选择器与 §12.16 已记录的 `[data-rail-target='agent']` 漂移同属待统一修复的 north-star 探针债务，不在本次头部抽取内擅自改写锁定套件。

**刻意保留、明确归属的平行面（不是本轮漏删）**：

1. **生产 `apps/desktop/src/components/chat/ChatSessionList.tsx` 的 `.sc-rail-header`**：它已是同一“行内替换、不位移”契约的成熟实现，但包在 Tauri `WindowDragRegion` 内（输入需 `mode="none"` 可交互），并接生产 i18n 命名空间、`chat.rail-search*` action、`ChatSearchDropdown` 与 store/弹窗。把它切到 `CatalogRailHeader` 需要先给通用件补“拖拽区包裹 / 输入免拖拽”契约并做桌面真机验证，属生产落地切片，触发条件=统一 rail 生产晋升（与 §12.19/§12.21 同一批），owner=桌面 chat rail。在此之前不伪装全仓只有一份。
2. **`AgentRoster.tsx` 的标题式旧花名册头**（`.pa-rail__head`，230/48、标题+搜索+新建、带折叠轨）：仅被独立实验路由 `state=next-agent`（`NextAgentWorkspace`）与 `AgentFeature` 中 `!peerLocked` 的旧分支/窄屏 Drawer 引用；当前主统一面 `state=peer/state=agent` 均传 `peerLocked`，真机 DOM 中 `.pa-rail__head` 不存在、打开 agents Drawer 的唯一入口也被 `!peerLocked` 封死。它不是 tab 式 catalog header（idle 主内容是静态标题而非 Segmented），迁移需给通用件加标题槽并单独验证 next-agent 路由，列为下一个收敛切片；在 next-agent 去留/改造决策前不删，以免破坏该路由构建。

#### 12.23 v1.14 落地：Agent 根行 pin 锚定最右，悬停时其余动作向左侧展开（owner 真机评审）

**owner 裁决（2026-12-22，截图反馈）**：置顶后 pin 不要孤零零悬在右侧大片留白里、也不要被透明占位槽挤离右缘；**pin 固定靠右，鼠标悬停时新建会话/更多等图标向 pin 左侧浮出全部露出**。

**根因（几何实测）**：原动作列顺序为 `[新建会话][pin][⋯]`，三个 28px 槽位无论显隐都常驻，且隐藏钮仅 `opacity:0` 仍占位；置顶 pin 是中间槽，右侧还压着一个透明 `⋯` 槽，整列 `margin-left:auto` 推到最右，于是 pin 距真实右缘约一个槽宽、名字与 pin 之间形成大峡谷；同时共享 `.pt-button[aria-pressed=true]` 给 quiet pin 加了 `--pt-primarySubtle` 灰底，与 §12.19 “松绿字形、不做填充钮”的设计意图相悖，红框里像一块灰色贴片。

**实现（[AgentTaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/AgentTaskRail.tsx) + [agent.css](../../../../packages/prototypes/shared/ui-system/agent/agent.css)）**：

- 动作列重排为 `[.pa-agent-node__secondary(新建会话 + ⋯)] [pin]`，**pin 成为最右锚点**；次级两钮包进 `.pa-agent-node__secondary`，静止 `max-width:0;opacity:0;visibility:hidden;pointer-events:none`（真正收槽，不留空洞），行 hover / `.pt-tree__row:hover` / 键盘 `:has(:focus-visible)` / 菜单 `aria-expanded` 时 `max-width:72px` 平滑向左展开到 56px（两个 28 槽），pin 右缘与 x 全程不动。
- 显隐触发刻意用 `:hover` + `:has(:focus-visible)` 而非 `:focus-within`：鼠标点 pin 后焦点留在钮上，`:focus-within` 会让展开态在指针离开后粘住；`focus-visible` 只在键盘导航时展开，鼠标点击不粘滞。菜单打开期间用 `:has([aria-expanded='true'])` 保持展开。
- 置顶 pin 静止背景改透明、只保留松绿字形（覆盖共享 pressed 灰底，特异性更高），直接悬停 pin 时给与相邻 ghost 一致的 `--pt-subtle` 中性底。
- 触摸 `@media (hover:none)` 常显整组；`prefers-reduced-motion` 关过渡。

**验收证据（2026-12-22，真实 Chromium + Playwright，`preview=fullscreen` 1440×900 / 900×900）**：置顶 review-bot 后静止——行右 290、pin 右 288（2px 内边距，贴真右缘）、pin 背景 `rgba(0,0,0,0)`、字色 `rgb(47,106,80)`、次级组宽 0/`visibility:hidden`；悬停——次级组 56px 可见，菜单右缘 260 = pin 左缘 260，pin 右缘 288 与 x=260 开合前后不变（零位移）；菜单仍为「Agent 资料 / 删除」；取消置顶后静止 pin `opacity:0`、悬停整组再现且 pin 仍最右；900 宽无横向溢出；0 pageerror。截图 `.local/reports/audit/pin-fs-rest.png`、`pin-fs-hover.png`、`pin-fs-rail-hover.png`、`pin-rest-pinned.png`、`pin-hover-expanded.png`。ui-system tsc 仍 12 既有基线、`AgentTaskRail.tsx` 0 新增；agent vitest 109 passed / 3 既有 hooks geometry 基线失败。台账 feedback `feedback-dc7aa684bbf591cd79a0f8a1`。

#### 12.24 v1.15 落地：移除任务轨浮动折叠钮、管理条去重（owner 真机评审）

**owner 裁决（2026-12-22，管理模式截图）**：① 任务轨左下角的折叠按钮不要了，拖中间边界到最小即可达到折叠效果；② 底部这几个按钮是否有重复含义。

**核查结论（独立判断，非盲从）**：

- 折叠钮 `agent.workTree.collapse`（`panel-left-close`，复用 composite 的 `ptc-agent-topic-toggle`，`position:absolute;left;bottom`）在管理态被底部 `ManageActionBar` 挤压，浮在最后一行「给绿萝浇水」的勾选位上造成重叠（owner 红框）。它只存在于原型 `TaskListRail`；composite `AgentTopicRail` 仍在 280/481 行使用同名 class，故**只删原型按钮，保留 composite CSS/生产件**。
- 语义差异需如实记录：resizer 的 `min=200` 仍显示完整文本行，而旧折叠钮走 `layout.topicRail='collapsed'` 的窄条（图标/时间线）；二者并非严格等价。owner 明确选择以拖拽缩窄为准，故删除手动钮；窄条折叠仍由容器窄宽的 `deriveLayout` 自动触发，折叠条自身的展开钮保留（`toggleTopicRail` 仍被 `renderTimelineRail` 的 `TopicRail.onToggle` 使用，未删函数）。若后续要求“拖到最小即进入窄条”，是独立的 resize↔collapse 联动切片，不在本轮擅自改 `useResizable`/hooks（该处有 3 个既有 geometry 基线失败）。
- 管理条的重复属实：右上「完成」(`agent.manage.cancel` → `exitManage`) 与头部管理开关 `agent.nav.manage`（`toggleManage`，管理态 aria-label 即 `agent.manage.exit`=「完成/Done」并高亮）是**同一退出+清空选择动作**；且「完成」与批量动作「标记完成」字面撞车。底部「标记完成 / 删除」是两个不同的数据动作，不重复，保留。

**实现**：

- [TaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/TaskRail.tsx) 删除折叠 `IconButton`、`onToggleCollapse` prop 与不再使用的 `IconButton` 导入；[AgentFeature.tsx](../../../../packages/prototypes/shared/ui-system/agent/AgentFeature.tsx) 移除对应接线（`exitManage` 仍用于切换任务/Agents 视角，保留）。全仓 `agent.workTree.collapse`/`agent.manage.cancel`/`onToggleCollapse` 零引用。
- [WorkItemRow.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/WorkItemRow.tsx) 的 `ManageActionBar` 删除重复的右上退出「完成」钮与 `onCancel` prop；条内只留「已选 N 项」计数 + `[标记完成][删除]`。退出管理统一走头部管理开关（同一开关进入/退出，带 active 态与正确 aria-label）。i18n key `agent.manage.exit` 保留（头部开关仍用）。

**验收证据（2026-12-22，真实 Chromium + Playwright，fullscreen 1440×900 / 900×900）**：任务态与 Agents 态 `[data-action-id='agent.workTree.collapse']` 计数均为 0，resizer 仍在；进入管理选 3 项后操作条按钮仅 `["标记完成","删除"]`、计数「已选 3 项」、无 `agent.manage.cancel`/「完成」；头部管理开关再点即退出、操作条消失；选 1 项点「标记完成」该行加 `is-done`；900 宽无横向溢出；0 pageerror。截图 `.local/reports/audit/manage-dedup-rail.png`、`manage-dedup-bar.png`、`manage-dedup-900.png`。tsc 仍 12 既有基线、改动文件 0 新增；agent vitest 109 passed / 3 既有 geometry 失败。台账 feedback `feedback-90787e273cda6217bc542c34`。

#### 12.25 v1.16 落地：以「归档 + 删除」取代「标记完成」（对齐 Trae 右键生命周期）

**owner 裁决（2026-12-22，附 Trae 右键菜单图）**：没有哪家 agent 把「标记完成」作为用户动作；任务/会话的生命周期动作应只有 **归档（Archive，软、可恢复）+ 删除（Delete，永久）**。本轮先实现归档 + 删除设计。

**语义界定（软删 vs 硬删，参考删除生命周期经验）**：归档不是“标记 done”——它不改变任务执行状态，只把工作项移出活动轨、保留在源存储并可恢复；删除才是从任务台账/会话存储移除。底层任务的 `status:done`（含 agent 自执行完成）与 TaskLedger 面板的 `toggleDone` 保留，但 rail 上不再提供用户手动「标记完成/重新打开」入口。

**实现**：

- [AgentFeature.tsx](../../../../packages/prototypes/shared/ui-system/agent/AgentFeature.tsx) 新增版本化持久化的 `archivedKeys: Set<string>`（`peers.ui-system.agent.archived.1`，try/catch 兜底），稳定键 `task:<id>`/`topic:<id>`；把投影拆成 `sourceItems`（含归档，供归档对话框解析标题）与活动 `allWorkItems/workItems`（过滤归档）。新增 `archiveItem/addArchivedKeys/restoreItem/purgeArchived/batchArchive`；`purgeArchived` 复用 `deleteItem` 移除源记录并清归档标记。移除 rail 专用 `toggleDoneItem/canCompleteSelected/batchComplete`（`taskLedger.toggleDone` 仍由 TaskLedger/MindItems 使用，未删台账方法）。
- [WorkItemRow.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/WorkItemRow.tsx)：行菜单把任务专属「标记完成/重新打开」替换为对 task/topic 统一的「归档」（`archive` glyph），菜单现为 `打开 / 归档 / 删除`（有工作目录的任务额外有「打开工作目录」）；`ManageActionBar` 把「标记完成」换成带 archive 图标的「归档」，删除带 delete 图标；新增 `ArchiveDialog`（条目列表 + 恢复 `archive-restore` + 彻底删除，彻底删除有二次确认 Dialog）。
- [TaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/TaskRail.tsx) / [AgentTaskRail.tsx](../../../../packages/prototypes/shared/ui-system/agent/work-tree/AgentTaskRail.tsx)：`onToggleDone` 透传链改为 `onArchive/onArchiveItem`。
- 轨底新增仅在有归档项时出现的安静入口「已归档 N」（`.pa-archive-entry`，打开 `ArchiveDialog`）；[agent.css](../../../../packages/prototypes/shared/ui-system/agent/agent.css) 加入口/归档列表样式。
- i18n（中英 [prefs.ts](../../../../packages/prototypes/shared/ui-system/prefs.ts)）新增 `agent.manage.archive / agent.workItem.archive / agent.archive.*`，并删除因此孤立的 `agent.manage.complete`、`agent.taskRow.complete/reopen` 及未用的 `archive.restored`。

**验收证据（2026-12-22，真实 Chromium + Playwright，fullscreen 1440×900 / 900×900，全新上下文）**：首个任务行菜单=`["打开","归档","删除"]`、无「标记完成」；归档后该行消失、轨底出现「已归档 1」；归档对话框列出条目，点恢复后行回归、入口消失；再次归档→对话框「彻底删除」→二次确认→归档项与入口均清空；管理模式选 3 项，操作条按钮=`["归档","删除"]`，批量归档后入口「已归档 3」；reload 后归档集合仍在（持久化）；Agents 视角行菜单同样为 `打开/归档/删除`；900 宽无横向溢出；0 pageerror。截图 `.local/reports/audit/archive-row-menu.png`、`archive-dialog.png`、`archive-purge-confirm.png`、`archive-manage-bar.png`、`archive-batch-done.png`。tsc 仍 12 既有基线、改动文件 0 新增；agent vitest 109 passed / 3 既有 geometry 失败。台账 feedback `feedback-c42ed943b4732046a382e30d`。

**边界/后续**：归档目前提供轨底入口 + 对话框内恢复/彻底删除，未做独立“归档中心”页或批量恢复；生产落地时归档应成为 Proto/Station 的一等软删字段（`archivedAt`）而非前端键集合，与删除/回收站语义统一。

