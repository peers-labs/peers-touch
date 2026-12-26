# 原型统一入口（Prototypes Portal & Ledger）

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-06-22 | **Updated**: 2026-12-23
> **Owner**: Architecture Team

---

## 1. Document Scope

本文档定义：

- 全项目所有架构原型的**统一登记表**（单点真源）
- 「原型确认门」的状态流转与落地准入规则
- Prototype Portal（统一可运行原型入口）的演进计划与导航

本文档不定义：

- 原型的编写规范与技术栈约束（见 [`global/architecture-document-standard.md` §5.8](../../../global/architecture-document-standard.md)）
- 各原型的具体设计内容（见各模块 `architecture/<taxonomy>/<module>/prototype/README.md`）

---

## 1.1 Prototype Portal 目标

原型体系的目标形态不是只有文档总账，而是一个随时可运行的统一前端入口：

- 各原型模块各自维护代码，通过 manifest 注入统一入口。
- 统一入口按 `desktop` / `mobile` / `dashboard` / `control` / `frontend-eles` 一级站点聚合原型：
  `dashboard` 指 Station Dashboard，`control` 指独立云控管理面，`frontend-eles` 是共享元素与风格审阅入口。
- Frontend Eles 当前默认展示 Quiet Internet 风格北极星 Draft V2，旧基础/表达样本作为元素库保留。
- 当前 worktree 内的 `prototype.manifest.ts` 由 Portal 自动发现并展示。
- 不同 worktree / branch 的原型版本可在同一个入口中切换预览。
- 所有一级站点的选中原型都通过统一预览壳层提供全屏查看；远端 worktree
  iframe 使用相同入口。
- 一级站点支持 `?site=desktop|mobile|dashboard|control|frontend-eles` 深链，便于直接打开目标
  原型分区；切换站点时 URL 同步更新。
- 当前总账继续负责确认门、状态和正式落地准入。

执行计划见：[Prototype Portal — 统一原型入口执行计划](./execution-plans/20260622-prototype-portal.md)。

---

## 2. 为什么要有总账

原型（指交付给 Owner 确认的可交互界面 demo / mockup）过去跟着每个 `architecture/<taxonomy>/<module>/prototype/` 各自走、源码也散落在各落地工程，导致：

- 无法统一追踪——不知道全项目有哪些原型、各处于什么状态。
- 重复造基础件——每个需求各搭一套脚手架/基础组件，AI 实施时没有可直接复用的基准。
- 落地无门槛——原型未经确认就被当作落地依据，跑偏后返工。

总账负责统一追踪、复用基准和先确认后落地。原型宿主集中在
`packages/prototypes/<site>/<area>/<id>/`；同为 React Web 的原型和产品
共用 `packages/ui/` 中的完整界面实现，宿主只接数据和动作。跨运行时的
适配须遵守已确认的行为合同，并在目标运行时重新验证。

---

## 3. 登记表

