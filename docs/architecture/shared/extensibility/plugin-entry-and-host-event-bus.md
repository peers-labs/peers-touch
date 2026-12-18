# 插件入口、通知归属与宿主事件总线能力设计（提案）

- Status: **accepted North Star（owner 2026-12-15 批准 D19–D22 与三项落点选择）；详细契约待执行计划/安全评审**
- Date: 2026-12-15
- 独立架构评审（限定 peers-applet 树）：证据条目与文件:行号核对通过；“事件 API / store.* dispatch / 通知迁移尚未实现”属本提案的执行范围，不是设计缺陷。精确 PDP 接入函数在执行计划阶段定位，本文不声称已接线。
- Owner: Desktop Shell + Extensibility
- 适用范围：Desktop（主），契约同时约束 Mobile；Station 侧仅在事件能力跨越运行时时对齐
- 上游约束：[design.md](./design.md)、[decisions.md](./decisions.md) D14–D18、[integration.md](./integration.md)、`docs/client/desktop/runtime-projections.md`
- 关联在途工作：`feat/plugin-git-tap-m1`（仅 `plugin_sources` 存储基座，落后主线 154提交）、[applet-git-source.md](../../platform/applet-runtime/applet-git-source.md)

> 本文是 DESIGN 阶段产物，只定义目标架构、所有权、契约、边界与证据门槛，不含任务拆分与排期。状态为 `proposal` 的决策须经架构评审与 owner 批准后才成为 `accepted_decision`。

## 1. 背景与已核实证据（Evidence Ledger）

| 声明 | 分类 | 证据 |
|---|---|---|
| 左下角“消息”入口是 `NotificationBell`，挂在 rail 底部组（与设置同组） | verified_fact | `apps/desktop/src/components/AppSideNav.tsx:212`；`NotificationBell.tsx:49` |
| 铃铛聚合好友请求(200/201)、Moments/@(210)、Agent 会话、chat/task/system 四类，并承担未读角标/已读/删除/深链 | verified_fact | `NotificationBell.tsx:15-119`；`store/notification.ts` |
| 好友请求的接受/拒绝与列表已存在于 Chat/通讯录与 Profile | verified_fact | `chat/ChatContactsPanel.tsx:78-166`、`ChatContactsDetailPanel.tsx:38-114`、`profile/ProfilePrimaryAction.tsx:55-107`、`store/friendshipProjection.ts` |
| Moments @ 深链当前由铃铛发布 `NAVIGATION_REQUESTED` 并绑定 detail 投影 | verified_fact | `NotificationBell.tsx:83-106` |
| 宿主事件总线是类型化、事件名白名单的 renderer 内部总线（底层 window CustomEvent） | verified_fact | `kernel/events/bus.ts`、`kernel/events/catalog.ts:1-43`（约 40 个 `realtime.* / moment.* / relationship.changed / auth.*`） |
| 插件当前**没有**事件订阅能力；`extensibility/api.ts` 与 Rust 能力面只有安装/启停/登记/网络代理等 | verified_fact | `extensibility/api.ts:104-174`；全仓无 `event.subscribe` host 实现 |
| 插件市场是插件类型 `storefront`：特权自渲染商店 UI，经 `store.*` 能力驱动宿主源/安装网关 | verified_fact | `model/domain/extensibility/schema/plugin.schema.json:16-19,132-143`；`peers-plugins/storefront/plugin.json`；`tooling/skills/authoring/pt-plugin-author/references/type-storefront.md` |
| 官方 `peers.storefront` 包与 UI 已存在并产出双 bundle；内核可安装 storefront 类型 | verified_fact | `peers-plugins/storefront/src/StorefrontPage.tsx`；Rust 安装测试 `install/mod.rs:623-645,966-994` |
| 当前 schema/网关把 storefront 硬限制为 `peers.storefront`（id pattern + “仅该 id 可调写”） | verified_fact | `plugin.schema.json:137`；`type-storefront.md:39-41`；M1 计划 `unified-plugin-git-tap-m1.md:86` |
| `store.*` 的 applet→Rust 网关分发尚未实现；M1 分支只有 source 记录存储基座 | verified_fact | `git grep store.listSources` 在 `feat/plugin-git-tap-m1` 的新代码无命中；分支 HEAD `d3896225e` 仅 2 个独有提交 |
| D17 后端 HTTP 代理已有“段模板 allowlist + 默认拒绝 + 敏感头剥离”的 PEP 范式 | verified_fact | `extensibility/runtime/proxy.rs:50-111,129-156` |
| 通用 applet invoke 经 SDK→HostElement→Tauri→Rust 命令，能力按名路由，授权依据 manifest 声明 + trust tier + grant | inference | 桥与命令层代码；精确 PDP 接入点在执行阶段按本节契约落地，本文不锁定具体函数 |
| 设置已有 `extensions` 页签（order 65）与 `applets`、`general`、`security` 等模块 | verified_fact | `pages/SettingsPage.tsx:126-188` |

