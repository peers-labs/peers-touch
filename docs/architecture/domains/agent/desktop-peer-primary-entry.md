# 桌面小派一级入口与桌面能力准入闭环

> Status: accepted（关键决策已于 2026-12-10 与 owner 确认）
> Created: 2026-12-10
> Owner: Agent + Desktop
> Scope: Desktop Renderer/Rust、Station Agent capability admission、i18n
> Related: [unified-tool-owner-boundaries](../../../knowledge/invariants/unified-tool-owner-boundaries.md)、
> [design.md](./design.md)、[modern-chat-agent/unified-tool-contracts.md](./modern-chat-agent/unified-tool-contracts.md)、
> `docs/client/desktop/runtime-projections.md`

## 1. 背景与问题

小派（内置个人助理，`builtin_key=peer`，英文身份 Peer）在桌面端已具备完整运行时：
Station Agent 内核、126 个统一工具合同、Desktop Rust 本地执行器、三栏 Agent Workbench。
但「开箱即用的桌面小派」存在两个阻断：

### 1.1 P0：默认 Peer 在桌面被能力准入门整轮拒绝

- `EnsurePersonalAssistant` 为每个账号的 Peer 无条件绑定约 60 个默认工具
  （`apps/station/app/subserver/agent/service/agent_mutation_tool.go`
  `personalAssistantAgentTools`），其中 `local_message_*` / `local_social_*`
  共 7 个能力在统一合同目录中 `nativePlatforms=["android","ios"]`，
  执行归属为 `TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY(2)`。
- 桌面客户端上报的本地能力合同是硬编码白名单
  `local_contracts(ClientSurface::Desktop)`
  （`apps/desktop/src-tauri/src/application/desktop_executor_worker/supervisor.rs`
  约 2315–2398 行），只含 filesystem/clipboard/shell/skill/browser/computer
  与 MCP/插件，**不含** `message.*`/`social.*`；`acceptance-webdriver`
  feature 不改变该集合。
- Turn 准入先于模型工具裁剪执行：`TurnService` 调
  `ResolveForTurn → ResolveReadiness` 加载该 Agent **全部未删除绑定**逐一判定，
  `capabilityReadinessAdmissionError` 对任一非 READY 绑定拒绝整轮
  （`capability_readiness_authority_service.go` 253-259、416-455；
  `turn_service.go` 1729-1751）。
- two Profile 实测证据（2026-12-10，HEAD `0d305da8b`）：
  - Peer `ap_4652a1972921db38dbc7614d983c8697` 的 4 个 `message.*` + 3 个
    `social.*` 绑定 enabled；
  - 桌面会话租约仅含 16 个设备能力，无 `message.*`；
  - 最新 `agent_capability_readiness_snapshots` 中这 7 项为
    `client_capability_unavailable`，其余 60+ 服务端工具 `capability_ready`；
  - 纯文本自定义 Agent（无这些绑定）真实 GLM 问答通过。

结论：这是「跨平台默认绑定 + 全量绑定硬门」的结构性错配，与是否无头/
WebDriver 无关；普通桌面会话同样会被挡。

### 1.2 入口地位与首屏不符合「打开就是小派」

- 一级 Rail（`apps/desktop/src/components/AppSideNav.tsx`）顺序为
  搜索 / 私信 `chat` / Agent `agent` / 朋友圈；Agent 不是第一位。
- 冷启动默认页常量 `DEFAULT_READY_PAGE='chat'`
  （`apps/desktop/src/types/navigation.ts:22`）；冷启动在
  `restoreLastActivePage(false)` 被强制替换到 `#/chat`
  （`kernel/identityRuntime.ts:127-136`）。
- `page='agent'` 渲染 `AgentWorkbench` 三栏（AgentRail + TopicRail +
  ConversationRail），小派只是 AgentRail 中一个条目，缺少「直接进小派会话」
  的冷启动解析。

参考 Magi（`gdpa-agent-box-mcp/web/src/features/magi/module.tsx`）：
侧栏 `sidebarEntry:{position:'top',order:0}` 第一入口，`/magi` 打开即单页
对话；任务/目标面板是对话内辅助，不占主导航。

## 2. 已确认决策（owner，2026-12-10；IA 顺序 2026-12-11 修订）

1. **入口/默认**：一级 Rail 业务入口固定为五个、彼此独立，顺序为
   **搜索 → 小派（peer）→ 会话（chat）→ 智能体（agent）→ 社交（social/moments）**，
   设置仍在底部组。冷启动直接进入**小派**会话；窗口内 renderer reload 才恢复上次页面。
   - `peer`（小派）与 `agent`（智能体）是**两个不同路由/面**：小派是锁定内置
     Peer 的沉浸式单助理面；智能体是完整多 Agent 工作台（My Agents 列表）。
     二者不得复用同一个入口或同一套强制选中语义。