| 站点 | 原型 ID | 归属层级 | 原型路径 | 落地目标 | 对应设计版本 | 状态 | 入口文档 |
|------|---------|----------|---------|---------|------------|------|---------|
| desktop | `desktop` | Desktop 一级站点外壳（North Star） | `packages/prototypes/shared/ui-system/DesignDirections.tsx`（manifest：`packages/prototypes/desktop/host/prototype.manifest.ts`） | 与 Frontend Eles 桌面原型同一份 peers-ui 宿主：动态 / 消息 / Agent / 插件市场 / 设置；旧 antd·lobe `desktop/shell` 已删除。2026-12-15 落地 UEA-D19~D22 原型切片：删除左下铃铛、通知历史迁入设置→消息通知、好友请求主家固定在消息→联系人（带待处理角标）、原铃铛槽位改为唯一插件/商店入口（受设置开关控制）、D22 全开放总线+Wrapper/PEP 可交互授权实验室（`extensibility/plugin-event-wrapper.ts` + `PluginEventPrototype.tsx`，30 条单测） | plugin-entry-and-host-event-bus UEA-D19~D22；platform/client/ui-system | pending-review（D19~D22 切片） | [prototype/README.md](../../platform/client/ui-system/prototype/README.md) |
| desktop | `agent-tool-permission` | Agent 工具授权干预面（Desktop Shell 内 review surface，非独立卡片；`?surface=tool-permission`） | `packages/prototypes/shared/ui-system/agent/intervention/`（由 `DesignDirections.tsx` 挂载） | P4 晋升 `@peers-touch/ui-composite` agent-intervention / agent-permission-mode；P1 Station DecideIntervention+grant | 20261223-local-tool-default-access-and-permission-modes | pending-review | [tool-permission/prototype/README.md](../../domains/agent/tool-permission/prototype/README.md) |
| frontend-eles | `ui-system` | Frontend Eles 独立风格/元素审阅入口 | `packages/prototypes/shared/ui-system/` | Quiet Internet Draft V2、130项能力目录、基础/表达样本；`agent/` 子模块以纯 peers-ui 一比一覆盖 Agent 对话/工作面六 dock/Profile/Settings AI 八节（peer-only 门禁 + 无头探针验证）；不代表生产主题或业务 runtime | platform/client/ui-system | drafting | [prototype/README.md](../../platform/client/ui-system/prototype/README.md) |
| desktop | `next-agent` | 已撤出 Desktop Shell；hidden，候选源码仅保留 | `packages/prototypes/desktop/features/next-agent/` | 用户否定体验并要求恢复；原 AgentFeature / Composer / Workbench 已恢复，生产内核未变更 | agent/next-agent 20261116 撤回 | superseded | [prototype/README.md](../../domains/agent/next-agent/prototype/README.md) |
| desktop | `agent-canvas` | Desktop Agent 页内编排入口 | `packages/prototypes/agent-canvas/` | Agent 页内编排入口（由 North Star Desktop 宿主的 Agent 页打开）；原型为 React web 展示 | agent/agent-canvas-orchestration | drafting | [agent-canvas-orchestration.md](../../domains/agent/agent-canvas-orchestration.md) |
| desktop | `cron-toolbar` | Cron 标题与局部工具栏 | `packages/prototypes/desktop/features/cron-toolbar/` | Desktop Cron 工具栏；任务及创建使用本地示例 | cron-toolbar-contract | drafting | [工具栏合同](../../../client/desktop/cron-toolbar-contract.md) |
| desktop | `applet-lifecycle` | Desktop Applet Box 极简 launcher 原型，不是一级模块 | `packages/prototypes/desktop/features/applet-lifecycle/` | Desktop Applet Box 安装包导入、展示、打开、运行、通知、退出、卸载；原型为 React web 展示 | applet-runtime/official-applet-architecture-contract + applet-launcher-ux-contract | landed | [prototype/README.md](../../platform/applet-runtime/prototype/README.md) |
| desktop | `plugin-market` | 插件市场原型（独立工程 + Shell 进程内模块注入，非 iframe），不是一级模块 | `packages/prototypes/desktop/features/plugin-market/` | 验证「先装商店→商店展示插件→安装/打开/卸载」操作流程；首期 Apps 真实闭环，其余类型占位；React web mock | applet-runtime/applet-git-source §13–14 + D-11~D-20 | drafting | [prototype/README.md](../../platform/applet-runtime/prototype/README.md) |
| desktop | `peers-dashboard-framework-comparison` | Applet 内容层框架对齐对照（独立自包含 HTML，未接入 Portal manifest，评审切片，不是一级模块） | `packages/prototypes/desktop/applets/peers-dashboard/comparison.html` | peers.dashboard Lynx 内容层：删重复内层品牌头、15 chip 改分组导航、首屏高密度运维内容、收敛 ui-lynx 标准件 | north-star ui-tokens 2026-12 + PR#123 HostHeader/ModuleGantry | drafting | [comparison.html](../../../../packages/prototypes/desktop/applets/peers-dashboard/comparison.html) |
| desktop | `peers-dashboard-applet-injection` | 标准 Applet 前端注入面（桌面壳「应用」槽注入；hidden，无独立画廊卡） | `packages/prototypes/portal/applet-inject.html` + `src/applet-inject/main.ts`；manifest `desktop/applets/peers-dashboard/prototype.manifest.ts`；壳注入缝 `shared/ui-system/DesignDirections.tsx`、`desktop/features/plugin-market/src/MarketSurface.tsx`、`desktop/applets/peers-dashboard/{DashboardAppletRuntime.tsx,applet-host-bridge.ts}`；composite 缝 `ui/composite/src/plugin-market/{PluginMarketSurface.tsx,market-app-run.tsx,plugin-market.types.ts}` | 正式入口为桌面壳左下「应用」rail：MarketPane AppsHome 内置 Peers Dashboard 卡，点击后在通用 SubBar（返回/PD/名称/v0.1.0/全屏/Pin）下以 `renderAppRuntime` 可选缝 edge-to-edge 挂载官方 `main.web.bundle`（`@lynx-js/web-core`，与 Desktop 同 0.21.x），无第二门头、边框或卡片；缺省仍渲染计数占位。`/applet-inject.html?id=peers.dashboard` 仅保留无壳深链调试。bridge 实现 `peers-touch.applet.bridge` mock host 与真实 Station fixtures；`make run-prototype` 经 `tooling/scripts/prototype/prepare-applet-assets.mjs` 自动从 peers-plugins 同步；只读验证。2026-12-25 壳槽位真实渲染验证：3 个 overview fixture 请求 200，截图 `.local/reports/dashboard-framework-injection-20261225/2-dashboard-fullscreen.png`（14 项 composite 测试通过） | applet-runtime 桥接契约 + HostHeader（PR#123） | drafting（验证 harness，非待确认设计稿） | [applet-inject.html](../../../../packages/prototypes/portal/applet-inject.html) |
| desktop | `modern-chat-agent` | Desktop Agent 产品原型（antd·lobe 旧栈，已下线） | 源码已于 2026-12-12 清理删除；Agent 唯一入口为 `shared/ui-system` 的小派/Agent | Peers Touch Modern Chat Agent；历史上由 Desktop Shell 的 Agent 页面承载 | agent/modern-chat-agent | superseded（源码已删） | [prototype/README.md](../../domains/agent/modern-chat-agent/prototype/README.md) |
| desktop | `call` | Desktop Chat/通话能力历史原型，不是一级模块 | `packages/prototypes/desktop/features/call/` | 已由 `social-chat` 中的 Call UX 接替 | voice-video-calls | superseded | [prototype/README.md](../../domains/chat/calling/prototype/README.md)（历史路径，归属 desktop） |
| desktop | `social-chat` | Desktop Chat 能力原型（antd 旧栈，已下线） | 源码已于 2026-12-12 清理删除；私聊/群聊的现行 peers-ui 宿主为 `shared/ui-system/chat` 与 Moments | Desktop 私聊 / 群聊体验；原型为 React web 展示 | client/chat + social-runtime | superseded（源码已删） | [prototype/README.md](../../domains/social/core/prototype/README.md) |
| desktop | `bot-inbox` | Desktop Bot/驻留能力原型，不是一级模块，hidden 由 Shell 接入 | `packages/prototypes/desktop/features/bot-inbox/` | Coding-agent webhook Bot：Bot 会话事件卡片（接入 social-chat ChatArea）、全局 Bots 设置、菜单栏 tray 驻留与 OS 通知；原型为 React web 展示 | domains/bot | confirmed | [prototype/README.md](../../domains/bot/prototype/README.md) |
| desktop | `content-reel` | Desktop Shell 内 review 场景（Agent 页 `?surface=content-reel`，同 computer-use/event-bus 先例），不是独立卡片/独立工程 | `packages/prototypes/shared/ui-system/content-reel/ContentReelScene.tsx`（原语 `ContentReel.tsx`） | 通用 ContentReel：思考/步骤/状态/产物同一消息 header 区块连续放映、流式自动跟随、上滑暂停+回到最新、完成折叠一行摘要、丝滑展开；宽度不超过消息列；标题不展示模型名。L2/L3 证据已过，原语已提升 `@peers-touch/ui` 并接 Desktop 真实 turn（ReelViewport），待 Owner 确认后接 Mobile | client/ui-system（thinking/process 呈现演进） | pending-review | [content-reel/README.md](../../../../packages/prototypes/shared/ui-system/content-reel/README.md) |
| mobile | `mobile-chat` | Mobile Shell 一级站点基准 | `packages/prototypes/mobile/chat/` | Mobile Shell / Search / Chat / Call / Social / Contacts / Settings / recovery / single Agent；2026-12-06 Agent 候选保留 Tasks / Agents、全局内容搜索与＋的两条独立新增流程，对话及其阅读页面隐藏主导航，输入外侧8px、左对齐新会话引导、分层附件选择；消息输入栏已按当前 Mobile 源码对齐，证据见入口文档；未确认原生或逐像素一致性，原型为 React web 展示 | apps/mobile MobileShell + client/chat + search + mobile-social-parity + social-runtime + mobile/agent-capability-design §10.1 | drafting | [prototype/README.md](../../platform/client/mobile/prototype/README.md) |
| dashboard | `station-dashboard` | Station Dashboard 一级站点运维台体验基准 | `packages/prototypes/dashboard/station-dashboard/` | Relay Operator 邀请/撤销与 Station Operator 接受/续期/迁移/卸载的双边挂载生命周期 | relay-attachment v0.1 | pending-review | [prototype/README.md](../../platform/runtime/node-connectivity/relay-attachment/prototype/README.md) |
| control | `x-config` | X Config 一级站点管理台 | `packages/prototypes/control/x-config/` | 官方 Relay/公开 Station 候选与升级配置、草稿校验、直接发布和恢复 | x-config v2.0 | confirmed | [prototype/README.md](../../platform/client/control-plane/prototype/README.md) |
| dashboard | `dashboard-oss-upload` | Station Dashboard OSS 对象上传入口（`station-dashboard` 局部能力切片；独立自包含 HTML，未接入 Portal manifest） | `packages/prototypes/dashboard/station-dashboard/oss-upload.html`（源码提交 `a37113aa9`） | `peers.dashboard` applet OSS 路由的文件选择与上传状态面（Lynx + `@peers-touch/ui-lynx`）；经 applet-sdk `file.pick` + `network.uploadBinary` 到 Station 网关 `/api/v1/extensibility/dashboard/oss/upload` | ui-tokens 2026-12（color/space/radius/typography）+ OSS 二进制上传契约 | confirmed（2026-12-23 Owner 会话明确选择「确认这一版」，绑定六张 clean 截图） | [对象存储设计](../../platform/station/object-storage.md) + [2026-12-23 登记条目](#2026-12-23-dashboard-oss-upload-原型登记confirmed) |

> 状态取值：`drafting`（搭建中）· `pending-review`（待确认）· `confirmed`（已确认，可落地）· `landed`（已落地）· `superseded`（已废弃）。
> 登记表的一级维度是原型站点；`frontend-eles` 承载共享元素/风格，applet、通话、聊天等仍挂在所属产品站点下。
`mobile-chat` 的 Social 长评论滚动边界于 2026-11-28 获 Owner 确认，
该修正为 `confirmed`；本轮 Agent 反馈使整体原型回到 `drafting`，
不撤销该项 Social 修正，也不据此推定 Agent 已获生产准入。
源码摘要、截图及 Native owner 见
[本次确认](../../platform/client/mobile/prototype/README.md#2026-11-28-social-长评论滚动边界确认)。
该次确认仅覆盖安全区、工具栏与列表裁切。
2026-11-29 Owner 另以「同意」确认恢复提示及表情回复的本次目标；
范围与生产 owner 见
[本次确认](../../platform/client/mobile/prototype/README.md#2026-11-29-恢复提示与表情回复目标确认)。
整体原型仍为 `pending-review`，未执行的 Native 证明不提升为通过。
2026-11-29 原生截图复核新增反馈 `mobile-social-reaction-placement-20261129`：
表情弹层越过内容边界，顶到状态栏。本次反馈经过原型核对和共享组件候选验证，
候选展示后，Owner 要求「提交到PR，然后检查直到通过然后merge」，
本次位置目标据该指令进入 `confirmed`；原生与正式复验仍须完成。
之前的确认描述控件形态与表情目录，本次指令补充位置目标的落地授权。
目标、共享源码摘要及已查看的 Web 证据见
[弹层位置核对](../../platform/client/mobile/prototype/README.md#2026-11-29-表情弹层位置核对)。

Desktop Shell 与 Station Dashboard 内新增的模型服务生命周期候选保持
`drafting`，不增加独立入口卡片，也不提升既有原型确认状态。
对应设计、运行深链与缺失证明见
[CLI 账号连接线框](../../domains/agent/provider-cli-authentication/wireflow.md)。

2026-12-15 UEA-D19~D22 原型切片进入 `pending-review`（仅该切片，不代表整个
North Star 壳或生产准入）：

- D19 删除左下消息铃铛与弹层；通知数据/种子保留，系统/任务/社交/聊天历史迁入
  设置 → 消息通知的「通知历史」（分类筛选、全部已读、清空、单条已读/删除）。
- D20 好友请求主家固定在 消息 → 联系人：「联系人」分段带待处理计数角标，
  新的请求区可接受/拒绝；铃铛不再承担请求入口。
- D21 原铃铛槽位改为唯一插件/商店入口（`data-plugin-store-entry`），打开当前
  激活的 storefront；主一级导航不再重复 market。显隐、Plugin sources、Installed Store、默认商店和已安装扩展分组在
  设置 → 高级 → 扩展插件（设备本地偏好，原型 mock）；入口开关关闭时后续管理区整体禁用。
- D22 提供「全开放宿主总线 + 每会话 `PluginEventWrapper`/PEP」可交互实验室，
  仅供开发评审，入口为 `?site=desktop&surface=event-bus`；覆盖信任级 × 事件类 × 投影矩阵、段通配越权拒绝、
  敏感事件同意、高扇出关闭、有界队列丢最旧帧 + `event.lag`、订阅幂等/释放/审计。
- 证据：`extensibility/plugin-event-wrapper.test.ts` 30 条单测全绿；无头
  Chromium 17 项 DOM/溢出断言全过（1440/900/390 宽无横向溢出）；canonical
  `evaluate-specimens.mjs` 对迁移后的 `frame-and-contract` 与三条新
  D19/D21 探针场景全部 OBSERVED（15 个 oracle 通过）。旧「增量34」铃铛
  两场景已改写为设置通知历史/空态与商店入口开关场景，`rail-buttons`
  计数按新 IA 更新为 7。截图与 `report.json`/gate evidence 存于本机
  Acceptance Evidence Store 批次 `uea-d19-d22-proto-20261215`（非仓库内容）。
- 未证明：真实 Tauri/Rust 桥、跨运行时事件投递、正式 grant/consent 持久化、
  性能与背压阈值；全量 176 场景 north-star 套件未在本原型轮整体重跑
  （仅重跑受影响场景），这些留待 D19~D22 正式执行计划与 Journey/Acceptance。

### 2026-12-23 dashboard-oss-upload 原型登记（confirmed）

- 界面：Station Dashboard「OSS 对象存储」路由的文件上传入口与完整状态面，
  是 `station-dashboard` 一级站点下的局部能力切片，不是独立一级站点。
- 原型入口：`packages/prototypes/dashboard/station-dashboard/oss-upload.html`
  （自包含 HTML/CSS/JS，无外部依赖；源码提交 `a37113aa9`，分支
  `acceptance/mobile-agent-pr2-20261209`）。URL 参数
  `?state=idle|selected|uploading|success|error`、`&theme=dark`。
- Token 来源：直接使用 `@peers-touch/ui-tokens` 的 light/dark 真值
  （space 4/8/12/16/20/24/32；radius 4/8/10/14/18/22/999；light canvas
  `#f4f5f4`、surface `#ffffff`、text `#171a1c`、primary `#1a1d20`、pine
  `#2f6a50`；dark canvas `#101211`、surface `#171b19`、text `#f1f3f2`），
  未引入第二套视觉变量。
- 覆盖状态：Idle dropzone、Selected 文件卡、Uploading 46% 进度、
  Success 提示 + 100%、Error 64% + retry、Dark success；并展示 visibility、
  key prefix 与审计说明。
- L2 证据（本机 Chrome headless 直接渲染 file URL，视口 1440×900，
  2x DPR；路径在 worktree `.local/`，git-ignored）：
  `.local/reports/oss-upload-prototype-20261223/clean-01-idle.png`、
  `clean-02-selected.png`、`clean-03-uploading.png`、`clean-04-success.png`、
  `clean-05-error.png`、`clean-06-dark.png`。判定项：主操作层级、间距密度、
  状态色语义、进度/错误文案、dark 对比、dropzone 边界与圆角一致。
- 生产入口（尚未加视觉上传入口，等待本原型 confirmed）：
  peers-plugins `applets/peers.dashboard/frontend/src/full-dashboard/OSSRoute.tsx`；
  用例编排 `oss-upload.ts` 的 `pickAndUploadOSSObject()`，端口为
  `OssPickPort` / `OssUploadPort`，生产接线复用 applet-sdk
  `file.pick()` 与 `network.uploadBinary()`。
- 宿主与后端接线已就绪并通过本地检查：applet-sdk 29 项测试、dashboard
  前端 85 项测试、`cargo test application::applets` 67 项通过；网关路径
  `POST /api/v1/extensibility/dashboard/oss/upload`（multipart：file、
  bucket_id、visibility、chat_session_id、filename）。
- 状态：`confirmed`。2026-12-23 Owner 在当前会话的确认决策中明确选择
  「确认这一版」，确认对象为上述六张 clean 截图与具体行为
  （拖放/选择→文件卡→进度→成功或失败重试→dark）。该确认仅覆盖本 OSS
  上传切片；落地实现须与确认版本的信息结构、状态与 token 视觉一致，
  源码或交互变动使摘要失效时须重新确认。
- 落地约束：在 `@peers-touch/ui-lynx` 用同源组件实现 `OSSRoute.tsx`
  上传卡并接 `pickAndUploadOSSObject()`；确认后才可改该视觉入口。
- 已知差异 / 待补：该 HTML 是 token 对齐用独立静态原型，未纳入
  Prototype Portal manifest，也不是 Lynx 组件；落地时在
  `@peers-touch/ui-lynx` 用同源组件实现并在原生容器复验。真实 Desktop/Mobile
  选文件→multipart 上传→回读属真机验证，按用户要求排在最后；
  Mobile `file.pick` 桥尚未实现。

### 2026-12-25 dashboard 导航左右结构调整（用户确认，仅导航范围）

- 界面：peers.dashboard applet 内容层导航，从顶部横向 15 chip 改为左侧分组
  竖排导航 + 右侧内容（左右结构）。
- 原型入口：`packages/prototypes/desktop/applets/peers-dashboard/comparison.html`
  的 AFTER 帧（`?view=after`），原为 drafting 对照切片；2026-12-25 用户原话
  「还是换成左右结构tab吧」，并在确认问题中选择「分组左栏（推荐）」。
  确认对象为 `.local/reports/dashboard-nav-20261225/target-after.png`
  （1440 宽截图）。确认范围**仅限导航结构**：15 项按 概览 / 运行时 /
  数据与存储 / 安全与治理 / 系统 五组竖排，active 为 pine 浅底 + 左侧 3px
  指示条；路由标签保持英文，分组标题沿用确认稿中文文案。对照页中的另外三项
  提案（删内容层重复品牌头、Overview 高密度运维内容、组件收敛）**未确认、
  未实施**。
- 生产入口：peers-plugins
  `applets/peers.dashboard/frontend/src/full-dashboard/FullDashboardApp.tsx`
  （`route-catalog.ts` 新增 `DASHBOARD_NAV_GROUPS`，`full-dashboard.styles.ts`
  新增侧栏/分组样式）；宿主注入面 `DashboardAppletRuntime.tsx` 无 UI 改动，
  `module-governance context` 对该宿主返回 `uiSurfaces=[]`（插件源码在
  peers-plugins 独立仓，不在本仓完整界面登记内），故沿用 2026-12-23 OSS
  切片先例：总账文字记录 + 用户确认，不伪造 surface 映射。
- 验证（headless Chromium + 桌面壳注入面，CDP）：15 项全部在同一竖列、
  5 个分组标题齐全；点击 OSS/Security/Logs/Federation/Overview 内容正确切换；
  1440 与 900/760 宽 `scrollWidth-clientWidth=0` 无横向溢出；无异常；
  上传/取消/文件卡 × 三流程在新壳层下回归 PASS（证据
  `.local/reports/dashboard-nav-20261225/`、
  `dashboard-framework-injection-20261225/write-flows/`）。
- 用户评审反馈「二级太纵深了，居左靠齐」：根因是 lynx-web 运行时把 row 内
  文本按主轴居中（`justify-content:flex-start` 不生效，`--flex:1` 对 x-text
  也不生效），并非 padding 过深。改为列容器 + 3px 指示条 border + 9px padding，
  与分组标题共享 12px 内缩；CDP 实测 5 个分组标题与 15 个二级项文本 x 坐标
  全部为 80（同一基线），1440/900/760 宽零溢出、切换与上传三流程回归通过
  （提交 peers-plugins `755529f`，证据
  `.local/reports/dashboard-nav-20261225/nav-aligned-1440.png`）。
- 未证明：真实 Desktop/Tauri WKWebView 原生渲染与窄窗行为、真实 Station 数据。
  本记录不把 web-core CDP 证据当作原生验收。

### 2026-12-25 dashboard-ai-providers 原型登记（confirmed，已落地）

- 触发：用户评审 AI Provider 页「表单非常原始」「定制插件 Provider 没表达」，
  原话「市场常见的 provider，opencode、lobehub 都支持了的，我们也支持了的」。
- 原型入口：`packages/prototypes/dashboard/station-dashboard/ai-providers.html`
  （自包含 HTML，1440/980/760 响应式；截图证据
  `.local/reports/dashboard-nav-20261225/ai-providers-{top,editor,models,cli,modal}.png`）。
- 业务逻辑来源（非臆造）：Station Web 权威实现
  `apps/station/app/subserver/dashboard/web/src/pages/AIPage.tsx` 与
  `packages/ui/composite/src/ai-provider-settings/AIProviderSettingsSurface.tsx`；
  预设目录来自 `apps/station/app/subserver/agent/catalog/providers.default.yaml`
  （11 个 HTTP 预设 + 5 个 CLI 适配器）；插件 Provider 由插件注册，协议
  `plugin:<id>`（`service/provider_plugin.go`）；List 接口合并目录与自定义记录
  （`service/provider_management_service.go:110-147`）。
- 用户确认（2026-12-25）：「确认，按此实现」，并选择「扩展 Go 网关」补齐缺口。
- 落地：peers-plugins `AIRoute.tsx` 重写为 Configured / Plugin providers / Custom /
  Marketplace 分区 + HTTP/CLI 分段 + Connection/Models 编辑器（预设自动填充、
  API Key 链接、Discover、手动加模型、自定义创建、CLI 安装态）；
  网关新增 `ai/models/discover`、`ai/provider-plugins/{list,activate,deactivate,
  restart,uninstall}`、`ai/install/{start,status}` 路由（capability：读
  admin.dashboard.read，写/发现 admin.dashboard.ai.manage），Go 测试与插件
  98 项 node 测试通过。
- 用户评审追加三点（2026-12-25）：配置应弹 Dialog 而非内联表单；切 CLI tab
  不得残留 HTTP/Ollama 内容；组件须用 peers-ui。已确认按此修正：原型
  `ai-providers.html` 改为配置 Dialog（`ai-proto-ollama-dialog.png`），切 tab
  关闭弹窗；共享层 `@peers-touch/ui-lynx` 新增 token 化 `Dialog`/`Switch`
  原语（11 项测试），AIRoute 统一改用共享组件，CDP 验证弹窗开关与 CLI 隔离。
- 已知边界：Applet 未接插件包上传/ enrollment 管理（仍在 Station Web Provider
  Plugin Manager）；Access/Verify Tab 未在 Applet 实现（网关 policy/access 已透出）；
  CLI ready 适配器的运行时配置弹窗未做（网关未透出 runtime_config 更新）。
- 未证明：真实 WKWebView 渲染、真实 Station 插件安装与上游 Discover 写操作。

### 2026-12-25 dashboard 输入框同源统一（待重新确认）

- 触发：Owner 指出 Dashboard 全部输入框呈扁平样式、未使用 peers-ui：「检查下所有输入框，怎么都这扁的风格，不是我们的peers-ui组件啊」。
- 根因：`@peers-touch/ui-lynx` 只有 Button/Switch/Dialog，没有 Input；插件 10 个路由文件的 28 处输入框直接使用 `@lynx-js/lynx-ui` 裸 `<input>` 并手写视觉样式。lynx-web 的 `x-input` 为 `display:contents`，`height:inherit` 对内部字段失效，页面实际只渲染约 19px 高的扁输入框。
- 落地：共享层新增 token 化 `Input`（外壳 frame `view` + 无边框 input dock，36px `control.normal`、radius.md、12px 水平内缩、focus 环、disabled 态；setValue 同步受控值），导出类型并登记 component BOM；插件 28 处全部切换到 `@peers-touch/ui-lynx`，删除 `searchInput`/`maintenanceInput` 的手写视觉属性，只保留 `flexGrow` 布局。
- web-core 兼容：`packages/prototypes/shared/lynx-web-flex-shim.ts` 增加 `x-input{display:block}`、内部 part 高度 100% 与 `x-view:has(x-input:focus)` focus 环；原生 Lynx 由 `setNativeProps` 驱动同一 focus 态。
- 原型同步：`ai-providers.html`、`oss-upload.html` 输入框由手写 38px 对齐到共享 token 36px 与标准 focus 环；旧确认因源码摘要变化失效，状态回到 pending-review，需 Owner 对新截图重新确认。
- CDP 证据（web-core，非原生验收）：`.local/reports/dashboard-nav-20261225/input-accessgates-final.png`、`input-ai-dialog-final.png`、`input-verify-ai-dialog.png`（7 个页面 frame 实测 36px、inner 34px，focus 边框/光环生效，输入值回显）。

### 2026-12-25 dashboard Provider Access 授权区（confirmed，已落地）

- 触发：架构审计发现 station 级 Provider 即使配好 Key，Agent 执行仍需逐 Provider 的 `ProviderAccessGrant`；旧 Applet 未接 `ai/access/get|set`，用户在「自动授权」(A) 与「显式授权」(B) 中选择 **B**。
- 原型：`ai-providers.html` 的 Configure 弹窗新增第三个 **Access** tab（Connection/Models/Access）：Who can use（All actors / Specific actors + 搜索勾选，展示 name/@username/PTID）、Available models（All models / Specific models + 勾选）、Save access；证据 `.local/reports/dashboard-nav-20261225/ai-access-all.png`、`ai-access-specific.png`。Owner 2026-12-25 确认「按此实现」。
- 落地（peers-plugins）：`AIRoute.tsx` 接入 `/ai/access/get`（POST，读 revision/grants）与 `/ai/access/set`（乐观锁 revision）；`dashboard-data.ts` 新增 grant 类型与 `normalizeAIProviderAccess`/`accessFormFromSnapshot`/`buildAccessGrants` 纯函数（四种 actor×model 范围展开，空选择拒绝提交）；Actor 列表复用 `listActors` + `projectActorRows`；manifest 补 `ai/access/get` 白名单；新增共享 `@peers-touch/ui-lynx` `Checkbox` 原语（token 化，含测试）。
- Dialog footer 收敛为仅 Connection tab 显示；Models/Access 使用内联动作，避免跨 tab 误操作。
- CDP 证据（web-core + portal fixture，非原生/真实 Station）：`.local/reports/dashboard-nav-20261225/access-prod-all.png`、`access-prod-specific.png`；实测 get 200、勾选 Dave 后 set 请求体为 `{actor_ptid, all_models:true}` + revision 2 并回显保存成功；插件 103 项 node 测试、ui-lynx 23 项测试通过。
- 未证明：真实 Station 授权链路与 Agent 实际对话放行、真实 WKWebView/原生 Lynx；plugin 类型 Provider 不显示 Access tab（其授权随插件生命周期）。

---

## 4. 原型确认门

历史证据中的 `worktree:peers-android/` 表示原采集 worktree 下的相对路径。
解析时使用该 worktree 的根目录；它不表示文件已复制到当前分支或本次重新执行。
原父提交、源码摘要、证据文件后缀与未证明范围继续约束对应记录。

```
drafting → pending-review → confirmed → landed
                                  │
                                  └── 设计变更 → superseded（新原型重新走流程）
```

规则：

1. 新原型登记进本表，初始状态 `drafting`。
2. 原型「能跑能点」、可对回设计编号，并完成 L1 Static + 必要 L2 Visual 截图证据后，置 `pending-review`，提请 Owner 确认。
3. 经 Owner 确认且无 L2 阻断项后置 `confirmed`——**只有 `confirmed` 的原型才允许进入对应功能的实现落地**。
4. 功能落地后置 `landed`；设计大改导致原型失效时置 `superseded`，并新建原型重新走门。

未登记或未 `confirmed` 的原型，不得作为落地依据。

### 4.1 LobeHub-style Visual Evidence Gate

客户端 UI 原型确认门借鉴 LobeHub `ux-audit` 的 L1/L2/L3 分层：

| Layer | 证据 | 可判定内容 | 准入规则 |
|------|------|------------|----------|
| L1 Static | 源码 / `file:line` | 组件选型、状态分支、token role、empty/loading/error/retry 是否存在 | 每个客户端 UI 原型必须完成 |
| L2 Visual | 已打开确认过的截图 | 主按钮是否真为视觉主操作、边距/密度/对齐、层级、截断、dark/light、窄宽度表现 | 进入 `pending-review` 前必须提供；进入 `confirmed` 前必须无阻断项 |
| L3 Dynamic | 真实点击 / 录屏 / runtime capture | focus/keyboard、流程推进、错误态注入、动效与卡顿 | 复杂交互流或 Owner 对行为有疑问时必跑 |

L2 截图要求：

- 截图必须来自 Prototype Portal 或目标原型页面的真实渲染。
- 截图必须被 agent 实际打开确认后才能作为 Evidence；只保存路径不算证据。
- 默认覆盖 default、关键 empty/loading/error 态、desktop 宽度、窄宽度或 mobile 宽度；如支持 dark/light，至少覆盖两种主题。
- Evidence 必须记录截图路径、状态、视口、主题、判定项。
- 按钮主次、按钮类型、边距、密度、视觉层级、截断、空/加载/错误态等视觉结论必须来自 L2，不得只从代码推断。
- 无法触达的视觉状态必须标记 `L2 blocked` 或 `L3 required`，不得默认为通过。

**版本快照随开发分支**：原型本质是一个前端工程，"当时版本快照"由 git 仓库本身承载——与当前开发分支保持一致即可，不另堆 tag、也不复制 `v1/ v2/` 目录副本。回看历史形态用 git 历史；本表只记当前对应的设计版本与状态。

---

### 4.2 完整界面的确认与生产准入

研发人员要求调整界面，或反馈“UI 不对”“这里样式有问题”等可见缺陷时，
先按目标文件定位本节的完整界面记录，读取产品合同并在原型中核对。
即使判断为实现缺陷，也须先展示原型并按下列规则评审、放行本次修复目标。
原型已经正确时，可评审后沿用现有原型；原型不正确时，先调整共享 UI 再评审。
共享源码只有一份；Prototype Portal、开发客户端和试用包可以展示草稿，
供评审与交互验证。Desktop 开发服务器与本地开发构建不运行界面准入门禁；
`make desktop-install` 直接构建安装，`make package PRODUCT=desktop FLAVOR=dev`
生成开发安装包，不要求复审记录、submit 或 Acceptance 结果。
正式打包与 Release 在构建前严格核验当前确认记录，并保留正常验收链路。
源码编辑仍遵循下列设计评审规则；构建安装不代表用户已验收。
历史形态留在 Git 中，不复制 `v1/v2`，不保留另一套生产 DOM/CSS。

生产模块的每次准入仍读取当前总账、源码、依赖和 CSS 文件集合，并核对路径范围。
同一路径的 TypeScript 语法树与绑定可按刚读取的完整内容复用；
CSS import 列表只按完整内容复用，依赖路径仍逐次解析；样式检查只复用内容
和受保护类前缀均相同的成功结果。各缓存均有数量上限，
不缓存整体准入结论，不以文件时间戳或大小替代内容检查。
语法树缓存保留最多 256 个源码，覆盖当前 Desktop 多界面的实际检查集合，
避免每个模块请求都淘汰并重解析同一批源码，阻塞原生启动。
每次核对的路径约束使用 Node 原生 `realpathSync.native` 检查真实文件和根目录，
避免 JavaScript 逐段解析路径的重复开销；符号链接越界检查保持有效。
Hook 属性没有引用 const 声明时，没有绑定可能逃逸，省略无对象可检查的标识符遍历；
引用声明时仍核对整份源码中的使用位置。
Hook 属性校验只复用同一语法节点及相同受保护前缀的成功结果；源码变化会生成新节点。
一次同步核对多个界面时，共用该次实际读取的完整字节、路径检查、内容摘要和
依赖解析。同一文件不在这次检查中反复读取；语法检查和界面摘要消费同一份字节。
不同 import 来源归一到同一本地依赖路径时，该次只解析一次，避免重复查询同一候选文件。
成功或失败后都立即释放这些文件事实；下一次请求重新读取文件、遍历目录和解析
依赖，不从上一请求继承放行结论或路径状态。
同大小、同时间戳的改动仍须即时发现并重新检查；新增 CSS、前缀变化和
越界路径不能绕过结构检查。源码变化使确认失效，按当前入口提示或阻断。
一次同步准入内，同一文件、路径和目录只读取一次；结束或失败后释放这些读取结果，
同一文件的内容摘要也只计算一次，呈现源码与哲学文档共用这次读取；
下一次准入重新读取并计算摘要。适配器检查只复用当前语法树及相同 package、
组件、宿主 symbol、槽位和受保护类合同的成功结果；每次仍验证完整 `entryChain`，
不能让缓存遮住宿主入口变化。
CSS 发现每次遍历目录，先拒绝符号链接，再按扩展名选择普通文件；
无需逐个访问无关的非 CSS 普通文件。

执行顺序：

1. 在修改前运行既有 `module-governance.mjs context`，读取 `uiSurfaces` 中的
   界面 ID、原型入口、源码角色、当前摘要与确认摘要。未覆盖的界面须先
   补映射和合同；不能把“无匹配”解释成允许直接改产品 UI。
2. 通过现有 dev Intake 登记本次 UI 反馈。登记直接将本总账置为 `drafting`
   并清除此前确认；在原型入口核对布局、状态、
   文字和动效。需要调整时先改共享 UI；原型已正确时保留其源码并展示
   对应场景。不得以“实现缺陷”“小修”或“数据/动作接线”为由先改生产。
3. 完成该原型的渲染和交互证据后运行 dev 的 `ui-review`，保存送审目标、
   证据和源码摘要，置 `pending-review`。此前的 `confirmed` 不能代替本轮评审。
4. Agent 依据现行设计哲学与产品合同判断目标可接受时，运行 dev 的 `ui-admit`，
   记录 `agent:<名称>`、判断理由、渲染证据及所读规则的引用和摘要，放行生产接线修改。
   这不是用户已验收。若用户已经明确确认，运行 `ui-confirm` 记录
   `user:<确认者>`、原话和证据；不得再次索要同一确认。用户明确要求亲自评审时，
   Intake 带 `--require-user-confirmation true`，该轮拒绝 Agent 代替确认。
   两种记录都由同一写入者核对当前轮次、原型 ID 和源码摘要后置 `confirmed`，
   `confirmation.by` 区分决定者；本地脚本核验记录结构，不鉴别自然语言真实性。
5. 运行 dev 的 `before-implement --surface <id>`，再修生产数据/动作接线或接入已确认
   的共享呈现。实现缺陷应恢复该目标，不改变原型来迁就错误。通过原始
   Native Journey 后才报告产品行为已验证。正式 Acceptance 单独记录。
6. 用户验收不通过时，将新的具体反馈交回同一 Intake，立即撤销原放行。
   Agent 对照问题场景与预期修订设计哲学和原型，再评审、修复和复验。
   只改判定依据缺失或错误之处，不将一次反馈机械扩大为全产品规则。

机器真源只有下面的 Markdown 代码块。Portal manifest 的 `status` 是入口
导航信息，不授予完整界面的落地资格；能力目录的 `vetted` 也不替代确认。
每条记录的 `presentationRoots` 包含完整呈现源码与公共类型；摘要沿共享呈现
和原型 adapter 的实际本地运行时 import 追踪专属依赖，包含 CSS import，
并绑定产品合同、公开导出和映射。外部 package 的共享原语仍由自己的合同负责；
纯类型 import 不将另一个界面的实现纳入本界面。声明或这些源码变化都会使旧确认失效。
Agent 放行另绑定 `philosophyReview { refs, sourceDigest, judgment }`；
`refs` 必须包含现行 `self-training-methodology.md`，并列出所依赖的产品/UI 合同。
规则文件变化会使 Agent 放行失效，用户确认记录仍按其原型源码摘要核验。
共享原语、主题和宿主数据的可见效果仍受其 UI 合同及原始 Journey 检查；
此摘要不是整个产品的视觉或业务证明。

正式构建的 Vite 守卫按实际 root 和总账中的首个生产入口选择该宿主的界面，
只要求这些入口及共享实现进入该产物；Desktop 与 Dashboard 分别校验。
独立总账校验仍覆盖全部界面；`verify --host apps/desktop` 只核验 Desktop。
该守卫拒绝路径越界、私写呈现、样式越权、构建中源码变化和产物缺失入口，
草稿或待复审状态不能放宽这些结构约束。待复审提示按界面去重，解决后清除，
后续再次失效会重新提示。

正式 `make package`（非 `dev`）与 Desktop Release 使用同一严格检查，
要求该宿主的当前确认。`FLAVOR=dev` 和直接本地安装使用同一前端
`development` 模式，不运行界面准入守卫，并关闭 updater 资产。
给其他人试用也使用 `dev` 包，通过 `CHANNEL` 选择配置渠道，不再设独立构建开关。
`make package-dry-run` 只显示构建计划；`make review-ui-surfaces` 可单独检查
Desktop 的复审记录。submit 的 review framework 使用 `inspect` 检查结构并报告
待复审状态；正式发布使用 `verify` 严格核验。以上检查不代替 Native Journey
或正式 Acceptance。

`entryChain` 从实际宿主入口到 adapter。结构守卫解析 TSX，要求 adapter
直接返回公开共享组件，通过 TypeScript 符号识别实际 import，拒绝同名参数
冒充、私写 DOM、样式和断开的导出/入口。中间宿主不能注入样式；生产构建
还检查这些入口真的进入输出。所有 app/prototype CSS 都禁止重绘记录中的
共享类及其旧宿主钩子，包括转义类和 class 属性选择器。宿主钩子类必须是
受保护前缀下的显式字符串，不能注入新样式命名空间。修改路径提示属于读取上下文，不是写权限。
守卫请求逐次核对总账、当前源码、目录和 import 解析。相同内容的 AST、
import 列表及样式语法检查可以复用；检查结果绑定实际内容和适用的宿主角色，
不能复用整次放行结论。目录遍历从已检查的根开始，逐层读取并拒绝符号链接，
读取源码时再次检查路径；新增目录、替换链接及同尺寸同时间戳修改仍须被发现。
Desktop 将链接的公共库预打包以减少启动请求。
修改这些链接库后须按 Vite 的 `--force` 规则重启；现有 Desktop 启动入口
已使用该选项，每次启动重新生成当前源码的依赖产物。正式构建保留界面结构校验。

宿主 slot 中的数据、动作和阅读投影可在 `production.contextPaths` 声明，
使编辑上下文回到同一界面的评审轮次。它不替代 `entryChain`，不将业务投影
当成共享呈现 adapter 或呈现摘要输入，也不声称校验了其业务接线；
该字段仅限生产侧、不重复的 `apps/` 路径，原始 Journey 仍须证明接入。

宿主的 `resources` 可登记初始 HTML、构建接线等不经过 React adapter 的输入。
这些文件进入同一源码摘要和改动映射；其中的呈现仍由 `packages/ui/` 提供。
启动画面在 Auth 原型中直接渲染共享 HTML，不能用登录页截图代替启动证据。

命令由现有 dev 入口提供，全部操作本页同一代码块，不建立 UI Task 或状态库：

```bash
node tooling/scripts/local-dev/dev-work.mjs intake --kind ui-feedback \
  --surface <surface-id> --expected-revision <current-feedback-revision> \
  --request '<本次反馈摘要>' --request-ref '<本次反馈证据引用>'
node tooling/scripts/local-dev/dev-work.mjs ui-review \
  --surface <surface-id> --feedback <intake返回的feedback.id> \
  --expected-revision <intake返回的feedback.revision> \
  --target '<本次修复目标>' --evidence '<原型渲染和交互证据>'
node tooling/scripts/local-dev/dev-work.mjs ui-confirm \
  --surface <surface-id> --feedback <feedback.id> \
  --expected-revision <review返回的feedback.revision> \
  --source-digest <review返回的feedback.review.sourceDigest> \
  --by user:<确认者> --request '<用户确认原话>' --evidence '<用户确认引用>'
node tooling/scripts/local-dev/dev-work.mjs before-implement --surface <surface-id>
```

Agent 放行使用同一 `ui-review` 返回值，随后以 `ui-admit` 替代 `ui-confirm`：

```bash
node tooling/scripts/local-dev/dev-work.mjs ui-admit \
  --surface <surface-id> --feedback <feedback.id> \
  --expected-revision <review返回的feedback.revision> \
  --source-digest <review返回的feedback.review.sourceDigest> \
  --by agent:<名称> --request '<继续实现的判断>' --evidence '<实际渲染和评审证据>' \
  --philosophy-review '<包含refs、sourceDigest、judgment的JSON>'
```

`sourceDigest` 使用既有 review 模块 `ui-surface-philosophy.mjs` 的
`philosophySourceDigest(root, refs)` 计算；`judgment` 说明该场景如何符合所读规则、
实际证据及仍需生产验证的行为，不以“测试全绿”或笼统自评分代替判断。

Intake 也可用 `--scope-paths <目标路径>` 定位唯一界面。缺失或多匹配时明确
返回选择缺口。`feedback.id` 默认从界面 ID 和请求引用派生，重复当前请求
不会撤销已完成确认；同一 ID 内容不同、旧 revision 或旧轮次确认均被拒绝。
没有历史反馈时 revision 为 0。总账更新使用短写锁和原子替换，其他界面状态
保持不变；冲突重读后再提交，不能盲目覆盖。异常退出遗留锁时，先核对持有者
已结束及总账结果，再清理该锁，不按时间自动删除活跃锁。

普通需求不进入这些状态。自然语言反馈的识别、调用者是否如实记录用户确认、
任意 Shell 是否直接改文件仍由协作规则约束；机器保证从已登记的反馈开始。
旧确认迁移保留原摘要，扩大源码覆盖后旧摘要会失效，不能自动补写用户确认。

#### 合入目标与历史证据边界

本次按 ID 合入固定 master `563a753649932382738a0571c8cf1b9388e32c38`
与 local `0d67f8bc36c4391f0ab78a45183acd017c9d0bcf` 的总账。
master 21 条、local 14 条、共享 7 条，合计 28 个唯一 ID。
独有记录保留各自完整合同、确认和反馈；共享记录保留 master 的历史确认及反馈，
并将 local 的生产投影映射补入 Thread。两端历史全文与证据均按上述固定提交中
本文件的同名 ID 回读，不能将历史记录里的 HEAD、MERGE_HEAD 或相对路径解释为
本次候选。下面的行为要求是两端合同的并集，不是新 `ui-review`、`ui-admit` 或
用户确认；所有历史 `sourceDigest`、决定者、轮次和证据保持原值。

| 共享 ID | 两端须保留的目标 |
|---------|----------------|
| `desktop-auth` | 保留 master 共享启动 HTML、Logo、加载/失败状态、窗口几何和原生拖动；空白及边缘可拖动，错误内容阻止祖先拖动，Reload、Diagnostics 和文本选择不受影响。保留 local Station 建议的显式检测、签名预览和确认后添加；Enter 检测、失败保留地址；离线保存项可查看/移除，激活保留具体禁用原因，当前 Station 不可移除；标准/窄窗、明暗及英文保持居中 Logo、固定窗口、内部滚动且无横向溢出。旧登录截图不证明新增启动、拖动或动效，签名发现、回调和原 Native Journey 仍须原始证明。 |
| `desktop-agent-thread` | master 回执文件链接和 URL 走同会话既有打开动作，保留只读呈现和真实消息身份；local 原生活动保留真实 session/item，不补造缺失 native Turn，AFTER 属最终节点、OUTPUT 属原生 item，待回收沿原事件重新获取且不改执行状态。完整工具卡的说明、有效期、精确版本和决定控件共用同一阅读/滚动边界；`contextPaths` 只映射活动与 capture 投影，不替代其业务证明。 |
| `desktop-global-search` | 保留 master 搜索生命周期、静默更新和原定位/focus ref；local 说明就地浮出、无常驻操作栏，Escape 关闭后输入保持焦点；既有 OverlayLayer `returnFocus` 只消费调用方恢复目标，不增加第二焦点、浮层或状态 owner。 |
| `desktop-chat-leaf-frame` | master 两个精确呈现 root 保留，TextEditor 由独立 owning surface 管理；宽窗停靠父聊天仍可输入，窄窗详情/线程收于父工作湾，返回保留草稿。local 叶任务、分隔、关闭入口及详情关闭后的 inert、搜索焦点、重开详情和再次搜索均保留，不改变抽屉生命周期或重画边界。 |
| `desktop-agent-request-index` | master 25 字素摘要、无装饰边框、rail/list 同一选择、Escape 恢复焦点后保持关闭及方向键重开全部保留；local pointer-overlay Escape/focus 合同仍由既有 Popover 与选择 owner 提供，不新增列表、状态或导航机制。 |
| `desktop-agent-browser` | master 新会话默认跟随尾部，未测量估算不算用户上滚，真实上滚和请求定位保留阅读位置；local 空地址、Enter 提交、切换工具保留地址、每页签草稿、新页签为空及当前页签横向进入可见区均保留。共享浮层退出不新增 Browser 滚动或进程 owner；原型不是真实网页/CDP 证明。 |
| `desktop-agent-command-suggestions` | master 删除斜杠按钮，单独 `/` 保留、只显示匹配命令且保持输入焦点；local help/tools/skills 保留前缀、话题数量、可读快照和不可用原因，Escape 同时退出鼠标预览和命令面板，在原建议 owner 中抑制未变文本的普通候选，不清空输入。 |

源码、依赖、`resources` 或声明变化后，原确认可能 stale；合入不会自动更新摘要
或继承准入。父流程须在完整候选上逐面核对当前摘要与原摘要，不匹配时仍拒绝生产
准入，并沿原轮次完成必要的渲染/交互评审。本次仅处理文档冲突，不宣称已重跑
原型、Native Journey、真实 CLI、外部集成或正式 Acceptance。

```json ui-surface-authority
{
  "schemaVersion": 1,
  "surfaces": [
    {
      "id": "application-feedback",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/specs/feedback.md",
      "component": "FeedbackHost",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/application-feedback.tsx",
        "packages/ui/web/src/feedback.tsx",
        "packages/ui/web/src/feedback.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/FeedbackPreview.tsx",
        "symbol": "FeedbackPreview",
        "entryChain": [
          "packages/prototypes/shared/ui-system/ElementSamples.tsx",
          "packages/prototypes/shared/ui-system/FeedbackPreview.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/shell/AppFeedbackHost.tsx",
        "symbol": "AppFeedbackHost",
        "entryChain": [
          "apps/desktop/src/App.tsx",
          "apps/desktop/src/components/shell/AppFeedbackHost.tsx"
        ],
        "resources": [
          "apps/desktop/src/hooks/useAppFeedback.tsx",
          "apps/desktop/src/pages/moments/MomentsApp.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-toast"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "19676abba649fdfe0b673f7c2b757ef00d8d2934fa6df6b043f4a2a18e77dcb0",
        "feedbackId": "local-lark-source-repair-application-feedback",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md",
            "docs/architecture/platform/client/ui-system/specs/feedback.md"
          ],
          "sourceDigest": "da9d5b8846c94b3926ccaafe051c98c2b6f778412e476b47a4f939b0e1eddecc",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
        }
      },
      "feedback": {
        "id": "local-lark-source-repair-application-feedback",
        "revision": 35,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "19676abba649fdfe0b673f7c2b757ef00d8d2934fa6df6b043f4a2a18e77dcb0",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
        }
      }
    },
    {
      "id": "desktop-agent-artifact-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/output-preview.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/DocumentArtifactPanel.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-agent-artifact-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "50656e6c93e201ff25ce5df0409eee05fc0448f569d31984d64f93e52a10a82a",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-markdown.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-markdown.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "50656e6c93e201ff25ce5df0409eee05fc0448f569d31984d64f93e52a10a82a",
        "feedbackId": "local-lark-integration-20261207-desktop-agent-artifact-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "desktop-agent-browser",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "BrowserSurface",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/browser/browser-surface.tsx",
        "packages/ui/composite/src/browser/browser-surface.css",
        "packages/ui/web/src/browser-address.ts"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/workbench/docks/BrowserDock.tsx",
        "symbol": "BrowserDock",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/workbench/Workbench.tsx",
          "packages/prototypes/shared/ui-system/agent/workbench/docks/BrowserDock.tsx"
        ],
        "allowedSlotTags": [
          "BrowserPreview"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/workbench/browser/BrowserDock.tsx",
        "symbol": "BrowserPanel",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/WorkbenchPanel.tsx",
          "apps/desktop/src/components/agent/workbench/browser/BrowserDock.tsx"
        ],
        "allowedSlotTags": [
          "BrowserPanel",
          "BrowserViewport"
        ],
        "resources": []
      },
      "protectedClasses": [
        "pt-browser-surface",
        "wb-browser__",
        "pa-wb-browser"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "pr7-bcg02-exact-control-recovery",
        "revision": 68,
        "request": "BCG-02 narrow repair: preserve exact source/target control input and both clocks across lost Station/RPC responses, persist/read back the intent before browser_control, fence renderer/account/Station epochs, and submit browser_returned only after original worker confirms return. Do not redesign Browser shell; this admission excludes BCG-01 ordinary request, BCG-03 cross-session receipt/proto work, full Section 7, native L4 and formal Acceptance.",
        "requestRef": "/tmp/peers-touch-show-gitea-20261209/browser-review/bcg-browser-02-repair-proposal.md#section-8",
        "review": {
          "sourceDigest": "e73ac3e7ee5be55decb1103d7dbb047c8c8a5513ea8d71d364224fa9a2af8673",
          "evidence": "BCG-02 narrow review at HEAD 14c81291: original BCG02 tests rerun 25 total/18 pass/7 fail with names matching proposal; shared prototype-ui-system 410/410 tests pass using selenium-enabled venv and tsc --noEmit passes; source contract docs/knowledge/invariants/desktop-embedded-browser.md requires exact request/version/worker confirmation. Evidence archived under .local/reports/acceptance-handoff-20261210/evidence (bcg02, independent/browser-prototype-ui-system-410-pass.log, browser-prototype-ui-system-tsc.log). Scope is internal exact recovery projection and existing Retry/return behavior only; no visual redesign and no claim of native L4.",
          "target": "Restore exact BCG-02 takeover/replacement/return recovery identity, durable strict intent, epoch/actor/Station fencing, and worker-confirmed return before browser_returned; preserve existing Browser shell and controls."
        }
      },
      "confirmation": {
        "by": "agent:pr7-bcg02-parent",
        "request": "Admit narrow BCG-02 exact control recovery implementation without visual redesign or broad Section 7 scope.",
        "evidence": "Narrow BCG02 Agent admission; evidence: .local/reports/acceptance-handoff-20261210/evidence/bcg02/repair-proposal.md and current rerun logs; original tests 25=18/7 red before repair; prototype-ui-system 410/410 + tsc pass.",
        "sourceDigest": "e73ac3e7ee5be55decb1103d7dbb047c8c8a5513ea8d71d364224fa9a2af8673",
        "feedbackId": "pr7-bcg02-exact-control-recovery",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "judgment": "Narrow Agent admission for BCG-02 only: the accepted embedded-browser invariant and owner contract require exact source/target clocks, durable intent/readback, epoch fencing, and worker confirmation before return decision. Existing prototype package tests and typecheck pass; this admission does not approve BCG-01/03, full Section 7, visual redesign, native L4, or formal Acceptance.",
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/task-workbench/embedded-browser-design.md",
            "docs/knowledge/invariants/desktop-embedded-browser.md"
          ],
          "sourceDigest": "f5fab37c6c2c2e490ce1f8f218e3abbaf72acac87c1f7cf7472ab7d6b13059ca"
        }
      }
    },
    {
      "id": "desktop-agent-command-suggestions",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "AgentCommandSuggestions",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/command-suggestions.tsx",
        "packages/ui/web/src/command-suggestions.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/CommandSuggestions.tsx",
        "symbol": "CommandSuggestions",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/Composer.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/CommandSuggestions.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/AgentCommandPalette.tsx",
        "symbol": "AgentCommandPalette",
        "entryChain": [
          "apps/desktop/src/components/ChatInput.tsx",
          "apps/desktop/src/components/agent/AgentCommandPalette.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "pt-command-suggestion"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-6fb26c5e2fee13662b277d44",
        "revision": 45,
        "request": "删斜杠按钮，单独 / 保留，只展示匹配命令，保持输入焦点。",
        "requestRef": "user-20261202-slash",
        "review": {
          "sourceDigest": "7ad7954e4d3c37b8de84fcdb70e581b2564f8408ffda4586ac1dc11f11ffc0d1",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "当前Portal重新执行单独/、未知命令、匹配前缀保留焦点、主会话34px紧凑列表、Escape后键盘重开、Browser空地址和每页草稿/重开场景。已查看相应截图。Thread刻度的新规则仅约束Agent子线程；原主会话、Composer及Browser的既有目标保持。批准当前同源呈现继续原生验证，不以原型回放替代当前Native证据。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "删斜杠按钮，单独 / 保留，只展示匹配命令，保持输入焦点。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "7ad7954e4d3c37b8de84fcdb70e581b2564f8408ffda4586ac1dc11f11ffc0d1",
        "feedbackId": "feedback-6fb26c5e2fee13662b277d44",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "af7f536dc6d902c1e06a705c37fc86494399d2bfe3b8a4113ca410ac8327c3e3",
          "judgment": "已核对desktop-agent-command-suggestions现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      }
    },
    {
      "id": "desktop-agent-composer-model",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ComposerModelPicker",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/composer/composer-model-picker.tsx",
        "packages/ui/composite/src/composer/composer-model-picker.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ComposerModelPicker.tsx",
        "symbol": "AgentModelPicker",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/Composer.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ComposerModelPicker.tsx"
        ],
        "allowedSlotTags": [
          "BrandMark"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/composer/ComposerModelPicker.tsx",
        "symbol": "AgentModelPicker",
        "entryChain": [
          "apps/desktop/src/components/ChatInput.tsx",
          "apps/desktop/src/components/composer/ComposerModelPicker.tsx"
        ],
        "allowedSlotTags": [
          "ProviderIcon"
        ],
        "resources": []
      },
      "protectedClasses": [
        "pt-composer-model"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "保留 desktop-agent-composer-model 现有目标；其组件零改动，刷新Agent合同及共享文案依赖快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "ce95e37f5013d526d7c94e658ffe4a871160727a75d4959f879891333812f3e6",
        "feedbackId": "server-sync-20261205-desktop-agent-composer-model",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "eef5b74dc6c297478acdfb458aaf4a1ae452931c71925a8e5e754e729772add8",
          "judgment": "已核对desktop-agent-composer-model现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      },
      "feedback": {
        "id": "server-sync-20261205-desktop-agent-composer-model",
        "revision": 64,
        "request": "保留 desktop-agent-composer-model 现有目标；其组件零改动，刷新Agent合同及共享文案依赖快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "ce95e37f5013d526d7c94e658ffe4a871160727a75d4959f879891333812f3e6",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "ComposerModelPicker 目标保持不变；本轮五块布局改动不涉及该表面呈现源，仅刷新合同摘要。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency.。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      }
    },
    {
      "id": "desktop-agent-composer-resources",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ComposerResourceControls",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/composer/composer-resource-controls.tsx",
        "packages/ui/composite/src/composer/composer-resource-controls.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ComposerMenu.tsx",
        "symbol": "ComposerMenu",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/Composer.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ComposerMenu.tsx"
        ],
        "allowedSlotTags": [
          "ComposerResourcePicker",
          "ExtensionPickerDialog"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/composer/ComposerAddMenu.tsx",
        "symbol": "ComposerAddMenu",
        "entryChain": [
          "apps/desktop/src/components/ChatInput.tsx",
          "apps/desktop/src/components/composer/ComposerAddMenu.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "pt-composer-resources",
        "pt-composer-picker",
        "pt-composer-resource-strip",
        "pt-composer-space",
        "pa-addmenu",
        "pa-context-menu"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "保留 desktop-agent-composer-resources 专属表面现有目标；五块布局改动不涉及该表面呈现源，仅同步合同摘要与哲学快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "727489f9abfc5a3ef1a7485b498f6292ed929ea18ca4f048e83a22b486979c5c",
        "feedbackId": "server-sync-20261205-desktop-agent-composer-resources",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "eef5b74dc6c297478acdfb458aaf4a1ae452931c71925a8e5e754e729772add8",
          "judgment": "已核对desktop-agent-composer-resources现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      },
      "feedback": {
        "id": "server-sync-20261205-desktop-agent-composer-resources",
        "revision": 73,
        "request": "保留 desktop-agent-composer-resources 专属表面现有目标；五块布局改动不涉及该表面呈现源，仅同步合同摘要与哲学快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "727489f9abfc5a3ef1a7485b498f6292ed929ea18ca4f048e83a22b486979c5c",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "desktop-agent-composer-resources 目标保持不变；本轮改动不涉及该表面呈现源，仅刷新合同摘要。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency.。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      }
    },
    {
      "id": "desktop-agent-conversation-tools",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ConversationTools",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/conversation-tools.tsx",
        "packages/ui/web/src/conversation-tools.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/workbench/WorkbenchRail.tsx",
        "symbol": "WorkbenchRail",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/workbench/WorkbenchRail.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/workbench/WorkbenchRail.tsx",
        "symbol": "WorkbenchRail",
        "entryChain": [
          "apps/desktop/src/pages/ChatPage.tsx",
          "apps/desktop/src/components/agent/workbench/WorkbenchRail.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "pt-conversation-tools",
        "pt-conversation-search"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-41482b5b04a6acc95382dd76",
        "revision": 71,
        "request": "用户要求右侧工具条闲置时静默成一条略粗的竖线/把手，hover(或键盘聚焦)时再展开为图标条；当前是常驻宽毛玻璃胶囊",
        "requestRef": "user-20261225-rail-collapse-175552",
        "review": {
          "sourceDigest": "b30cf0283438517305ff2f8da5fd7e7c5b652260970c10b9e9c60d697d6f12b7",
          "evidence": "实现已落到共享权威层 packages/ui/web/src/conversation-tools.css 与 conversation-tools.tsx（原型 WorkbenchRail 直接 re-export，生产与原型同源）。idle nav width:8px + border-radius:999px + overflow:hidden，子项 opacity:0/pointer-events:none；:hover/:focus-within/[data-search-open=true] 展开到 38px（=28 tile+2*4 padding+2 border，沿用 conversationLayout CONVERSATION_TOOL_RAIL_WIDTH 轴心契约）并淡入；prefers-reduced-motion 关闭过渡。ConversationIndex.test.tsx 新增折叠/展开/data-search-open 回归断言，vitest 15/15 通过，packages/ui/web tsc 通过。真机视觉验证另行执行，不声称已完成。",
          "target": "共享 ConversationTools 增加 idle 竖线形态：8px 圆角粗竖条（保留细边框/玻璃填充），图标簇隐藏且不可点；hover、键盘 focus-within、搜索抽屉打开时过渡到 38px 展开宽度并淡入；不新增宿主覆写，不改 pt-* 类名体系；同步回归测试。"
        }
      },
      "confirmation": {
        "by": "agent:Trae",
        "request": "闲置竖线、悬停展开",
        "evidence": "源级实现与回归测试已通过（ConversationIndex 15/15、packages/ui/web tsc）；真机视觉 Journey 待本轮恢复后执行并另行记录，不预填证据。",
        "sourceDigest": "b30cf0283438517305ff2f8da5fd7e7c5b652260970c10b9e9c60d697d6f12b7",
        "feedbackId": "feedback-41482b5b04a6acc95382dd76",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "judgment": "用户在真机反馈中明确给出的产品决策：工具条是安静的附属 chrome，闲置应收成细把手而非常驻胶囊；共享权威层一处改动同时覆盖原型与生产，hover/focus-within/搜索态展开保持键盘可达，符合安静元数据与单一 owner 哲学，无宿主覆写。",
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "73d4d6d26e03d81f452bd22018bce41bccb13ab834dd16179f0ea245c335ee38"
        }
      }
    },
    {
      "id": "desktop-agent-hooks",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/provider-station-ownership/design.md",
      "component": "HookManagementSurface",
      "package": "@peers-touch/ui-composite/agent-hooks",
      "exportFile": "packages/ui/composite/src/agent-hooks/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent-hooks/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/AgentHooksSection.tsx",
        "symbol": "AgentHooksSection",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/SettingsFeature.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/AgentHooksSection.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/AgentHooksSection.tsx",
        "symbol": "AgentHooksSection",
        "entryChain": [
          "apps/desktop/src/modules/agent-hooks.ts",
          "apps/desktop/src/components/settings/AgentHooksPanel.tsx",
          "apps/desktop/src/components/settings/AgentHooksSection.tsx"
        ],
        "contextPaths": [
          "apps/desktop/src/services/agentHooksProjection.ts",
          "apps/desktop/src/store/settingsHooks.ts",
          "apps/desktop/src/store/settings.ts",
          "apps/desktop/src/runtimes/settingsRuntime.ts",
          "apps/desktop/src/pages/SettingsPage.tsx",
          "apps/desktop/src/modules/index.ts"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "按现行合同与未变更的原型实际回放更新 Hooks 兼容性准入，不代表用户或真实 Hook 执行验收。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/o02-hooks-replay.log: actual four completed 1440/760 light/dark cases open the Hook editor, cancel it, search the existing rule and clear the search. The original source assertion and action selectors are retained. /tmp/peers-touch-show-integration-20261207/ui-current/verified-hooks-create-760-dark.png and other variant screenshots are supporting presentation evidence. Git comparison with the prior 3cd3 candidate shows no Hook presentation changes. The owning Provider design now clarifies existing shared UI supplier rules; Hook behavior, Tool owners and Hook persistence are unchanged. Real Hook execution and complete integration proof remain separate.",
        "sourceDigest": "2cd70dbdb752462e724c4668567f90d98ede6de831c857fa0eb9ab86135156b3",
        "feedbackId": "local-lark-o02-hooks-contract-refresh",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/provider-station-ownership/design.md"
          ],
          "sourceDigest": "2cb9d8ff61176314c485fdda53c79958d0b290141e5cd1fa2a323508213f35a7",
          "judgment": "实际新增与取消规则 Dialog、过滤规则列表；个人规则可编辑，Station 必需规则明确由 Dashboard 管理。字段、动作与取消沿公共呈现，取消不提交。Hook 实际执行、审批与持久化尚需生产验证。\n本次合同仅补充共享设置原语供应方及宿主浮层边界；实际 Hooks 原型动作保持，未改变 Hook 真源、执行权限、配置版本或失败语义。"
        }
      },
      "protectedClasses": [
        "ptc-agent-hooks"
      ],
      "feedback": {
        "id": "local-lark-o02-hooks-contract-refresh",
        "revision": 23,
        "request": "Provider 共享设置供应方规则的说明改变了同一合同指纹；复核未变化的 Hooks 呈现与原实际动作。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/o02-stale-surfaces.json",
        "review": {
          "sourceDigest": "2cd70dbdb752462e724c4668567f90d98ede6de831c857fa0eb9ab86135156b3",
          "evidence": "/tmp/peers-touch-show-integration-20261207/o02-hooks-replay.log: actual four completed 1440/760 light/dark cases open the Hook editor, cancel it, search the existing rule and clear the search. The original source assertion and action selectors are retained. /tmp/peers-touch-show-integration-20261207/ui-current/verified-hooks-create-760-dark.png and other variant screenshots are supporting presentation evidence. Git comparison with the prior 3cd3 candidate shows no Hook presentation changes. The owning Provider design now clarifies existing shared UI supplier rules; Hook behavior, Tool owners and Hook persistence are unchanged. Real Hook execution and complete integration proof remain separate.",
          "target": "实际新增与取消规则 Dialog、过滤规则列表；个人规则可编辑，Station 必需规则明确由 Dashboard 管理。字段、动作与取消沿公共呈现，取消不提交。Hook 实际执行、审批与持久化尚需生产验证。"
        }
      }
    },
    {
      "id": "desktop-agent-request-index",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ConversationIndex",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/conversation/conversation-index.tsx",
        "packages/ui/composite/src/conversation/conversation-index.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/RequestIndex.tsx",
        "symbol": "RequestIndex",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/RequestIndex.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/chat/RequestIndex.tsx",
        "symbol": "RequestIndex",
        "entryChain": [
          "apps/desktop/src/pages/ChatPage.tsx",
          "apps/desktop/src/components/chat/RequestIndex.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "pt-conversation-index"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "server-sync-20261205-desktop-agent-request-index",
        "revision": 82,
        "request": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。",
        "requestRef": "local-server-sync-20261205:independent-ui-review",
        "review": {
          "sourceDigest": "2ff083a75d39269fe822eec252a183a4fed61a38585fb8e423eb892366065769",
          "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency."
        }
      },
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。",
        "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "2ff083a75d39269fe822eec252a183a4fed61a38585fb8e423eb892366065769",
        "feedbackId": "server-sync-20261205-desktop-agent-request-index",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "eef5b74dc6c297478acdfb458aaf4a1ae452931c71925a8e5e754e729772add8",
          "judgment": "已核对desktop-agent-request-index现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      }
    },
    {
      "id": "desktop-agent-thread",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ThreadConversationSurface",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ThreadPreview.tsx",
        "symbol": "ThreadPreview",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ThreadPreview.tsx"
        ],
        "allowedSlotTags": [
          "MessageBubble"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/portal/views/ThreadPresentation.tsx",
        "symbol": "ThreadPresentation",
        "entryChain": [
          "apps/desktop/src/components/portal/PortalPanel.tsx",
          "apps/desktop/src/components/portal/views/ThreadView.tsx",
          "apps/desktop/src/components/portal/views/ThreadPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-agent-thread"
      ],
      "feedback": {
        "id": "feedback-e566be7d041909c29f930726",
        "revision": 104,
        "request": "钢琴磁吸轮次轨在旧标签呈均匀铺满的大间距断线列且静止态过淡不可读；排查为过期模块几何，同时增强共享钢琴轨 idle 可读性（不改变夹紧几何）。",
        "requestRef": "user-feedback-20261222-piano-degrade",
        "review": {
          "sourceDigest": "5b2519b1c3b5b3536256243f02d7fd38ef3dc4ff7404f862ef01d499d65caaf8",
          "evidence": "Playwright 全新上下文 1132x1850 实测 60 键 pitch9 居中；悬停 TURN 卡正常；滚动 85% scroll-spy index53/60 且 track 跟随；增强后 piano-idle-zoom2.png 清晰可辨。piano-conversation-index.test 14 passed；agent 109 passed/3 既有 geometry。",
          "target": "诊断铺满大间距为旧标签过期几何（现服务同尺寸 pitch 恒 9px 夹紧居中）；增强共享 PianoConversationRail idle 可读性：IDLE_W 3->4.5、CURRENT 6.5->9、H 1.1->1.7，颜色改 text/accent 与 surface 的 color-mix；不动 gap 夹紧与 track 几何。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae",
        "request": "排查钢琴轨铺满大间距为旧标签过期几何；增强共享钢琴轨 idle 可读性且不改夹紧几何。",
        "evidence": "同尺寸全新浏览器 pitch9 居中/悬停卡/滚动跟随均正常；idle 增强后清晰；piano 14 passed、agent 109 passed/3 既有 geometry。",
        "sourceDigest": "5b2519b1c3b5b3536256243f02d7fd38ef3dc4ff7404f862ef01d499d65caaf8",
        "feedbackId": "feedback-e566be7d041909c29f930726",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "judgment": "The owner mistook a stale in-browser module for a regression: pixel measurement of the uploaded shot shows ~40 evenly spread dashes at 39px pitch over the full lane, a geometry the current clamped piano rail cannot produce (gap hard-clamped to [4,7]px, centre-packed). A fresh browser at the identical 1132x1850 size measures 60 keys at 9px pitch with working hover magnet card and scroll-spy follow (index 53/60 at 85% scroll). The one genuine defect found is that the collapsed idle nubs (3x1.1px, faint muted token) are nearly invisible at normal scale, making the signature control read as stray marks. The fix improves idle legibility only (wider/taller nubs and theme-adaptive contrast) while leaving the gap clamp, centre packing, track translation and magnetic interaction contract untouched. Shared primitive tests (14) and the agent suite baseline remain green. This is an owner-directed shared-material polish, not a production rollout or native proof.",
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/unified-agent-work-hierarchy.md"
          ],
          "sourceDigest": "9307cbf8d4e4a149df5c25ea7ffed8b2dc3ad67730d629bbc009519dc0a63546"
        }
      }
    },
    {
      "id": "desktop-agent-tool-call",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ToolCallSurface",
      "package": "@peers-touch/ui-composite/agent-tool-call",
      "exportFile": "packages/ui/composite/src/agent-tool-call/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent-tool-call/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ToolCallView.tsx",
        "symbol": "ToolCallView",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/MessageBubble.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ToolCallView.tsx"
        ],
        "allowedSlotTags": [
          "ToolCallBody",
          "ToolCallView"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/messages/ToolCallPresentation.tsx",
        "symbol": "ToolCallPresentation",
        "entryChain": [
          "apps/desktop/src/components/messages/ToolCallCard.tsx",
          "apps/desktop/src/components/messages/ToolCallPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "contextPaths": [
          "apps/desktop/src/components/messages/ToolCallCard.tsx",
          "apps/desktop/src/runtimes/toolRuntime.ts",
          "apps/desktop/src/store/chat.ts",
          "apps/desktop/src/storage/desktopAgentChatCache.ts"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-agent-tool-call"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:scheduled-wake",
        "request": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof.",
        "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
        "sourceDigest": "23e25967cbde50dadd4623ab80251879de8f8177541ff30ec61707be54c22dd7",
        "feedbackId": "feedback-49fcf2269847008391c504d3",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/scheduled-wake-contract.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "581246cad5ca50cfba71dc0e99c65bbfe2f8d2974e6a49a207f91785d737fea8",
          "judgment": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      },
      "feedback": {
        "id": "feedback-49fcf2269847008391c504d3",
        "revision": 19,
        "request": "在原工具确认卡中显示定时任务的时间、会话和权限边界",
        "requestRef": "user:scheduled-wake-implementation-20261208",
        "review": {
          "sourceDigest": "23e25967cbde50dadd4623ab80251879de8f8177541ff30ec61707be54c22dd7",
          "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
          "target": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      }
    },
    {
      "id": "desktop-agent-topic-rail",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "AgentTopicRail",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent/AgentTopicRail.tsx",
        "packages/ui/composite/src/agent/agent-topic-rail.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/TopicRail.tsx",
        "symbol": "TopicRail",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/AgentFeature.tsx",
          "packages/prototypes/shared/ui-system/agent/TopicRail.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/AgentSidebar.tsx",
        "symbol": "AgentSidebar",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/TopicRail.tsx",
          "apps/desktop/src/components/AgentSidebar.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-agent-topic",
        "pa-topic",
        "pa-date-group"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae",
        "request": "以归档+删除取代标记完成，对齐 Trae；归档可恢复，删除永久。",
        "evidence": "真机：菜单[打开,归档,删除]；归档隐藏+已归档入口；对话框恢复/彻底删除二次确认；批量归档3；reload持久；Agents同；900无溢出；0错误；tsc12基线0新增；agent109/3既有。",
        "sourceDigest": "c14099d83832244c06b5b2e7ec82abb8055fba7a2da5aad1cc8fa8f727340c38",
        "feedbackId": "feedback-c42ed943b4732046a382e30d",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "judgment": "The owner rejects 'mark complete' as an agent user action and aligns the rail lifecycle with Trae: Archive plus Delete. The implementation treats archive as a real soft lifecycle (persisted stable-key set that hides items from the active rail while keeping source records and offering restore and permanent purge with confirmation) and delete as removal, rather than merely relabeling the done toggle. The row menu is uniformly Open / Archive / Delete for tasks and topics, and the manage bar offers batch Archive and Delete. The agent's own execution completion status and the separate TaskLedger toggleDone remain, but the manual rail complete/reopen entry and its dead prop chain/i18n are removed. Real Chromium verification covers archive, restore, purge confirmation, batch archive, reload persistence, both perspectives, and 900px. The design records that production archive should become a first-class Proto/Station archivedAt field. This is Agent admission of an owner-directed prototype change, not user acceptance or production cutover.",
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/unified-agent-work-hierarchy.md"
          ],
          "sourceDigest": "8a15ea59fbef08f03f5e96fd050c3f6a911d54182068936ea6c5c13175988c52"
        }
      },
      "feedback": {
        "id": "feedback-c42ed943b4732046a382e30d",
        "revision": 38,
        "request": "Agent 不要“标记完成”说法，对齐 Trae 右键：只保留 归档(Archive)+删除(Delete)。当下先实现归档+删除设计：归档为可恢复的软隐藏，删除为移除。",
        "requestRef": "user-feedback-20261222-archive-instead-of-complete",
        "review": {
          "sourceDigest": "c14099d83832244c06b5b2e7ec82abb8055fba7a2da5aad1cc8fa8f727340c38",
          "evidence": "真机全新上下文：行菜单[打开,归档,删除]无标记完成；归档后行隐藏+已归档1入口；对话框恢复行回归；彻底删除二次确认后清空；批量选3归档→已归档3；reload持久；Agents菜单同；900无溢出；0 pageerror。tsc12基线改动0新增；agent109/3既有geometry。截图 archive-row-menu/dialog/purge/manage-bar.png。",
          "target": "以归档+删除取代标记完成：AgentFeature 持久化 archivedKeys 并过滤活动列表，新增 archive/restore/purge/batchArchive；WorkItemRow 行菜单统一为 打开/归档/删除，ManageActionBar 改归档，新增 ArchiveDialog(恢复/彻底删除+确认)与轨底已归档入口；清理 rail onToggleDone 死链与孤立 i18n。"
        }
      }
    },
    {
      "id": "desktop-agent-turn-transcript",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "TurnTranscript",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/transcript/turn-transcript.tsx",
        "packages/ui/composite/src/transcript/turn-transcript.css",
        "packages/ui/web/src/layout.tsx",
        "packages/ui/web/src/scrollarea.css",
        "packages/ui/composite/src/transcript/thinking-view.tsx",
        "packages/ui/composite/src/transcript/thinking-view.css",
        "packages/ui/composite/src/agent-turn-timeline/",
        "packages/ui/composite/src/agent-attribution/",
        "packages/ui/composite/src/agent-result/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/TurnPresentation.tsx",
        "symbol": "TurnPresentation",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/MessageBubble.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/TurnPresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/messages/TurnPresentation.tsx",
        "symbol": "TurnPresentation",
        "entryChain": [
          "apps/desktop/src/components/messages/TurnOrderedReading.tsx",
          "apps/desktop/src/components/messages/TurnPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "pt-turn-transcript",
        "pt-message-actions",
        "pt-thinking",
        "ptc-att-",
        "ptc-attr",
        "ptc-result"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae",
        "request": "Agent头像与用户同尺寸32px",
        "evidence": "代码改为 CONVERSATION_USER_AVATAR_SIZE 统一尺寸，原型同步；tsc 与 messages 123 测试通过。真机截图待本轮热更新后补证。",
        "sourceDigest": "7f7caed803e954897ed7cf416cbf86dba30a2e4565587220920aade7827fdb1a",
        "feedbackId": "feedback-4fcb366188c345926d02920e",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "judgment": "用户在两轮真机反馈中明确把‘一样’定义为同尺寸而非仅同原语；本轮将折叠头 16px 收敛到用户头像 32px，是对既有身份一致哲学的纠正，共享 Avatar 与几何常量仍是单一 owner，未引入宿主覆写。",
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "73d4d6d26e03d81f452bd22018bce41bccb13ab834dd16179f0ea245c335ee38"
        }
      },
      "feedback": {
        "id": "feedback-4fcb366188c345926d02920e",
        "revision": 67,
        "request": "用户反馈：Agent 头像样式已改但仍比用户头像小一圈（turn 折叠头 16px vs 用户 32px），要求 Agent 头像与用户头像同尺寸",
        "requestRef": "user-20261225-agent-avatar-size-184000",
        "review": {
          "sourceDigest": "7f7caed803e954897ed7cf416cbf86dba30a2e4565587220920aade7827fdb1a",
          "evidence": "用户第二张真机截图标红对比：turn 折叠头 Agent P 方块仅 16px，用户 A 方块 32px，明确反馈‘还是小一圈’。根因：AssistantMessage identityHead 在 mergeIdentityIntoTurn 时传 size=16（独立头已是 32），共享 Avatar 原语已统一但尺寸未对齐。已改为统一引用 CONVERSATION_USER_AVATAR_SIZE(32)，原型 MessageBubble metaHeader 的 AgentAvatar 同步 32。tsc 通过，messages 目录 123 测试通过；真机验证待重启后截图。",
          "target": "Agent turn 头像与用户头像严格同尺寸（32px，同一 CONVERSATION_USER_AVATAR_SIZE 常量）：合并折叠行与独立头都不再缩到 16px；原型 metaHeader 同步 32px；保持共享 Avatar 原语、圆角 8px、首字母/身份色规则与左侧 rail 一致，不新增宿主 .pt-* 覆写。"
        }
      }
    },
    {
      "id": "desktop-agent-workbench",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "WorkbenchLayout",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/workbench-layout.tsx",
        "packages/ui/web/src/workbench-layout.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/workbench/ConversationWorkspace.tsx",
        "symbol": "ConversationWorkspace",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/AgentFeature.tsx",
          "packages/prototypes/shared/ui-system/agent/workbench/ConversationWorkspace.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/workbench/ConversationWorkspace.tsx",
        "symbol": "ConversationWorkspace",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/ConversationRail.tsx",
          "apps/desktop/src/components/agent/workbench/ConversationWorkspace.tsx"
        ],
        "allowedSlotTags": [],
        "contextPaths": [
          "apps/desktop/src/components/agent/workbench/file/FileDock.tsx"
        ],
        "resources": []
      },
      "protectedClasses": [
        "pt-workbench-layout",
        "pt-workbench-reading",
        "pt-workbench-frame"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-924c28cce72b575dc8db366d",
        "revision": 49,
        "request": "桌面文件板按现行 Agent 规范复用公共 Tree；文件夹仍由工作区按需加载，文件预览和状态徽记保留。仅验收标准交互，不改 Agent 业务。",
        "requestRef": "four-acceptance:agent-standard-file-tree",
        "review": {
          "sourceDigest": "bcc74f1a95d9c572a4a2bdcd2cc937b70c6286ece63800c298937b8967c3bb47",
          "evidence": ".local/reports/agent-standard-file-tree.png；当前 Portal Chromium：未展开子级不在 DOM，ArrowRight 展开与移焦、Space 展开、Enter 打开文件、返回保留展开、指针收起，零页面错误。仅原型交互见证。",
          "target": "复用公共 Tree 的按需目录展开、箭头导航、文件激活及徽记；保留工作区文件数据和预览 owner。"
        }
      },
      "confirmation": {
        "by": "agent:GrokBuild",
        "request": "放行 File Dock 用同一公共 Tree 接原工作区；保留此前 Workbench 的窄屏、可读宽度和文件路径设计。",
        "evidence": ".local/reports/agent-standard-file-tree.png；Portal 键盘、指针、预览返回通过；原生未验。",
        "sourceDigest": "bcc74f1a95d9c572a4a2bdcd2cc937b70c6286ece63800c298937b8967c3bb47",
        "feedbackId": "feedback-924c28cce72b575dc8db366d",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "f2c749331360f0cc3a988bac2e501c66843e35fa09430c5ff85bf21b7f2a5644",
          "judgment": "原型已使用公共 Tree 对齐固定轨道、展开与文件预览。按需子级是公共树的交互能力，Desktop 只接入原有工作区数据与操作；不改页面布局与 Agent 业务，不把 Portal 操作计为原生验收。"
        }
      }
    },
    {
      "id": "desktop-auth",
      "prototypeId": "desktop-shell",
      "contract": "docs/client/common/ui-identity/modules/auth/desktop.md",
      "component": "AuthSurface",
      "package": "@peers-touch/ui-composite/auth",
      "exportFile": "packages/ui/composite/src/auth/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/auth/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/desktop/features/auth/src/auth/AuthPrototypeSurface.tsx",
        "symbol": "AuthPrototypeSurface",
        "entryChain": [
          "packages/prototypes/desktop/features/auth/src/OAuthLoginPrototype.tsx",
          "packages/prototypes/desktop/features/auth/src/auth/AuthPrototypeSurface.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/pages/login/LoginPage.tsx",
        "symbol": "LoginPage",
        "entryChain": [
          "apps/desktop/src/views/OnboardingView.tsx",
          "apps/desktop/src/pages/login/LoginPage.tsx"
        ],
        "allowedSlotTags": [],
        "resources": [
          "apps/desktop/index.html",
          "apps/desktop/vite.config.ts",
          "apps/desktop/src/assets/peers-app-icon.png",
          "apps/desktop/src/hooks/useWindowSurface.ts",
          "apps/desktop/src-tauri/src/application/window_sizing.rs",
          "apps/desktop/src-tauri/src/application/window_frame.rs",
          "apps/desktop/src-tauri/src/application/window_presentation.rs"
        ]
      },
      "protectedClasses": [
        "ptc-auth-",
        "pt-auth-",
        "pt-station-panel"
      ],
      "feedback": {
        "id": "feedback-e1c5c96a10dfe87b116c5187",
        "revision": 122,
        "request": "启动失败页的空白和边缘无法拖动窗口；恢复启动与失败状态的原生拖动，保留 Reload、Diagnostics 和诊断文本交互。",
        "requestRef": "user-feedback:boot-window-drag:c55d76f2-49e2-4c4a-afcf-bc7e4f1d2d43",
        "review": {
          "sourceDigest": "8f0e9a035c8fa7f3251e4950513540aa975bad7198795f7532bc47b85b640cba",
          "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.",
          "target": "启动失败页的空白和边缘无法拖动窗口；恢复启动与失败状态的原生拖动，保留 Reload、Diagnostics 和诊断文本交互。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V13-auth-dependency",
        "request": "继续已确认 Mobile Agent 接线，复核 Agent 协议依赖导致的当前 Desktop Auth 摘要变化。",
        "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.",
        "sourceDigest": "8f0e9a035c8fa7f3251e4950513540aa975bad7198795f7532bc47b85b640cba",
        "feedbackId": "feedback-e1c5c96a10dfe87b116c5187",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md"
          ],
          "sourceDigest": "6b7391bc5a401c8e91070498ac282a0de9e11b086a1369f294c9aace79a407b1",
          "judgment": "已复读原 Auth 合同和现行 self-training 规则，并打开当前 boot/signin/registry 截图。保留原单一背景、品牌图标、336px 阅读尺度、provider 操作和等高底部控件；页面没有另加颜色、装饰面或私有控件。当前源闭包的 Agent proto 和 desktop_api 接线变化不改变这些呈现目标。本次只准入当前依赖继续生产验证，没有重新定义 Auth，也不把受控 Web 状态提升为原生加载连续性、窗口运动、OAuth、PIN 或真实账户证明。"
        }
      }
    },
    {
      "id": "desktop-bots",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/bot/integration.md",
      "component": "BotsSurface",
      "package": "@peers-touch/ui-composite/bots",
      "exportFile": "packages/ui/composite/src/bots/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/bots/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/BotsPrototype.tsx",
        "symbol": "BotsPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/ChannelsSections.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/BotsPrototype.tsx"
        ],
        "allowedSlotTags": [
          "AgentAvatar",
          "FilePickButton",
          "Icon"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/BotsSettings.tsx",
        "symbol": "BotsSettings",
        "entryChain": [
          "apps/desktop/src/modules/bots.ts",
          "apps/desktop/src/components/settings/BotsSettings.tsx"
        ],
        "allowedSlotTags": [
          "BotAvatar",
          "UserSquareAvatar"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-bots",
        "sc-bots",
        "sk-bot"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "b788c4a1e3dc49d783c10d12dc43db8880575fa406e90a46b9cffaeb1a224cb7",
        "feedbackId": "feedback-abdd3b60767dcf96eed2ceb8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/bot/integration.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "99f92c3698e919e98324d0379fe523e7c80705aef15b0e07c6caa2a11ce79a9a",
          "judgment": "本次只评审 desktop-bots 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-abdd3b60767dcf96eed2ceb8",
        "revision": 45,
        "request": "bot和lark头像，不要垂直居中，居上部分去。Bot 列表头像与身份文字块顶部对齐。",
        "requestRef": "chat:20261206-bot-lark-avatar-top",
        "review": {
          "sourceDigest": "b788c4a1e3dc49d783c10d12dc43db8880575fa406e90a46b9cffaeb1a224cb7",
          "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "Bot和Lark名单头像均使用公共ListRow.icon槽与iconAlign=start；头像与名称/说明文字块顶部对齐，说明增长不使头像下移，尾部动作沿原轨道。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      }
    },
    {
      "id": "desktop-chat-leaf-frame",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md",
      "component": "ChatLeafSurface",
      "package": "@peers-touch/ui-composite/chat",
      "exportFile": "packages/ui/composite/src/chat/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/chat/ChatLeafSurface.tsx",
        "packages/ui/composite/src/chat/chat-leaf.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/chat/ChatLeafFrame.tsx",
        "symbol": "ChatLeafFrame",
        "entryChain": [
          "packages/prototypes/shared/ui-system/chat/ConversationView.tsx",
          "packages/prototypes/shared/ui-system/chat/ChatLeafFrame.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/chat/ChatLeafFrame.tsx",
        "symbol": "ChatLeafFrame",
        "entryChain": [
          "apps/desktop/src/pages/SocialChatPage.tsx",
          "apps/desktop/src/components/chat/ChatLeafFrame.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-chat-leaf"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
        "feedbackId": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "8a8984d44ee846bdc021e43c51f93fb94eae3840d24a86924f8761d56b1281a3",
          "judgment": "本次只评审 desktop-chat-leaf-frame 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "revision": 38,
        "request": "合并后保留单一共享内叶外框；宽窗停靠时父聊天可输入，窄窗详情与线程收在父工作湾内，回程保留草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "当前Portal实际打开消息、选择原聊天并打开详情，已查看1440px和1000px叶面截图。原共享外框沿同一父工作湾分配，保留中性边线和单一内容边界；本次Thread哲学修订仅适用于Agent阅读刻度，不改变Social内叶的分配、焦点及草稿合同。重新放行未改变的叶面，既有跨端功能证明不扩展为本轮新证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      }
    },
    {
      "id": "desktop-chat-text-editor",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/chat-layout-contract.md",
      "component": "ChatTextEditorSurface",
      "package": "@peers-touch/ui-composite/chat",
      "exportFile": "packages/ui/composite/src/chat/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/chat/ChatTextEditorSurface.tsx",
        "packages/ui/composite/src/chat/chat-text-editor.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/chat/ChatTextEditor.tsx",
        "symbol": "ChatTextEditor",
        "entryChain": [
          "packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx",
          "packages/prototypes/shared/ui-system/chat/ChatTextEditor.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/chat/ChatTextEditor.tsx",
        "symbol": "ChatTextEditor",
        "entryChain": [
          "apps/desktop/src/components/chat/ChatDetailPanel.tsx",
          "apps/desktop/src/components/chat/ChatTextEditor.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-chat-text"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "worktree:peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. worktree:peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. worktree:peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "7e216796c9db2272489d36b99ac4ead53ee8733354f21381131939a2ef765406",
        "feedbackId": "feedback-95382a9fbe797b0a1a8d59ad",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/chat-layout-contract.md",
            "docs/client/common/ui-identity/components.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "f33b699654fde0af4e2f617d61219c9d1a4bd4cdec304070308a610112f03de2",
          "judgment": "本次只评审 desktop-chat-text-editor 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-95382a9fbe797b0a1a8d59ad",
        "revision": 37,
        "request": "编辑态挤压下方且风格不符；统一同类快捷编辑的稳定几何、字体与公共焦点效果",
        "requestRef": "user:quick-edit:c42db9a7-97d3-4477-96fd-d9050a227b50",
        "review": {
          "sourceDigest": "7e216796c9db2272489d36b99ac4ead53ee8733354f21381131939a2ef765406",
          "evidence": "worktree:peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. worktree:peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. worktree:peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "同类快捷编辑沿用读态文字槽的宽高、字体、对齐，保留图标、动作槽和相邻元数据；长草稿在槽内滚动，统一公共inline-edit圆角焦点；聊天顶部保持只读。"
        }
      }
    },
    {
      "id": "desktop-computer-use",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md",
      "component": "ComputerUseSurface",
      "package": "@peers-touch/ui-composite/computer-use",
      "exportFile": "packages/ui/composite/src/computer-use/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/computer-use/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/computer-use/ComputerUsePrototypeSurface.tsx",
        "symbol": "ComputerUsePrototypeSurface",
        "entryChain": [
          "packages/prototypes/shared/ui-system/computer-use/ComputerUsePrototypeScene.tsx",
          "packages/prototypes/shared/ui-system/computer-use/ComputerUsePrototypeSurface.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/computer-use/ComputerUseSurfaceHost.tsx",
        "symbol": "ComputerUseSurfaceHost",
        "entryChain": [
          "apps/desktop/src/components/agent/computer-use/ComputerUseWindowEntry.tsx",
          "apps/desktop/src/components/agent/computer-use/ComputerUseSurfaceHost.tsx"
        ],
        "resources": [
          "apps/desktop/src/services/computerUseControl.ts",
          "apps/desktop/src/main.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-computer-"
      ],
      "status": "drafting",
      "confirmation": null,
      "feedback": {
        "id": "pr7-computer-use-permissions-and-active-stack-integration",
        "revision": 149,
        "request": "保留两侧完整目标：设置页跟随 macOS 权限授予与撤销、系统设置返回自动刷新且旧授权回包不覆盖新事实；活动卡片每层表示当前使用对象，点击下层仅改变查看顺序，停止使用移出且不保留历史。macOS、Windows、Linux 对齐体验，本地 Ubuntu 与 sixwin Windows 真实验收仍为未完成项。当前复合原型尚未审阅，禁止据父分支权限证据确认活动堆栈。",
        "requestRef": "conversation:6b18bc404cd7a9af16edfac6:computer-use-active-stack; /tmp/peers-touch-show-gitea-20261209/prototype-ledger-bilateral-records.json",
        "review": null
      }
    },
    {
      "id": "desktop-cron-toolbar",
      "prototypeId": "cron-toolbar",
      "contract": "docs/client/desktop/cron-toolbar-contract.md",
      "component": "CronToolbarSurface",
      "package": "@peers-touch/ui-composite/cron-toolbar",
      "exportFile": "packages/ui/composite/src/cron-toolbar/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/cron-toolbar/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/settings/sections/CronToolbarPrototype.tsx",
        "symbol": "CronToolbarPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/settings/CronToolbarDemo.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/CronSection.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/CronToolbarPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/CronToolbar.tsx",
        "symbol": "CronToolbar",
        "entryChain": [
          "apps/desktop/src/components/settings/CronJobsSettings.tsx",
          "apps/desktop/src/components/settings/CronToolbar.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-cron-toolbar"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:scheduled-wake",
        "request": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof.",
        "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
        "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
        "feedbackId": "feedback-8fbc4f3b830881a0cc140389",
        "prototypeId": "cron-toolbar",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/scheduled-wake-contract.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "581246cad5ca50cfba71dc0e99c65bbfe2f8d2974e6a49a207f91785d737fea8",
          "judgment": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      },
      "feedback": {
        "id": "feedback-8fbc4f3b830881a0cc140389",
        "revision": 20,
        "request": "补齐定时唤醒；保留原就地搜索与quiet加号工具栏",
        "requestRef": "user:scheduled-wake-implementation-20261208",
        "review": {
          "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
          "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
          "target": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      }
    },
    {
      "id": "desktop-global-search",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/search-experience-contract.md",
      "component": "GlobalSearchSurface",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/search/",
        "packages/ui/composite/src/hooks.ts",
        "packages/ui/composite/src/i18n.ts"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/search/GlobalSearchOverlay.tsx",
        "symbol": "GlobalSearchOverlay",
        "entryChain": [
          "packages/prototypes/shared/ui-system/DesignDirections.tsx",
          "packages/prototypes/shared/ui-system/search/GlobalSearchOverlay.tsx"
        ],
        "allowedSlotTags": [
          "Icon"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/search/SearchOverlay.tsx",
        "symbol": "SearchOverlay",
        "entryChain": [
          "apps/desktop/src/views/ReadyView.tsx",
          "apps/desktop/src/components/search/SearchHost.tsx",
          "apps/desktop/src/components/search/SearchOverlay.tsx"
        ],
        "allowedSlotTags": [
          "Icon",
          "SearchResultMeta"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-",
        "pt-search-",
        "sk-search-"
      ],
      "feedback": {
        "id": "feedback-f4b75831421f66429a4a9612",
        "revision": 178,
        "request": "Retain the admitted Search target; review the revised Recovery fixture dependency.",
        "requestRef": "user:20261206-recovery-refresh-dependency",
        "review": {
          "sourceDigest": "1939296bd84377219d14174ad56804f438cd52fcb8a5a44fb9d921062f240b40",
          "evidence": "Original parent efccd21a7ea27e25a08a46e748c0753b257f7dca; feedback pr194-merge-20261202-desktop-global-search; requestRef user:resolve-conflicts-and-validate-only-changes-20261202; sourceDigest 17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d; original evidence (inherited reference, not reopened or rerun here): ~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nCurrent branch dependency evidence and limits: Unchanged surface presentation retained from HEAD; prior evidence retains original source/scope: .local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nBilateral provenance correction: /tmp/pr199-profile-independent.md findings P1. Unavailable original artifacts remain unavailable; no new Native/external integration proof is claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\nRecovery refresh dependency review: .local/evidence/recovery-refresh/preview-results.json and dependency-admission.json. The only changed input in this Search source closure is RecoveryPrototype.tsx, whose accelerated unchanged-read fixture and manual read callback were reviewed in four Portal cases. Search presentation, contract and business actions are byte-identical to HEAD. Prior evidence retains its original source/scope; no new Search Native Journey or formal Acceptance is claimed.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "保留紧凑结果、键盘选择、查询分类、无结果具体引导、关闭与父聊天草稿；Network目标保持高级只读页面。原Search证据及QR/封面/Settings滚动/Chat的各自依赖范围分别保留，不将Network或头像证明替代Search业务证明。\nOriginal accepted target with original limits: 当前Portal实际唤起Search并输入项目，已查看搜索无结果状态截图；查询、分类、关闭和具体引导保持，没有常驻操作栏。原内容和右侧元数据规则未改动，本次无结果样本不新增结果行的证明。Thread新增规则不改变Search的原始来源、读取准入和恢复合同，源码及原呈现沿用。此处仅刷新现行哲学绑定，不新增Native或跨机器证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。Search引用的Lark共享依赖已按本轮四视口真实原型重验；Search自身源码和动作未改动。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮只改变Settings原型的滚动依赖；Search共享呈现、数据、动作及定位ref保持原样。刷新依赖绑定并沿用原始Search证据，不重跑或提升无关Native证明。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency.。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "Retain the admitted Search target; review the revised Recovery fixture dependency.",
        "evidence": "Original parent efccd21a7ea27e25a08a46e748c0753b257f7dca; feedback pr194-merge-20261202-desktop-global-search; requestRef user:resolve-conflicts-and-validate-only-changes-20261202; sourceDigest 17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d; original evidence (inherited reference, not reopened or rerun here): ~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nCurrent branch dependency evidence and limits: Unchanged surface presentation retained from HEAD; prior evidence retains original source/scope: .local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nBilateral provenance correction: /tmp/pr199-profile-independent.md findings P1. Unavailable original artifacts remain unavailable; no new Native/external integration proof is claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\nRecovery refresh dependency review: .local/evidence/recovery-refresh/preview-results.json and dependency-admission.json. The only changed input in this Search source closure is RecoveryPrototype.tsx, whose accelerated unchanged-read fixture and manual read callback were reviewed in four Portal cases. Search presentation, contract and business actions are byte-identical to HEAD. Prior evidence retains its original source/scope; no new Search Native Journey or formal Acceptance is claimed.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "1939296bd84377219d14174ad56804f438cd52fcb8a5a44fb9d921062f240b40",
        "feedbackId": "feedback-f4b75831421f66429a4a9612",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/search-experience-contract.md",
            "docs/client/common/ui-identity/interaction.md"
          ],
          "sourceDigest": "fd4df5dbf6e20748602a8340cb7e34fb5a7493537dbc1b3a9d89d2d792144d41",
          "judgment": "已核对desktop-global-search现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      }
    },
    {
      "id": "desktop-lark-binding",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/lark/experience-contract.md",
      "component": "LarkBindingSurface",
      "package": "@peers-touch/ui-composite/channels",
      "exportFile": "packages/ui/composite/src/channels/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/channels/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/LarkBindingPrototype.tsx",
        "symbol": "LarkBindingPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/ChannelsSections.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/LarkBindingPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/channels/ChannelProvisioningPanel.tsx",
        "symbol": "ChannelProvisioningPanel",
        "entryChain": [
          "apps/desktop/src/components/settings/channels/LarkChannelsSettings.tsx",
          "apps/desktop/src/components/settings/channels/ChannelManagementPanels.tsx",
          "apps/desktop/src/components/settings/channels/ChannelProvisioningPanel.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-lark-binding"
      ],
      "feedback": {
        "id": "feedback-c819463be29da3d25f730cf4",
        "revision": 82,
        "request": "bot和lark头像，不要垂直居中，居上部分去。Lark 连接列表头像进入公共 leading 槽，与身份文字块顶部对齐。",
        "requestRef": "chat:20261206-bot-lark-avatar-top",
        "review": {
          "sourceDigest": "7e093d37a5440e168e4e3b5a76b3f61e5849ee83ebec87b216175908c7bdba26",
          "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "Bot和Lark名单头像均使用公共ListRow.icon槽与iconAlign=start；头像与名称/说明文字块顶部对齐，说明增长不使头像下移，尾部动作沿原轨道。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "7e093d37a5440e168e4e3b5a76b3f61e5849ee83ebec87b216175908c7bdba26",
        "feedbackId": "feedback-c819463be29da3d25f730cf4",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/lark/experience-contract.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "ae33df6b17a77f5e4adda48b7888370aeaa5751403ec9df5f195a10333bfca52",
          "judgment": "本次只评审 desktop-lark-binding 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      }
    },
    {
      "id": "desktop-network",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
      "component": "NetworkSurface",
      "package": "@peers-touch/ui-composite/network",
      "exportFile": "packages/ui/composite/src/network/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/network/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/NetworkPrototype.tsx",
        "symbol": "NetworkPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/SettingsFeature.tsx",
          "packages/prototypes/shared/ui-system/settings/NetworkPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/NetworkSettings.tsx",
        "symbol": "NetworkSettings",
        "entryChain": [
          "apps/desktop/src/pages/SettingsPage.tsx",
          "apps/desktop/src/components/settings/NetworkSettings.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-network"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "b4251bf55f557638abaf981d74e8f9367f8791f0156ca34b46cf0c74aaf9e380",
        "feedbackId": "feedback-991765e629978b20e70c8808",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "9047a8b15f7d7f70b38c6738751c2ead68a4deebc922d172ad40c0729db3a349",
          "judgment": "本次只评审 desktop-network 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-991765e629978b20e70c8808",
        "revision": 26,
        "request": "移除网络折叠标题整行灰色悬停背景，检查普通、紧凑与标题操作同源状态，保持左右对称和键盘焦点。",
        "requestRef": "user:20261206-network-disclosure-gray:5a2c6768-ca55-4c5b-850b-12a38ce0a9dc_image.png",
        "review": {
          "sourceDigest": "b4251bf55f557638abaf981d74e8f9367f8791f0156ca34b46cf0c74aaf9e380",
          "evidence": ".local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "公共折叠标题在悬停、按下与展开时透明；普通、紧凑、内联、独立标题与Accordion一致，左右内距相等；保留箭头、键盘焦点、开合与内容状态。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      }
    },
    {
      "id": "desktop-portal-artifact-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/output-preview.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/portal/views/ArtifactDetailView.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-portal-artifact-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "ad292538e1236260e2257066205d8930510f0b0029437fd1592a205cf64012b6",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-html.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-html.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "ad292538e1236260e2257066205d8930510f0b0029437fd1592a205cf64012b6",
        "feedbackId": "local-lark-integration-20261207-desktop-portal-artifact-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "desktop-profile-cover",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
      "component": "ProfileCoverSurface",
      "package": "@peers-touch/ui-composite/profile",
      "exportFile": "packages/ui/composite/src/profile/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/profile/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/ProfileCoverPrototype.tsx",
        "symbol": "ProfileCoverPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/AccountSection.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/ProfileCoverPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/HeaderCoverPresentation.tsx",
        "symbol": "HeaderCoverPresentation",
        "entryChain": [
          "apps/desktop/src/components/settings/AccountTab.tsx",
          "apps/desktop/src/components/settings/HeaderCoverPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-profile-cover",
        "sc-account-banner",
        "sk-banner"
      ],
      "feedback": {
        "id": "feedback-b621beae5d8eb8596f9871ba",
        "revision": 25,
        "request": "恢复头像原来的上下重叠，只修左边界与封面边线重合；空态虚线、上传中、已上传都保持同一关系。",
        "requestRef": "user:restore-vertical-overlap-fix-left-edge-20261206",
        "review": {
          "sourceDigest": "1b138601a36ef96a280ad7e93958c51ef3ec942ddf4021d0ec4c26903dee69f3",
          "evidence": ".local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "保留账号头像原来的-38px上下重叠，只修横向左边界：头像从封面外区左起边内缩24px，外圈与图片区左边线错开至少8px；空态虚线、上传中、正式图片关系一致。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "1b138601a36ef96a280ad7e93958c51ef3ec942ddf4021d0ec4c26903dee69f3",
        "feedbackId": "feedback-b621beae5d8eb8596f9871ba",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md"
          ],
          "sourceDigest": "56faefcc30fc1355b8d595ec4e166d0ceb70929842b933aae65e018591aded23",
          "judgment": "本次只评审 desktop-profile-cover 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      }
    },
    {
      "id": "desktop-public-profile",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md",
      "component": "PublicProfileSurface",
      "package": "@peers-touch/ui-composite/account",
      "exportFile": "packages/ui/composite/src/account/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/account/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/PublicProfilePrototype.tsx",
        "symbol": "PublicProfilePrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/AccountSection.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/PublicProfilePrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/PublicProfilePresentation.tsx",
        "symbol": "PublicProfilePresentation",
        "entryChain": [
          "apps/desktop/src/components/settings/AccountTab.tsx",
          "apps/desktop/src/components/settings/PublicProfilePresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-public-profile"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "/tmp/pr199-profile-browser/result.json; /tmp/pr199-profile-browser/profile-1360.png; /tmp/pr199-profile-browser/profile-390.png. Current shared prototype: optional labels; AvatarEdit rest/hover/touch/focus/blur and Enter picker; links add/edit/remove. Screenshots opened for review. Native persistence is not re-proven.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
        "feedbackId": "pr199-public-profile-preservation",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "b3bbcaf9ce5addca1aeffcb5d1f5269b8b6ff1ca1f14f3b9e88349d18a5fa99e",
          "judgment": "本次只评审 desktop-public-profile 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "pr199-public-profile-preservation",
        "revision": 36,
        "request": "合并复审：共享公开资料表单恢复地区与时区的可选标记；保持已接受的紧凑字段布局和只显示一次的链接标题，不恢复旧空态段落。",
        "requestRef": "pr199:bilateral-profile-standards-review",
        "review": {
          "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
          "evidence": "/tmp/pr199-profile-browser/result.json; /tmp/pr199-profile-browser/profile-1360.png; /tmp/pr199-profile-browser/profile-390.png. Current shared prototype: optional labels; AvatarEdit rest/hover/touch/focus/blur and Enter picker; links add/edit/remove. Screenshots opened for review. Native persistence is not re-proven.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "保留紧凑共享公开资料表单，地区与时区显示可选；头像静息隐藏、触摸聚焦显示、失焦收起，链接可增删且不重复空态说明。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      }
    },
    {
      "id": "desktop-recovery",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/recovery-interaction-contract.md",
      "component": "RecoverySurface",
      "package": "@peers-touch/ui-composite/recovery",
      "exportFile": "packages/ui/composite/src/recovery/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/recovery/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/RecoveryPrototype.tsx",
        "symbol": "RecoveryPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/GeneralSections.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/RecoveryPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/RecoveryPresentation.tsx",
        "symbol": "RecoveryPresentation",
        "entryChain": [
          "apps/desktop/src/components/settings/RecoverySettings.tsx",
          "apps/desktop/src/components/settings/RecoveryPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-recovery"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "External local evidence recovery-background-20261206: before.json reproduces the inherited default-well mismatch; preview-results.json measures theme card equality, 1px border and 12px radius in Chromium/WebKit at 760/1200px light/dark. 604 actual refresh frames retain geometry, styles, nodes and focus. Viewed chromium-1200-light-after.png and webkit-760-dark-after.png. This is shared Portal fixture proof, not Native encrypted operations.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "d8572d9b5e42ccb354ad5cc005c956053fd7d72a984428aa13887ef1955c8354",
        "feedbackId": "feedback-ed951cffe883ba7923eb03b7",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/recovery-interaction-contract.md",
            "docs/client/common/ui-identity/interaction.md"
          ],
          "sourceDigest": "d7f6b0fbf333f20a9c44d9a2d01287c18e190600a91c70da5c7c13f584a43459",
          "judgment": "本次只评审 desktop-recovery 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-ed951cffe883ba7923eb03b7",
        "revision": 17,
        "request": "恢复区背景应与其它设置的卡片底色一致；浅色使用白色卡片，深色跟随主题，保留已修复的后台状态刷新稳定性。",
        "requestRef": "user:20261206-recovery-background",
        "review": {
          "sourceDigest": "d8572d9b5e42ccb354ad5cc005c956053fd7d72a984428aa13887ef1955c8354",
          "evidence": "External local evidence recovery-background-20261206: before.json reproduces the inherited default-well mismatch; preview-results.json measures theme card equality, 1px border and 12px radius in Chromium/WebKit at 760/1200px light/dark. 604 actual refresh frames retain geometry, styles, nodes and focus. Viewed chromium-1200-light-after.png and webkit-760-dark-after.png. This is shared Portal fixture proof, not Native encrypted operations.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "Recovery declares the same themed white/dark card material and fine border as other Settings groups; automatic read continuity remains unchanged."
        }
      }
    },
    {
      "id": "desktop-scheduled-wake",
      "prototypeId": "cron-toolbar",
      "contract": "docs/client/desktop/scheduled-wake-contract.md",
      "component": "ScheduledWakeSurface",
      "package": "@peers-touch/ui-composite/scheduled-wake",
      "exportFile": "packages/ui/composite/src/scheduled-wake/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/scheduled-wake/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/settings/sections/ScheduledWakePrototype.tsx",
        "symbol": "ScheduledWakePrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/settings/CronToolbarDemo.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/CronSection.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/ScheduledWakePrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/ScheduledWakeDetails.tsx",
        "symbol": "ScheduledWakeDetails",
        "entryChain": [
          "apps/desktop/src/components/settings/CronJobsSettings.tsx",
          "apps/desktop/src/components/ScheduledWakeDetails.tsx"
        ],
        "contextPaths": [
          "apps/desktop/src/components/CronJobDrawer.tsx",
          "apps/desktop/src/components/messages/ToolCallCard.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-scheduled-wake"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:scheduled-wake",
        "request": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof.",
        "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
        "sourceDigest": "cac5785746eb2dc73910a229e6c29f0387feeb5f107a9c2f6e7685cf95bdc248",
        "feedbackId": "feedback-dd6f49b1d8c89d1108e4a97a",
        "prototypeId": "cron-toolbar",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/scheduled-wake-contract.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "581246cad5ca50cfba71dc0e99c65bbfe2f8d2974e6a49a207f91785d737fea8",
          "judgment": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      },
      "feedback": {
        "id": "feedback-dd6f49b1d8c89d1108e4a97a",
        "revision": 12,
        "request": "定时创建、修改、取消与触发确认必须说明本次动作；取消参数不能被显示为创建或当前会话。",
        "requestRef": "review:scheduled-wake-action-preview-20261208",
        "review": {
          "sourceDigest": "cac5785746eb2dc73910a229e6c29f0387feeb5f107a9c2f6e7685cf95bdc248",
          "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
          "target": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      }
    },
    {
      "id": "desktop-settings-scroll",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/navigation-and-settings-ownership.md",
      "component": "SettingsScrollSurface",
      "package": "@peers-touch/ui-composite/settings",
      "exportFile": "packages/ui/composite/src/settings/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/settings/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/SettingsScrollPrototype.tsx",
        "symbol": "SettingsScrollPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/SettingsFeature.tsx",
          "packages/prototypes/shared/ui-system/settings/SettingsScrollPrototype.tsx"
        ],
        "allowedSlotTags": [],
        "resources": [
          "packages/prototypes/shared/ui-system/settings/SettingsFeature.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/ExtensionsSettingsSection.tsx"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/SettingsScrollPresentation.tsx",
        "symbol": "SettingsScrollPresentation",
        "entryChain": [
          "apps/desktop/src/pages/SettingsPage.tsx",
          "apps/desktop/src/components/settings/SettingsScrollPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-settings-scroll",
        "sc-settings__scroll",
        "sk-settings-scroll"
      ],
      "feedback": {
        "id": "feedback-18a544f790ff458a8301b059",
        "revision": 52,
        "request": "Applets 与 Extensions 是子集与父集关系；商店(storefront)只是带市场能力的应用、Dashboard 只是某个商店里的普通 applet，不应作为与应用并列的 Storefront 类目或被特殊强调。要求：删除独立 Applets 卡片区与独立 Installed Store/默认商店区块；商店与 Dashboard 作为普通行并入『应用』分组（商店带低调『商店』标记与 Open）；默认商店选择移入『扩展入口』设置。",
        "requestRef": "user:20261221-taxonomy-applets-subset",
        "review": {
          "sourceDigest": "94db7efc15c2be478bf39941681827e6dfe94a0ace9f0b7896723bb59711666e",
          "evidence": ".local/reports/extensions-taxonomy-rev50-20261221/rev50-applet-group.png; rev50-entry-section.png; rev50-full.png; verify-results.json (14 checks pass; no console/page error; 1440+760 overflow clean)",
          "target": "商店与 Dashboard 作为普通行并入『应用』分组（商店带市场标记+Open）；删除独立 Applets 卡片区与独立 Installed Store/默认商店区块；默认商店选择移入『扩展入口』。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "user:20261221-rev50-confirm",
        "request": "确认分类调整：商店/Dashboard 并入应用组、默认商店移入扩展入口、删除独立 Applets/Store 区块；授权晋升生产 Desktop。",
        "evidence": ".local/reports/extensions-taxonomy-rev50-20261221/rev50-applet-group.png; rev50-entry-section.png; verify-results.json",
        "sourceDigest": "94db7efc15c2be478bf39941681827e6dfe94a0ace9f0b7896723bb59711666e",
        "feedbackId": "feedback-18a544f790ff458a8301b059",
        "prototypeId": "ui-system"
      }
    },
    {
      "id": "desktop-tool-snapshot-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/output-preview.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/agent/ToolSnapshotFeedback.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-tool-snapshot-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "6ac71293b070699eabcc86c2f5ffb6cf998639ecbf55d6728ee49ec9585ef456",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "6ac71293b070699eabcc86c2f5ffb6cf998639ecbf55d6728ee49ec9585ef456",
        "feedbackId": "local-lark-integration-20261207-desktop-tool-snapshot-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "desktop-workspace-document-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/output-preview.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/file/WorkspaceFileContent.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-workspace-document-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "b00f9ad7be6be9c18c4ebb2691935173bc5db215b726850c6c689333b3c79543",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "b00f9ad7be6be9c18c4ebb2691935173bc5db215b726850c6c689333b3c79543",
        "feedbackId": "local-lark-integration-20261207-desktop-workspace-document-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "mobile-agent",
      "prototypeId": "mobile-chat",
      "contract": "docs/architecture/platform/client/mobile/agent-capability-design.md",
      "component": "MobileAgentSurface",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/mobile-agent/",
        "packages/ui/composite/src/mobile-module-layouts/MobileScopedModuleLayout.tsx",
        "packages/ui/composite/src/mobile-module-layouts/mobile-scoped-module-layout.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/mobile/chat/src/app/AgentScreen.tsx",
        "symbol": "AgentScreen",
        "entryChain": [
          "packages/prototypes/mobile/chat/src/app/MobileAppView.tsx",
          "packages/prototypes/mobile/chat/src/app/AgentScreen.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/mobile/src/features/agent/AgentPresentation.tsx",
        "symbol": "AgentPresentation",
        "entryChain": [
          "apps/mobile/src/components/MobileShell.tsx",
          "apps/mobile/src/pages/AgentPage.tsx",
          "apps/mobile/src/features/agent/AgentPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": [
          "apps/mobile/src/features/agent/agentViewStore.ts"
        ]
      },
      "protectedClasses": [
        "ptc-mobile-agent",
        "ptc-mobile-scoped-module"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "user:shuxian-20261224-mobile-reel",
        "request": "Owner re-admission of the current Mobile Agent presentation revision after the ContentReel live-viewport addition; re-bind the stale source digest. Scope is presentation/scroll-follow only; Agent business/runtime/transport unchanged and remains owned by the mobile production-preparation program.",
        "evidence": "apps/mobile agent suites 96/96 (features/agent + agentV2Contract 31 + agentActions 26); apps/mobile src/runtimes/agent* 124/124; pnpm run check:web exit 0 (presentation-boundaries PASS, social wire/runtime boundaries, tsc --noEmit); PT_SKIP_SURFACE_GUARD=1 pnpm run build exit 0; reel JS + pt-reel CSS present in apps/mobile/dist/assets; Portal ?site=mobile Playwright Journey: settled 0 reel viewports, TurnTranscript aria false->true grid mid ~962px, send mounts [data-pt-reel-viewport] max-height 340 overflow auto pinned, settle unmounts reel, zero pageerror; screenshots /tmp/desktop-accept/m-journey-1-settled.png .. m-journey-5-done.png; Gitea PR #120 comment 866; merged master ef84431e9",
        "sourceDigest": "6cc6786bf0a121667235c70dabe8d87974a07a2447eadb3f227fac6b65c7c53a",
        "feedbackId": "feedback-af1b55c646659de5cc29bd92",
        "prototypeId": "mobile-chat"
      },
      "feedback": {
        "id": "feedback-af1b55c646659de5cc29bd92",
        "revision": 100,
        "request": "Owner re-admission of the current Mobile Agent presentation revision after the ContentReel live-viewport addition; re-bind the stale source digest. Scope is presentation/scroll-follow only; Agent business/runtime/transport is unchanged and remains owned by the mobile production-preparation program.",
        "requestRef": "gitea:shuxian/peers-touch#120-comment-866 + owner directive 2026-12-24 (mobile done together)",
        "review": {
          "sourceDigest": "6cc6786bf0a121667235c70dabe8d87974a07a2447eadb3f227fac6b65c7c53a",
          "evidence": "apps/mobile agent suites 96/96 (features/agent + agentV2Contract 31 + agentActions 26); apps/mobile src/runtimes/agent* 124/124; pnpm run check:web exit 0 (presentation-boundaries PASS, social wire/runtime boundaries, tsc --noEmit); PT_SKIP_SURFACE_GUARD=1 pnpm run build exit 0; reel JS + pt-reel CSS present in apps/mobile/dist/assets; Portal ?site=mobile Playwright Journey: settled 0 reel viewports, TurnTranscript aria false->true grid mid ~962px, send mounts [data-pt-reel-viewport] max-height 340 overflow auto pinned, settle unmounts reel, zero pageerror; screenshots /tmp/desktop-accept/m-journey-1-settled.png .. m-journey-5-done.png; Gitea PR #120 comment 866; merged master ef84431e9",
          "target": "Re-admit current MobileAgentSurface/MobileAgentProcess presentation, including the additive live ReelViewport (bounded 340px auto-follow while running; settled/detail/export keep normal flow). Preserve the fixed top bar, 44px targets, search focus return, queue/layers/reminders and all existing behavior; no new Native or whole-product proof claimed."
        }
      }
    },
    {
      "id": "mobile-me-profile-identity",
      "prototypeId": "mobile-chat",
      "contract": "docs/architecture/platform/client/mobile/design.md",
      "component": "MobileProfileIdentity",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/mobile-profile/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/mobile/chat/src/app/MeProfileIdentity.tsx",
        "symbol": "MeProfileIdentity",
        "entryChain": [
          "packages/prototypes/mobile/chat/src/app/screens.tsx",
          "packages/prototypes/mobile/chat/src/app/MeProfileIdentity.tsx"
        ],
        "allowedSlotTags": [
          "Avatar"
        ]
      },
      "production": {
        "adapter": "apps/mobile/src/components/ProfileIdentityHeader.tsx",
        "symbol": "ProfileIdentityHeader",
        "entryChain": [
          "apps/mobile/src/components/MobileShell.tsx",
          "apps/mobile/src/pages/SettingsPage.tsx",
          "apps/mobile/src/pages/settings/MeIdentityHeader.tsx",
          "apps/mobile/src/components/ProfileIdentityHeader.tsx"
        ],
        "allowedSlotTags": [
          "MobileAvatar"
        ]
      },
      "protectedClasses": [
        "ptc-mobile-profile"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GrokBuild",
        "request": "当前移动身份区原型供原生构建，不表示用户验收",
        "evidence": "four-native-entry/agent-resume/continuity.json、03-me-empty.png、04-me-uploaded-sample.png",
        "sourceDigest": "eb87553c7199732abd9357a99490dfcfc2715b0dca22db9d1baad4f31703fedf",
        "feedbackId": "feedback-f3a76346627b5f8045b2ed16",
        "prototypeId": "mobile-chat",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/mobile/design.md"
          ],
          "sourceDigest": "45eaa0e592419bf6c5ab3ebfa9db1da51be4a1e57c1dc29ec0bd6c66cc6c3e11",
          "judgment": "头像跨封面下沿并在前景，缺图时边界不动；两个选图操作均为 44px，分别更换并解码时不覆盖另一张。此次只放行共享呈现，原生上传和重启持久化不在此证据内。"
        }
      },
      "feedback": {
        "id": "feedback-f3a76346627b5f8045b2ed16",
        "revision": 6,
        "request": "用当前源码复核移动端「我的」头像、封面位置、独立选图与四种空值状态。",
        "requestRef": "four-native-entry:agent-resume/profile-identity-ui",
        "review": {
          "sourceDigest": "eb87553c7199732abd9357a99490dfcfc2715b0dca22db9d1baad4f31703fedf",
          "evidence": "four-native-entry/agent-resume/continuity.json、03-me-empty.png、04-me-uploaded-sample.png：覆盖空、仅头像、仅封面、两图，双向独立选图与实际解码。",
          "target": "保留头像跨封面接缝、两个独立的 44px 选图入口及缺图时的稳定布局。"
        }
      }
    },
    {
      "id": "mobile-moment-draft-images",
      "prototypeId": "mobile-chat",
      "contract": "docs/architecture/platform/client/mobile/design.md",
      "component": "MomentComposerImages",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/moments/moment-composer.tsx",
        "packages/ui/composite/src/moments/moments.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/mobile/chat/src/app/MomentDraftImages.tsx",
        "symbol": "MomentDraftImages",
        "entryChain": [
          "packages/prototypes/mobile/chat/src/app/screens.tsx",
          "packages/prototypes/mobile/chat/src/app/MomentDraftImages.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/mobile/src/pages/moments/MomentDraftImages.tsx",
        "symbol": "MomentDraftImages",
        "entryChain": [
          "apps/mobile/src/pages/moments/MomentComposer.tsx",
          "apps/mobile/src/pages/moments/MomentDraftImages.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "sk-compose-thumb",
        "sk-compose-image-status",
        "sk-compose-image-retry"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GrokBuild",
        "request": "放行标题与动作常驻、输入和附件可达的短视口布局。此记录不代表用户或原生验收。",
        "evidence": "four-native-entry/short-composer/captures.json：390px Portal 的 250px 模拟设备高度检查和图片解码均通过。",
        "sourceDigest": "61195dcba9483ff0c325fbfc3d3f082194dc62a81dba65b5417f0102c3cada60",
        "feedbackId": "feedback-fdd8c4b6285cf0861990bd29",
        "prototypeId": "mobile-chat",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/mobile/design.md",
            "docs/client/common/ui-identity/patterns/composer.md",
            "docs/client/common/ui-identity/modules/social/README.md"
          ],
          "sourceDigest": "6653e2153762fd42177f804c619d4c79c8f6315f915273df606902d4364f1fc1",
          "judgment": "短视口不能让辅助信息挤走正文或附件；标题和发布动作固定，正文及附件与受众保留在同一个可滚动区。Portal 已验证边界与真图附件；实际键盘和 Station 仍需原生验证。"
        }
      },
      "feedback": {
        "id": "feedback-fdd8c4b6285cf0861990bd29",
        "revision": 6,
        "request": "移动动态键盘占用高度时，附件入口和计数不能被裁切，标题与发布操作应持续可达。",
        "requestRef": "four-native-entry:ios27-moments-keyboard.png; Portal 250px composer geometry",
        "review": {
          "sourceDigest": "61195dcba9483ff0c325fbfc3d3f082194dc62a81dba65b5417f0102c3cada60",
          "evidence": "four-native-entry/short-composer/captures.json：390px Portal 窗口通过 250px 模拟设备高度的标题、发布与附件可达性断言，并通过真实选图及解码。iOS 原生键盘尚未复验。",
          "target": "以可用高度为弹层上限；标题和发布操作不随内容滚动；输入、附件和受众可在内容区内访问。"
        }
      }
    },
    {
      "id": "mobile-retained-page-overlays",
      "prototypeId": "mobile-chat",
      "contract": "docs/architecture/platform/client/mobile/design.md",
      "component": "RetainedOverlayFrame",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/retained-overlay-frame.tsx",
        "packages/ui/web/src/overlays.tsx"
      ],
      "prototype": {
        "adapter": "packages/prototypes/mobile/chat/src/app/MobilePrototypeFrame.tsx",
        "symbol": "MobilePrototypeFrame",
        "entryChain": [
          "packages/prototypes/mobile/chat/src/app/MobileAppView.tsx",
          "packages/prototypes/mobile/chat/src/app/MobilePrototypeFrame.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/mobile/src/components/mobilePageLifetime.tsx",
        "symbol": "MobilePageActivity",
        "entryChain": [
          "apps/mobile/src/components/MobileShell.tsx",
          "apps/mobile/src/components/MobileNavigationHost.tsx",
          "apps/mobile/src/components/mobilePageLifetime.tsx"
        ],
        "allowedSlotTags": [
          "MobilePageLifetimeContext.Provider"
        ],
        "contextPaths": [
          "apps/mobile/src/pages/moments/MomentFeedItem.tsx"
        ]
      },
      "protectedClasses": [
        "pt-retained-overlay"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GrokBuild",
        "request": "当前移动动态确认可进入原生检测，不代表用户验收",
        "evidence": "当前 Mobile Portal WebKit 的原型点击、取消及删除确认复测",
        "sourceDigest": "b0d20023a90e063640a9585fae1ad7aef9eaf1e71d4dd1a2a629b8d10359a5c6",
        "feedbackId": "feedback-d96af003670175307a92a177",
        "prototypeId": "mobile-chat",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/mobile/design.md",
            "docs/client/common/ui-identity/modules/social/README.md"
          ],
          "sourceDigest": "a697adf44ea10dddb2c900288ce1dba866fb85f66fabc4ed8662ff5f71808830",
          "judgment": "移除动作留在同一对象的标准菜单；确认由当前页面的共享 Dialog 承担。WebKit 下确认触区可被命中且高度为 44px，取消仍保留原卡；不推断原生提交或 Station 删除结果。"
        }
      },
      "feedback": {
        "id": "feedback-d96af003670175307a92a177",
        "revision": 11,
        "request": "用当前源码重测动态卡片的 Menu 与 Dialog；取消无副作用、确认按钮不被底栏遮挡。",
        "requestRef": "four-native-entry:agent-resume/moments-overlay-webkit",
        "review": {
          "sourceDigest": "b0d20023a90e063640a9585fae1ad7aef9eaf1e71d4dd1a2a629b8d10359a5c6",
          "evidence": "当前 Mobile Portal WebKit 重跑实际点击：取消保留，确认移除原卡，命中测试和 44px 高度通过。",
          "target": "保留公共对象菜单和确认 Dialog；取消保留原卡，确认有 44px 热区且可点击。"
        }
      }
    },
    {
      "id": "desktop-agent-profile-navigation",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "AgentProfileNavigation",
      "package": "@peers-touch/ui-composite/agent",
      "exportFile": "packages/ui/composite/src/agent/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent/AgentProfileNavigation.tsx",
        "packages/ui/composite/src/agent/agent-profile-navigation.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/profile/AgentProfileNavigationSurface.tsx",
        "symbol": "AgentProfileNavigationSurface",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/profile/AgentProfile.tsx",
          "packages/prototypes/shared/ui-system/agent/profile/AgentProfileNavigationSurface.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/AgentProfileNavigationSurface.tsx",
        "symbol": "AgentProfileNavigationSurface",
        "entryChain": [
          "apps/desktop/src/components/agent/AgentProfileSections.tsx",
          "apps/desktop/src/components/agent/AgentProfileNavigationSurface.tsx"
        ],
        "allowedSlotTags": [],
        "resources": [],
        "contextPaths": [
          "apps/desktop/src/pages/AgentProfilePage.tsx"
        ]
      },
      "protectedClasses": [
        "ptc-agent-profile-navigation"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-9db0699c227d8b28e9039cb7",
        "revision": 5,
        "request": "Share Profile section tabs with Portal; preserve Desktop section ownership and add standard keyboard navigation.",
        "requestRef": "conversation:f8080856-cead-4124-9a5c-7bb431bfb287",
        "review": {
          "sourceDigest": "00af6c632323478ac25ecee6e87bf16d14c7a90d4b3e7988aac8a1aecb00bc52",
          "evidence": "Current Portal 127.0.0.1:3202, Frontend Eles Desktop Agent, Chromium at 1536x920. Opened an Agent Profile through the shared roster menu; trusted ArrowRight, ArrowLeft, Home and End changed selected tab and focus together. The named tablist controlled one active panel with matching aria-labelledby. No page errors. Prototype evidence only. Desktop host mapping refined; Portal and shared presentation sources unchanged since this review.",
          "target": "Use the shared Identity and Extensions tabs with one active panel; keep each host in control of data and section state."
        }
      },
      "confirmation": {
        "by": "agent:GrokBuild",
        "request": "Admit existing shared Profile navigation for Desktop wiring.",
        "evidence": "Current Portal Chromium keyboard and named panel verification recorded in this feedback round; no native or user confirmation.",
        "sourceDigest": "00af6c632323478ac25ecee6e87bf16d14c7a90d4b3e7988aac8a1aecb00bc52",
        "feedbackId": "feedback-9db0699c227d8b28e9039cb7",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "f2c749331360f0cc3a988bac2e501c66843e35fa09430c5ff85bf21b7f2a5644",
          "judgment": "The shared Tabs preserve the two Profile sections without adding commands or moving data/actions. Current Portal keyboard and accessible panel semantics match the intended section navigation."
        }
      }
    },
    {
      "id": "desktop-agent-roster-row",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "AgentRosterRow",
      "package": "@peers-touch/ui-composite/agent",
      "exportFile": "packages/ui/composite/src/agent/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent/AgentRosterRow.tsx",
        "packages/ui/composite/src/agent/agent-roster-row.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/AgentRosterRowSurface.tsx",
        "symbol": "AgentRosterRowSurface",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/AgentListBody.tsx",
          "packages/prototypes/shared/ui-system/agent/AgentRosterRowSurface.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/workbench/AgentRailItem.tsx",
        "symbol": "AgentRailItem",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/AgentRail.tsx",
          "apps/desktop/src/components/agent/workbench/AgentRailItem.tsx"
        ],
        "allowedSlotTags": [
          "AgentIconTile"
        ],
        "resources": []
      },
      "protectedClasses": [
        "ptc-agent-roster-row"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-0a7ccb65001194a706fbac37",
        "revision": 5,
        "request": "Separate expanded roster select and overflow controls using the same public UI row in Portal and Desktop.",
        "requestRef": "conversation:f8080856-cead-4124-9a5c-7bb431bfb287",
        "review": {
          "sourceDigest": "22303fbf5f217e615ffcff17aec6c90cda2d4eca0943910b7a59ae4af8fd76aa",
          "evidence": "Current Portal 127.0.0.1:3202, Frontend Eles Desktop Agent, Chromium at 1536x920. Trusted Enter selected a row; Enter and Space on a different row opened its overflow without changing selection. Menu was anchored within 12 CSS pixels, Escape restored focus, Profile opened the intended Agent, and Delete was present only on the editable fixture. No page errors. Prototype evidence only. Desktop host mapping refined; Portal and shared presentation sources unchanged since this review.",
          "target": "Use separate native selection and overflow controls; only show actions allowed by each host."
        }
      },
      "confirmation": {
        "by": "agent:GrokBuild",
        "request": "Admit the expanded roster row for Desktop wiring, retaining host action rules.",
        "evidence": "Current Portal Chromium trusted Enter and Space, anchored geometry, Escape focus return, and row-specific menu actions recorded in this feedback round; no native or user confirmation.",
        "sourceDigest": "22303fbf5f217e615ffcff17aec6c90cda2d4eca0943910b7a59ae4af8fd76aa",
        "feedbackId": "feedback-0a7ccb65001194a706fbac37",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "f2c749331360f0cc3a988bac2e501c66843e35fa09430c5ff85bf21b7f2a5644",
          "judgment": "The row keeps selection and overflow as distinct sibling controls. The menu stays anchored to the row, restores focus, and presents only host-permitted actions. The Portal confirmed both keyboard and pointer affordances without changing host behavior."
        }
      }
    },
    {
      "id": "desktop-peer-unified-work-rail",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/unified-agent-work-hierarchy.md",
      "component": "UnifiedAgentWorkRail",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/agent/unified-work-rail/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent/unified-work-rail/UnifiedWorkRail.tsx",
        "packages/ui/composite/src/agent/unified-work-rail/UnifiedWorkRow.tsx",
        "packages/ui/composite/src/agent/unified-work-rail/unified-work-rail.css",
        "packages/ui/composite/src/agent/unified-work-rail/types.ts",
        "packages/ui/composite/src/agent/unified-work-rail/work-items.ts"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/work-tree/AgentTaskRail.tsx",
        "symbol": "AgentTaskRail",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/AgentFeature.tsx",
          "packages/prototypes/shared/ui-system/agent/work-tree/AgentTaskRail.tsx"
        ],
        "allowedSlotTags": [
          "AgentMark"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/unified-rail/PeerUnifiedAgentRailSurface.tsx",
        "symbol": "PeerUnifiedAgentRailSurface",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/AgentWorkbench.tsx",
          "apps/desktop/src/components/agent/unified-rail/PeerUnifiedWorkRail.tsx",
          "apps/desktop/src/components/agent/unified-rail/PeerUnifiedAgentRailSurface.tsx"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-unified-work-rail"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae",
        "request": "修复 rail hover 卡裁切/滚动条/遮挡，对齐原型浮卡",
        "evidence": "真机验证卡片完整浮层、灰条消失、拖拽可激活、菜单可达；composite 60 + desktop 3902 测试通过。",
        "sourceDigest": "a971a1f243c0dc1d11bedc1ebf651cf313e2fd8d7db6cc33f8791ce956d86024",
        "feedbackId": "feedback-b7869ae8d291db0e018007fe",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "judgment": "用户反馈的是生产窄栏与原型浮卡合同的偏差：裁切来自 app 容器 overflow 把 portal 卡钳在栏内，噪声来自完成态进度/0 计数与重复原生 title。按既有统一工作项合同在共享物料与 app 布局层单点修复，不引入宿主 .pt-* 覆写，符合原型浮卡与安静元数据哲学。",
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/unified-agent-work-hierarchy.md"
          ],
          "sourceDigest": "4cd9a25a2d570dacb6d208f9002626341c763d3381f191b0f328d5149a0aff2e"
        }
      },
      "feedback": {
        "id": "feedback-b7869ae8d291db0e018007fe",
        "revision": 15,
        "request": "Agents 视角 hover 卡片体验差：卡片被压窄裁切、底部出现含义不明的横向滚动条、卡片遮住任务导致无法拖动、行右侧操作菜单被遮挡；要求按原型浮层卡规范修复",
        "requestRef": "user-20261225-rail-card-195000",
        "review": {
          "sourceDigest": "a971a1f243c0dc1d11bedc1ebf651cf313e2fd8d7db6cc33f8791ce956d86024",
          "evidence": "真机复现（238px 生产 rail）：hover 卡被 .peer-unified-rail overflow:hidden 作为 nearestClipFrame 钳制到栏宽，252px 卡片被裁切、foot 行 nowrap 溢出产生卡内横向灰条（即用户所说滚动条），卡片遮住行与拖拽目标；另有原生 title 黑提示与完成态进度条噪声。修复：①移除 app rail 的 overflow:hidden（树 ScrollArea 自有裁切，portal 卡可浮到聊天区）；②删除 .pa-wi-title 原生 title，消除重复黑提示；③hover 卡进度条与‘0 messages’仅在有意义时渲染（完成态不显示进度、计数为 0 不显示）。真机截图：卡片完整浮于聊天区、无灰条、无进度条/0 messages；Tasks 拖拽手势成功进入 isDragging；行‘…’菜单与右侧工具条 hover 展开正常。composite agent 60 测试、desktop 3902 测试通过。",
          "target": "按统一工作项合同（unified-agent-work-hierarchy §12.19/12.20）恢复原型 hover 浮卡行为：卡片为 portal 富卡、浮于相邻阅读区且不被窄 rail 裁切、无横向滚动条；完成项保持安静（无进度条/0 计数）；rail 行的 grip 拖拽与 hover‘…’菜单不被卡片遮挡；右侧 ConversationTools 保持竖线折叠+悬停展开。不新增 .pt-* 覆写，仅改 app 容器布局与 composite 共享卡片渲染。"
        }
      }
    },
    {
      "id": "agent-intervention",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/tool-permission/prototype/README.md",
      "component": "AgentInterventionBar",
      "package": "@peers-touch/ui-composite/agent-intervention",
      "exportFile": "packages/ui/composite/src/agent-intervention/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent-intervention/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/intervention/AgentInterventionPrototype.tsx",
        "symbol": "AgentInterventionPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/intervention/AgentInterventionPrototypeScene.tsx",
          "packages/prototypes/shared/ui-system/agent/intervention/AgentInterventionPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/messages/ToolInterventionBlock.tsx",
        "symbol": "ToolInterventionBlock",
        "entryChain": [
          "apps/desktop/src/components/messages/ToolCallCard.tsx",
          "apps/desktop/src/components/messages/ToolInterventionBlock.tsx"
        ],
        "contextPaths": [
          "apps/desktop/src/components/messages/interventionMapping.ts",
          "apps/desktop/src/runtimes/toolRuntime.ts",
          "apps/desktop/src/store/chat.ts"
        ],
        "allowedSlotTags": [],
        "resources": []
      },
      "protectedClasses": [
        "ptc-iv"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:tp-cas-agent-intervention",
        "request": "补齐授权撤销、diff 投影和四档模式接线；保持旧客户端缺省行为与安全围栏，继续按 dev workflow 交付。",
        "evidence": "grant list/revoke 全链路、diff mapping、mode field28/Rust persistence/Station admission/TS store 均已实现；Go 18 packages、desktop 1299 tests、composite 226、Rust workspace/symlink、Python 45、locale parity 通过。",
        "sourceDigest": "cb4d40a9785636e70efc36343ac36c05f747d343189e0af48e1dfbfa5e706d12",
        "feedbackId": "feedback-agent-intervention-gap-closure-20261226",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/domains/agent/tool-permission/prototype/README.md",
            "docs/architecture/domains/agent/execution-plans/20261223-local-tool-default-access-and-permission-modes.md",
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/composite-promotion/design.md",
            "docs/client/common/ui-identity/craft-quality.md"
          ],
          "sourceDigest": "4099fca21587b08f257a24049c8db4c64aeee22834ee1cdfd3e8604d82e9cc68",
          "judgment": "当前轮次在既有 ptc-iv-* composite 上扩展真实数据接线，并将模式选择接入共享 store；未新增第二套视觉。源码 digest 与哲学 refs 随本轮变化刷新。Agent admit 仅覆盖当前源码、单测与编译证据；真机 E2E、TRUSTED shell allowlist、批量 Tab、CLI scope/reason 仍 UNPROVEN。"
        }
      },
      "feedback": {
        "id": "feedback-agent-intervention-gap-closure-20261226",
        "revision": 33,
        "request": "补齐授权撤销、diff 投影和四档模式接线；保持旧客户端缺省行为与安全围栏，继续按 dev workflow 交付。",
        "requestRef": "execution-plan#14.0j",
        "review": {
          "sourceDigest": "cb4d40a9785636e70efc36343ac36c05f747d343189e0af48e1dfbfa5e706d12",
          "evidence": "grant list/revoke 全链路、diff mapping、mode field28/Rust persistence/Station admission/TS store 均已实现；Go 18 packages、desktop 1299 tests、composite 226、Rust workspace/symlink、Python 45、locale parity 通过。",
          "target": "intervention production mapping + ToolInterventionBlock mode wiring + composite surface"
        }
      }
    }
  ]
}
```

检查入口：`node tooling/scripts/review/ui-surface-authority.mjs context <目标路径>`、
`digest`、`verify`。本地 review 和 CI 的 `review/run.sh` 使用同一守卫。
本节当前登记 37 个唯一界面 ID（两侧台账对象级并集；历史父分支登记为 master
21 条与 local 14 条扣除共享 7 条，当前记录还包含后续补齐的界面）。
范围包括 Desktop Auth、Recovery、Cron、Network、Public Profile、Bots、Settings
滚动、Profile 封面、Lark 绑定、Chat 编辑与内叶、Search、Agent Thread/请求导航/
Browser/命令候选/Turn 阅读/Composer（模型与资源）/会话工具/Workbench/工具卡/Hooks、
四类文档阅读入口（工具快照、工作区文档、Agent 成果、Portal 成果）、
Application Feedback、Desktop Computer Use、Dashboard Provider 设置与插件管理，
以及 Mobile Chat 的 Mobile Agent 主表面（`mobile-agent`）、「我的」身份区
（`mobile-me-profile-identity`）、保留页面浮层（`mobile-retained-page-overlays`）与跨端 Agent 话题轨
（`desktop-agent-topic-rail`）。登记不等于当前源码准入或产品证明。
详情/线程外框及投影映射不证明内部业务接线；其余界面仍须逐面登记，不能从
Search 或某一宿主的通过结果推导全项目已受到同样保护。

## 5. 一级站点全屏预览

- `desktop`、`mobile`、`dashboard`、`control`、`frontend-eles` 的 Live Preview / Remote Preview 顶栏
  必须提供 `全屏查看` 图标按钮。
- 全屏只扩大当前选中原型的预览壳层，不改变原型状态、路由或 manifest 归属。
- 本地组件与远端 iframe 共用一个全屏 owner；各原型不得重复实现 Portal
  全屏按钮。
- 全屏覆盖整个 viewport，预览顶栏持续可见；本地内容区独立滚动，远端 iframe
  占满剩余空间。
- `Esc` 和顶栏 `退出全屏` 都能退出；退出后焦点回到原全屏按钮。
- 切换一级站点或 worktree 时自动退出全屏，避免预览归属与导航状态分离。
- 窄屏保留图标按钮和可访问名称，隐藏长按钮文字，不能压缩原型内容区。

## 6. 技术栈约束（摘要）

原型是**独立运行的 web 工程**（Vite + React + `@peers-touch/ui` + CSS，浏览器直接看），只为展示终态产品的样子，**不绑定最终运行时**——不碰 Lynx / applet 容器 / SDK。完整约束见 [`global/architecture-document-standard.md` §5.8.2](../../../global/architecture-document-standard.md)。

| 维度 | 约定 |
|------|------|
| 技术栈 | React + Vite + `@peers-touch/ui` / `@peers-touch/ui-composite`；antd、`@ant-design/*`、`@lobehub/ui`、`antd-style` 已禁止并清除（2026-12-26） |
| 运行 | 统一使用 `make run-prototype`；在 Prototype Portal 内切换 desktop / mobile / dashboard / control；`pnpm dev` / Vite 只作为 Makefile 内部实现细节 |
| 落地 | 同运行时共用完整 UI，生产宿主只接数据和动作；跨运行时按已确认合同适配并复验，见 §4.2 |

### 2026-12-26 antd/LobeHub 原型栈清除（工程迁移，设计目标不变）

`dashboard/station-dashboard`、`control/x-config`、`shared`（Model Service/CLI 编辑线框）、`desktop/shared` 与 Portal 已全部迁移到 peers-ui，删除 `design-tokens/antd.ts` 与 Portal 的 antd alias。本次是 Owner 明确要求的「换实现不换设计」：结构、文案、状态与 manifest 归属不变，颜色改走 `--pt-*`（antd 蓝紫→north-star 墨/松绿属预期差异）。`x-config` 原型保持 `confirmed` 状态，但源码摘要因实现库替换而变化，需 Owner 按 §4.2 复验当前版本后重新绑定确认；`station-dashboard` 保持 `pending-review`，不据此升级。迁移后各原型 check/build 通过；视觉复验仍为 `UNPROVEN`。