## 2. Owner 已锁定决策（产品/IA 层，accepted by owner 2026-12-15）

- **D19 铃铛彻底删除**：移除左下角 `NotificationBell` 入口与聚合 Popover；通知数据面（摄入/去重/已读/持久化/SSE）保留，系统类通知迁入设置中的合适模块。
- **D20 好友请求主家 = Chat/通讯录**：请求列表、接受/拒绝、提醒归 Chat；Profile 上的关系操作保持。
- **D21 插件入口接替铃铛槽位；Hub 默认源 = 官方 `peers-plugins` 仓；第一期只做手动安装，不做“安装即植入/零交互开通”**。设置中保留“是否显示插件入口”开关与宿主相关授权配置；插件自身业务配置归插件。
- **D22 插件事件能力以“全开放总线为底座 + 统一 wrapper 控制”**：不另建烟囱式事件白名单引擎；事件访问与现有插件安全控制一脉相承（同一 manifest 声明 / trust / grant / consent / audit 控制面）。

## 3. 范围与非目标

**在范围**

1. 删除 Desktop 铃铛入口，重分配四类通知的“表现层归属”，保留通知数据面与实时摄入。
2. 左下角 rail 槽位改为插件/商店入口，启动“当前激活的 storefront 插件”；设置新增入口显隐开关与宿主治理区。
3. 把 storefront 从“按 id 硬编码官方”演进为“任意可信发布者 + 特权能力授权”，保持 v1 可选增量、不引入 v2。
4. 新增插件事件订阅能力：开放总线为底座，经统一 wrapper/PEP 按会话授权投递。
5. Hub 默认 source 预置官方 `peers-plugins` Git 源；安装仍为显式 owner 动作。

**非目标（本期不做）**

- 不做宿主自建“官方市场页”；市场 UI 永远是 storefront 插件。
- 不做一键安装/自动植入/静默开通；不做市场评分、付费、自动更新协议。
- 不重写通知摄入/MLS/SSE 数据链路，不做 Mobile 铃铛删除（Mobile 有独立 `MobileNotificationCenter`，后续按同原则对齐）。
- 不开放 `auth.*` 等身份类事件给插件的“默认全量”；事件的授权与投影按第 6 节策略处理（全开放底座不等于无授权直连）。
- 不实现 D17 完整 code-exchange 授信运行时；事件能力对独立后端运行时的映射只定契约方向。

## 4. 目标信息架构与所有权（SoT）

