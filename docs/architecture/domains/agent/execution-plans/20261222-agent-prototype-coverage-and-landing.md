# Agent 原型功能覆盖核查与整合晋升计划（2026-12-22 夜间审计版）

- **日期**：2026-12-22
- **状态**：`COVERAGE_AUDITED — 覆盖矩阵已由 4 个分区 subagent 只读审计 + Master 回源复核；D1/D2 等裁决待 owner 天亮确认。本文是对 [20261221-unified-agent-rail-production-landing.md](20261221-unified-agent-rail-production-landing.md)（VC0–VC5 执行模型）的功能覆盖补全与修订，不替代它。`
- **方法**：4 个并行只读分区审计（A 轨/导航/资料、B 会话/渲染/输入/工作台、C Proto/Station/Rust、D 物料/台账/gate），所有“缺失/已落地”结论要求文件:行证据；Master 对关键阻塞（ledger inspect、composite 接线、测试基线）亲自复跑。
- **工作树**：非主 worktree `peers-lark`（分支 `feat/agent-turn-streaming`），所有改动未提交。

---

## 1. 一句话结论

原型的**会话/对话/流式/工具/审批/工作台主体在生产 Desktop 已落地且多处更强**（分区 B 28 组中 17 已落地）；真正未晋升的是**统一工作轨这一层**：跨 Agent 的「任务+会话」合并列表、双视角 rail 物料、hover 最新动态卡、Agent 根树与 pin/recency、以及导航锚点切除。任务半边后端端到端就绪；**跨 Agent 会话聚合是硬缺口**（Station/Rust 都显式拒绝空 `agent_id`）。夜间已完成无争议的第一步：把排序/最新预览纯函数提升为 `@peers-touch/ui-composite` 单一真源并让原型改为消费。

**覆盖统计（按审计条目）**

| 分区 | 审计点 | 已落地/就绪 | 部分 | 缺失 | 不适用/转验收 |
|---|---|---|---|---|---|
| A 轨/导航/资料（33） | 33 | 9 | 15 | 9 | 0 |
| B 会话/工作台（28 组≈40 原子点） | 28 | 17 | 5 | 4 | 1 |
| C 契约/后端 | 9 能力链 | 任务链就绪 | pin/home 半成品 | 跨 agent 会话 RPC、agent 排序字段 | — |
| D 物料/门禁 | — | composite 可提升、原型可直接消费 | 样式债/guard 红 | 统一 rail surface、VC4 迁移 | — |

没有发现执行计划之外的“整模块遗漏”；本会话新增的 v1.11 hover 最新动态、v1.12 同页详情返回已纳入矩阵（A05/A06/A25/A26）。

---

## 2. 功能点覆盖矩阵（核对清单）

状态：✅生产已落地　🟡部分/有半成品　❌缺失/仅原型　➖不晋升产品

### 分区 A：统一工作轨 / 导航 / Agent / 资料

| ID | 功能点 | 状态 | 生产证据 / 缺口 |
|---|---|---|---|
| A01 | 任务/Agents 双视角同 rail 分段 | ❌ | `PeerChatPage.tsx:18` 仅话题；`AgentWorkbench.tsx:108-126` 两栏分立。核心缺口 VC1b |
| A02 | 任务+会话合并、rank→time→id 排序 | ❌ | 全仓无 `buildWorkItems/WorkItem`；`store/home.ts:40` 仅 20 条受限投影。纯函数已提升 composite（见 §5） |
| A03 | 状态点/tone（blocked/waiting/done） | 🟡 | `TasksPage.tsx:48-70` 状态 Tag，rail 无点 |
| A04 | 当前会话高亮 aria-current | ✅ | composite `AgentTopicRail.tsx:565,697` |
| A05 | hover 富卡：最新消息预览/运行脉冲/进度/消息数/目录 | ❌ | 生产 rail 无 latestPreview/HoverCard；预览纯函数已入 composite |
| A06 | Agents 视角卡片去重父 Agent 行 | ❌ | 随 A05 物料一起晋升 |
| A07 | 行菜单：打开/完成重开/打开目录/删除 | 🟡 | 话题菜单 `AgentTopicRail.tsx:605-625`；任务菜单仅 TasksPage；缺统一行/reopen/目录 |
| A08 | 删除确认（task/topic 文案分流） | 🟡 | `AgentTopicRail.tsx:486-512`、`TasksPage.tsx:237` |
| A09 | 管理模式：默认无勾、显式进入、点行勾选 | 🟡 | `AgentTopicRail.tsx:297-330` 仅话题 selectionMode |
| A10 | 批量完成/删除+计数+禁用 | 🟡 | 话题批量删已接真值 `AgentSidebar.tsx:70-85`；`store/tasks.ts:139-166` 仅单动作。VC3 |
| A11 | 搜索浮层不抖动/Esc/清空 | 🟡 | `AgentTopicRail.tsx:383-426` 为 in-flow 替换；Esc 未证实。**建议保留原型 overlay 形态** |
| A12 | 搜索过滤/空态/自动展开命中组 | 🟡 | `AgentRail.tsx:56-70`、TopicRail 过滤；缺统一 query/自动展开 |
| A13 | Agent 根行几何+计数+pin/chat/menu 列 | ❌ | `AgentRail.tsx:319-437` 扁平行，无计数/pin/chat 列 |
| A14 | 根行 pin/unpin 即时重排 | ❌UI | `desktop_api.ts:1099,5742` 可写 config；`store/agent.ts` 无 pin action。VC2（真值路线见 D1） |
| A15 | 小派恒第一、不渲染禁用 pin 钮 | 🟡 | `AgentRail.tsx:65-69` 仅 pinned→name；删除保护靠 `name==='assistant'`（`AgentRail.tsx:283`）。**应迁到 `builtinKey==='peer'`** |
| A16 | lastUsedAt 最近使用排序+touch | ❌ | Agent 类型无 lastUsedAt（`desktop_api.ts:1076-1112`），Rust 无 last_used |
| A17 | 新建建档（命名→确认→进资料） | 🟡 | `create/agentCreateFlow.ts:10-27` 先建 `new-agent-N` 再改名；交互口径待裁决 |
| A18 | 注册表持久化/损坏回退/系统 agent 强保留 | ✅ | 生产走 Station/Rust；原型 localStorage 明确不迁移 |
| A19 | AgentMark 三态/种子 glyph | 🟡 | `AgentIconTile.tsx:27-45` emoji/图外回退关键词图标，非首字母 P/R/V |
| A20 | 身份名/描述编辑（限长/IME/blur 提交） | ✅ | `AgentProfilePage.tsx:450-461,604-640` |
| A21 | 头像三模式（类型/2MB/预览/取消保旧） | ✅ | `AgentProfilePage.tsx:101-142,1356` |
| A22 | SOUL/AGENTS 自动存+flush+saving | ✅（更强） | `AgentProfilePage.tsx:398-447,701-737` 串行保存队列 |
| A23 | 扩展分组/开关/移除/懒加载 picker | ✅ | AgentProfilePage + store/agentCapabilities 真值 |
| A24 | Profile Tabs + 窄栏双栏响应 | 🟡 | `AgentProfilePage.tsx:53` 两 section；<680 布局未核 |
| A25 | 详情同页替换会话区、chat 隐藏保活 | ✅ | 生产 `ConversationRail.tsx:64-95` 已有 display:none+profileMounted |
| A26 | 返回精确恢复来源会话+滚动 | 🟡 | `ConversationRail.tsx:91` onBack 回当前 selectedAgent；**跨 agent 来源不记忆**。原型 v1.12 已实现快照+滚动恢复，可作生产范式 |
| A27 | create-profile 独立创建态 | 🟡 | 生产为先建实体+编辑态；是否要原型“命名建档”态待裁决 |
| A28 | 折叠/48px 窄条 | ✅ | `AgentRail.tsx:98-179`、`TopicRail.tsx:51-91` |
| A29 | rail 拖拽缩放 200–440 + 宽度持久化 | ❌ | 生产固定 230/238；`ChatRailResizer.tsx` 可复用 |
| A30 | 窄/超窄断点+抽屉 | 🟡 | `workbench/layout.ts`（900/560）、`AgentWorkbench.tsx:148-204` Drawer |
| A31 | Peer locked 锁定小派 | ✅ | `PeerChatPage.tsx:13-22`、`AgentWorkbench.tsx:51` |
| A32 | 新建任务对话框（agent+目标+目录） | 🟡 | `TasksPage.tsx:41-46,281-290` 有 agent/priority，无目录 |
| A33 | 菜单打开工作目录（接 Workbench） | ❌ | TasksPage 无 workspace/reveal 动作（grep 0） |

### 分区 B：会话 / 渲染 / 输入 / 流式 / 任务卡 / 工作台

| ID | 功能点 | 状态 | 证据 / 缺口 |
|---|---|---|---|
| B01 | 多轮有序时间线+meta/时长/转发 | ✅ | `messages/TurnOrderedReading.tsx`、turnProcessGroups、turnDuration、store/chatTurnReading |
| B02 | thinking 实时末行/折叠/箭头同轴 | ✅ | `packages/ui/web/turn-transcript.tsx`、`ThinkingBlock.tsx` |
| B03 | 流式分块/光标/Stop（真 SSE） | ✅ | `store/streaming/handler.ts`、ChatInput、stop FIFO 测试 |
| B04 | 统一 fold（DM/CLI owner、seq/幂等、审批机） | 🟡 | `store/streaming/types.ts:62-198` 有 seq/approval，缺 block_id/ordinal/owner/fold；原型 `turn-projection.ts` 有 7 测。**建议提升共享包 + proto additive** |
| B05 | Piano 请求导航+滚动 spy/磁吸 | ✅ | `ui/conversation-index.tsx`、`piano-conversation-index.tsx`、`chat/RequestIndex.tsx` |
| B06 | 工具卡全族+diff/终端/读回/失败恢复 | ✅ | ToolCallCard/Presentation、WorkspaceToolReadCard、ToolResultContentsView |
| B07 | 审批卡：批准/跳过/过期/revision | ✅ | `streaming/types.ts:54` PendingApproval、runtimes/toolRuntime |
| B08 | 澄清问答保留原文+已决卡 | ✅ | `messages/ClarificationQuestion.tsx:256`、toolRuntime ask_user |
| B09 | **任务级 ask-user 卡**（选项+自由文本+催办） | ❌ | 全仓无 TaskQuestion；`task.proto:20-35` 无 question。**建议统一投影到现有 ask_user 通道，不新造决策台账**（见 D-DEC） |
| B10 | goal 计划/授权卡 | ❌ | 无 goal 级；交互已被 B07 覆盖 |
| B11 | 归因六类四态+引用定位 | ✅ | TurnAttribution、turnFileReferences |
| B12 | 来源反馈（选行+评论） | 🟡 | `agent/ToolSnapshotFeedback.tsx`；附件级映射待核 |
| B13 | 产物集合：树/多 mime/媒体/重取/下载 | 🟡 | TurnArtifactBar、chatArtifacts、ArtifactPreviewDialog、artifactMedia（image/audio）；video/合集树/恢复态缺 |
| B14 | 执行/产出示例画廊（PDF/音视频/图） | ❌ | OUTPUT_EXAMPLES 生产无；含外链生成图。**定位为验收素材，不晋升产品 surface** |
| B15 | 结果操作 copy/retry/fork/thread/forward | ✅ | `actions/registry.ts:28-137`、ForwardMessageModal |
| B16 | thumbs 反馈 + Turn Markdown 导出 | ❌ | registry 无 rating/export；`result-state.ts` 的 `resultTurnExport` 可作纯函数 additive；rating 需契约 |
| B17 | follow-up chips | ✅ | `chat/FollowUpChips.tsx`、MessageList |
| B18 | fork：搜索式边界选择 / fork#n | 🟡 | `store/chat.ts:3886 branchFromMessage(messageId)` 仅 messageId；搜索 picker 可前端 additive；before/after 语义待核 |
| B19 | 类型化错误/限流/租约/队列满恢复 | ✅（更全） | AssistantMessage.*.test |
| B20 | 草稿持久化+模型/附件/扩展/空间快照 | ✅ | ChatInput、store/agentDraft、composerDraftPersistence.test |
| B21 | slash/@mention/文件搜索/截图/语音/drop | ✅（超原型） | ComposerAddMenu、useMentionTrigger、ScreenshotCapture、VoiceRecorder |
| B22 | 权限 ask/fullAccess+确认+审批收敛 | ✅（Rust 真值） | WorkspaceSelector、desktop_api |
| B23 | 队列暂停/编辑/重排/删除/runNow | ✅（Station 契约） | TurnQueueTray、chatQueueEdits（冲突/rebase） |
| B24 | 运行中追加资源 direction + Stop | ✅ | chatTurnDirections、TurnDirectionControls |
| B25 | workbench 三态/tabs/add/resize | ✅ | WorkbenchPanel、store/workbenchTabs、layout |
| B26 | File/Terminal/Browser 三坞真值 | ✅ | workspaceFs、terminalSessions、browserSessions、CdpBrowserViewport |
| B27 | Memory/Summary/Branches/Schedule/Tasks 坞 | 🟡 | MemoryReviewDock、TaskSummaryDock、BranchesDock 已落地；workbenchTools 仅 6 工具，无 tasks/schedule/output |
| B28 | scenario-catalog 能力矩阵/14·60 轮种子 | ➖ | 转 e2e/压力种子（acceptance/agent/harness），不晋升产品 |

### 分区 C：契约/后端就绪（关键硬事实）

- **任务半边端到端就绪仍成立**：`task.proto:49-55` 空 `agent_id=全部自有` → `agent_task_service.go:214-222` 强制 `owner_actor_id`（无越权）→ Rust 空参透传 `agent_turn/mod.rs:3258` → `desktop_api.ts:7809 listAgentTasksRemote()`。仅缺分页/规模探针。
- **跨 Agent 会话聚合是硬缺口（比原计划更硬）**：`conversation_service.go:243-261` 显式拒绝空 `agent_id`（400），Rust `mod.rs:2756` 也本地拒绝；现有 `HomeWorkProjection` 只能 fan-out 且每 agent 20 条、`HomeRecentWork` 仅 5 字段（`home.proto:109-122`、`home_projection_service.go:157-212`）。
- **Agent pin/排序两套半成品 + 一个新发现的覆盖风险**：
  - 读链已通：`config_json.pinned` → home `pinned_agents`（`home_projection_service.go:341-350`）→ Rust 映射。
  - 写：无专用 PinAgent/Reorder RPC；但存在事实旁路——`desktop_agent_config` 不剥离 pinned/favorite/sortOrder，经通用 `agents_update`→`/agent/update`（config_json 全量替换 + version CAS，`agent_service.go:167-219`）可落。
  - **D1-a 纯本地 pin 不可靠（新证据，修正原计划推荐）**：Rust `AgentRecord` 虽有 pinned/sortOrder 与重启测试，但生产 `agents_list` 的 `replace_station_projection`（`agents/mod.rs:406-424`）会用 Station 整表覆盖本地记录；纯本地 pin 下次 list 即被冲掉，且没有本地 pin 写命令。
- lastUsedAt：proto/Rust/TS 全缺。
- 审批/澄清/流式契约已具备（turn_stream.proto、clarification.go），非阻塞。

### 分区 D：物料 / 台账 / 门禁爆炸半径