2. **首屏布局**：小派面为沉浸式会话 + 可折叠会话历史栏；多 Agent 列表在小派面
   默认隐藏，切换/管理其他 Agent 走一级「智能体」入口（窄屏切换钮路由到 `agent`）。
3. **修复范围**：本期先闭环「桌面小派对话 + 现有 Station/桌面本地工具」；
   桌面发私信/朋友圈（`message.*`/`social.*` 的桌面执行面）作为独立二期，
   不改变其原始执行归属。

## 3. 目标设计

### 3.1 准入按「本轮可执行集合」裁决，保留 fail-closed 与原始归属

不改变任何工具的 `ToolExecutionOwner`（遵守 UT-D01..D05 与
`unified-tool-owner-boundaries`），不删除/弱化历史绑定与用户禁用策略。

- 准入判定对象从「Agent 全部启用绑定」收敛为「本 Turn 在当前 Runtime
  Surface 下可被模型选择/执行的工具集合」：
  - Station 归属工具：维持现状（服务端可执行即 ready）。
  - `CLIENT_CAPABILITY` 工具：仅当该能力属于当前客户端 Surface 实际广告的
    合同集（租约 typed capabilities / runtime resolution）时，才参与硬门；
    缺失租约或许可非 GRANTED/DENIED 仍按 `client_capability_unavailable`
    fail-closed（保留 `TestExecuteTurnEnforcesCapabilityReadinessAdmission`
    与 `TestCapabilityReadinessAdmissionError` 语义）。
  - 当前 Surface **根本不实现**的能力（如桌面 Surface 不广告
    `message.*`/`social.*`）：归类为 `not_applicable_on_runtime`，
    不阻塞本轮纯对话与其他工具；它不得进入本轮模型 schema
    （目录→manifest→binding→model schema→dispatch 一致）。模型若在后续
    轮次显式需要该能力，按原 dispatch 路径得到明确的「当前设备不支持」结果。
- 实现 seam：在 turn 准入前先解析本轮 `ExecutionSelection` 对应的
  authorized tool names 与 `RuntimeCapabilitySnapshot` resolution
  （复用 `AuthorizedCapabilitySet.ToolNamesForSelection` 与
  `validateAuthorizedRuntimeCapabilities` 既有事实），让 readiness 只对
  「将进入模型 schema 且当前 Surface 可执行」的能力做硬门；完整绑定
  readiness 快照仍保留给 UI/权威投影（首页/能力面板继续展示每项状态）。
- 绑定数据不做跨端删除：Peer 的跨端默认绑定保持完整（手机端仍需要）；
  平台差异由「当前 Surface 合同 + 本轮集合」裁决。Existing user-disabled /
  tombstoned bindings 继续权威。

> 备选（不采用为主方案）：按平台裁剪 `personalAssistantAgentTools`。
> 因同一 Peer 跨端共享绑定，静态裁剪会损害手机端且与「绑定表达授权、
> 租约表达当前设备能力」的分层冲突；仅作为二期桌面消息落地时的数据整洁项。

### 3.2 一级入口、双路由与单一默认决策点

- `AppSideNav` 主导航组按 owner 固定顺序渲染五个独立 `PrimaryNavAnchor`：
  `search`（搜索）、`peer`（小派，`layout.nav.peer`）、
  `chat`（会话，`layout.nav.chat`）、`agent`（智能体，`layout.nav.agent`）、
  `moments`（社交，`layout.nav.social`，`sparkles`，受 `nativeSocialEnabled`
  门控）；设置锚点仍在底部组。
- 图标语义（owner 2026-12-11 指定）：**agent 用机器人 `bot`**；**小派用自有
  黑白 P 矢量** `PeerMark`，几何锁定 `apps/desktop/src-tauri/icons/tray-icon-macos.svg`
  （圆角方块 + 镂空 P，`currentColor` 填充，禁止手绘推导）。P 自带圆角底，
  故 `.ds-rail-peer` 在激活态不复用通用 38px 松绿瓦片，避免双层底；静止灰、
  hover 墨、当前松绿。搜索/会话/社交沿用线性 glyph。
- 新增独立核心页 `peer`（`types/navigation.ts` 的 `CORE_PAGES`），由
  `PeerChatPage` + `PeerChatPage.descriptor`（eager / forever，复用
  agent 同一组 runtimes）注册；`agent` 页保持通用工作台。