```
左下角 rail 底部组
  └─ [插件/商店入口]  (受 settings.plugins.entryVisible 控制)
        └─ 解析 active storefront（type=storefront, enabled）
             ├─ 有：导航到 applet:<storefrontId>（复用批44 启动桥）
             └─ 无：宿主空态 + “安装官方 Peers Plugin Store”显式动作（默认源 peers-plugins）

设置
  ├─ Extensions（宿主治理）
  │    ├─ 显示插件入口（开关，仅控制 rail 显隐，不等于运行时 kill switch）
  │    ├─ 默认商店选择（多 storefront 时）
  │    ├─ 信任根/信任策略、已授权能力与 grants、吊销、Station 登记
  │    └─ 手动安装（本地/Git，默认源预填 peers-plugins）
  └─ Notifications（系统/任务通知 + 全局通知偏好；铃铛删除后的系统通知归宿）

业务模块自有收件箱
  ├─ Chat/通讯录：好友请求(200/201)、聊天相关
  ├─ Moments：点赞/评论/@(210) 等社交通知与深链
  └─ Agent：Agent 会话/任务通知
```

**SoT / 所有权表**

| 状态 | SoT | 变异权威 | 说明 |
|---|---|---|---|
| 通知原始记录/已读/删除 | 现有 notification store + Station 通知 API | 通知摄入层/owner | 铃铛删除不迁移数据模型 |
| 好友请求 | `socialChat`/`friendshipProjection` + Chat 通讯录 | Chat 模块 | 已是主家，补提醒/入口 |
| Moments 通知 | notification store + momentsNavigation 投影 | Moments 模块 | 深链逻辑从 Bell 迁入 Moments |
| Agent 通知 | Agent 会话/任务投影 | Agent 模块 | 复用 `openExistingAgentConversation` |
| 系统/任务通知与通知偏好 | 设置 → Notifications | 设置模块 | 新增归宿，不进插件 |
| 插件安装/记录/信任 | Host `records.json` + 信任锚 | UEA 内核 | 不变 |
| 插件能力授权/吊销 | Host grant + Station catalog policy/D15 | owner + 网关 | 事件/`store.*` 复用 |
| 默认 storefront / 入口显隐 | Host 设备本地偏好（新增最小状态） | owner | 仅设备本地，不上云 |
| 市场目录/条目 | storefront 插件经 `store.*` 从 source/catalog 读取 | 各市场插件 + Host 源网关 | 宿主不拥有市场内容 |

**禁止关系**

- 禁止宿主内置/硬编码任何市场内容页；宿主只提供入口解析、特权网关、安装内核。
- 禁止插件直接 `window.addEventListener` 订阅宿主 `eventBus`/DOM 事件；插件在隔离 Lynx runtime，只能经桥的能力接口。
- 禁止为事件单独建一套授权/审计/信任判定；必须复用统一 PDP/grant/audit。
- 禁止把“入口开关”实现成插件运行时总开关；两者语义分离。
- 禁止在删除 Bell 前先移除通知数据面或深链能力（先搬归属，后删入口）。

## 5. 入口与通知迁移的目标行为

### 5.1 插件/商店入口

- rail 槽位替换 `NotificationBell` 为 `PluginStoreEntry`（图标 + 可选待处理角标，角标数据源后续可接“可用更新/待授权”，本期可不显示数字）。
- 点击解析 `activeStorefront()`：从已安装且 enabled 的 `type=storefront` 记录中，按“owner 指定默认 → 仅一个时自动 → 无”的优先级选择；随后 `syncUeaApplets()` + `navigation.navigateTo('applet:<id>')`，完全复用批44 桥接。
- 无 storefront：打开宿主空态页/弹层，说明“尚未安装商店”，提供显式按钮从预置默认源 `peers-plugins` 安装官方 `peers.storefront`。**不自动安装**。
- 入口可见性：`settings.plugins.entryVisible`（默认 `true`）。关闭后 rail 不显示入口，但设置 → Extensions 与已安装插件的 Open 仍可用。
- 多 storefront：设置 → Extensions 列出并可设默认；非默认市场仍可从已安装列表 Open。

### 5.2 通知归属迁移（先迁移、后删除）

