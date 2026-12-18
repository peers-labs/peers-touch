# 统一 Agent 模型与工作树信息架构（Unified Agent Registry + Work Tree IA）

> **Status**: draft（架构提案未接受；**阶段 A 原型施工以 §12 v1.2 brief 为唯一权威**）
> **Version**: v1.2
> **Created**: 2026-12-17 | **Updated**: 2026-12-17
> **Owner**: Agent + Desktop + Product（提案：shuxian）
> **Related**: [desktop-peer-primary-entry.md](./desktop-peer-primary-entry.md)（accepted，需定向修订）、[agent-unified-architecture-roadmap.md](./agent-unified-architecture-roadmap.md)、[task-workbench/data-model.md](./task-workbench/data-model.md)、[data-model.md](./data-model.md)、[decisions.md](./decisions.md)、`docs/client/common/ui-identity/`

> **修订记录**
>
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
7. 经树打开「钢琴磁吸溢出滚动·60 轮」→ 钢琴轨滚动跟随 0→59、点第 30 根精准定位（回归本轮锚点收窄修复）。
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

- 新增并导出共享受控组件 `ExecutionSpaceSelect`（`packages/ui/web/src/composer-resource-controls.tsx`），它是原 `ComposerExecutionSpace` 内联菜单的受控内核；`ComposerExecutionSpace` 改为组合它（保持底部向上弹 `placement="top"`、单行、`选择空间 + 使用空间` 两步绑定的原行为不变）。
- `NewTaskDialog` 直接使用 `ExecutionSpaceSelect`（`placement="bottom"`、`fullWidth`、`showDetail` 双行显示名称+路径/沙箱说明），与 composer 共用同一份 `WORKSPACE_CHOICES`（`agent/conversation/composer-data.ts`）与 `execution.space.*` action id / 勾选语义。
- 目录 chip 的短名由纯函数 `buildWorkTree.resolveWorkspace` 从 `detail` 解析（绝对路径取末段；虚拟空间取 `·` 后缀），完整 `detail` 进 `title`；对话节点不产出 `workspaceLabel`。
- 更重的任意目录浏览 `ComposerResourcePicker`（根目录/面包屑/文件树）仍是独立能力，本轮不接入任务弹窗；阶段 B 需要「浏览其他目录」时再复用它，而不是在任务流里重写文件浏览器。

**验收证据（2026-12-17，真实 Chromium）**：`work-tree` 单测 10/10（含目录解析、对话无 chip、未知 id 无 chip）；work-tree+conversation 47/47；ui 包 tsc 0 错、ui-system tsc 维持 13 个既有基线错误；Playwright 22/23（唯一 FAIL 为脚本误在「小派」视图断言 workspace-runner 的 4 个 seed chip，切到 `workspace-runner` 后实测 4/4 chip 正确），无 pageerror。截图：`.local/reports/new-menu.png`、`new-task-dialog.png`、`space-menu.png`、`task-with-dir.png`、`runner-task-chips.png`、`composer-space-menu.png`。