- composite 包 `@peers-touch/ui-composite`，原型已可直接 import（`TopicRail.tsx:1` 先例），**无需改 portal/vite/tsconfig**；composite 全量 164 测试通过。
- ledger 新 surface 硬规则：presentationRoots 必须在 `packages/ui/`、protectedClasses 非空、adapter 直接具名消费共享符号且 symbol 为唯一自闭合组件导出。
- **当前 `ui-surface-authority inspect` 为红**：夜间已清除我此前引入的 `.pt-turn-transcript__process` 本地覆写；现报 `.pa-nav-rail__body > .ptc-agent-topic-rail`（更早的 composite 保护类覆写）。这是 VC1b 样式迁移必须先还的债，不能靠 `--update` 洗白。
- `primitive-layer-guard` 当前 FAIL（css=155/js=20 存量债务，含 WIP 新增 31 处 NEW；agent.css 因未入基线被整体计数）。原则：债务只减不增。
- **VC4 消费者比原计划更大（回源清单）**：12 个 Playwright spec / 14 处选择器（tw-d1..d7、tw-o12-ops/research、agent-usability、agent-login-smoke×2、tw-seed-smoke）；Python 闭包实为 **9 文件**（chat_conversation_scenarios、native_agent_runner、chat_model_scenarios、chat_native_suite、topic_model_scope_journey、mcp_binding_revocation_journey 及各自 test/helper）；另有 **5 个 YAML** 用 `#/agent`。契约单测 6 项含 peer（`navigationOwnership.test.ts:53-76`）vs gate 5 项无 peer（`primary_navigation_e2e.py:358-363`）漂移实锤；native gate 是否必红仍 UNPROVEN（需 VC0 实跑）。

---

## 3. 需 owner 天亮拍板的决策（含 Agent 建议默认）

> 以下我按「业界常用做法 + 本仓 L1 Station / L2 personalization / Rust 本地三层边界」给出**建议默认**，未获确认前不写 proto/Rust/导航破坏代码。

- **D1 置顶/排序真值**：建议 **D1-b-lite 先行**——通过现有 `/agent/update` 的 `config_json.pinned/sortOrder` 旁路 + 桌面薄 pin helper（乐观更新+CAS 失败回滚）交付，避免纯本地 pin 被 `replace_station_projection` 冲掉；随后补类型化 `PinAgent/ReorderAgents` RPC 与 `sort_order/last_used_at` 字段（跨设备）。**不建议**用 L2 personalization 承载跨设备承诺（不同步、登出硬删、仅 string|boolean）。
- **D2 跨 Agent 会话取数**：建议 **选项 B：新增专用 `ListUnifiedWorkItems` rail 投影**（服务端复用 `ListTasks(ptid,"")` 全量 + 分页/批量取活跃会话，输出富字段），home 保持轻量最近动态；排序/合并纯函数前后端共享。需 proto additive + codegen。A（扩 home 去上限）会让 feed 承担全量 rail 语义、有首页性能风险。
- **A15 身份口径**：建议直接改用 `builtinKey==='peer'` 判定系统小派与删除保护，替换 `name==='assistant'`。低风险、方向明确，可在 VC1b 一并做。
- **A26/A27 返回与创建态**：建议生产采用「rail 常驻 + 详情内叶 + 导航层来源快照」，保留跨 agent 来源精确返回（原型 v1.12 已验证范式）；创建态沿用生产「先建实体再编辑」还是补原型「命名建档」态，需产品定（建议沿用生产，减少双轨）。
- **B09 任务级 ask-user**：建议**统一投影到现有 `ask_user`/审批工具通道**，按 task 关联渲染任务卡，不新增并行决策台账；若产品要脱离 turn 的持久任务级提问，再 additive 扩 `AgentTask.question`。
- **B14/B16**：示例画廊仅作验收种子；Turn 导出纯函数可做，点赞踩需先定反馈契约（已有工具级反馈，勿重复）。
- **A29 rail 缩放**：建议 VC1b 复用 `ChatRailResizer` 做本地宽度持久化（低成本），若排期紧可延后，但不阻塞统一 rail。
- **§7 旧 agent 锚点/深链**：建议 **(a) 仅删一级锚点，保留 `#/agent` 路由、命令面板、Ctrl+J/N、深链**，12 spec + 9 py + 5 yaml 逐批改投 Peer/Agents；(b) 全删 `agent` page 作为独立后续清理。
- **VC0 基线**：需在有 Tauri/native 的环境实跑 `primary_navigation_e2e` 与 `navigationOwnership`，确认漂移是否真红（夜间无法跑 native，标 UNPROVEN）。

---

## 4. 修订后的切片与依赖（在原 VC0–VC5 上补全）

```text
VC0 基线/探针（native gate 实跑 + D1/D2 裁决 + 数据量/N+1）
  └─> VC1a 契约馈送：ListUnifiedWorkItems(proto→Go→codegen→Rust→desktop_api)；任务半边已就绪
        └─> VC1b composite UnifiedWorkRail 物料（纯模型[夜间已起步] + 行/根树/hover卡/管理bar + CSS ptc-*）
              ├─ 原型改薄适配器消费同一物料（含 rank/preview 已完成单源）
              └─ 桌面 Peer rail 双视角接线（任务/Agents）+ builtinKey 身份口径
                    ├─> VC2 pin/recency（D1-b-lite→类型化 RPC；乐观+回滚）
                    └─> VC3 管理批量真值（复用 useTaskStore/TasksPage + 会话 discard）
                          └─> VC4 导航原子切除 + 12 spec/9 py/5 yaml 迁移（三层 bootstrap 后）
                                └─> VC5 ledger 新 surface + authority/guard 转绿 + CLOSURE 证据
```

新增/显式化的收尾项：
- **VC1b-style**：把 agent.css 中对受保护 `pt-turn-transcript*`/`ptc-agent-topic-rail` 的本地覆写迁入 composite 自有 `ptc-unified-*`/物料 CSS，使 `ui-surface-authority inspect` 转绿；`primitive-layer-guard` 只减不增。
- **VC1b-parity**：A19 AgentMark 首字母/glyph 与生产 AgentIconTile 视觉对齐；A32/A33 任务目录与打开工作目录接线。
- **B04 fold**：`turn-projection.ts` 提升共享包 + 评估 proto additive `block_id/ordinal/owner`（独立切片，不阻塞 rail）。
- **B09**：按 D-DEC 裁决走 ask_user 投影或 proto 扩展。

---

## 5. 夜间已完成（无 owner 裁决、已验证、未提交）

1. **composite 单一真源起步（VC1b 前置）**：新增 `packages/ui/composite/src/agent/unified-work-rail/`（`ranking.ts`、`preview.ts`、`index.ts`、`model.test.ts` 8 测），从根 barrel 与 `agent/index.ts` 导出；原型 `agent-ranking.ts` 与 `work-item-model.ts` 改为消费 composite，删除重复实现。
   - 验证：composite 全量 **164 passed**（含新 8）；原型 agent 全量 **109 passed / 3 既有 hooks geometry 基线失败**；ui-system tsc 仍 **12 个既有基线错误**、本次文件 0 新增；composite tsc 通过。
2. **清除一处门禁阻塞（我此前引入的债务）**：删除 `agent.css` 中 `.pa-msg--assistant .pt-turn-transcript__process` 的本地缩进/导轨覆写（违反 app 层不得重绘受保护物料内部类），层次收平；真机冒烟（`post-lift-smoke.png`）无异常、0 pageerror。`inspect` 前进到下一处更早的 `.ptc-agent-topic-rail` 覆写，已记入 VC1b-style。
3. 本会话早前的 v1.11 hover 最新动态卡、v1.12 同页详情精确返回均已真机验证并台账 confirmed（feedback-b35d… / feedback-1759b76f…）。
4. **VC0 静态基线取证（夜间）**：`apps/desktop` 下 `navigationOwnership.test.ts` 实跑 **13 passed**——契约单测侧当前为绿且锁定含 peer 的 6 项顺序；与 `primary_navigation_e2e.py:358-363` 的 5 项（无 peer）漂移成立。native Python/Tauri gate 无法在夜间运行，是否真红仍标 UNPROVEN，需有 Tauri 环境实跑。
5. **旧双列 Agent 面当场退役（owner 2026-12-22 裁决：“旧的那个不要了，统一进新的”）**：`DesignDirections.tsx` 的 `agent` railTab 默认实例由非锁定 `<AgentFeature/>`（内联「我的 Agent」花名册 + 任务/Agents 双列）改为 `<AgentFeature peerLocked navigation={agentNav} .../>`，与 `peer` 同一统一轨；保留 `surface=computer-use/event-bus` 特殊深链与命令面板 create/profile 接线。真机全新上下文验证 `state=agent` 已无可见「我的 Agent」、活动 pane 为「任务/Agents」单轨（`unify-agent.png`），`state=peer` 不变，computer-use 深链 0 pageerror；ui-system tsc 仍 12 基线、DesignDirections 0 新增。AgentFeature 内 `AgentRoster` 能力保留给超窄 Drawer 与生产适配，不再有内联双列入口。**注意**：这是原型外壳收敛；生产 VC4 的锚点/gate/spec 切除仍按 §4 独立执行。
6. **Agent 根行动作去重与重排（owner 2026-12-22 裁决）**：原根行外部对话图标与「...→打开对话」是同一动作重复。合并为外部 **新增会话**（`message-square-plus`，`data-pt-agent-new-conversation`，i18n `agent.agentRow.newConversation`），控制器新增 `createForAgent(agentId)` 以对任意根行 agent 建会话（`createTopic` 自动选中）；外部保留 **Pin**（普通 agent；小派系统固定首位仍不渲染 pin）。「...」菜单只留 **Agent 资料 / 删除**（删除仅非系统 agent；移除菜单内重复的打开对话与 pin 项）。真机验证：小派菜单仅「Agent 资料」、workspace-runner 菜单「Agent 资料/删除」；点新增会话生成并选中「新对话」、计数 +1、右侧打开（`root-actions-*.png`），0 pageerror；tsc 12 基线、agent vitest 109 passed/3 既有 geometry。批量管理仍由头部管理开关承担。
7. **钢琴磁吸轨“铺满大间距”排查 + 静止可读性增强（owner 2026-12-22 反馈“钢琴磁吸劣化”）**：owner 截图中红框竖列实测为 40 条等距横线、间距精确 39px、铺满 1657px 高度。当前 3201 服务（peers-lark worktree，唯一原型 vite，pid 2838597）在全新浏览器同尺寸 1132×1850 下实测为 **60 键、pitch 恒 9px（gap 被 `PIANO_GAP_MIN/MAX=[4,7]` 夹紧）、中心打包**，无法产生 39px 间距；机器上 18080/7458/3000/9000 均为 Warren/Hertz/Express 守护而非原型，且原型无 Service Worker。结论：owner 标签是服务重启前加载的**旧内存模块**（旧“均匀铺满”几何），硬刷新/新标签即恢复。真机同时验证现轨交互完好：悬停磁吸弹出 TURN 卡（如“26 网络面板里的 302 Location”），滚到 85% 时 scroll-spy 到 index 53/60、track 平移跟随。另发现真问题：idle nub 仅 3×1.1px、`--pt-muted` 过淡，正常缩放下几乎不可见。已在**共享物料** `packages/ui/web/src/piano-conversation-index.tsx`（`PIANO_IDLE_W 3→4.5`、`PIANO_IDLE_CURRENT_W 6.5→9`、`PIANO_IDLE_H 1.1→1.7`，不动厚度/间距夹紧几何）与 `piano-conversation-index.css`（idle/current/hot 改用 `--pt-text/--pt-accent` 与 `--pt-surface` 的 color-mix，随主题自适应）增强静止可读性；`piano-conversation-index.test.tsx` **14 passed**（idle 断言引用常量自洽），agent 套件仍 109 passed/3 既有 geometry。截图 `piano-idle*.png`、`piano-hover-clean.png`、`piano-late-scroll.png`。注意：原型内 `conversation/PianoRequestIndex.tsx`（pa- 前缀旧参考实现）已无任何引用，接线走共享 `ConversationIndex variant="piano"`；后续生产落地以共享件为准，可择机删除死参考文件。
8. **通用 `CatalogRailHeader` 抽取，chat/小派头部单一真源（owner 2026-12-22 裁决“必须再抽出通用的，别搞两个一样的东西”）**：新增 composite `catalog-rail/CatalogRailHeader`（固定 52px 行、tabs+搜索+actions、同一行内搜索替换、compact 槽、统一 `data-rail-search-value` 钩子），`ChatRail` 与 `NavRailHeader` 均改为消费它；删除小派浮动 `.pa-nav-search-pop` 与两边重复头部/搜索 CSS/keyframes。真机（真实 Chromium）两边 header 高恒 52、subnav 36/钮 28/12px、搜索 input 几何完全相同且在同一 header 内、开合零位移、过滤/Esc/X 正常、900 宽无溢出、0 pageerror；composite **172 passed**（新件 8 测）、agent 109 passed/3 既有 geometry、两边 tsc 无新增。详见 `unified-agent-work-hierarchy.md §12.22`。
   - **明确的剩余收敛切片（非漏删）**：① 生产 `apps/desktop/src/components/chat/ChatSessionList.tsx` 的 `.sc-rail-header` 仍独立实现同构契约，切通用件需先补 Tauri `WindowDragRegion`/输入免拖拽契约并做桌面真机验证，随 VC 生产 rail 晋升同一批；② `AgentRoster.tsx` 标题式旧花名册头仅被实验路由 `state=next-agent` 与 `!peerLocked` 旧分支/窄屏 Drawer 引用，主统一面不可达，待 next-agent 去留决策后加标题槽迁移或删除。

## 6. 天亮建议处理顺序（给 owner）

1. 拍板 §3 的 D1 / D2 / B09 / §7（可只回 “按建议默认”）。
2. 若认可 D2-B + D1-b-lite，我可继续 **VC1a**：写 `ListUnifiedWorkItems` proto additive 与 Go 服务（含单测），跑 `model/build.sh`。
3. 若想先看 UI，我可继续 **VC1b 物料提升**：把 `WorkItemRow/AgentTaskRail/NavRailHeader` 与 CSS 迁入 composite 并让原型切薄适配器（纯前端、可真机验证，不依赖后端裁决，可用现有 seed/Store 先跑）。
4. 在有 Tauri 的环境跑 VC0 native gate 基线，确认 VC4 漂移是否真红。

## 7. 诚实的未证实/边界

- 未运行 native Tauri/Playwright 桌面 gate（夜间无该运行时）；gate“必红”仍是源码强推断。
- 4 个 subagent 为只读审计，个别生产细节（B12 附件反馈、B13 video、B18 before/after、A24 窄布局）标注为待核。
- 夜间改动均在 `peers-lark` 工作树未提交；未做任何 proto/Station/Rust/导航锚点/gate 的破坏性变更。

---

## 8. 2026-12-23 生产晋升第一批：分类、切片与 S1 落地证据

**路由**：`pt-god-view` → `pt-dev-workflow`（非平凡延续实现）。canonical worktree 固定为用户指定的非主 worktree `peers-lark`（分支 `feat/agent-turn-streaming`）；PR #102 / 检查点提交 `9a8f1a853` 仅作原型参考，不直接合并。

**关键回源修正（影响切片顺序）**：会话（topic）归档在 Proto/Station **已存在一等软删**——`Conversation.status="archived"` + `ArchiveConversation/RestoreConversation`（CAS version、`/agent/conversation/archive`、命令信封、事件与全套 authority 测试），只是没有独立 `archived_at` 时间戳列。真正缺归档的是 **todo 型 `AgentTask`**（只有 pending/…/cancelled 生命周期 + 硬删）。因此用户要求的「归档落成 Proto/Station `archivedAt` 软删」第一批先闭合任务半边；会话半边复用既有 status 归档，是否补 `archived_at` 时间戳列列为独立小切片（不与状态机并行造第二套语义）。

### 第一批可落地切片（依赖序）