1. **Chat**：在通讯录面板置顶“新的好友请求”区（数据已在 `socialChat.friendRequests`），Chat rail 角标纳入好友请求待处理数；接受/拒绝沿用既有 action。
2. **Moments**：Moments 页内提供通知/提及入口与未读指示；把 `openCommentMention` 的“发 NAVIGATION_REQUESTED + 设 momentsNavigation detail + ensureMomentDetailProjection”迁为 Moments 自有 action。
3. **Agent**：Agent 模块内提供会话/任务通知入口，迁移 `openExistingAgentConversation` 深链。
4. **Settings → Notifications**：承接 `category=system/task` 的列表、全部已读/删除、以及各模块通知开关偏好；复用 notification store 的 `markRead/markAllRead/deleteNotifications`。
5. 删除 `NotificationBell.tsx` 与其 rail 挂载、Bell 专属 Popover/样式与测试；更新 navigationOwnership 契约测试与引用 Bell 的 e2e。通知 store、轮询、SSE 接线保留。

## 6. 插件事件能力：全开放底座 + 统一 wrapper（D22 核心）

### 6.1 控制架构（与现有安全控制一脉相承）

```
宿主内部（全开放底座，类型化白名单总线，模块均可收发）
  eventBus.publish/subscribe (kernel/events/bus.ts, EVENT 词表)
        │  仅宿主模块可信代码直接使用
        ▼
PluginEventWrapper（PEP，每个 applet/session 一个受控订阅句柄）
  ├─ 复用统一 PDP：manifest 声明能力 + trust tier + owner grant/consent + D15 scope
  ├─ 资源判定：event.subscribe + 资源集 event:<name>（与 service method/path 同构）
  ├─ 投影策略：按 grant 决定 full / minimized（wrapper 内的纯映射，可测）
  └─ 审计：subscribe / 拒绝 / 高频投递
        │  授权帧（经既有 applet native bridge 事件通道）
        ▼
Lynx 插件 runtime（SDK event.on / unsubscribe）
```

要点（回应“全开放为底座、wrapper 控制、不要烟囱”）：

- **底座全开放**：`eventBus` 维持现有完整事件词表与发布/订阅，宿主各模块不受限；不新增“插件专用残缺总线”，也不在总线层做全局裁剪。
- **控制在 wrapper**：插件永远拿不到总线本身；`PluginEventWrapper` 是总线与插件会话之间唯一适配器。它不是第二套鉴权，而是把“事件资源”接入**同一个能力裁决/授权/审计面**——与 `store.*`、网络代理、`applets_invoke` 共用 manifest 声明、trust tier、grant、consent、D15 scope、audit。
- **授权即资源**：把“可订阅哪些事件”建模为能力资源（建议 `event.subscribe` + 资源模式 `event.<eventName>`，支持 `event.moment.*` 这类段通配，复用 `proxy.rs::path_matches` 同款段匹配语义，避免前缀越权）。授权数据进入现有 grant/policy，不另建表。
- **信任决定投影宽严**：L0/已显式授权的高信任插件可拿完整 payload；L2/L3 默认最小投影（信号 + 必要 id），敏感类别（`auth.*`、身份/PII、完整消息体）默认不授予，需要 owner 单独 consent。投影是 wrapper 的策略函数，不是新控制引擎。

#### 6.1.1 落地架构：Rust Capability Gateway 是 Lynx 通路的权威 PEP

§6.1 上图是目标控制面。核对真实投递链路后，Lynx 插件的事件并不经过渲染层 `PluginEventWrapper`：SDK 的 `events.subscribe` 进入 Rust `applets_invoke`，事件由 Rust 每会话订阅表 + outbox 承载，经 `events.poll/drain` 或调用响应里的 `__events` 下行，再由 `lynx-host-element.ts` 交给 SDK `onEvent`。因此**对 Lynx 插件，权威裁决与载荷投影必须落在 Rust 网关内**，TS wrapper 是渲染层原生消费者的对等实现与策略校验参考，不另建第二条投递通道。