- `DEFAULT_READY_PAGE` 由 `'chat'`（更早）→ `'agent'`（S2）→ **`'peer'`**
  （IA 分离后）。该常量是 hash 默认、冷启动 replace、`resetToDefaultPage`
  的唯一默认决策点，避免多处 navigate/守卫互相覆盖（路由单一入口原则）。
- 冷启动策略：cold launch 固定落 `peer`（小派）；仅 `restored_session` +
  renderer reload 维持恢复 `lastActivePage`。

### 3.3 `#/peer` 解析为「默认 Peer 的锁定会话」，`#/agent` 保留全量工作台

- `PeerChatPage` 挂载 `usePeerLandingSession`：agents 加载后定位内置 Peer
  （优先 `builtin_key=peer` / `isDefault`，回退 agents[0]），仅当 `peer`
  路由激活时 `openAgentChatSession(peer)`；离开 `peer` 即复位一次性守卫，
  再次进入会重新锁定 Peer。该 hook **不写共享 `agentRosterOpen`**，避免污染
  通用 agent 页的列表展开状态。
- `PeerChatPage` 渲染 `<AgentWorkbench peerLocked onSwitchAgents=...>`：
  `peerLocked` 下不渲染 `AgentRail` 多 Agent 列、布局按无 roster 计算，
  `TopicRail` 保留为可折叠会话历史；超窄屏的「切换 Agent」钮直接
  `navigateTo('agent')`，不在 Peer 面内铺 Agent 抽屉。
- `#/agent`（`AgentChatPageContainer`）不再强制选中 Peer，呈现完整
  `AgentRail + TopicRail + ConversationRail`（默认 `agentRosterOpen=true`，
  即 My Agents 列表），供选择/管理任意 Agent。
- 欢迎空态：居中 Logo（位置/尺寸在加载与恢复间稳定）、一句能力说明、
  建议问题；加载中 / 失败 / 真正空列表三态分离；模型或凭据不可用时
  输入区给具体原因与「去连接」入口，不静默禁用。

## 4. 切片与验证

- **S1（P0，Station）**：准入按本轮 Surface 可执行集合裁决 +
  `not_applicable_on_runtime` 非阻塞分类；补 Go 单测：
  桌面 Surface + Peer 全绑定 + 纯文本 turn → 准入通过；
  同一 Surface 上真正广告但缺租约的能力 → 仍 fail-closed；
  手机 Surface 广告 `message.*` 且租约具备 → 正常。
  跑 `go test ./app/subserver/agent/service -run
  'TestCapabilityReadiness|TestExecuteTurnEnforcesCapabilityReadinessAdmission|
  TestPersonalAssistant'` 与 `python3 packages/agent-tool-contracts/generate.py --check`。
  部署 two 后用普通（非 WebDriver）桌面会话对默认 Peer + llmbox 做真实问答。
- **S2（导航/默认/i18n）**：Rail 顺序与 `layout.nav.peer`、
  `DEFAULT_READY_PAGE='agent'`、Peer 冷启动解析；补/改
  navigation、AppSideNav、agent selection 相关 vitest。
- **S3（沉浸式布局/空态）**：Peer 默认折叠 AgentRail、切换器、欢迎空态；
  多宽度（宽/窄/超窄）与暗色走查。
- **S4（集成与打包）**：`cd apps/desktop && pnpm run check`
  （注：当前 master 存在与本特性无关的 `tsc` 断裂，见交接场景 3，
  需单独修复或单列，不混入本特性提交）、相关 vitest、
  `make desktop-install`（release 需 `CARGO_BUILD_JOBS` 多核与
  `APPIMAGE_EXTRACT_AND_RUN=1` 以绕过本机单线程超时/FUSE 打包问题），
  真机连 two 验收「打开即小派 → 真实 GLM 回答」。

## 5. 非目标（本期不做）

- 桌面端 `message.*`/`social.*` 的本地执行实现或桥接桌面私信/社交核心
  （二期；二期需另立设计并遵守原始 Direct/MLS、social-feed-journal owner）。
- Magi 式常驻目标账本、异步委派回调、连续性文档（后续「管家化」演进，
  复用 task-workbench / CollaborationTask，不新造烟囱）。
- 不重构统一工具归属、不改写历史绑定/墓碑策略。

## 6. 风险与约束

- 准入放宽是安全敏感变更：必须保留「广告了但无授权/租约」的 fail-closed，
  仅放宽「当前 Surface 物理不实现且不进入本轮 schema」的能力；以测试锁定边界。