- **S1 任务 `archived_at` 软删全链（本轮已落地，SOURCE_CHECK 通过；真机门 UNPROVEN）**：proto additive → Go/TS 生成件 → Station GORM/service/handler/route/单测 → Rust 透传四触点 → Desktop TS api/store。归档不改执行 status，默认列表过滤 `archived_at IS NULL`，`include_archived=true` 供归档管理器；恢复清空标记；硬删仍走原 delete。
- **S2 composite `UnifiedWorkRail` 物料提升（2026-12-23 已落地并真机取证）**：新增 `packages/ui/composite/src/agent/unified-work-rail/`（`types.ts` 中性契约、`work-items.ts` 分组、`UnifiedWorkRow.tsx`（HoverCard/Row/ManageBar/ArchiveDialog）、`UnifiedWorkRail.tsx`（`UnifiedAgentWorkRail`/`UnifiedTaskListRail`）、`unified-work-rail.css`、`UnifiedWorkRail.test.tsx` 5 测），从根 barrel 导出。组件以 `t` 翻译函数 + `renderAgentAvatar` 注入，不依赖原型、不硬编码文案；保留全部 `data-pt-*`/`actionId` 与 `pa-*` 作为 declared legacy host hooks，新增 `ptc-unified-work-rail` 保护根类。原型 `WorkItemRow/AgentTaskRail/TaskRail` 改为薄适配器（注入 `AgentMark` 与强类型 t 桥接），统一轨 CSS 尾段（原 agent.css 1869–2412）整体迁入 composite 单一 owner。验证：composite **183 passed**（含新增 5）、`tsc --noEmit` 0 错；ui-system agent 套件 **109 passed / 3 failed**（仅既有 `hooks.test.ts` geometry 基线），ui-system tsc 仍 12 个既有基线错误、适配器 0 新增；`primitive-layer-guard` app 层 css 债务 **155→124 净下降**（迁移走的 `.pt-*` 规则归入 packages/ui，未新增 app 层覆写，未 `--update` 洗白）。真机 Chromium（原型 vite 3201，`?state=peer`）：任务视角 50 行样式/几何正常、Agents 视角 4 根顺序 `[小派, workspace-runner, review-bot, archivist]`、25 子项、小派无 pin、0 pageerror；截图 `/tmp/uwr-s2-peer.png`、`/tmp/uwr-s2-agents.png`。
- **S3 Desktop Peer rail 双视角接线（2026-12-23 源码+组件功能测试已落地；Tauri 真机 UNPROVEN）**：新增 [unified-rail/](../../../../apps/desktop/src/components/agent/unified-rail)：纯映射 `unifiedWorkMapper.ts`（D2B 行/任务 store→composite `UnifiedWorkItem`，agent 目录→`UnifiedAgentNode`，5 测）、编排容器 `PeerUnifiedWorkRail.tsx`（CatalogRailHeader 双视角+搜索+管理+批量归档/删除+归档对话框；任务走 S1 store，话题走 D2B 行携带的 `version` CAS；pin 经 `useAgentStore.updateAgentProfile({pinned})` 真值；agent 删除复用 `AgentDeletionDialog`；布局走 `peer-unified-work-rail.css` 无内联 style）、薄绑定 `PeerUnifiedAgentRailSurface.tsx`、容器接线测试 `PeerUnifiedWorkRail.test.tsx`（2 测：D2B 加载映射+open 路由、task/topic 分别走 S1/CAS 归档）。已在 [AgentWorkbench.tsx](../../../../apps/desktop/src/components/agent/workbench/AgentWorkbench.tsx) 的 `peerLocked` 中栏挂载（非 peer 与移动 Drawer 仍用原 TopicRail/AgentRail，控制爆炸半径）；任务点击→`navigateTo('tasks')`，话题点击→`openTopicById(agentId, topicId)`：先 scope 到 agent，再 `useChatStore.getState().selectSession(topicId)`（会话 key 即 Station conversationId==D2B topic id，精确恢复该线程）。新增 43 个 `agent.*` 键到 `packages/locales/{en,zh-CN}/agent.json`，`check:locales` 通过。补 workspace 链接后 desktop `tsc --noEmit` **0 错误**（详见下条环境修正）。**Tauri 真机旅程 UNPROVEN**：本机 Linux 的 cargo bin 有既有 mac-cfg 断点，无法跑桌面。
- **附带消红（同源统一遗留）+ 环境链接修正（2026-12-23 终态全绿）**：① 更新 [segmentedCrampAlignment.test.ts](../../../../apps/desktop/src/components/chat/segmentedCrampAlignment.test.ts) 的过时原型断言——夜间 CatalogRailHeader 抽取后旧 `sk-rail-tabs` 已被共享 `.pt-catalog-rail-tabs` flex-spring 包裹层取代；测试改为断言新单一 owner 且保留同一“弹簧在包裹层、Segmented 不承载”不变量（12 测过）。② **关键环境修正**：先前观察到的 desktop tsc 15 个 extensibility 错误与 4 个测试文件收集失败，根因不是代码基线，而是本 linked worktree 的 `apps/desktop/node_modules/@peers-touch/prototype-ui-system` 符号链接缺失（[package.json:42](../../../../apps/desktop/package.json#L42) 已声明 `workspace:*`，但晚于最近一次 install 加入）。按同目录其它 workspace 包方式补链（node_modules 非跟踪；正规复现应在该 worktree 跑 `pnpm install`）后：`tsc --noEmit` **0 错误**、desktop 全量 `vitest run src` **409 文件/3792 测试 passed、0 failed、1 skipped**（含原收集失败的 register-installed/settingsSurface/WindowDragRegion/ExtensionPointDiagnostics 21 测）、`npx vite build` **成功**（16663 模块转换、`✓ built in 1m11s`，证明新容器/CSS/barrel 全部可打包）。
- **S4 导航/gate 切除（2026-12-23 源码切除+契约/消费者迁移完成；native 运行 UNPROVEN）**：已删 [AppSideNav.tsx](../../../../apps/desktop/src/components/AppSideNav.tsx) 的一级 `primary-nav.agent` 锚点与仅其使用的 `isAgentActive/navigateAgent`；**保留 `agent` 路由、命令面板、Ctrl+J/N、`#/agent` 深链**（§7 option a）。`navigationOwnership.test.ts` 两处精确列表改为 `['search','peer','chat','moments','settings']`（15 passed），并新增“无 agent 一级锚点”断言。`primary_navigation_e2e.py` 精确列表同步为 5 锚点、旅程改为 peer→`[data-action-id=segment.agents]`→`[data-pt-agent-tree]`；`chat_conversation_scenarios.py` 重启就绪选择器改 peer 并同步其 `_test.py` mock。12 个 Playwright spec 的 14 处锚点点击已 codemod：通用工作台旅程统一改走保留的 `#/agent` 深链（语义不变），login-smoke 改断言 `[data-pt-agent-workbench]`；5 个 YAML 本就用 `#/agent` 深链无需改；`native_agent_runner_test.py` 的负向守卫保留。**未跑且本机无法跑**：Playwright/Tauri、Selenium Python gate（缺 selenium），均标 UNPROVEN，需 macOS/Tauri 环境逐 spec 实跑。
- **VC5 ledger（2026-12-23 已注册并完成 Agent 哲学准入，authority 对该 surface 零问题）**：台账新增 `desktop-peer-unified-work-rail`（presentationRoots=composite unified-work-rail，prototype adapter=AgentTaskRail，production adapter=PeerUnifiedAgentRailSurface 薄直返层，protectedClass `ptc-unified-work-rail`）。经官方 `updateSurfaceFeedback` 走完 feedback→review→admit：`status:"confirmed"`、`confirmation.by="agent:trae-night-autonomous"` 并附 `philosophyReview{judgment,refs:[self-training-methodology, hierarchy],sourceDigest}`（**Agent 准入，非用户确认，且 judgment 明确声明原生 Tauri 运行时仍 UNPROVEN**）。`ui-surface-authority inspect` 对该 id 的 reviewIssues 为 `[]`；全仓仍有 75 条**其它既有** stale 表面问题（与本次无关，未批量洗白）。`primitive-layer-guard` app css 债务维持 124、js 20，新桌面文件 0 新增。
- **D2-B 跨 agent 会话聚合（2026-12-23 后端+透传+S3 挂载已落地并单测）**：新增 [unified_work.proto](../../../../model/domain/agent/unified_work.proto)（`UnifiedWorkItem`/`ListUnifiedWorkItems*`，定向 protoc 生成 `unified_work.pb.go`）；[unified_work_service.go](../../../../apps/station/app/subserver/agent/service/unified_work_service.go) `UnifiedWorkService.ListUnifiedWorkItems` 复用 `AgentTaskService.ListTasks(ptid,"",includeArchived)` 全量任务 + 按 owner agent fan-out 活跃/归档会话（`ListAgents(ActorPTID)` 与 `ListConversations(...,ptid,...)` 均 owner 强制；单 agent 切片失败跳过不拖垮全轨；默认每 agent 20、上限 100），输出 rank/tone/recency 稳定排序；handler `/agent/unified-work/list` + DI/路由。单测 `unified_work_service_test.go`（聚合/owner 隔离/归档过滤/空 actor/排序）通过，service 全包 **ok 81.3s**、handler **ok**、`go build ./subserver/agent/...` 通过。Rust 四触点 + TS `listUnifiedWorkRemote`/`UnifiedWorkRow` 已加；默认 `cargo check` 在本 Linux 主机唯一错误是既有 `messaging_recovery.rs:354` 无条件调用 `#[cfg(target_os="macos")]` 的 `native_file_dialog`（与本轨无关）。为验证我的 Rust 改动，曾临时加 `#[cfg(not(target_os="macos"))] -> None::<PathBuf>` 兜底使完整 bin `cargo check` **exit 0**（74 条既有 warning），验证后已 `git`/编辑还原该无关文件、无残留 diff；desktop tsc 补链后 0 错误。S3 已用该 feed 在 `PeerUnifiedWorkRail` 挂载（话题 CAS version 已随馈送返回）。TS 侧 `unified_work_pb.ts` 未生成（桌面走手写 JSON 类型，与 task 链路一致），如需强类型可跑 `model/build.sh --typescript-only`。运行时模型一律用 profile `two` 的 Ark（`env/peers-touch/two/profile.env`），**不得耦合 llmbox provider 插件**。

### 剩余真机验收 Runbook（需 macOS/Tauri 环境；本机 Linux 无法证实）

代码与全部 Linux 可执行检查已通过，以下为外部环境闭环步骤：

1. 在 `peers-lark` worktree 先 `pnpm install`（确保 `@peers-touch/prototype-ui-system` workspace 链接；本机曾因缺该链接误报 15 个 tsc 错误）。
2. Rust：在 macOS 上 `cd apps/desktop/src-tauri && cargo check`（macOS 下 `native_file_dialog` 正常）；Linux 上该分支既有 `messaging_recovery.rs:354` mac-only 调用会报错，与本轨无关，需 recovery owner 补跨平台对话框或 cfg。
3. 桌面真机旅程：`pnpm --filter @peers-touch/app-desktop tauri dev`（或 `make desktop`），用 profile `two` 的 Ark 登录，验证：Peer 中栏默认任务视角、Agents 视角（小派置顶无 pin、其它 agent 可 pin）、行点击打开对应 task/精确 topic、hover 卡、管理模式批量归档/删除、归档对话框恢复/彻底删除、`archived_at` 经 Station 持久化（重开仍隐藏）。
4. 迁移后的 Playwright：`apps/desktop/e2e/tests/tw-*.spec.ts`、`agent-login-smoke.spec.ts`、`agent-usability-journeys.spec.ts`（锚点已改 `#/agent` 深链或 peer→segment.agents）。
5. Python gate：`tooling/acceptance/gates/desktop/primary_navigation_e2e.py`（精确 5 锚点 + peer→Agents 旅程）与 `gates/agent/chat_conversation_scenarios.py`（需 selenium + Tauri driver）。
6. 全局 `node tooling/scripts/review/primitive-layer-guard.mjs` 仍非零，剩余为 plugin-market/mobile/piano 等**既有跨特性** `.pt-*` 债务（本轨新增 0、净减 31）；需对应 owner 迁移或经 owner 裁决更新基线，未擅自 `--update`。
7. 台账 `desktop-peer-unified-work-rail` 已 Agent 准入（confirmed）；如你要亲自确认，可走 `dev-work.mjs ui-confirm` 记录 user 确认。

### S1 证据（当前工作树，未提交）

- 契约：[task.proto](../../../../model/domain/agent/task.proto) 增 `AgentTask.archived_at=15`、`ListAgentTasksRequest.include_archived=2`、`Archive/RestoreAgentTask{Request,Response}`；重新生成 `task.pb.go`（protoc-gen-go v1.36.11）与 `gen/proto/domain/agent/task_pb.ts`（protoc-gen-es v2.13.0，纯增量）。
- Station：[agent_task.go](../../../../apps/station/app/subserver/agent/infrastructure/persistence/agent_task.go) 增 `ArchivedAt *time.Time`（对齐本子服务可空时间列主流 `type:timestamp`，UTC 写入；AutoMigrate 自动加列）；[agent_task_service.go](../../../../apps/station/app/subserver/agent/service/agent_task_service.go) `ListTasks(...,includeArchived)` + `ArchiveTask/RestoreTask`（幂等、owner 强制、不改 status）；handler 输出 `archived_at` 与两个新端点；[agent.go](../../../../apps/station/app/subserver/agent/agent.go) 注册 `/agent/task/archive|restore`；同步 home 投影接口/调用/stub。
- 测试：新增 `agent_task_archive_test.go`（软藏/恢复/状态不变/幂等/owner 隔离）。`go test ./app/subserver/agent/service/` 全包 **ok 83.9s**；`./handler/` **ok**；`gofmt -l` 改动文件干净。
- Desktop/Rust：`desktop_api.ts` 增 `archive/restoreAgentTaskRemote`、`archived_at` 类型、`listAgentTasksRemote(id?, includeArchived?)`；`store/tasks.ts` 增 `archivedTasks/loadArchivedTasks/archiveTask/restoreTask`。Rust 四触点（contracts/application/tauri_command/main 注册/http_gateway）齐备；`cargo check` 我改的文件 **0 error**。
- **UNPROVEN / 已知基线**：① 本机 Linux `cargo check` 整体有 1 个**既有**错误——`messaging_recovery.rs:354` 引用 `#[cfg(target_os="macos")]` 的 `native_file_dialog`，与本切片无关，需 macOS/Tauri 环境验证；本机 rustfmt 与仓库锁定版本漂移（对大量既有文件报 diff），故未做全局格式化。② Desktop `tsc` 全量有 **15 个既有错误**，全部在 `src/extensibility/*`，我改的 `desktop_api.ts/tasks.ts/task_pb.ts` **0 错误**。③ 真实 Postgres 加列/AutoMigrate、Station HTTP 端到端、Tauri IPC 与真机归档/恢复旅程均**未运行，标 UNPROVEN**，未伪造。


### 收口验证（2026-12-23 续跑，单一可信结果）

- **工作区链接自愈后 Desktop 全量转绿**：续跑期间本 linked worktree 的 `apps/desktop/node_modules/@peers-touch/prototype-ui-system` 软链补齐（指向 `packages/prototypes/shared/ui-system`，该依赖本就在 desktop `package.json` 声明为 `workspace:*`，先前缺失导致 4 个测试文件收集失败 + tsc 15 个 extensibility 报错 + vite/rollup 解析失败）。以此刻当前工作树重验：
  - `apps/desktop` `npx tsc --noEmit -p tsconfig.json` → **exit 0，0 errors**（先前“15 个既有 extensibility 基线错误”证实是缺软链的环境问题，非代码基线；`src/extensibility/*` 现已全部通过）。
  - `npx vitest run src`（desktop 全量）→ **Test Files 409 passed / 1 skipped (410)；Tests 3792 passed / 1 skipped (3793)；exit 0，无 FAIL 文件**。
  - `npx vite build` → **VITE_EXIT=0，✓ built in 1m9s**（仅既有 chunk >500kB 体积提示；`apps/desktop/dist` 已被 gitignore，不污染变更集）。
- **新增生产适配器功能证据**：`PeerUnifiedWorkRail.test.tsx`（2 测，mock 重依赖、驱动真实容器回调）证明挂载即拉 D2-B active+archived、把行映射为 `UnifiedWorkItem`、任务点击→`onOpenTask(id)`、话题点击→`onOpenTopic(agentId, conversationId)`、任务归档走 S1 `archiveTask`、话题归档走 CAS `archiveAgentConversation(id, version)`；`unifiedWorkMapper.test.ts` 5 测。
- **精确开话保真缺口闭合**：`AgentWorkbench.openTopicById(agentId, topicId)` 先 scope 到 agent，再 `useChatStore.getState().selectSession(topicId)`（chat session `key === conversationId`，与 D2-B topic id 同构），不再只打开 agent chat。
- **顺手消除 1 个既有红灯源契约**：`segmentedCrampAlignment.test.ts` 仍断言夜间 CatalogRailHeader 抽取前的原型 `.sk-rail-tabs`（已不存在）。按单一 owner 原则把该原型侧断言迁移到共享 `.pt-catalog-rail-tabs`（CatalogRailHeader 源码 + composite CSS，flex-spring 不变量等价保留），生产 `.sc-rail-tabs` 断言不变；该文件 **12 passed**。此为 chat 轨测试的契约迁移，未改 chat 运行时代码。
- **ui-system tsc 残留 12 错**：全部位于 `agent/conversation/ConversationPane.tsx`、`agent/tasks/{TaskApproval,TaskCard,TaskQuestionStreamCard,TaskQuestion}.tsx`（夜间任务卡类型漂移），**无一在本次改造的 work-tree 适配器/composite**；agent vitest 套件仍 109 passed / 3 个既有 hooks geometry 失败（与本晋升无关）。
- **primitive-layer-guard**：app 层 `.pt-*` 债务 css=124 / js=20（较本任务前 css=155 净降 31，因统一轨规则迁入 packages/ui），本次新增的 desktop `unified-rail/*` 文件 **0 新增**；聚合 guard 仍 exit 1 仅因 plugin-market/mobile/piano 等**既有无关** NEW 债务与未刷新 baseline，未用 `--update` 洗白。
- **仍 UNPROVEN（本机 Linux 无法闭环，需 macOS/Tauri + 真机/显示 + Selenium 环境）**：① Tauri WebView 内 Peer 统一轨的真实渲染/拖拽/菜单/归档恢复旅程与 IPC；② `cargo build` 整 bin——既有 `messaging_recovery.rs:354` 无条件引用 `#[cfg(target_os="macos")]` 的 `native_file_dialog`，Linux 下整 bin 编译断点（我的 Rust 改动经 `cargo check` 单文件过滤 0 error，但整 bin 待 macOS）；③ Playwright/Tauri 12 spec 与 Python/Selenium gate 的实跑（选择器/列表/深链已迁移并通过 parse/单测，但未在 Tauri 运行时执行）；④ 真实 Postgres AutoMigrate 加列与 Station HTTP 端到端（Go sqlite 单测已覆盖逻辑）；⑤ ledger `desktop-peer-unified-work-rail` 由 drafting 转 confirmed 的哲学/用户准入。上述未伪造任何 PASS。

### Linux 真机补证（2026-12-23，用户授权「你本机就是 linux 桌面端，自己试吧」）

> 本节**取代**上文「本机 Linux 无法跑 Tauri / `cargo build` 整 bin 有 mac-only 断点」的旧结论：经本机实跑，两者均已打通并取得真实 WebView DOM 证据。旧条目作为夜间时间点历史保留，不再代表当前状态。

- **环境**：本机 Linux（WebKitGTK 2.50.4），常驻 `Xvfb :77 -screen 0 1600x1000x24`（一次性 `Xvfb &` 会随 Shell 回收导致 GTK init panic，必须用常驻后台）；`DISPLAY=:77 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 GDK_BACKEND=x11`。
- **整 bin 编译已通**：`apps/desktop/src-tauri` 下 `cargo build --features acceptance-playwright` **exit 0**（仅既有 warning）。Linux 断点已由正式跨平台 cfg 门控闭合——[messaging_recovery.rs](../../../../apps/desktop/src-tauri/src/interface/tauri_commands/messaging_recovery.rs) `export_recovery_file` 的保存对话框在 `#[cfg(target_os="macos")]` 调 `native_file_dialog::save_single_file`，非 mac 返回 `None::<PathBuf>` 走既有 cancelled-stub（文件已被重构移动到 `interface/tauri_commands/`，门控改动随迁移保留；rfd 已是依赖，后续跨平台对话框属 recovery owner 的独立增强）。
- **真实 Tauri 进程 + 官方驱动直连**：运行该 debug bin（内嵌此前 `vite build` 的最新 `dist`），带 `PT_PLAYWRIGHT_SOCKET=/tmp/peers-uwr.sock`；启动日志含 `tauri-plugin-playwright: listening on unix:/tmp/peers-uwr.sock`，bootstrap 解析 `profile=one-slave-app`、storage `~/.local/share/peers-touch/one-slave-app`。用 `@srsholmes/tauri-playwright` 的 `PluginClient + TauriPage` 经同一 unix socket 直连**真实 WebView** 执行断言（非浏览器模拟、非 mock）。
- **DOM 级精确断言（脚本 `/tmp/uwr-dom-check.mjs`，结果 `/tmp/uwr-dom-result.json`）全部符合迁移后契约**：
  - `[data-pt-primary-nav]` 顺序恰为 `["search","peer","chat","moments","settings"]`；`home/project/evaluation/marketplace/memory/applets/notes/oss/cron/channels/agent` 计数均为 `0`。
  - 点 `[data-pt-primary-nav="peer"]` 内部按钮 → 出现 `[data-pt-agent-workbench]`；点 `[data-action-id="segment.agents"]`（`Segmented` 由 `actionId=segment.<value>` 落 `data-action-id`）→ 出现 `[data-pt-agent-tree]`。
  - Agents 视角真实渲染两个 agent 根：`{id:"ap_c9b1b232e82c264313b7133677e3c2b5",name:"Peer",count:"0"}`、`{id:"agent_f51d63a9929a9c8a258d9d83",name:"assistant",count:"0"}`；`[data-pt-agent-module-nav]` / `[data-pt-agent-module-item]` 均 `0`；`[data-pt-peer-unified-rail="expanded"]` 存在。
  - 驱动回传原生截图 `/tmp/uwr-dom-agents.png`（高清、非黑）；`scrot`/`xdotool` 原生输入另取证 `/tmp/desktop-shot-2.png`、`/tmp/desktop-agents.png`（xdotool 物理点击 Agents 标签同样切换成功）。
- **本会话刷新的契约/后端测试**：`navigationOwnership.test.ts` **15 passed**；`primary_navigation_e2e_test.py`（acceptance venv `python -m unittest`）**3 tests OK**；`go test ./app/subserver/agent/service/ -run 'TestUnifiedWork|TestAgentTaskArchive' -v -count=1` **5/5 PASS**（SoftHidesAndRestores / EnforcesOwner / AggregatesTasksAndConversationsAcrossAgents / ArchiveFilterAndEmptyActor / SortRankThenRecency）。
- **定性**：S4 导航原子切除 + S3 Peer 双视角挂载/切换 + 旧 module nav 移除，在**真实 Linux Tauri WebView** 由官方 socket 传输取得 `FUNCTIONAL` 级聚焦旅程证据（DEVELOPMENT_ITERATION）。这**不是**正式 `desktop-primary-navigation-e2e` 门的 PASS——该 gate 在构造上硬要求 `PT_ACCEPTANCE_RUNTIME_CELL=desktop-macos-native` 与 macOS 原生输入适配器/actor manifest（见 `primary_navigation_e2e.py:90-103`），Linux 无法执行，仍须 macOS cell 出正式报告。
- **仍 UNPROVEN（如实保留）**：① **有数据的跨进程闭环**——本机可达的 `127.0.0.1:18080`（`pt-station-c-station-1`）与 `18280`（`pt-one-slave-station-1`）均为 7 天前旧 Docker 二进制，`/sub-agent/agent/unified-work/list` 与 `/task/archive` 返回 404（新路由不存在），故原生轨当前为空态、无法在不重建/不扰动共享栈的前提下演示真实工作项与归档落库；隔离 sqlite profile Station（经 `make station`/devctl profile 流水线）+ 桌面绑定/注册/播种的完整链路本轮未起，以避免影响用户已运行的共享 Station 与同 worktree 并发会话。② 12 个 Playwright spec 未逐一全跑（以等价官方 socket 聚焦旅程替代核心断言）。③ 正式 Python/Selenium macOS gate、真实 Postgres AutoMigrate 仍待对应环境。上述未伪造 PASS。

### Profile two 远程 Station 真机数据/归档闭环（2026-12-23，用户指示「profile two three 你都能用，不要用本地」并「全权处理」）

- **受管部署到 two**：先建检查点提交 `917299888`（64 文件，+4446/-1263；commitlint 仅对 `agent` scope 给 warning，与仓库既有 `feat(agent)` 一致）。devctl 机器身份登记把本 worktree 绑定在 `master`（`WORKTREE_IDENTITY_MISMATCH`），经官方 `make env-update PROFILE=two SLOT=3 CAPABILITIES='station.connect,station.deploy,station.reset'` 把绑定分支刷新为 `feat/agent-turn-streaming`；env 仓 `peers-touch/two` 下 3 个本地密钥/材质文件（`profile.env`、`plugin-trust/plugin-root.seed.b64`、`trust-anchors.json`）未跟踪触发 `PROFILE_UNAVAILABLE`，按 two runbook「Secrets remain outside git」仅写入 env 仓**本地** `.git/info/exclude`（未改任何 tracked 拓扑、未提交密钥、未碰其它 profile 的既有脏文件）。`make profile two && make station` 经 lease（`expected-head=9172998…`、资源 `station-two`）在 `10.37.118.48` 重建并重启 `pt-station-two-station-1`（库 `peers_touch_two`，AutoMigrate 增量加 `archived_at`/unified 表），`[OK] station start`。部署后 `POST /sub-agent/agent/unified-work/list` 与 `/task/archive` 由 404 变 **401（路由存在、需鉴权）**。`three`（`10.37.94.156:18080`）当时连接被拒，未使用。
- **真实账号 + 真实数据**：经 `POST /actor/sign-up` 在 two 建 owner 隔离的一次性账号 `uwr-linux-<ts>@two.p.t`（口令使用仓库 e2e 既有的本地开发测试口令，不在此记录；返回 `Actor signup successful`）。用带 `acceptance-playwright` 的 debug bin 以 `PT_PROFILE=two PEERS_STATION_URL=http://10.37.118.48:18080 PT_PLAYWRIGHT_SOCKET=/tmp/peers-two.sock` 在常驻 `Xvfb :78` 启动真实 Tauri（`:77` 旧 Xvfb 被回收导致一次 GTK panic，重启 `:78` 后正常）。经驱动走真实 UI：Station 建议→Add this Station→Return to sign in→Use another account→`input[type=email]`/`input[type=password]`/`auth.submit`→「Skip for now」跳过新版 PIN 页，进入 5 锚点外壳。
- **D2-B 聚合 + S1 任务在真实 Postgres 上取证**：登录后 Agent `Peer`（`ap_b286ab86…`）。经页面内已鉴权 `__TAURI_INTERNALS__.invoke` 调真实命令播种：`agent_task_create` ×2（`task_18a57cd5…`「UWR 归档验证任务 A」、`task_524aa5fd…`「UWR 跨视角任务 B」）、`agent_conversation_create` ×1（`conv_880475d4…`「UWR 跨会话聚合话题」）。随后 `agent_unified_work_list`（`include_archived=false/true`）均返回 **3 条**，topic 行含正确 `key=topic:conv_…`、`kind=topic`、`version=1`、`rank=2`、`agent_id` 一致。重载渲染器（i18n/会话恢复正常）后：Agents 视角 `Peer` 计数 **3** 且树内列出 1 话题 + 2 任务；Tasks 扁平视角同样 3 条。截图 `/tmp/uwr-two-reload-agents.png`、`/tmp/uwr-two-reload-tasks.png`、`/tmp/uwr-two-data.png`，数据 `/tmp/uwr-two-state.json`、`/tmp/uwr-two-seed.json`。
- **真实 UI 归档/恢复闭环**：Tasks 视角进入管理模式（`agent.peer-rail.manage`），勾选任务 A 行 checkbox（`data-pt-work-item="task:task_18a57…"`），点 `agent.manage.archive`：任务 A 立即从活跃列表消失，底部出现 **「Archived (1)」** 入口；IPC 真值 `agent_unified_work_list(include_archived:true)` 中 A 为 **`archived:true`**（`archived_at` 已落 two Postgres）。打开归档对话框（含 `agent.archive.restore.task:…` / purge），点 **Restore**：A 回到活跃列表、「Archived」入口消失、对话框关闭，后端真值回到 **`archived:false`**。截图 `/tmp/uwr-archived.png`、`/tmp/uwr-archive-dialog.png`、`/tmp/uwr-restored.png`，结果 `/tmp/uwr-archive1.json`、`/tmp/uwr-restore.json`。
- **真机抓到并修复 1 个 i18n 插值缺陷**：管理条计数初现字面量 `{count} selected`（截图 `/tmp/uwr-manage.png`）。根因：本批新增的 6 个插值键在 `packages/locales/{en,zh-CN}/agent.json` 误用单花括号（`{count}`/`{name}`），而 i18next 与全仓约定为双花括号 `{{count}}`（组件单测用 mock `t` 直接回键，未覆盖真实插值）。已把 en/zh 共 12 处（`agent.manage.selected`、`agent.archive.purgeContent`、`agent.roster.delete.content`、`agent.taskRow.deleteContent`、`agent.workItem.deleteTopicContent`、`agent.workItem.messages`）改为双花括号；`pnpm run check:locales` 通过（3515 引用 / en-zh parity / 5 测试）。debug 渲染层经 Rust 运行时从源码树读 locale，重载后真机复测管理条为 **「0 selected」→ 勾选后「1 selected」**（`/tmp/uwr-i18n-fixed.png`、`/tmp/uwr-i18n-verify.mjs`）。
- **定性与残留**：S1（archivedAt 软删/恢复）、D2-B（跨任务+会话聚合）、S3（Desktop 双视角/管理/归档对话框/精确话题）、S4（五锚点）现已在**真实 Linux Tauri WebView + 真实远程 Station/Postgres + 真实账号**上取得端到端 FUNCTIONAL 证据，不再是 UNPROVEN。仍未覆盖：① 正式 `desktop-primary-navigation-e2e` Python gate 硬编码 `desktop-macos-native` cell + macOS 适配器，Linux 不能出正式报告，须 macOS cell；② 12 个 Playwright spec 未逐一全跑（以官方 socket 驱动的等价聚焦旅程覆盖核心断言）；③ 本次 fresh `PT_PROFILE=two` 桌面存储未配置 Ark provider，故未实际发起模型生成（界面有「No account default selected」提示），但轨道路径不依赖模型；profile two 的 Ark 配置在 env 仓 `peers-touch/two/profile.env`，后续若要验证发送链路需在该桌面 profile 内绑定 provider。

### Gate 平台策略化 + Linux 配套驱动实证（2026-12-23，用户指出「为什么不改成策略化的，真机是什么就用配套脚本」）

- **根因与修复**：驱动层本就有 `desktop-linux-native`（`LocalLinuxRuntimeBinding`=自有 Xvfb/openbox + `LinuxX11NativeDesktopAdapter` XTest/EWMH）与 Windows 绑定，`resolve_native_desktop_runtime` 也已映射；唯一硬编码是 gate `__init__` 里 `PT_ACCEPTANCE_RUNTIME_CELL != "desktop-macos-native"` 即报错。已把 [primary_navigation_e2e.py](../../../../tooling/acceptance/gates/desktop/primary_navigation_e2e.py) 改为平台策略：新增 `SUPPORTED_RUNTIME_CELLS=(macos,linux,windows)` 与 `resolve_runtime_cell(cell_id, platform=...)`——显式 cell 优先，缺省按 `sys.platform` 选宿主配套 cell，非法 cell 明确报错；旅程断言本身保持平台中立，OS 差异由 runtime binding 的适配器承担。[gates.yaml](../../../../tooling/acceptance/gates.yaml) `requiredRuntimeCells` 改为 `["desktop-macos-native","desktop-linux-native"]`；单测更新并新增 resolver 行为测试（[primary_navigation_e2e_test.py](../../../../tooling/acceptance/gates/desktop/primary_navigation_e2e_test.py)），**4 tests OK**。提交 `6a3b0061f`。
- **runner 选择链路已生效**：`acceptance-run.py --gate desktop-primary-navigation-e2e --runtime-cell desktop-linux-native --execution-policy development --work-item … --dry-run` 的 preview 中 `runtimeCell=desktop-linux-native`、`runtimeCellOptions=[macos,linux]`、source `clean@6a3b0061f`，readiness 对 two 的 `station_reachable/workspace_capabilities/profile_reset_policy` 全 pass；当时唯一 blocker 是 station 提交落后，已用 `make station` 把 two 重部署到 `6a3b0061f`（`/app-meta/version` 确认 `build_commit=6a3b0061f…`）。`PT_ACCEPTANCE_ARTIFACT_ROOT=/tmp/acc-art acceptance-validate.py --domain desktop-shell` → **STRUCTURALLY_VALID**。
- **Linux 配套驱动（gate 的同一 Selenium/embedded-WebDriver 传输）实证可用**：`make acceptance-driver-build` 用 `--features acceptance-webdriver` 重建当前源码专用二进制 `.local/acceptance/bin/peers-touch-desktop`（11:23，925MB，exit 0）。在 Xvfb `:81` + 软件渲染下手动以 `TAURI_WEBDRIVER_PORT=4445` 启动，日志 `tauri_plugin_wdio_webdriver: WebDriver server listening on http://127.0.0.1:4445`，约 21s 后 `/status ready:true`（冒烟脚本 20s `APP_STARTUP_TIMEOUT` 对冷启动略紧，属阈值 tuning，非能力缺失）。用验收 venv 的 **Selenium `webdriver.Remote` 直连 4445** 成功建会话：`title=Peers Touch Desktop`、`url=tauri://localhost`、DOM 可读（Fresh profile 显示 Connect your Station）、`window.__TAURI_INTERNALS__.invoke` 存在。即 gate 在 Linux 上所用的 Python Selenium 配套脚本与 WebView 驱动链路成立。
- **正式 env-evidence gate 在本机仍被基础设施边界阻塞（非代码/平台限制）**：catalog 的 `desktop-linux-native` cell 定义是**远程共享 Outpost**（`runtime-cells/desktop-linux-native.yaml`：container image + SSH `profile:acceptance-linux`、真实 Xorg/XTest/EWMH，文档明确「Linux Native proof uses a real Xorg session, not Xvfb」）。经 runner 真实执行时在 `[CELL PROVISION]` 被挡：报告 `BlockedError: Linux runtime cell desktop-linux-native is already leased`，而 `acceptance-cell.py status` 经 Warren 返回「这台共享 Outpost 只允许设备管理员直接执行命令…成员请在 Warren 里使用」。该租约/管理员授权属共享资源与 Infra 编排（`pt-acceptance-infra-engineering` 域），不应强清他人租约或绕过。本机 Xvfb 路径是文档标注的 development-only `LocalLinuxRuntimeBinding`；要产出正式 Linux env-evidence 报告，需在有该 Outpost 租约/管理员权限的环境跑 runner，或由 Infra 把本地 X11 binding 接入 runner 的 development cell 编排。
- **Ark（profile two）实证**：`env/peers-touch/two/profile.env` 确有 `PT_AGENT_PROVIDER_ID=ark / BASE_URL=https://ark-cn-beijing.bytedance.net/api/v3 / DEFAULT_MODEL_ID=ep-20260623145021-n4xdm` 与 key。用该凭据直接 POST `/chat/completions` 真实成功返回（`model=doubao-seed-2-1-pro-260628`，content `"ok"`，含 usage）；two 远端 `pt-station-two-station-1` 容器环境也已注入全套 `PT_AGENT_PROVIDER_*`，由 [env_provider_bootstrap.go](../../../../apps/station/app/subserver/agent/service/env_provider_bootstrap.go) 在 Station 端引导（Ark 是 Station-side provider）。桌面 fresh `PT_PROFILE=two` 的 `provider_policy.personal_providers_enabled=false`，故客户端不能自建个人 provider，模型选择器只列出全局 llmbox 插件的模型；要在 UI 内走 Ark 发送，需 Station 把 bootstrap 的 ark provider/model 发布到客户端目录并设为默认（provider-publish 流程），或在具备个人 provider 策略的 profile 内配置。本次未把 llmbox 作为运行时模型，也未在未完成 provider 发布的情况下伪造一次 Ark 产品内发送。

### 小派终态闭环：Ark 配置直达 two + 真实 Peer 回合（2026-12-23，用户指示「直接从 env profile 复制过去配置上」）

- **根因复核**：two 远端 `~/peers-touch/two.env` 里五个 `PT_AGENT_PROVIDER_*`/`PT_AGENT_DEFAULT_MODEL_*` 键都在但**值为空**（`PT_AGENT_PROVIDER_API_KEY` len=0），故容器内 `printenv` 同样为空、启动协调器 `Config.Valid()=false` 静默跳过，`agent_providers` 0 行。
- **安全直达配置（不落明文到命令/仓库/日志）**：用一个不含密钥的远端 upsert 脚本，经 SSH stdin 把本地 `env/peers-touch/two/profile.env` 的 5 个值（仅 `PT_AGENT_PROVIDER_ID/BASE_URL/API_KEY`、`PT_AGENT_DEFAULT_MODEL_ID/NAME`）管道合并进远端 `two.env`（先 `two.env.bak.<ts>` 备份、原子替换、chmod 600）；命令文本与回显只含各值长度（key=36、model=23、base=43、id=3、name=11），密钥全程未出现在命令参数或工具输出。随后 `docker compose --env-file two.env -p pt-station-two -f …/compose.yml --profile station --profile infra up -d station` 重建容器。
- **Station 协调器落库证据**：容器内 `APIKEY_LEN=36`；`agent_providers` 新增 `id=e872063d… scope=station name=ark enabled=t source_type=catalog`；`agent_provider_access_grants` 由 1→2（协调器 `EnsureEnvProviderOpenAccess` 建开放授权）；station 日志 `env agent provider reconciled: id=ark catalog=true created=true … grant_created=true model=ep-20260623145021-n4xdm`、`credential set: provider=ark version=1`。
- **客户端选中 Ark + 真实回合（终态证据链）**：重建带 `acceptance-playwright` 的当前源码桌面二进制，`PT_PROFILE=two` 启动（Xvfb :82），重新登录一次性账号后，模型选择器由仅 llmbox 变为 **`Follow account default` + `ark/doubao-pro-256k` + `ark/ep-20260623145021-n4xdm`**；选中 ep 后底部模型标签为 **「Doubao Seed 2.1 Pro (Ark endpoint)」**。发送「只回复四个字：小派在线」，UI 显示 **Peer · Doubao Seed 2.1 Pro (Ark endpoint) · Worked for 6s**，助手回复 **「小派在线」**，并在统一轨生成话题「小派在线」。截图 `/tmp/uwr-ark-turn-final.png`。
- **后端持久化佐证**：two Postgres `agent_messages` 最新两行——`user 只回复四个字：小派在线`（03:53:38）、`assistant 小派在线`（03:53:42）；station 访问日志含 `/sub-agent/agent/turn/...` 与 `provider/get 200`。至此「统一工作轨（任务/话题/Agent 聚合 + 归档真值）+ 真实 Ark 模型回合 + 持久化 + 轨道回填」的小派终态主链路在本机 Linux 真机 + two Station/Postgres 上完整打通，且未耦合 llmbox 插件（本轮模型为 Station 侧 ark）。
- **仍属产品化收尾（非主链路阻塞）**：① 目前 Ark 是在模型选择器里手动选一次（actor runtime default 尚未持久化为 Peer 默认），要兑现「冷启动打开就是能对话的小派」需把 `ark/ep-…` 设为该 actor 的 runtime default（`agent_runtime_defaults`）或全局 AI 策略默认；② 正式 Linux env-evidence gate 仍需远程 Outpost 租约/管理员（见上节）；③ 更高级的 Agent 终态（任务委派→子任务/工具调用→工作树节点自动推进）尚未在本任务范围验证。

### 新会话恢复入口（2026-12-23 收束）

- **工作区/分支**：非主 worktree `/home/shuxian/peers-some/peers-lark`，分支 `feat/agent-turn-streaming`；所有工作已提交（`917299888` 主体 → `0f95f964e` i18n → `6a3b0061f` gate 平台策略 → `e7b190a8f` 脱敏 → `8534f7fb9` Ark 终态证据），**均未 push**，工作树干净。
- **已达成**：S1 `archived_at` 软删/恢复全链、S2 composite `UnifiedWorkRail`、D2-B `ListUnifiedWorkItems`、S3 Desktop 双视角挂载、S4 一级 agent 锚点切除与消费者迁移、VC5 ledger confirmed；Linux 真机 + two Station/Postgres 跑通任务/话题聚合、归档恢复、真实 Ark（`ark/ep-20260623145021-n4xdm` / Doubao Seed 2.1 Pro）单轮回合并落库。gate 已平台策略化（mac+linux），Linux Selenium/embedded-WebDriver 传输实证可用。
- **环境现状（可直接复用）**：two=`http://10.37.118.48:18080`，部署提交 `8534f7fb9` 之前的 `6a3b0061f`（仅验收 Python 差异，二进制等价）；two 已发布 station-scoped `ark` provider（`agent_providers` 行 + open-access grant），远端 `~/peers-touch/two.env` 已含真实 `PT_AGENT_PROVIDER_*`（含 key，权限 600，备份 `two.env.bak.*`）。一次性账号 `uwr-linux-1797993254@two.p.t`（本地 e2e 开发口令，见 `apps/desktop/e2e/fixtures.ts`）。
- **本机运行要点（避免重新踩坑）**：① Xvfb 必须用 run_in_background 常驻（`:82` 等），一次性 `&` 会被回收导致 GTK panic；② `make acceptance-driver-build` 会把 `apps/desktop/src-tauri/target/debug/peers-touch-desktop` 覆盖成仅 `acceptance-webdriver`，要用 playwright socket 需重新 `cargo build --features acceptance-playwright`（专用 webdriver 副本在 `.local/acceptance/bin/`）；③ 桌面用 `PT_PROFILE=two PEERS_STATION_URL=... PT_PLAYWRIGHT_SOCKET=/tmp/x.sock`；④ key 只从 env/profile 经管道引用，禁止写入仓库/测试/命令文本。
- **下一切片（owner 强调的小派终态，按优先级）**：
  1. 把 `ark/ep-…` 持久化为 Peer actor 的 runtime default（`agent_runtime_defaults` / `provider_runtime_default_set`），冷启动免选模型即对话；
  2. **多步 Agent 执行闭环**：任务委派 → 工具调用/ExecutionStep → 子任务/子会话 → 统一工作树节点状态自动推进，并在 Linux 真机 + two 上取证（这是「还差得远」的核心）；
  3. （可选）由 Infra 把本地 X11 binding 接入 runner development cell，产出正式 Linux env-evidence gate 报告；或在有 Outpost 租约的环境跑 `desktop-linux-native`。

### 切片①收官：Ark endpoint 持久化为 actor runtime default + 冷启动免选（2026-12-23，新会话续做）

- **结论：PASS（Linux 真机 + profile two + 真实 Ark）**。`agent_runtime_defaults` 此前 0 行，故冷启动无账号默认、需手动选模型。经**产品通道**（已登录 `PT_PROFILE=two` 桌面会话内的 Tauri 命令 `provider_runtime_default_set`，等价设置页保存）写入 `provider_id=ark / model_id=ep-20260623145021-n4xdm / expected_revision=0`，返回 `revision=1`；全程未在命令/脚本/日志出现 key（key 仍只在 env 仓 `env/peers-touch/two/profile.env` 与远端 `two.env`，经管道注入）。
- **独立持久化真值**：two Postgres `agent_runtime_defaults` 新增 1 行，`actor_ptid=ptid:v1:actor:peers:p:uwrlinux:1220608062ef…c9ff5`、`default_provider_id=ark`、`default_model_id=ep-20260623145021-n4xdm`、`revision=1`。
- **冷启动免选复验**：重启桌面（Xvfb `:83/:84` + `PT_PLAYWRIGHT_SOCKET`）后，在**新建且 provider/model 为空**的话题 `conv_3181449a75d7ac59a3630d36` 上，未打开模型选择器，composer 模型标签直接为 **「Account default · Doubao Seed 2.1 Pro (Ark endpoint)」**（截图 `/tmp/d8-topic.png`、`/tmp/d8-final.png`）。发送「…只回复这串字符：PINE162118」，Ark 真实完成（约 5s）并原样回 `PINE162118`。
- **服务端权威归属**：该话题回合 `turn_9d456…` 的 `admitted_selection_source=account-default`、`admitted_provider_id=ark`、`admitted_model_id=ep-20260623145021-n4xdm`、`status=completed`（旧「小派在线」话题的回合为 `topic` 源，因其话题级已绑定 ark，反证两级继承正确）。证据 `/tmp/d8-state.json`、`/tmp/d8-unified.json`。
- **源码检查**：`go test ./app/subserver/agent/service/ -run 'TestRuntimeDefault|TestTurnModelSelection|TestRuntimeDefaultService'` ok；`go build ./app/subserver/agent/...` ok。

### 切片②核心：任务委派→工具/ExecutionStep→子会话→统一工作树自动推进（2026-12-23，commit `93e5a9b66`，已部署 two）

- **缺口定位（只读深研 + 实库核对）**：`delegate_task` 的 `executeDelegation` 本就会建带 `parent_id` 的子 `Conversation` 并递归 `ExecuteTurn`，但递归调用直接传 `childConfig`、**不带 TaskID/StepID**，而 `ExecuteTurn` 只在 `config.StepID!=""` 时绑定/结算 Chat 步骤，故委派子轮**不产生 TaskRun/ExecutionStep**；统一轨 `ListUnifiedWorkItems` 把会话平铺、topic 恒 `tone=active/progress=0`，View 无 parent/children/progress 字段。two 实库证实普通 Ark 回合已有 `agent_task_runs`（每会话一个 CHAT 根任务）与每轮一条 `agent_execution_steps`（status 3=completed），可作为投影真值。
- **实现（owner 层，单一来源）**，提交 `93e5a9b66`（16 文件，+656/-8）：
  1. `ChatTaskService` 新增 `BeginChildChatStep(...,parentStepID)`，复用同一 `beginChatStep`（建 step+lease、发 STEP_STARTED），仅多写 `ExecutionStep.ParentStepID`；根步骤行为不变。
  2. `executeDelegation` 的 executor 在 `delegatedTurnConfig` 后，对**子会话** `EnsureChatTask` + `BeginChildChatStep(parent=config.StepID)`，把 `TaskID/StepID/ExecutorLeaseID/LeaseFencingToken` 注入 `childConfig`，使子轮复用既有 Bind→MaintainLease→settle 事务闭环（遵守 `agent-turn-projection-ownership` 的 turn-first/租约/fence 顺序）。
  3. 新增 `unified_work_execution.go`：可移植 GORM 读取器，按 CHAT `TaskRun.conversation_id` 批量聚合 `ExecutionStep`（completed/running/failed）与直接子会话数；`UnifiedWorkItemView` 增 `parent_id/child_count/step_count/completed_steps/running_steps/execution_state`，topic 行派生 `progress` 与 `idle/running/completed/failed`（只读派生，不伪造）。读取失败降级为原平铺投影，不遮整条轨。
  4. proto `UnifiedWorkItem` 增字段 15–20 并定向重生成 `unified_work.pb.go`（无版本噪声）。
  5. 桌面 `UnifiedWorkRow`/composite `UnifiedWorkItem`/`mapFeedRowToWorkItem` 透传；hover 卡对 topic 显示派生进度条与「{{count}} 个子会话」（en/zh `agent.workItem.childSessions`，双花括号）。
- **源码检查**：新增 `TestUnifiedWorkProjectsExecutionProgressAndDelegationLineage`、`TestUnifiedWorkProgressStateDerivation`、`TestBeginChildChatStepRecordsParentLinkage` 全绿；`go test ./app/subserver/agent/service/ -count=1` **ok 82.077s**（全量，无回归）；桌面 `unifiedWorkMapper.test.ts` 7 passed、composite `UnifiedWorkRail.test.tsx` 5 passed、`check:locales` en/zh parity 通过（3515 refs）、`tsc --noEmit` **0 error**；`gofmt` clean。
- **部署**：`make env-update PROFILE=two SLOT=3 CAPABILITIES='station.connect,station.deploy,station.reset'` → `make profile two` → `make station`，远端 `/app-meta/version`=`build_commit=93e5a9b66…`。
- **Linux 真机 + 真实 Ark 完整闭环（PASS）**：经产品命令 `agent_capability_binding_upsert` 为一次性账号的 Peer 绑定 `tool:delegate_task` 与 `tool:skills_list`（AUTO，Station owner；绑定落 `agent_capability_bindings`，非密钥）。全新话题 `conv_ab12fe1e024bbd7d8d251a9b` 首回合 `turn_156347ea…`：Ark 真实发出 `delegate_task`（tool_call `…` status=succeeded，`result_ref` 为含 `ChildConversationID=conv_be27e87db1e337030b699557 / ChildTurnID=turn_d440fcd4…` 的 DelegationResult），父轮 **completed**、tool_iterations=2、Worked for 2m8s，最终回复「已完成标记为 CL817550 的子任务：当前没有已安装的可用技能，可用技能数量为 0。」（截图 `/tmp/d11-completed.png`）。
  - 子会话 `conv_be27e87d…` `parent_id=conv_ab12fe1e…`，子轮 `turn_d440fcd4…` **completed**；子工具 `skills_list` 真实执行返回 `No skills installed.`。
  - **新接线真值**：委派子步骤 `step_11157de7…`（task `chat_14d256d3…`）的 `parent_step_id=step_0743dbb6…`（父步骤 `chat_faf300f8…`/`turn_3dc85…`）；父子各有独立 `agent_task_runs`。
  - **统一投影真值**（`agent_unified_work_list` 经 d11 已登录会话）：父行 `state=completed,progress=100,steps=1,completed=1,children=1`；子行 `state=completed,progress=100,parent=conv_ab12fe1e…`（证据 `/tmp/d11-final-tree.json`、`/tmp/d10-tree-check.mjs` 输出）。
  - 更早一次用 `memory_list` 的委派也真实跑通 `delegate_task`+子会话+子步骤 ParentStepID，但子工具返回 `[AGENT_4004] agent not found: record not found`，父子回合停在 `waiting_local_tool`、投影如实标 `failed/progress=0`（截图 `/tmp/d10-del-final.png`）。这是**委派子上下文里 memory 后端/agent 解析的既有下游问题**，不属本切片的血缘/投影改动；改用 `skills_list` 即干净闭环。
- **仍 UNPROVEN / 边界（如实保留）**：① 轨内**树形缩进/展开与行内进度条 UI 未做**——后端与 mapper 已给 `parent_id/child_count/progress/execution_state`，hover 卡可见进度/子会话数，但紧凑行仍是扁平列表，视觉树嵌套未在真机验证；② `memory_list` 在委派子上下文的 `AGENT_4004` 根因待查（疑似 memory 服务按子配置解析 agent/记忆记录失败）；③ 嵌套委派在子工具报错时的 `waiting_local_tool` 延续/收敛策略需独立收尾；④ 正式 `desktop-linux-native` env-evidence gate 仍需远程 Outpost 租约（见 Gate 平台化一节）。未伪造任何 PASS。

### 新会话恢复入口（2026-12-23 切片①②完成后）

- **工作区/分支/提交**：非主 worktree `/home/shuxian/peers-some/peers-lark`（逻辑名 peers-lark），分支 `feat/agent-turn-streaming`；HEAD=`93e5a9b66`（切片②），工作树干净，**均未 push**。其上 `7f5ccd775` 为本恢复入口文档提交。
- **two 环境**：`http://10.37.118.48:18080`，Station 已部署并运行 `93e5a9b66`（`/app-meta/version` 可核）；Postgres 库 `peers_touch_two`。`two.env`/`profile.env` 的 Ark key 仍只在 env 仓与远端 600 文件中，**禁止入库/入命令文本/入日志**。一次性账号 `uwr-linux-1797993254@two.p.t`（e2e 开发口令见 `apps/desktop/e2e/fixtures.ts`）。
- **two 上为取证新增的 dev 配置（非密钥，可保留/可重置）**：Peer `ap_b286ab8667a9ef1b620b99f591987f82` 已绑定 `tool:delegate_task`、`tool:skills_list` 为 AUTO；另有多个 `SLICE2/D3…` 测试话题/子会话与任务卡。
- **本机运行要点**：Xvfb 必须 run_in_background 常驻（当前 `:84`，socket `/tmp/.X11-unix/X84`；`:83` 曾被回收致 GTK panic）；桌面二进制已用 `cargo build --features acceptance-playwright` 重建（13:03，内嵌最新 dist），playwright socket 实例 `/tmp/peers-d11.sock`（进程可能已随终端回收，失效则按「`Xvfb :85` 常驻 + `PT_PROFILE=two PEERS_STATION_URL=… PT_PLAYWRIGHT_SOCKET=/tmp/x.sock ./target/debug/peers-touch-desktop`」重启；注意 `make acceptance-driver-build` 会把二进制覆盖成 webdriver 特性，之后需重新 `cargo build --features acceptance-playwright`）。
- **已达成（本轮）**：切片① account-default 持久化 + 冷启动免选 + `account-default` 权威归属；切片② 委派子步骤 ParentStepID 接线 + 统一轨执行进度/父子投影，且在真实 Ark 上取得**完整 completed 闭环**（delegate→skills_list→子会话/子步骤→投影 100%）。
- **下一切片候选（按优先级）**：
  1. 桌面轨把 `parent_id/child_count/progress/execution_state` 渲染为**树形缩进/展开 + 行内进度/状态**，并补 composite/desktop 测试与真机截图（当前仅数据层 + hover 卡）；
  2. 修 `memory_list` 在委派子上下文的 `AGENT_4004 agent not found`，并让子工具报错时嵌套回合能收敛/失败终态化（不再永久 `waiting_local_tool`）；
  3. （可选）Infra 把本地 X11 binding 接入 runner development cell，出正式 Linux env-evidence 报告。
- **红线不变**：密钥只从 env profile 经管道/环境变量引用；不耦合 llmbox；每切片跑源码检查 + 真机证据，证不了标 UNPROVEN，不伪造。

### 切片③：统一轨紧凑行内进度/执行态（2026-12-23，commit `c550efa73`，已 push）

- **复核现状**：切片②的数据投影（`parent_id/child_count/step_count/completed_steps/running_steps/execution_state/progress`）已由 mapper 全量接通；`UnifiedTaskListRail` 已有 `flattenTopicTree` 深度缩进 + caret 折叠（`rail-order.ts`，纯函数），桌面 Tasks 视角已挂载。**唯一缺口**是紧凑 `UnifiedWorkRow` 只渲染 tone 圆点 + 标题，进度/执行态仅在 hover 卡。
- **实现**：新增纯函数 `getInlineProgress(item)`（完成行返回 null；running→确定比或 indeterminate；idle 有部分 step→partial；failed 有进度→failed 着色；clamp 0–100）。行标题下渲染 3px 进度条 + `done/total` 步骤分数（`data-pt-work-inline-progress`/`data-pt-work-steps`、`role=progressbar`/aria），CSS 含 indeterminate 滑动与 `prefers-reduced-motion` 降级，全部 token 化。新增 en/zh `agent.workItem.stepsProgress`。
- **质量门**：composite `vitest run src/agent/unified-work-rail` **3 文件 28 passed**（新增 getInlineProgress 6 例 + 行渲染/aria 2 例）；`pnpm --filter @peers-touch/ui-composite check`(tsc) 0；桌面 `tsc --noEmit` 0；`check:locales` exit 0（en/zh 对齐）；桌面 `unified-rail` vitest 9 passed。台账 `desktop-peer-unified-work-rail` 已 CAS 重认 confirmed（rev 9，digest 与 `surfaceSourceDigest` 一致）。
- **UNPROVEN（如实保留）**：新行内条的**真机像素**未取证——条带按设计只在 running/partial/failed 出现，two 现存 d11 父子委派均 completed（条带隐藏）；需重建 `--features acceptance-playwright` 二进制并跑一次实时委派（或构造 partial/failed 行）截图。树形缩进本身在代码层与单测已就绪，真机嵌套视觉沿用切片②待补。该真机 journey 与「默认工作区 + 行内进度」合并到长期方案 P6（见 `20261223-local-tool-default-access-and-permission-modes.md`）由后续执行 agent 完成。
- **并行交接**：工具集/授权长期对齐（DM + CLI）已另成 v1.0 交接方案（同目录 `20261223-local-tool-default-access-and-permission-modes.md`，commit `8b4c18c98` 已 push），由独立 worktree/agent 执行 P0–P7；本切片不与其范围重叠。

### 切片④：排序持久化收口到 L2 actor 作用域 + 剩余项盘点（2026-12-24，commit `81639187a`，分支 `feat/rail-cross-device-order`）

- **触发**：收尾盘点发现 `useRailManualOrder` 用 app-global `localStorage['peers.rail.order.v1.*']`，违反 invariant `client-settings-personalization-actor-scoped`（个人化必须 L2 `(app,station,actor)` 的 `config.preference`，登出硬删；app-global 命名空间在多账号机器上会串号）。
- **实现**：hook 改为经 `runtimes/personalization` 的 `readPersonalization/writePersonalization` 读写 actor 作用域 `config.preference`（存 JSON 字符串）；首次读取若 actor 域为空，一次性迁移旧 localStorage 值→写 actor 域→删除旧键。组件契约 `[order, commit]` 不变，异步 hydrate 期间内存序仍生效。新增 `useRailManualOrder.test.tsx` 3 例（hydrate/commit、旧键迁移并清除、无 key 不读）。
- **质量门（新 worktree `peers-rail-final`）**：`pnpm install` 后补构建 `@peers-touch/applet-contract|kernel`（全新 worktree 缺 dist，19 个 tsc 报错均为该环境缺产物，非本次改动）；最终桌面 `tsc --noEmit` **0 error**；`vitest run src/components/agent/unified-rail + navigationOwnership` **4 文件 27 passed**；`check:locales` exit 0。
- **关于「服务端跨端排序」的架构裁决（不擅自做）**：同一 invariant 明确「L2 刻意只存本地；把任一属性提升为跨端是逐属性的 L1 产品修订，不得整体同步 L2 命名空间」。故本次**不新增服务端 sort_order/proto/RPC**；跨设备顺序需 owner 做 L1 产品修订（账号级同步 + 冲突语义 + 移动端同层），届时在 `rail-order.ts` 注释预留的替换点接入，组件不变。
- **仍 UNPROVEN / 外部依赖（如实保留，不伪造）**：
  1. 行内进度条的 **Tauri 真机像素**未在本分支取证：条带仅 running/partial/failed 出现，two 现存委派均 completed；新 worktree 无现成 acceptance-playwright 二进制，全量 Rust 重建会与并行的 peers-agent 任务抢资源。组件层已有 28 composite 测试（含 aria/状态）+ 早前 d12/d13 树形真机像素；建议下一次统一真机 session 重建二进制并跑实时委派截图，或并入工具长期方案 P6。
  2. `desktop-linux-native` 正式 env-evidence gate 仍需远程 Outpost 租约/管理员；本机无 `outpost` CLI / `~/.outpost`，无法自助完成。
  3. files-changed 真机像素依赖 `local_file_write`/默认工作区，已归 peers-agent 工具长期方案 P6（profile one / 10.37.246.80），本线不重复。
  4. PR #102 / 新分支合并属 owner 评审治理，未获明确 merge 指令前不合并。

### 全量收尾：树形 UI + 会话/Agent 拖拽 + memory 身份兜底 + 嵌套子轮内联收敛（2026-12-23，用户「全部一起做了吧，会话的可拖动顺序、agent 的可拖动，你一起做了吧」）

本轮把上一节列的三个候选全部落地并真机回归，提交（分支 `feat/agent-turn-streaming`，非主 worktree `peers-lark`）：

- `a91dfbf16` `feat(agent-ui): tree nesting and drag reorder for unified rail`
- `a60ff92e7` `fix(agent): settle delegated child turns and tolerate hallucinated agent id`
- `cd8831ad7` `fix(agent-ui): keep system Peer pinned while allowing agent reorder`

**A. 统一轨树形 + 拖拽（composite 单一实现，桌面接线）**

- 新增纯函数 `packages/ui/composite/src/agent/unified-work-rail/rail-order.ts`：`moveId/applyKeyOrder/applyAgentOrder/flattenTopicTree`（DFS 展平直接子会话、depth 缩进、折叠集合），配套 `rail-order.test.ts` 现 8 例。
- 新增 `SortableRailRow.tsx`（dnd-kit `useSortable`，监听只挂在 grip `grip-vertical`，不干扰整行点击/菜单；`draggable=false` 时不渲染手柄）。`UnifiedWorkRail.tsx` 任务轨按树展平渲染 caret + 缩进子行 + `DndContext`；Agent 轨接入 `onReorderAgents`。依赖 `@dnd-kit/core|sortable|utilities`（composite package.json + lock）。
- 桌面 `PeerUnifiedWorkRail.tsx` + `useRailManualOrder.ts` 以 localStorage 键 `peers.rail.order.v1.tasks` / `.agents` 持久化本机顺序；`PeerUnifiedAgentRailSurface.tsx` 透传；en/zh `agent.json` 新增 `workTree.expand/collapse`、`workItem.dragHandle`、`agentRow.dragHandle`（`check:locales` 3515 refs parity 通过）。
- **治理规则**：系统 agent（`builtinKey=peer` → mapper `systemOwned:true`）永远置顶、不被手动顺序移动、不显示拖拽手柄；普通 agent 可任意排序（`applyAgentOrder` 单测锁定）。
- **真机证据（Linux Xvfb + two + 产品通道）**：
  - 会话/任务拖拽：d12 合成 PointerEvent 序列后 DOM 顺序改变且 `localStorage['peers.rail.order.v1.tasks']` 写入（`/tmp/d12-after-drag.png`、`/tmp/d12-synth-drag.mjs`）；树形 caret/缩进见 `/tmp/d12-tree.png`、`/tmp/d13-b23-tree.png`（同屏 SLICE2 父行展开 + 缩进子行）。
  - Agent 拖拽：为取证经产品命令 `agents_create` 建第二个真实 agent `agent_02e89d9b…`，在 d14 用合成指针把它从第 2 行拖到第 1 行，`[data-pt-agent-node]` 顺序与 grip 坐标确认为 `[dragprobe, peer]`，`localStorage['peers.rail.order.v1.agents']` 持久化为 `["agent_02e89d9b…","ap_b286ab86…"]`（`/tmp/d14-agent-drag2.json`、`/tmp/d14-agents-swapped.png`）。取证后已用 `agents_delete_preview/agents_delete`（带 scope_hash）删除该临时 agent，账号复原为仅 Peer。
  - 说明：xdotool 真实 X 拖拽曾误选 10×10 辅助窗、Playwright `dragAndDrop`（HTML5）不触发 dnd-kit；合成 PointerEvent 是本次有效取证手段。系统 Peer 置顶/无手柄的**最终**行为由 21 个 composite 轨测试 + 9 个桌面 unified-rail 测试 + tsc 0 error 锁定（含新增 pin 用例）；d14 二进制构建于该 pin 微调之前，故其截图展示的是「可跨 Peer 拖动」的旧行为，最终源码以单测为准。

**B. 委派子上下文 `memory_list` 的 AGENT_4004 兜底（commit `a60ff92e7`）**

- 根因（子代理用 two 实库 bounded_arguments 证实）：模型在子上下文把 `agent_id` 幻觉成字符串 `"peer"`，`memory_management_tool.go` 直接 `getOwnedAgentWithDB(meta.ActorID, "peer")`，`agents` 无 `id=peer` → `AGENT_4004`，与记忆记录本身无关。
- 修复（仅读路径）：新增 `resolveMemoryReadAgentID`，仅当返回 `AgentNotFound` 且 `meta.AgentID` 合法且属于同一 owner 时回退到真实 `meta.AgentID`；`SecurityViolation` 等其他错误绝不回退；`memory_list/memory_get` 重写 `input.AgentID`。**写路径仍用模型传入 id，未放宽**。同时在 `turn_service.go` 的 `childInput` 注入真实稳定 id 并明示「never use the product name」，从源头减少幻觉。新测试 `memory_delegation_identity_test.go` 覆盖回退成功/显式 id/无 fallback/跨 owner 不回退。

**C. 嵌套子轮不收敛 → 委派 executor 内联泵到终态（commit `a60ff92e7`）**

- 根因：`processToolCalls` 首批后无条件 paused，`executeDelegation` 的 `s.ExecuteTurn` 得到 `running/waiting_local_tool` 即返回；唯一全局 `RunToolContinuationWorker` FIFO 又被父续跑的长 Ark 延迟头阻塞（实测 112–248s），叠加 300s wall budget 后父子双 failed，真实子结果不回父。关键约束：`delegate_task` 正跑在唯一 worker goroutine 上，**绝不能等全局 `ClaimReadyContinuation`（自死锁）**。
- 实现：把 `ResumeReadyToolContinuation` 拆为 wrapper + `resumeReadyToolContinuation(ctx, lease, turnScope)`，新增 `ClaimReadyContinuationForTurn` / `ClaimReadyStationToolForTurn`（`SKIP LOCKED` + lease + fencing，只认本子 TurnID）。`executeDelegation` 在 `ExecuteTurn` 返回非终态子轮后，于**同一 executor goroutine** 跑 `pumpDelegatedChildTurn`：作用域认领并执行子 Station 工具（复用回执/收据/barrier/chat-step 结算），再作用域跑一次 provider continuation（复用原 claim/lease/fence/provider/settle，`ProviderRequestEmitted` 防重），重载至终态；无进展幂等置 failed。`delegationChildOutcome` 映射 completed/deadline→timeout/其余→failed 并取真实 summary，保留 Child IDs/ToolIterations。泵不再调 `ExecuteTurn`，故不产生第二次 provider 主调用。
- 测试 `delegation_child_pump_test.go` 3 例：错误工具结果经内联泵→completed + `CHILD_FINAL_SUMMARY`（断言 provider 恰好 2 次、工具 1 次、continuation 1 行、无 waiting 行、重复泵不增调用）；无法收敛→failed 且无 waiting 行、二次泵 `EndedAt` 不变；过期 ctx→failed/timeout。`-race` 跑新测试与关键续跑测试通过；**全量 `go test ./app/subserver/agent/service/ -count=1` ok ≈84–85s**；`go build ./app/subserver/agent/...` 通过；gofmt clean（`go vet` 仅 3 条与本次无关的既有 protobuf 锁拷贝告警）。

**D. 部署 + 真实 Ark 端到端回归（PASS，two 已运行 `a60ff92e7`）**

- `make station` 部署后 `/app-meta/version`=`build_commit=a60ff92e711cbab092fd662af5231659a49033c1`。
- 全新话题 `conv_95bd336d6779fbdcd3ebbaea`（标题 B23 memory 回归 MEM517312），全新桌面进程 d13 内打开该话题并发送「delegate_task(memory_list)」。库内真值：父轮 `turn_e61408d7…` **completed**（ti=1, pa=3, ended）；子会话 `conv_777bb1b8a7a7ec02ff2e9c0e` / 子轮 `turn_190a62d3…` **completed**（cti=3）；`memory_list` 三次工具调用全部 **succeeded，result `{}`**（**再无 AGENT_4004**）；`delegate_task` succeeded，`result_ref` 为完整 DelegationResult：`Status=completed, ToolIterations=3, StartedAt 06:55:22Z EndedAt 06:56:03Z`，`ResultSummary` 如实汇报「记忆总数 0 条」。近 12 分钟回合状态分布仅 2 completed + 1 条早先跨进程误路由的 failed（`conversation runtime binding conflicts…`，与本次修复无关），**无 `waiting_local_tool` 残留**。父最终回复正确转述子结果（截图 `/tmp/d13-b23-tree.png`，UI 显示 Peer Worked 55s）。

**E. 诚实的边界 / 仍 UNPROVEN**

- 排序持久化本轮是**设备级 localStorage 偏好**（跨重启保留的键已建，但未做重启后回看）；**未加服务端 `sort_order` 列/proto/reorder RPC**，因此不是账号级/跨端顺序。若要跨设备同步，需另立 proto 字段 + AutoMigrate + reorder 接口（已在 `rail-order.ts` 注释留替换点）。
- 树 caret 折叠/展开的**点击交互**主要由 `flattenTopicTree` 单测与 d12 结构/截图佐证；未单独录制一次「点击 caret→子行隐藏→再点恢复」的真机视频/截图。
- 正式 `desktop-linux-native` env-evidence gate 仍需远程 Outpost 租约；仓库内 12 个 Playwright spec 未在本轮全跑（以合成 PointerEvent + 组件/单测 + 真机产品通道取证替代）。
- B3 对**客户端/native/hook 属主**子工具无法在服务端内联取回执，此类子任务现在会快速判 `failed(delegation_child_unsettled)` 而非挂 300s（符合「必须收敛」，属行为收紧）；多副本下若他 Pod 已认领该子回合，作用域泵可能无进展而判失败，lease/对账仍是跨副本兜底；未做真实 300s Postgres 长跑（以 sqlite + 脚本 provider + 短 deadline 证明确定性）。

### 新会话恢复入口（2026-12-23 全量收尾后）

- **工作区/分支/提交**：非主 worktree `peers-lark`（`/home/shuxian/peers-some/peers-lark`，与 `/data00/home/shuxian/peers-some/peers-lark` 同目录），分支 `feat/agent-turn-streaming`；代码 HEAD=`cd8831ad7`，本文档提交紧随其后。**分支此前未 push**；push/PR 属对外治理动作，PR 目标分支（默认惯例 `canary`）需 owner 确认后再建。
- **two 环境**：`http://10.37.118.48:18080`，Station 运行 `a60ff92e7`（含 B2/B3）；前端最终 pin 微调 `cd8831ad7` 已提交但**尚未重新构建进桌面二进制/未随 Station 部署**（前端为桌面本地包，不影响 two 后端）。桌面若要带最终 pin 行为的试跑包，需在 `apps/desktop` 先 `pnpm build`（vite dist）再 `cargo build --features acceptance-playwright`。
- **一键复检**：`cd apps/station && go test ./app/subserver/agent/service/ -count=1`（约 85s）；`cd packages/ui/composite && npx vitest run src/agent/unified-work-rail`（21 passed）；`cd apps/desktop && npx vitest run src/components/agent/unified-rail`（9 passed）+ `npx tsc --noEmit -p tsconfig.json`（0 error）+ `pnpm run check:locales`（pass）。
- **取证产物（/tmp，易失）**：`/tmp/d13-b23-tree.png`、`/tmp/b23-q*.sql`、`/tmp/d14-agent-drag2.json`、`/tmp/d14-agents-swapped.png`、`/tmp/d12-after-drag.png`、`/tmp/d12-tree.png`、`/tmp/d11-final-tree.json`。
- **红线不变**：密钥只从 env profile 经管道/环境变量引用；不耦合 llmbox；不伪造 PASS，证不了标 UNPROVEN。

### 原型对齐修正：turn 元信息与耗时/箭头合并为同一折叠行（2026-12-23，owner 指出「箭头和执行时间独占一行没有信息量」）

- **偏差**：现网 `AssistantMessage` 恒渲染独立头部（头像/名/模型/时间），而 `TurnOrderedReading` 调用桌面 `TurnPresentation` 时**未传 `leading`**，且桌面包装层 `TurnPresentation.tsx` 也没转发 `leading`；共享组件 `packages/ui/web/src/turn-transcript.tsx` 本就支持 `leading`（原型 `MessageBubble` 明确「Metadata shares the turn disclosure line … duration/chevron never sits on a separate row by itself」）。结果是「Worked for Ns ›」独占一条信息量很低的行。
- **最小修复（commit `3d390fac6`）**：① 桌面 `TurnPresentation` 转发 `leading/className`；② `TurnOrderedReading` 新增 `metaLeading` 并导出单一判定 `turnReadingHasProcess`，仅在确有过程记录时把元信息作为 `leading` 传入同一 `<summary>`；③ `AssistantMessage` 抽取 `identityHead`，合并时不再渲染独立头，无过程/排队/折叠时保持原独立头；④ 独立头补 `padding-inline-start: calc(14px + var(--pt-space-xs))` 与阅读轴对齐，合并头在已缩进内容列内复位为 0，避免头像列跳动。**未从应用层覆盖受保护的 `.pt-turn-transcript__*` 内部类**（`peers-ui-surface-authority` 守卫会 `UI_SURFACE_LOCAL_STYLE` 拦截，已据报错改为只动 `.sc-*` 自有类）。
- **证据（Linux Xvfb :87 + 重建后的 acceptance 二进制 d16 + profile two 真实 Ark）**：新回合 `conv_b8c951fe…`（META046420，真实 `skills_list`）完成后，同一 summary 行文本为 `Peer | ep-20260623145021-n4xdm | 1 minute ago | Worked for 8s |`，DOM 坐标 head x=364 / duration x=728 / chevron x=823、y=410 同行，下方为分隔线与答案（截图 `/tmp/d16-live-merge.png`、几何 `/tmp/d16-live-merge.json`）；冷加载历史 B23 回合无 live operation 故无耗时，仍为单行 `Peer · model · 时间 · ›`（`/tmp/d15-merged.png`）。
- **检查**：`tsc --noEmit` 0 error；`vitest run src/components/messages` 23 文件 **135 passed**（新增 `AssistantMessage.turnMetaMerge.test.ts` 2 例契约）；`vite build` 通过（含 surface-authority 守卫）；二进制 `cargo build --features acceptance-playwright` 通过。已 push `central`（PR #102 更新到 `3d390fac6`）。
- **仍待 owner 确认的相邻差异**：原型进程区内的 `ThinkingView` 是独立轻量「Thinking ›」折叠（live 时旋转标签 + 最新一行），现网思考内容走 `splitTurnReading` 的 process 文本行时间线渲染；这是另一层投影差异，未在本次最小修复中改动，需 owner 指明是否要按 `ThinkingView` 重构。

### 全量晋升计划（2026-12-23，owner 原则「这次重构 agent 模块就全量晋升，不要半吊子；先确认原型没问题，再直接晋升到生产」）

只读全量差异映射（后台调研代理，证据为台账 `docs/architecture/engineering/prototypes/README.md` 的 `ui-surface-authority` 块 + 源码）结论：块内 **15 个 agent surface 全部 `confirmed`**，框架本就是「共享组件 + 原型 adapter + 生产 adapter」晋升模型；turn-transcript 已由 `3d390fac6` 对齐。真正的并行/偏离集中在思考与过程呈现：

- **S0 共享思考原语（已完成，commit 见 git）**：新增 `@peers-touch/ui` 的 `thinking-view.tsx/.css`（`pt-thinking` 前缀，纯 props：`thinking/done/liveLabel/thinkingLabel/trailing`），1:1 移植原型 `ThinkingView`（live 旋转+最新一行省略；done 单行折叠+全文），barrel 导出，`test/thinking-view.test.tsx` 2 例通过。
- **S1 桌面思考接线 + 消灭三套并存（P0，已完成 commit `8d65cb540`）**：新增桌面 host 适配器 `messages/ThinkingBlock.tsx` 的 `TurnThinking`（reconnect 文案 + mm:ss elapsed 作为 `trailing` seam，保留真实宿主状态），实时态渲染共享 `ThinkingView`（显示最新 reasoning 行）；完成态在 `TurnOrderedReading` 过程区顶部渲染单行「思考」折叠；`turnReadingHasProcess` 纳入 `message.thinking`。删除 `DiagnosticsBlock` 内重复的 thinking `<pre>`/`.sc-diag__thinking*` 与旧脉冲 `.sc-thinking-indicator*` CSS（`.sc-diag` 技术诊断块与 `.sc-diag__title` 保留，Python `workspace_command_journey.py` 几何探针不受影响；已 grep 确认 acceptance/测试无 `sc-diag__thinking`/`ThinkingIndicator` 依赖）。`AssistantMessage.resources.test.tsx` 改为断言 `data-pt-thinking="live"`。校验：桌面 `tsc` 0 error；`vitest run src/components/messages` 23 文件 **135 passed**；web `thinking-view.test.tsx` 2 passed；`check:locales` en/zh parity pass（复用 `chat.thinking.title`/`chat.message.thinking.title`，无新硬编码）；`vite build` 通过（surface-authority 仅报若干其它 surface 的 digest STALE 复核提示，不阻断）。**真机已证（d17/Xvfb:88/重建二进制/profile two 真实 Ark，标签 S2838471）**：该回合真实回了 reasoning，共享 ThinkingView 完成态渲染 `Thinking ›`，展开显示全文 109 字「The user wants me to call the skills_list tool…」（`/tmp/d17-thinking-expanded.png`、`/tmp/d17-thinking.json`）；实时态由 jsdom 全树断言。
- **S2 过程时间线 composite 化（P1，已完成 surface 提取 commit `c66977ac6`）**：新增 `@peers-touch/ui-composite/agent-turn-timeline`（`AgentTurnTimelineSurface` + `ptc-att-*` CSS + 3 个契约测试），拥有有序列表契约、`data-pt-agent-ordered-reading-*`/`data-pt-agent-turn-group*` 钩子、折叠/attention 状态与分组几何；桌面 `TurnOrderedReading` 删除三个本地时间线组件，改为注入 `renderRow`、本地化 labels 与 lucide 分类图标，纯分组策略 `turnProcessGroups.ts`（toolRuntime 投影/分类）保留为宿主 VM mapper（与 ToolCallSurface「宿主供事实/读者」范式一致）。宿主 CSS 仅留 `sc-turn-group__result`。校验：桌面 tsc 0 error、messages 23 文件 **135 passed**、composite `check` 0 error + 新 surface 3 passed、`vite build` 通过。真机已证（d17，标签 S2838471）：`.ptc-att-timeline` 渲染、reading 分组 `reading-27` 默认折叠（open=false）、3 个 ordered 行钩子齐全、旧 `.sc-turn-group` 节点为 0；点击分组头展开（open=true、bodyH=59、工具卡挂载），视觉/轨道/统计与原实现一致（`/tmp/d17-s2-live.png`、`/tmp/d17-s2-expanded.png`、`/tmp/d17-s2-live.json`）。
- **S3 Attribution 共享化（P1，已完成 commit `e9e4d7b5d`）**：新增 `@peers-touch/ui-composite/agent-attribution`（`AgentAttributionSurface`/`AgentAttributionUnavailable` + `ptc-attr-*` CSS + 2 契约测试），拥有 chip 行、可展开 Turn sources 详情与全部 `data-turn-attribution*`/`data-attribution-kind/detail-*` 钩子；桌面 `TurnAttribution.tsx` 保留 proto→VM 映射、按 kind 分组、memory 过滤与 i18n，删除已迁移的 `sc-attribution*` CSS。同步两处源码契约探针：`agent_contract_test.py`（41 项全过）与 `agentEvidenceUi.test.ts` 改读共享 surface。校验：桌面 tsc 0 error、evidence+messages 24 文件 **147 passed**、composite check 0 error + attribution 2 passed、`vite build` 通过。真机已证（d18/Xvfb:89/真实 Ark，标签 ATTR070351）：`.ptc-attr` chip（Tool/Profile/Turn sources）渲染、旧 `.sc-attribution` 为 0；单次点击展开详情含 Memory `vb2a799cea3b8`、skills_list `v0d1ea6e…`、Profile `v1` 三行及 Included 徽标（`/tmp/d18-attr-detail.png`、`/tmp/d18-attr-detail.json`）。
- **S4 Result/Output 合并（P2，files-changed 增量已完成 commit `a1cd1f0f7`）**：新增 `@peers-touch/ui-composite/agent-result`：纯函数 `aggregateFileChanges`（按路径去重、churn 累加、partial 标记）+ `AgentFilesChangedSurface`（可折叠「N files changed」+ 聚合 ± 统计 + 每文件行，钩子 `data-pt-agent-result-files`/`data-pt-result-file`），4 个测试。桌面 `TurnOrderedReading` 用既有 `readToolFileChanges` 收据映射并挂载到过程区，行打开走 `openToolFileLocation`；新增 en/zh `chat.message.result.*`。校验：composite check 0、桌面 tsc 0、locale parity（3516 refs）、messages/evidence 147 passed、`vite build` 通过、`agent_contract_test.py` 41 OK、`cargo build --features acceptance-playwright` OK（二进制含 S4 dist）。**最终处置（2026-12-23 收口）**：
  ① **files-changed 真机像素取证 = UNPROVEN（环境能力缺口，非代码缺陷）**：d19/Xvfb:90/标签 WRITE593351 显式要求 `local_file_write` 建文件，但 profile two 账号的工具面只有 `platform_file_*`（OSS 云文件，非本地工作区），Peer agent `ap_b286ab86…` 无 `local_file_write`，模型实际走 `platform_file_write` 且不落 `toolCalls` 的本地写改收据，故 `aggregateFileChanges` 在该环境无真实输入可渲染。纯函数 4 测 + 桌面接线/打开 seam + 全量回归已证；待具备本地写工具的 profile 补一次真机像素即可转 confirmed（证据 `/tmp/d19-write.png`、`/tmp/d19-write.json`、conv `conv_6dbe15e639d73c864156ff89`）。
  ② **动作条无需搬迁**：`MessageActionBar` 本就基于共享 `MessageActions/Button/Menu`，`actions/registry` 是真实宿主超集，无定制副本。
  ③ **OutputCollection 不做合并（评估后判定生产为严格超集，强行搬=制造第二份实现）**：原型 `packages/prototypes/frontend-eles/src/.../OutputCollection.tsx`（123 行）是**自带 mock fixture（out1–out4）+ 内置 Dialog/Tree + 假 onOpenArtifact** 的展示件；生产 `TurnArtifactBar.tsx`（135 行）绑定真实 artifact 收据（artifactId/source device·cloud/kind/status/size/changeType），打开走 `openArtifactReceipt`（设备 relay vs 云签名 URL）+ `MessageArtifactPreviewDialog`（已在 `MessageList.tsx:542` 与 `FileDock.tsx:528` 接线），并有 Copy path、error/empty/unknown、E2E `data-pt-artifact-*` 钩子与专属 `TurnArtifactBar.test.ts`，在 `TurnOrderedReading.tsx:327`、`AssistantMessage.tsx:1076`、`ToolCallCard.tsx:758`/`ToolResultContentsView.tsx:25` **四处真实挂载**。原型独有的 Tree/筛选/排序作用于虚构的扁平 fixture，生产数据模型是收据而非文件树，无真实映射可接；artifact 阅读已由台账 confirmed surface `desktop-agent-artifact-reader` 覆盖。故 S4b 关闭为「已评估、无需晋升」，不引入 mock-only 双轨（符合红线「接真实数据、不伪造」）。
- **台账重认与共享件登记已完成**：S0–S4a 改变了 `desktop-agent-turn-transcript` 的源契约。先走官方 `updateSurfaceFeedback → updateSurfaceReview → updateSurfaceAdmit` CAS 重认；随后把四个新共享件正式纳入该 surface 的 `presentationRoots`（`packages/ui/web/src/thinking-view.tsx/.css`、`packages/ui/composite/src/agent-turn-timeline/`、`agent-attribution/`、`agent-result/`，共 9 个 root）并把新前缀加入 `protectedClasses`（`pt-thinking`、`ptc-att-`、`ptc-attr`、`ptc-result`，前缀匹配），再走第二轮 CAS。最终 feedback/review/admit revision **51**，digest `f2c903bca4e4cbf4…`（与 `surfaceSourceDigest(root, surface)` 权威重算一致），status `confirmed`，evidence 绑定 d17/d18/d19 + 全量门结果，philosophyReview refs 含 `self-training-methodology.md` 与 `modules/agent/README.md`（后者即该 surface 的 contract）。`verifySurfaceAdapters` 与 `verifySurfaceStyles` 对全部 40 个 surface 审计 **OK**。说明：strict `ui-surface-authority verify`（release.yml `--host apps/desktop`）在本特性分支上对 **38/40 个既有 surface** 报 digest STALE（含 desktop-auth/mobile-agent 等本次未触碰面），属长分支历史漂移，非本任务引入；本次只诚实重认自己改变的 turn-transcript，不替无关面补哲学评审/证据（避免伪造）。新共享件作为该 surface 的 roots 被 digest 绑定，未另建 4 个近似 surface，避免台账碎片化。
- **硬约束**：每片同一变更内删除旧路径（禁止双栈并存）；保全部 `data-pt-*` 验收钩子并同步 Python gate 探针；新 `pt-*` 前缀登记台账 `protectedClasses/presentationRoots` 并重走 ui-review/ui-admit digest；跑对应 vitest + tsc + `vite build`（surface-authority/token guard）+ 真机 exact-source 取证。每片独立 checkpoint/push，PR #102 累积。

### 收口账本（2026-12-23）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| S0 共享 ThinkingView | DONE + 单测 | `8b35592b4`，web 2 passed |
| S1 思考三套合一 | DONE + 真机 | `8d65cb540`，d17 |
| S2 过程时间线 composite | DONE + 真机 | `c66977ac6`，d17 |
| S3 Attribution composite | DONE + 真机 | `e9e4d7b5d`，d18 |
| S4a files-changed 聚合/surface | DONE 代码+门；真机像素 UNPROVEN | `a1cd1f0f7`/`2a3602c51`，d19 环境无本地写工具 |
| S4b OutputCollection 合并 | 评估关闭：生产严格超集，不搬 | 见上 ③ |
| 台账重认 + 新共享件 roots/前缀登记 | DONE confirmed（rev 51 / `f2c903bc`；adapter+style 审计 40 面 OK） | README `ui-surface-authority` |
| 全量回归 | GREEN | tsc 0；desktop 147；composite 9；web 2；py 41；locale parity；vite/cargo build OK |
| 分支历史台账漂移 | 非本任务引入：38/40 既有面 STALE，strict release verify 红 | 需独立台账补证战役，不在本次范围 |

唯一遗留：在具备本地写工具（`local_file_write`）的 profile 补一次 files-changed 真机像素取证（不阻塞 PR，属环境补证）。

## 切片⑤：跨设备 rail order L1 同步（2026-12-24）

owner 已明确批准把「统一工作轨手动排序」从 L2 设备/actor 本地偏好提升为 **L1 actor 级服务端同步**：同一 actor 的多台设备共享 Tasks / Agents 两个视角的拖拽顺序，并用 revision 做乐观并发（CAS）。隔离 worktree `peers-rail-final`，分支 `feat/rail-order-sync`（基线 `585faab55`），未 push/merge。

### 契约（additive，复用 provider.proto 生成流）

在 `model/domain/agent/provider.proto` 的 `RuntimeDefault*` 之后新增（字段号为各新 message 内自有编号，不与既有冲突）：

- `RailOrder { repeated string task_keys=1; repeated string agent_ids=2; int64 revision=3; }`
  - `task_keys`：Tasks 视角顺序，元素为 `UnifiedWorkItem.key`（`task:<id>` / `topic:<id>`）。
  - `agent_ids`：Agents 视角顺序，元素为 agent id。
- `GetRailOrderRequest{}` / `GetRailOrderResponse{ RailOrder rail_order=1; }`
- `SetRailOrderRequest{ repeated string task_keys=1; repeated string agent_ids=2; int64 expected_revision=3; }`
- `SetRailOrderResponse{ RailOrder rail_order=1; }`

该 proto 没有 service/rpc 块（RuntimeDefault 同款：只定义 wire message，路由在 `agent.go` 显式注册 HTTP typed handler）。因此新增两条路由，与 runtime-default 同表同 JWT/log 包装：

- `GET  /sub-agent/agent/rail-order` → `HandleGetRailOrder`（name `agent-rail-order-get`）
- `POST /sub-agent/agent/rail-order` → `HandleSetRailOrder`（name `agent-rail-order-set`）

typed handler 按 Content-Type 协商；服务端 `ProtoJSONSerializer` 用 `UseProtoNames + EmitUnpopulated`，故 Rust JSON 网关拿到的是稳定 snake_case（`rail_order.task_keys/agent_ids/revision`，无行时 `rail_order:null`）。

### 存储与 CAS

- 新 GORM 模型 `persistence.AgentRailOrder`，表 `agent_rail_orders`：`id`、`actor_ptid varchar(255) not null uniqueIndex`、`task_keys bytea`（JSON string[]）、`agent_ids bytea`、`revision int64 default 1`、`created_at/updated_at`。已加入 `persistence/models.go` 的 AutoMigrate 列表（与 `AgentRuntimeDefault` 同处；runtime_defaults 同样无独立 SQL migration，故不加 021 SQL）。JSON 编解码 helper `persistence.MarshalStringList/UnmarshalStringList` 保证 nil→`[]`、空串/`null`→非 nil 空切片。
- `service.RailOrderService` 严格对齐 `RuntimeDefaultService` 语义：
  - `GetRailOrder` 无行返回 `found=false`（非错误）。
  - `SetRailOrder`：无行且 `expected_revision=0` → insert `revision=1`，`OnConflict DoNothing` 并以 `RowsAffected!=1` 报并发冲突；无行但 `expected>0` → 409 `AGENT_4009`。有行时先比对 `existing.Revision != expected` 给出友好冲突，再以 `WHERE id=? AND revision=?` 条件 UPDATE（`revision+1`）作为权威 CAS，`RowsAffected!=1` 同样 409。**`expected=0` 命中已有行一律拒绝**，避免静默覆盖（与 runtime default 一致）。
  - 冲突复用 `errcode.AgentVersionConflict`（`AGENT_4009` / HTTP 409），经 `toHandlerError` 落 `X-Peers-Error-Code` 等头；未新增 locale key。存储 JSON 损坏映射 `AgentInvalidSourceState`/409（同 execution selection 处理）。

### 桌面策略（L1 权威 + L2 兜底，composite 契约不变）

- TS `services/desktop_api.ts`：新增 `RailOrderState`/`RailOrderSetInput` 类型与 `normalizeRailOrderState`；`api.agentRailOrderGet()` / `api.agentRailOrderSet(taskKeys, agentIds, expectedRevision)` 走既有 `invokeRustDataFromStatus` + 新 Tauri 命令 `agent_rail_order_get/set`。
- Rust（JSON 网关，**不**新增 Rust proto 生成）：`contracts.RailOrderSetInput`；`application/agent_turn/mod.rs` 增 `agent_rail_order_get/set`（镜像 `agent_unified_work_list` 的 `request_json` + token + `into_app_result`，409 自动映射 `ErrorCode::Conflict`→TS `code:'CONFLICT'`），并把 Station 载荷归一化为 `{rail_order:{task_keys,agent_ids,revision}}`；`tauri_commands/agent_turn.rs` 增两个 `#[tauri::command]`（无 token→UNAUTHORIZED）；`main.rs` 注册；`http_gateway/mod.rs` 增两个 arm。
- Hook：`useRailManualOrder(storageKey)` 仍返回 `[order, commit]`，`PeerUnifiedWorkRail.tsx` **零改动**（仍用 `peers.rail.order.v1.tasks/agents` 两个 key）。新增模块级 `RailOrderCoordinator`（`useSyncExternalStore`），两个 hook 实例共享同一 composite 状态与单一 revision：
  - 挂载即 `agentRailOrderGet`；`revision>0` 以服务端为权威初始化两列表并回写 personalization 缓存；`revision=0`（服务端无行）保留本地 L2/legacy 草稿，首次 commit 以 `expected_revision=0` 建仓。
  - 拖拽 commit 立即乐观更新本地 + 写 actor-scoped personalization，防抖 **400ms** 合并提交（带当前已知 revision，成功用响应 revision）。
  - 收到 `CONFLICT/AGENT_4009/409` → 强制重新 get 并用服务端顺序覆盖本地（不做本地 rebase，避免覆盖他人顺序）。
  - 未登录/Station 不可用（get 失败 phase=offline）→ 完全回退现有 personalization + 旧 localStorage 迁移行为，仅本地持久化，不白屏。
  - 非两个规范 key 的自定义 key 保持纯 L2 行为。另导出 `useRailOrderSync()` composite hook 供后续宿主/测试使用。
- 未改 composite 组件 props/视觉；未动移动端。**mobile 同层接入留待后续**：契约字段已预留（同一 `/agent/rail-order` + JSON），移动端只需接 get/set 与相同 CAS/防抖策略。

### 测试与门禁（真实结果见提交时记录）

- Go：`go test ./app/subserver/agent/... -run 'RailOrder|RuntimeDefault' -count=1` 全 ok（新增 `rail_order_service_test.go` 4 例：生命周期/revision 递增/陈旧 revision 409/跨 actor 隔离/`expected=0` 命中已有行冲突/非零 revision 无行冲突/空列表往返）；`go build ./app/subserver/agent/...` 通过；新增/改动 Go 文件 `gofmt -l` 为空（顺带补了 `provider_update_idempotency_test.go` 既有的 EOF 换行）。
- 桌面：`pnpm --filter @peers-touch/applet-contract build && pnpm --filter @peers-touch/applet-kernel build` 后 `npx tsc --noEmit -p tsconfig.json` **0 error**；`npx vitest run src/components/agent/unified-rail` **3 files / 17 tests 全过**（hook 测试扩到 8 例：L2  hydrate/legacy 迁移/无 key + L1 服务端 hydrate/无行保草稿/防抖 set 带 revision/冲突 refetch 覆盖/offline 不发请求；`PeerUnifiedWorkRail.test.tsx` 补新 api mock 与 coordinator reset，2 例仍过）。
- `pnpm run check:locales` PASS（3515 key references / 689 files / en-zh parity + 5 个脚本测试）；本次无新文案。
- Rust：`cd apps/desktop/src-tauri && cargo check --features acceptance-playwright` **EXIT=0 / `Finished dev profile`**（仅有仓库既存 warnings，无 rail-order 相关告警/错误）。首次运行被 tauri-build 的 `resource path '../../../.local/tools/cua-driver' doesn't exist` 与 `generate_context!` 的 `frontendDist '../dist' doesn't exist` 两处**本地缺失产物**阻断（均 gitignored，与本次代码无关）；分别创建空 `.local/tools/cua-driver/` 与仅含占位 `index.html` 的 `apps/desktop/dist/` 后通过。注意这不是完整 `pnpm build` 产物，故该 cargo check 证明类型/注册编译通过，但未做真实前端打包与二进制运行。

### UNPROVEN / 边界

- **真机多端同步未验证**：本轮只做了服务端 sqlite 单测 + 桌面 hook jsdom 契约测试（hydrate/set/冲突 refetch/offline）。没有两台设备/两个 actor 会话对同一 Postgres Station 真实拖拽互证，409 的端到端时序、防抖合并与 Tauri 命令在真实二进制中的链路仍 UNPROVEN。
- 代码生成：全量 `model/build.sh` 运行后，三个 extensibility `.pb.go` 仅 protoc 版本注释（v3.21.12→v7.34.1）噪声，已 `git checkout` 回退；`provider.pb.go` 的差异为新增 5 message 导致的 msgType 索引机械移位 + 新类型/rawDesc（必要 diff），并把版本注释还原为仓库既有 `protoc v3.21.12`；全量生成额外产出的未跟踪 `domain/agent/unified_work_pb.ts`（无任何引用、本就未入库）已删除。最终 codegen 仅保留 provider.proto + provider.pb.go + provider_pb.ts 三处 rail-order 相关变更。
- 环境备注：`cargo check` 的 tauri-build 要求资源目录 `.local/tools/cua-driver/` 存在（worktree 与主 worktree 均缺，`.local` 已 gitignore）；仅创建空目录以通过 build script 路径检查，未获取/构建真实 cua-driver。