```text
渲染层可信宿主模块                         Desktop Rust Capability Gateway（权威）
kernel/events/bus.ts（全开放底座）
  moment.* / chat.message.* / auth.* …
        │  仅宿主可信代码可发布
        ▼  Tauri ingress（唯一域事件入口）
 applets_ingest_host_event { topic, payload }
        │
        ▼
┌──────────────────────────────────────────────────────────────────────┐
│ extensibility/event_policy.rs        纯 PDP（已合入，30 测）            │
│   canonical_event_name / authorize / project_payload                 │
│   输入来自受信 manifest 权限 + 内核 InstalledRecord.trust_tier +      │
│   grant/consent；绝不取自插件参数                                    │
│                                                                      │
│ application/applets/mod.rs  事件桥（与 outbox 同处）                   │
│   handle_events subscribe：authorize → 每会话 topic→Projection        │
│   ingest_host_event：按订阅匹配 + 逐会话 project_payload             │
└──────────────────────────────────────────────────────────────────────┘
        │ 授权且匹配
        ▼
 每会话 event_outbox（既有，容量上限/丢弃策略不变）
        │ events.poll/drain 或响应 __events
        ▼
 lynx-host-element → AppletSDK onEvent → 插件 handler（只收到投影后帧）

插件订阅方向：
 sdk.events.subscribe(event)
   → applets_invoke("events.subscribe")      # 外层精确 manifest 授权（既有）
   → handle_events → event_policy::authorize # 资源级 event.<name> + 信任/grant
   → 记录订阅{topic, projection}；deny → typed error，不建句柄
```

两类事件明确分流，避免把请求相关流误套域事件目录：

- **RPC 派生流**（`task.event`、`skill.stream`、`agent.stream`、`atelier.projection.event`）：与具体能力调用/任务绑定，沿用既有能力门与 outbox，不经过域事件 PDP。
- **域事件总线**（`moment.*`、`chat.message.*`、`auth.*`、`presence.*` 等）：走本切片的 `event_policy` 资源授权与投影，经唯一 ingress 进入 outbox。

不变量：插件永远拿不到 `eventBus` 本身；授权/投影/审计权威唯一在 Rust；投影在入 outbox 前按会话完成，低信任会话不会在队列里残留高敏明文。渲染层 `PluginEventWrapper` 与 Rust `event_policy` 共用同一套矩阵（TS 全量矩阵仅作 parity 参考，不进生产 barrel）。

### 6.2 契约（proposal，需评审定稿）

SDK（`@peers-touch/applet-sdk`）新增：

```ts
// 订阅一类事件；返回 subscriptionId；事件经既有 bridge 下行帧推送
const sub = await sdk.events.subscribe('moment.commented', { projection?: 'full' | 'signal' });
sdk.events.on(sub.id, (frame: PluginEventFrame) => { ... });
await sdk.events.unsubscribe(sub.id);
```

- 上行：`event.subscribe { type, projection? }` / `event.unsubscribe { id }`，走统一 `applet_invoke` 与 PDP；拒绝返回既有 typed error（如 `CAPABILITY_DENIED` / `SCOPE_DENIED`）。
- 下行帧：`{ kind:'event', subscriptionId, seq, type, payload, emittedAt }`；`seq` 单调，便于检测丢帧。
- 生命周期：订阅绑定 applet session；页面卸载/插件停用/会话结束自动 unsubscribe 并释放 wrapper 句柄；重复订阅同一资源幂等返回同一句柄（或按调用方隔离，评审定）。
- 背压/公平性：每会话订阅数与每事件投递队列有上限；慢消费者采用**有界队列 + 丢弃最旧非关键帧 + 丢帧计数/通知**，不得无限缓冲；高扇出事件（如 typing/presence）默认不对插件开放或聚合，避免噪声与隐私。
- 大载荷：事件 payload 不直传大对象/二进制；只传引用/id，插件再用已授权的读 API 拉取（与“推送只是唤醒/信号”原则一致）。
- 审计：记录谁（pluginId/installationId/session）订阅了哪些事件、拒绝原因、异常高频；不记录敏感 payload 正文。
- Station/后端运行时映射：Desktop renderer bus 是设备本地源；D17 后端插件与 Mobile 的事件面在执行计划阶段映射到同一资源模型（Station 侧网关对跨端事件做同样的 scope/审计），本设计先锁定资源命名与语义，不在本期实现 Station 推送。