- 默认页改动影响全部桌面用户与既有路由测试，需一次性收敛单一默认决策点。
- master Desktop `tsc` 当前为红（PR#7 中间态，`orderedTurnReading.ts`
  缺失等 16 个错误），vite/esbuild 产物不受阻但 `pnpm run check` 被挡；
  该既有问题单列，不并入本特性语义。

## 7. 验证结果（2026-12-11，profile two / Alice / llmbox glm-5.3-flash）

- Go：`go test ./app/subserver/agent/service -count=1` 全绿（约 81s），含新增
  `TestPeerMobileOnlyCapabilityOnDesktopSessionIsNonBlocking` 与平台矩阵用例。
- Desktop：`agentCapabilities.test.ts` / `navigationOwnership.test.ts` /
  `identityRuntime.test.ts` 等相关 vitest 全绿；本次改动文件 `tsc --noEmit`
  零错误（剩余 16 个均为既有 PR#7 断裂文件）。
- 真机 E2E（规范 `make desktop`，在 1600×1000 虚拟显示上让 1200×800 就绪窗
  几何收敛）：界面直接落在「小派 / Personal assistant」欢迎会话，Rail 第一位
  为小派；输入 `Reply with exactly: PONG` 发送后，Peer 经 glm-5.3-flash
  回复 `PONG`（Worked for 4s）。
- 证据链：
  - `agent_turns` 新 Peer turn `status=completed / completed`
    （旧记录仍为 `failed / runtime capability rejected before execution`）；
  - 最新 `agent_capability_readiness_snapshots` 中 7 个 message/social 能力
    全部为 `capability_unavailable_on_platform`，`client_capability_unavailable`
    计数为 0；
  - Station 日志 `provider call success ... model=glm-5.3-flash output=4
    latency=2.26s` 与 `turn completed ... iterations=0`。
- 小屏自适应（owner 明确要求「应当自适应，不能要求用户屏幕迁就默认尺寸」）：
  1366×768 / 虚拟 1312×766 上就绪窗默认 1200×800 超过工作区，WM 夹取后精确帧
  收敛校验超时，曾停在静态 `Failed to start`。已在 `window_sizing.rs` 修复：
  auth/ready 目标几何先按当前显示器逻辑尺寸减去装饰与边距收敛（下限 320×440），
  且收敛校验在超时后接受「稳定且可用的 WM 夹取帧」而非判启动失败；新增
  `fit_geometry` 单测。已在真实 `:0`（1312×766）验证窗口变为 1200×702 并正常
  进入小派、发消息得到 `OK2`。

提交：`73c42d5d7`（特性）、`420090237`（权威层测试）、`ad7debd9d`（验证文档）、
`7cb4918ee`（小屏几何自适应）。后端已部署 two（`/app-meta/version` =
`73c42d5d7`，几何修复为纯 Desktop Rust，不影响 Station）；release AppImage
安装收据随 `7cb4918ee` 重建。均未推送。

### 7.1 IA 分离修订验证（2026-12-11，profile two / `make desktop`，真实 `:0` 1312×766）

owner 指出「小派」与旧「agent 入口」被错误合并为同一颗图标，要求五个一级入口
分开并固定顺序 **搜索 → 小派 → 会话 → agent → social**。修订后真机确认：

- 冷启动默认落 `#/peer`：一级轨 `bot`（小派）绿色激活，小派面仅保留
  Topics 历史栏 + 对话流，**不再出现第二个 Agent 列表机器人列**。
- 点 `users`（智能体）进入 `#/agent`：完整展开 `My Agents / All Agents`
  （含 `LLMBox Verify` 与 `Peer — Personal assistant`），与小派面明确分离；
  Peer hook 不再写共享 `agentRosterOpen`，新进程默认展开列表。
- 点 `sparkles`（社交）进入 moments/social feed 空态（`Your feed will
  appear here once you follow people...`），图标绿色激活。
- 定向测试：`navigationOwnership`（顺序断言更新为
  `['search','peer','chat','agent','moments','settings']` 并断言
  `primary-nav.peer` 与 `iconId="users"`）14 passed、`workbench.contract`
  8 passed、`layout` 5 passed、`identityRuntime` 21、`agentCapabilities` 17；
  改动文件 `tsc --noEmit` 零错误（全量仍为 master 既有 PR#7 的 16 个断裂）。
- 证据截图归档于 worktree `.local/reports/peer-small-screen/`
  （`ia-cold.png` 冷启动小派、`ia-agent2-crop.png` 通用 Agent 列表、
  `ia-social2-crop.png` 社交页）。

> 注：该轮为纯前端 IA/路由改动，尚未重建 release AppImage；已安装图标包仍为
> `7cb4918ee`（旧的单入口合并形态）。重建 `make desktop-install` 后图标入口才同步。