### 6.3 storefront 三方开放（与 D22 同一授权模型）

- schema 把 storefront 的 `id pattern = ^peers\.storefront$` 放宽为“任意合法插件 id”，仍要求 `type=storefront` 且至少一个 `store.` 能力（v1 可选/约束放宽，旧 `peers.storefront` 仍合法；Conformance 增补三方样例）。
- Host 网关对 `store.*` 的写操作判定从“caller id == peers.storefront”改为“caller 持有对应 `store.*` grant”，grant 来源仍是 trust tier + owner consent + 风险确认（`MARKETPLACE_RISK_CONFIRMATION_REQUIRED`）。
- `store.install/addSource` 属最高危：L3 默认拒绝；任何 storefront 的安装动作仍由 Host 内核权威执行，市场 UI 只发请求。
- 官方 `peers.storefront` 以 L0 + 预置授权获得零配置体验；三方市场走显式授权。

### 6.4 默认源与“手动安装”

- 预置默认 Git source：`peers-plugins` 官方仓（执行阶段确定用 GitHub `peers-labs/peers-plugins` 还是内网镜像；源记录吸收 M1 `plugin_sources` 存储设计，不另建）。
- 第一期：该源仅作为“可浏览/可安装的默认来源”，**不自动拉取安装、不自动启用**；用户在商店或设置里显式安装。
- 暂不提供“安装即植入/零交互开通”。

## 7. 状态机与失败语义（关键路径）

- 入口解析：`no-storefront → host-empty（仅引导安装）`；`one/enabled → launch`；`multiple → default or picker`；`storefront-disabled → 视为无`。
- 事件订阅：`request → PDP(deny→typed error, no handle) → grant → wrapper 订阅 bus → active`；`bus 事件 → projection → bounded queue → bridge frame`；`bridge 断开/会话结束 → dispose`。
- 背压：队列满 → 丢最旧可丢弃帧并递增 `dropped`，必要时发 `event.lag` 信号；关键事件（如吊销）不走可丢弃队列或单独可靠通道（评审）。
- 铃铛删除顺序：先在 Chat/Moments/Agent/Settings 就位并验证，再删 Bell；任一回退可恢复（同一 PR 内分步提交）。
- 失败关闭：无 grant/无 provider/上下文缺失时拒绝订阅与 `store.*`；不得因为 wrapper 异常而把原始 bus 事件透传给插件。

## 8. 质量结果与证据门槛（Falsifiable）

- **源码/单测**：wrapper 授权矩阵（L0/L1/L2/L3 × 事件类 × projection）、段通配越权拒绝、背压丢帧、订阅生命周期/幂等、storefront 解析优先级、schema 放宽的 Conformance。
- **精确源码 Journey（Linux 可做）**：用现有无头 Chromium + 真实 HostElement 挂载一个测试插件，经统一桥订阅 `moment.commented`，验证授权→收帧→deny→无 grant 收不到；wrapper 投影最小化断言。
- **真实原生 Journey（Mac WKWebView，UNPROVEN until run）**：rail 插件入口→官方 storefront 打开；删除铃铛后好友请求在 Chat、@在 Moments、系统通知在 Settings 可见可操作。
- **回归**：`pnpm test` 不新增失败（保持既有 7 个无关基线域）；Rust/TS/Conformance/governance 全绿；navigationOwnership 契约更新。
- **不可在本机声称**：Windows WebView2、iOS/Android 通知归属与事件投递、正式签名包。

## 9. 备选方案与取舍（ADR-lite）

- **A. 事件白名单硬枚举（最初提案）**：安全直观，但每加事件要改插件契约/版本，且与“全开放底座”诉求相悖，易成烟囱。**否决**，改为资源化授权 + wrapper 投影。
- **B. 直接把 eventBus 暴露给插件**：最省事，但 renderer 隔离被打破、PII/身份事件裸奔、无法审计/吊销。**否决**。
- **C.（选定）开放总线 + 统一 wrapper/PEP**：底座保持完整，控制复用既有能力/grant/audit；高信任全量、低信任最小投影。代价是要把事件纳入能力资源模型并实现下行帧/背压。
- **D. 宿主自建市场页**：与“市场是 storefront 插件、三方可植入”的既定格式冲突。**否决**。
- **E. storefront 继续按 id 锁官方**：最安全但违背 owner“三方自建市场”。改为 trust+grant 开放，保留高危操作的强同意与 Host 权威安装。

## 10. 决策落点（owner 已拍板 2026-12-15）

1. 系统通知归宿：**新增独立 Settings → Notifications 页签**（系统/任务历史 + 全局偏好），不并入 General。【accepted】
2. 默认 `peers-plugins` 源：**GitHub `peers-labs/peers-plugins`**，允许加内网镜像/其它源。【accepted】
3. 落地节奏：**PR #56 合并后开独立新 PR/堆叠分支**；本设计文档随 #56 评审提交。【accepted】
4. 多 storefront 默认选择存设备本地偏好；一期只选默认、不做市场切换器。【agent-resolved，执行时可复核】
5. 事件投影默认分级表（哪些事件 L2/L3 仅 signal、哪些需单独 consent）与可靠/可丢弃通道分离：留待执行计划阶段的安全评审定稿。【open for security review】

## 11. 与 PR #56 / 执行的关系

- 本设计是 C1–C8（PR #56）之后的**新架构增量**，建议在 #56 收尾/合并后以堆叠分支或独立 PR 落地；设计文档先随 #56 文档提交评审，不与 C1–C8 实现混杂。
- 架构批准后，由 `pt-architecture-execution-methodology` 出执行计划，并吸收 `feat/plugin-git-tap-m1` 的 `plugin_sources` 存储基座，不重复实现。

### 11.1 实现状态（2026-12-16）

- D19 源植入/生命周期已随 #80 入 `master`；D20 好友角标（#82 `d4f285b2d`）、D22 授权内核 + TS wrapper（#83 `a2002a23c`）、D21 `store.*` 网关接线 + tap 清单目录（#84 `ac8291165`）、OPP 决议（#53 `b51b7caf3`）均已合并入 `master`。
- D21 的 store 能力是对同一安装内核的 applet 适配层，不新增存储或第二授权源；信任与授权边界、独立评审 findings 与 UNPROVEN 缺口见执行计划
  [`execution-plans/20261215-peers-plugin-lifecycle-slice1.md`](execution-plans/20261215-peers-plugin-lifecycle-slice1.md) §9。
- 事件桥已落地：Rust 权威 PEP/outbox/ingress（#89 `7ae7b9377f`）+ 渲染层 `kernel/events/bus → applets_ingest_host_event` 映射适配器（`extensibility/events/hostEventBridge.ts`、`services/hostEventBridge.ts`）。剩余仅无头 Chromium 精确源码 Journey 与真实运行验收，接缝与测试见执行计划 §9.6。
- 官方 peers-plugins tap 的“源码仓≠可安装包”断层已在该仓 `fix/self-contained-plugin-artifacts` 修复（根 bundle 入库 + `build-plugins.mjs`），待 GitHub PR 合并，见 §9.7。
