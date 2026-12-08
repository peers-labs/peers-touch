# 工作台内嵌真实浏览器架构设计（Embedded Browser）

> **Status**: `proposed`（2026-12-08 Owner 定向：面板必须是与直接访问网页无差别的真实浏览器，不接受系统浏览器投影；拓扑选择委托业界实践）。
> 本文件是 DESIGN 产物，须经架构评审 pass 与 Owner 对 Plan North Star 批准后，才进入 `pt-architecture-execution-methodology` 与实现。
> **Module**: `docs/architecture/domains/agent/task-workbench/`（承接 accepted `design.md` v2.0 的 Browser attachment 语义，替换其「人类面板 = CDP screencast」呈现拓扑）。
> **Evidence input**: [embedded-browser-reference-analysis.md](./embedded-browser-reference-analysis.md)、现有 `apps/desktop/src-tauri/src/application/browser/`、`apps/desktop/src/components/agent/workbench/browser/`、`apps/desktop/src/store/browserSessions.ts`。

## 1. 问题与目标（verified problem）

当前 Workbench Browser 面板把独立系统 Chrome 的 CDP `Page.startScreencast` 帧以 JPEG dataURL 喂给
`<img>`，再把鼠标/键盘坐标映射回 CDP 输入。Owner 在 2026-12-08 真机验收后判定：这仍是「系统浏览器的投影」，
要求面板内的 Browser 与用户直接访问网页**无差别**（原生渲染、原生滚动/选择/IME/手势、无帧延迟与压缩），
且产品路径不再弹出独立系统 Chrome 窗口。

目标质量结果（可证伪）：

- Q1 面板视口由**原生浏览器内核视图**直接渲染页面；交互事件由内核原生处理，不存在截屏帧与坐标转发链路。
- Q2 在打包 macOS App 内，对同一 URL 的滚动、文本选择、中文 IME 输入、链接/表单、手势/媒体体验与 Safari 基本一致；
  输入到像素呈现无 screencast 级额外延迟（以打包运行时 Journey + 简单计时证据为准，不接受单测替代）。
- Q3 Agent 的 browser 工具与人类在面板操作的是**同一个内嵌实例/tab**；task/turn/device/session/tab/租约/回执合同不变。
- Q4 关闭 Browser 标签/面板/会话或退出 App 时，原生 WebView 与任何后端浏览器进程被确定性释放（无遗留进程/窗口）。
- Q5 现有 CDP/chromiumoxide 资产与测试不被破坏：无头 CI/验收、远程设备/Station attachment 仍可用。

非目标（本期设计不承诺）：

- 不在本切片实现 Windows WebView2 / Linux WebKitGTK 的等价原生嵌入（定义同一 trait，macOS 先行；跨平台为紧随切片）。
- 不把 Mobile（Tauri Android/iOS）Workbench 浏览器纳入本次拓扑；Mobile 仍走既有设备/远程模型。
- 不重写 Station 的 browser session/artifact/租约协议，不改变 proto 合同。
- 不引入 CEF/捆绑 Chromium（与 Tauri 系统 WebView 模型和体积约束冲突）。

## 2. 核心原则

1. **面板即浏览器**：人类表面是真实内核视图，不是远程画面；React 只拥有浏览器外壳（标签、地址、导航按钮、布局）。
2. **人机同一运行时**：Agent 与人类共享内嵌 session/tab；控制租约与「归还后重新观察」语义沿用 accepted design.md。
3. **合同稳定、后端可替换**：`browser-sessions` 的身份与 Station 合同不变；设备本地渲染/执行后端抽象为
   `EmbeddedBrowserHost`，macOS WKWebView 与既有 CDP 是两个实现，按消费者选择。
4. **原生视图几何受控**：原生子视图只覆盖 React 测量出的视口矩形；外壳控件留在 React 层且不被覆盖。
5. **资源确定性回收**：视图生命周期与 Workbench 标签/面板/会话绑定；关闭即拆除并释放，复用 h4 已建立的进程清理证据标准。
6. **证据先行**：中央体验主张以打包原生 Journey 验收；未跑即为 `UNPROVEN`。

## 3. 运行时拓扑（Viewpoint: Runtime Topology；箭头含义：控制/事件流）

```mermaid
flowchart LR
  subgraph Renderer["Desktop React WebView (Tauri/WKWebView, 外壳)"]
    WB["WorkbenchPanel / BrowserSurface<br/>标签栏 + 工具栏(地址/前进后退/刷新)"]
    VP["ViewportSlot<br/>ResizeObserver 测量矩形"]
    STORE["browserSessions store<br/>session/tab/地址/历史/租约"]
  end

  subgraph Rust["Desktop Rust worker (peers-touch-desktop)"]
    CMD["embedded_browser Tauri commands<br/>navigate/history/bounds/visible/close/eval/snapshot"]
    HOST["EmbeddedBrowserHost (trait)<br/>session/tab 生命周期 + 事件发射"]
    WK["WkWebViewHost (macOS)<br/>objc2 WKWebView 子 NSView + 导航委托 + evaluateJS + WKSnapshot"]
    CDP["CdpBrowserBackend (保留)<br/>chromiumoxide/CDP — headless/CI/远程设备"]
    AGENT["agent browser tools<br/>application/browser/tools.rs 分派"]
  end

  subgraph OS["macOS 窗口/系统"]
    WIN["Tauri 主窗口 content view"]
    NATIVE["内嵌 WKWebView 子视图<br/>直接渲染真实网页"]
  end

  WB -->|地址/导航动作| STORE
  WB -->|invoke 命令| CMD
  VP -->|bounds {x,y,w,h,scale,visible} 节流上报| CMD
  CMD --> HOST
  HOST --> WK
  HOST -.可选后端.-> CDP
  WK -->|addSubview/frame| WIN
  WIN --> NATIVE
  NATIVE -->|导航/标题/加载/历史事件 Tauri event| CMD
  CMD -->|事件更新| STORE --> WB
  AGENT -->|同一 session 分派| HOST
  AGENT -.CDP 能力/无头.-> CDP
```

要点：

- 原生 WKWebView 是 Tauri 主窗口 content view 的子 `NSView`（与 React 主 WKWebView 为兄弟视图，
  仅在视口矩形内置于其上）；网页像素由 WebKit 直接合成到窗口，不经过 React、不经过截图。
- React 的 `BrowserViewport` 不再渲染 `<img>`/输入转发，改为一个 `ViewportSlot` 容器 + 边界上报；
  空态/连接态等覆盖层仅在无原生视图或不可用时显示。
- Agent 工具经 `EmbeddedBrowserHost` 操作同一 WKWebView（JS 桥做 DOM 观察/动作，快照用
  `WKSnapshotConfiguration`），因此人类能直接看到 Agent 导航/操作的页面，反之 Agent 归还后重新观察。

## 4. 所有权与真相源（Source of Truth）

| 状态/资源 | Owner | 真相源 | 说明 |
|---|---|---|---|
| Workbench 标签/面板开关、布局宽度、视口矩形 | React `workbenchTabs` + `BrowserPanel` | 本机视图状态 | 不进 Station；几何测量是原生视图 frame 的唯一输入 |
| 地址草稿、当前 URL/标题/历史可用性、tab 元数据 | React `browserSessions` store（订阅 Rust 事件） | Rust `EmbeddedBrowserHost` 事件 + 命令回执 | React 不自行推断页面状态 |
| Browser session/tab 身份、task/turn/device 绑定、控制租约、回执 | Rust worker + 既有 Station browser 合同 | `browser-sessions`/Station（沿用） | 不新增第二套身份；sessionId 仍为 `brows-<ULID>` |
| 原生 WKWebView 实例与 frame/导航/JS 执行 | Rust `WkWebViewHost`（主线程） | 进程内句柄表 | 唯一允许创建/布局/销毁原生视图的层 |
| Agent browser 工具语义与权限 | `application/browser/tools.rs` + CapabilityAuthority | 既有工具目录/租约 | 后端从「仅 CDP」扩展为 `EmbeddedBrowserHost` 分派 |
| CDP/Chromium 无头与远程后端 | `application/browser/mod.rs`（保留） | chromiumoxide 会话 | CI/验收/远程设备/CDP 专属能力；不再是 Desktop 面板默认呈现 |

禁止关系：

- 禁止 React 直接创建/持有原生 WebView 或做坐标→页面输入映射；禁止再用 `<img>` 帧作为产品面板主表面。
- 禁止 Rust 绕过 React 布局自行猜测视口矩形（frame 必须来自测量上报 + 窗口/缩放事件）。
- 禁止为内嵌会话再弹出可见系统 Chrome；禁止在产品路径同时维护「内嵌 WKWebView + CDP Chrome」两个面向人类的实例。
- 禁止把网页内容当作可信数据（沿用 untrusted data）；Agent 动作仍受能力/租约/审批约束。

## 5. 合同与运行语义

### 5.1 几何同步合同（Renderer → Rust）

命令 `embedded_browser_set_bounds`：

```json
{ "sessionId": "brows-...", "tabId": "tab-...",
  "x": 0, "y": 0, "width": 1200, "height": 700,
  "scaleFactor": 2, "visible": true }
```

- `x/y/width/height` 为视口容器相对 Tauri WebView 视口（CSS 逻辑像素，macOS 上等于点）的
  `getBoundingClientRect()`；`scaleFactor` 取 `window.devicePixelRatio` 仅用于校验/日志，WKWebView 自行按 backing scale 渲染。
- 触发：`ResizeObserver`（视口容器）、窗口 `resize`、分栏拖拽（ResizablePanel onSizeChange 后 rAF）、
  标签栏高度变化、面板折叠/切换、会话切换；上报做 rAF 合并 + 有界节流（≤ 每帧一次）。
- Rust 在主线程把 NSView `frame` 设为对应矩形；macOS 非翻转坐标系需用 content view 高度做
  `frame_y = contentHeight - (y + height)` 转换（实现期以运行时坐标验证为准，列为证据门）。
- `visible=false`（面板折叠/非活动 tab/会话关闭）时隐藏视图（`setHidden:true` 或移出），不销毁会话；
  会话/tab 关闭走 `embedded_browser_close` 并拆除 WKWebView。

### 5.2 导航与状态事件（Rust → Renderer，Tauri event `embedded-browser://event`）

```json
{ "sessionId": "brows-...", "tabId": "tab-...", "kind": "navigation" | "title" | "loading" | "history" | "failed",
  "url": "https://...", "title": "...", "loading": false,
  "canGoBack": true, "canGoForward": false, "error": "..." }
```

- 由 WKWebView 导航委托（didStart/didFinish/didFail、KVO `title`/`isLoading`/`canGoBack`）在主线程采集后发射。
- React 据此更新地址栏（用户正在编辑时不覆盖草稿）、标签标题/图标、前进后退禁用态、加载指示。

### 5.3 外壳命令（Renderer → Rust）

`embedded_browser_navigate {sessionId,tabId,url}`（经 `resolveBrowserAddress` 规范化，仅 http/https/ about:blank 策略）、
`embedded_browser_history {sessionId,tabId,action:"back"|"forward"|"reload"|"stop"}`、
`embedded_browser_create {conversationId,deviceId,initialUrl?}`（返回 session/tab 元数据，复用既有
Station `browserStationCreate` 登记与租约）、`embedded_browser_close_tab`、`embedded_browser_remove_session`。
这些命令与现有 `browserWorker*` / `browserStation*` Tauri 命令并存；TS `browserSessions` store 增加
「embedded」载体类型，逐步把面板数据流切到新事件，保留 CDP 路径给无头/远程。

### 5.4 Agent 桥合同

- 定义 Rust trait `EmbeddedBrowserAutomation`：`navigate`、`eval(script) -> JSON`、
  `snapshot() -> 结构化 DOM/可访问性树或图像`、`click/type/hover/scroll/pressKey`（优先在页面内以
  可信事件/DOM 操作实现；需要原生级输入时再评估 WKWebView 事件注入）。
- `application/browser/tools.rs` 的工具分派按 session 的后端类型选择 `WkWebViewHost` 或 `CdpBrowserBackend`；
  工具名、参数、回执、CapabilityOperation/租约不变。
- 人工直接操作后，Agent 下一次 observe 必须重新读取（不缓存 element ref），与 design.md L75 一致。

### 5.5 生命周期与失败

- 面板/标签关闭：React 调 close；Rust 移除 WKWebView 子视图、释放 retained 对象、取消导航委托、
  停止该 session 事件；不产生系统 Chrome 进程（E 簇已建立的「进程数归零」证据标准扩展到
  「无残留 WKWebView/子视图」的 AX/进程核查）。
- WKWebView 内容进程崩溃（参考 `wake_watchdog.rs` 已处理的 WebContent 死亡）：发 `failed`/`crashed`
  事件，React 显示可重载错误态并提供 reload；不静默白屏。
- 几何上报缺失/视图未就绪：视口显示轻量「浏览器准备中」，命令排队或返回 typed error；不得回退到截屏投影冒充。
- 权限/网络：沿用系统网络与 App 沙箱；网页按 untrusted 处理；不授予页面额外能力。

## 6. 组件关系（macOS 切片）

- 新增 Rust 模块 `src/application/embedded_browser/`：
  - `mod.rs`：`EmbeddedBrowserHost`/`EmbeddedBrowserAutomation` trait、会话句柄表、Tauri 命令、事件发射、与 Station/租约对接。
  - `macos.rs`：`WkWebViewHost`（objc2 WKWebView 配置、导航委托、frame 同步、evaluateJavaScript、WKSnapshot）。
  - `geometry.rs`：矩形/坐标系转换与主线程调度（可单测纯函数部分）。
  - `backend.rs`：把现有 `application/browser` CDP 能力适配为同一 trait（保留）。
- 前端：
  - `packages/ui/web/src/browser-surface.tsx`：视口槽位改为可测量容器（移除 `viewport` ReactNode 的 `<img>` 用法或新增 `EmbeddedViewportSlot`）；工具栏/标签合同保留。
  - `apps/desktop/src/components/agent/workbench/browser/`：`BrowserDock/BrowserPanel` 增加 bounds 上报与 embedded 事件订阅；`BrowserViewport` 的帧/输入桥在 embedded 会话下停用（CDP 会话仍可保留旧视图直到后端切换完成）。
  - `store/browserSessions.ts`：载体类型与 embedded 事件归并；清理逻辑沿用 E 簇 draft/frame 清理。
- 依赖：复用 `objc2-web-kit`/`objc2-app-kit`（已在 Cargo.toml）；不新增内核。Tauri 子 WebView（`unstable`）
  作为 Windows/Linux 候选，不在 macOS 切片启用。

## 7. 质量门与证据（Architecture Gates）

1. `cargo test`（含新增 geometry 纯函数、host 分派、合同映射）与 `pnpm --filter @peers-touch/app-desktop check`、相关 vitest 全绿；不破坏既有 `application::browser::` CDP 测试。
2. **打包 macOS 运行时 Journey（必须，原生证据）**：`make desktop-install` 后在 Workbench Browser
   打开 https://www.baidu.com 与一个重交互页面：原生滚动、文本选择复制、中文 IME 输入、链接跳转、
   前进/后退/刷新、分栏拖拽与窗口缩放时视图贴合、面板折叠/切 tab/关闭后视图与进程释放；
   用 Computer Use + `screencapture`/进程核查留证到 `.local/development/`。
3. 「无差别」对照：同一 URL 在 Safari 与内嵌 WKWebView 的渲染/交互对照（截图 + 关键操作），
   记录任何内核差异（WKWebView 与 Safari 同 WebKit，差异主要在 App 配置）。
4. Agent 同实例：让 Agent 经 browser 工具导航/点击，人类面板实时呈现同一页面；人工操作后 Agent 重新观察成功。
5. 清理证据：关闭 Browser 标签/面板后 `pgrep` 无新增浏览器进程、AX/窗口无残留子视图；反复开关无句柄泄漏（基础核查）。
6. 跨平台边界显式记录：macOS 切片证据不代表 Win/Linux；后者以独立切片 + 各自打包 Cell 验收。

## 8. 决策与替代（ADR-lite，待评审/Owner 批准）

- **ED-01 采用内嵌原生 WebView 作为 Desktop 面板人类表面**。
  决策：macOS 用 objc2 WKWebView 子视图，React 外壳 + 几何同步。
  理由：唯一满足「与访问网页无差别、非投影」的本地方案；与 Cursor/Trae 业界主路径一致；依赖已在仓。
  拒绝：继续打磨 CDP screencast（本质仍是投影，Owner 已否决）；CEF 捆绑（体积/治理成本）；
  仅换面板为内嵌但 Agent 留 CDP（双引擎、人机不同实例，破坏共享/租约合同）。
  代价/后果：需自建 WKWebView 的 Agent 自动化桥（JS/快照），CDP 高级能力在 embedded 后端暂不全；
  原生视图几何/z-order/坐标系需运行时打磨；Win/Linux 需后续平台实现。
  复审/反转条件：若 WKWebView 桥无法满足 Agent 关键工具合同或几何嵌入在打包环境出现不可接受缺陷，
  则回到「Tauri 子 WebView(unstable) 统一抽象」或重新评估 Electron 壳（后者超出本模块授权，需 Owner 决策）。
- **ED-02 CDP/chromiumoxide 保留为后端而非删除**：无头 CI/验收、远程设备/Station attachment、
  CDP 专属能力继续使用；Desktop 产品面板默认 embedded。符合 D05「按真实消费者保留」与已验证测试资产。
- **ED-03 产品路径不再弹出可见系统 Chrome**（Owner 2026-12-08 已选）：人工浏览只在 App 内嵌视图；
  CDP 后端若用于本地 Agent 任务默认 headless，不再为面板启动可见窗口。

## 9. 与既有文档/知识的一致性更新（实现同批）

- `docs/architecture/domains/agent/task-workbench/design.md` L75/L98 的「screencast 人工接管」
  呈现拓扑由本设计取代（保留 Browser attachment/租约/设备模型语义）；`decisions.md` 追加 TW-D11/ED 决策。
- `docs/knowledge/invariants/desktop-browser-local-host.md` 中「screencast 投影」不变量需修订为
  「产品面板 = 内嵌原生 WebView；CDP screencast 仅用于无头/远程后端」，并在实现 PR 同批更新（知识 append-only 治理：
  旧条目标记 `status: superseded-by:<new>` 或修订并保留历史）。
- `architecture-modules.json` 的 workbench/browser 模块投影补充 embedded host 特征与文档集。
- 执行计划由 `pt-architecture-execution-methodology` 在本设计 accepted 后生成（建议首切片：
  macOS 内嵌 WKWebView + 外壳导航/几何/生命周期，独立可验收；第二切片：Agent 桥与同实例；第三切片：
  CDP 退居后端 + Win/Linux 抽象）。阶段划分不在本 DESIGN 内定稿。

## 10. 架构评审修订（v1.1，2026-12-08 独立 findings-first 评审后补齐）

独立评审（只读，依据 tauri-2.12.2 源码、objc2-web-kit 0.3.2 registry、`application/browser/*`、
`agent_tools.rs`、`BrowserDock.tsx`、`WorkbenchPanel.tsx`）判定方向可行但有 3 个 Blocker。
以下合同为对前文的**补强/细化**，与前文冲突处以本节为准；评审发现的实现期事实（API 是否可用）
由 Slice-0 打包 spike 证伪。

### 10.1 Blocker 修复 A：后端无关的控制租约互锁（D10 合同不丢失执行点）

现状租约锚定 CDP 命令入口：人类输入经 `acquire_human_control`（`application/browser/mod.rs`）、
接管走 Station CAS `transfer_control`、Agent 被 `validate_agent_control` 拒绝、`AgentBrowserBridge`
直调 CDP。原生 WKWebView 直达输入后没有命令入口，必须把租约核心从 CDP 抽出：

- 新增后端无关的 `BrowserLeaseCore`（Rust）：持有 `sessionId/tabId → lease{owner: agent|human,
  generation, version, expiresAt}`，复用现有 Station CAS/`transfer_control`/generation 语义与回执；
  `CdpBrowserBackend` 与 `WkWebViewHost` 都通过它做互斥，不再各自实现。
- **人类活动即接管意图**：原生 WKWebView 首次真实交互（鼠标 down/键 down/滚轮，由 WKUIDelegate/
  事件 monitor 或视图 `hitTest`/`mouseDown` 观测）触发 `human_takeover`：经同一 CAS 取得 human 租约、
  暂停 Agent 动作队列（Agent 工具在租约非 agent 时返回 typed `control_lease_held_by_human`，
  不允许绕过）。
- **持约排他**：human 租约期间，Agent 桥命令在 `BrowserLeaseCore` 被拒；Agent 运行中的动作按既有
  取消/等待语义处理。归还（用户点「归还 Agent」或显式 release、或超时策略）后，Agent 必须重新
  `snapshot/observe`（不沿用旧 ref）。
- 原生视图本身不实现租约门；排他由「租约核心 + Agent 分派拒绝 + 可选的 Rust 透明遮挡层」保证。
  对人类输入的排他不需要遮挡（人类本就是输入者）；需要防止的是 Agent 在 human 持约时写入。
- Station `transfer_control` 中 CDP 专属回读（mod.rs 661-672）映射为后端 trait 的
  `read_control_state()`：WK 后端返回导航/加载/最近 DOM 观察摘要，CDP 后端保留原回读。

### 10.2 Blocker 修复 B：tab ↔ WKWebView 1:1 实例模型

- 每个 Workbench browser tab（稳定 `tabId`，沿用现有 tab 铸造与 Station generation/CAS）对应**一个持久
  `WkWebViewHost`/WKWebView 实例**；切换 tab 只做 `isHidden`/视图顺序与 frame 切换（保留页面状态、
  历史、滚动、表单），不做单视图重载。关闭 tab 才销毁对应 WKWebView 并删除其 `WKWebsiteDataStore`。
- 前端 `BrowserDock` 现按 `tab.tabId` 给 `BrowserViewport` 加 `key` remount（BrowserDock.tsx:88）；
  新模型下 React 视口槽也按活动 tab 上报 bounds，Rust 维护多实例 frame/显隐；非活动 tab 的原生视图隐藏。
- 隐藏 tab 的快照规则：Agent `snapshot`/截图只对活动或显式指定 tab 执行；隐藏 WKWebView 的
  `WKSnapshotConfiguration` 仍可离屏快照（实现期验证；若 WebKit 对隐藏视图返回空白，则先临时布局/
  快照后恢复，并在合同中记录该限制）。screenshot artifact 与 fresh-screenshot 门（agent_tools.rs 153-191）
  映射到 WK 快照产物，仍走既有 artifact/回执。
- `target=_blank`/`window.open`：实现 `WKUIDelegate` 的
  `webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:`，把新链接创建为
  同一 session 的新 tab（新 WKWebView + tabId + 事件），不得在原视图静默跳转或死链。

### 10.3 Blocker 修复 C：z-order、模态遮挡与崩溃映射

- AppKit 兄弟原生视图在窗口层盖过整个 React WKWebView，CSS `z-index` 无效。定义**遮挡态合同**：
  React 在以下情况经 `embedded_browser_set_occlusion {occluded:true, reason}` 通知 Rust，Rust 隐藏
  对应原生视图（`setHidden(true)`）：Portal/模态/审批弹窗/下拉/Computer Use 等全屏或覆盖层打开、
  Workbench 面板折叠、Browser 标签非活动、窗口最小化/失活可选。遮挡解除后恢复并重新同步 frame。
- Browser 面板内的错误/重载/「准备中」UI 若需显示在视口区域，优先由 **Rust 原生层**提供遮罩
  （或在原生视图隐藏时由 React 显示），避免 React 错误态被死/活原生视图盖住不可达。
- WKWebView 进程终止（`WKNavigationDelegate`/KVO 或 WebContent 进程终止通知）：Rust **先隐藏该死视图**，
  再发 `embedded-browser://event {kind:"crashed"}`，React 才能显示可重载错误态；reload 重建/重载该 tab。
  （更正：`wake_watchdog.rs` 只处理主 React webview 的 resume 超时重载，不是 WKWebView 崩溃先例，
  设计§5.5 不再引用它作为崩溃回调证据；objc2-web-kit 0.3.2 绑定已核实含导航/UIDelegate/快照 API。）

### 10.4 Major 补齐

- **Cargo features（M1）**：`objc2-web-kit` 需在现有 `WKWebView`/`WKSnapshotConfiguration` 之外启用
  `WKNavigationDelegate`、`WKWebViewConfiguration`、`WKNavigation`、`WKNavigationAction`、
  `WKUIDelegate`、`WKWebsiteDataStore`（及必要的 `WKPreferences`）等 feature；委托用 `objc2`
  `define_class!`/协议实现或既有模式，KVO 用 `objc2-foundation` 键值观察。Slice-0 先验证编译与委托回调。
- **Agent 工具映射与降级（M2）**：现 Agent browser 工具为 6 个（`agent_tools.rs:84-92`），
  快照 JS 可移植到 WK `evaluateJavaScript`。明确约束：WK `evaluateJavaScript:completionHandler:`
  **不 await 返回的 Promise**，需要异步结果时注入回调把结果挂到 `window.__peers*` 再轮询/二次读取，
  或用 completion 取同步值；逐工具给出路由（navigate/back/forward/tabs/snapshot/click/type/...）。
  下载与网络拦截在 WK 桥无等价 CDP 能力：这些请求路由到 `CdpBrowserBackend`（同一 session 的 CDP 后端，
  仅无头/能力需求时）或返回 typed `unsupported_on_embedded` 并引导；**禁止 Agent 为同一产品会话暗开
  第二个可见 CDP Chrome**（违反 ED-01/双引擎禁令）。
- **数据隔离（M3）**：每个 embedded session 使用独立 `WKWebsiteDataStore`（`nonPersistent` 或
  持久化到 `browser-sessions/<sessionId>/wkdata`），关闭/removeSession 时删除数据仓目录，
  对齐现 CDP 每会话 profile 目录删除（mod.rs 489/579）；不与外壳 React WKWebView 的默认 data store 共享
  cookie/存储，避免身份/缓存串扰。
- **快捷键路由（M4）**：`Cmd+L`（聚焦地址）、`Cmd+W`（关 tab）、`Cmd+R`（刷新）等现由
  `browser-surface.tsx` 的 React DOM keydown 监听；焦点在原生 WKWebView 时 React 收不到。
  方案：Rust 安装局部 `NSEvent` 本地事件 monitor（或等价菜单/快捷键路由），在原生视图为第一响应者时
  把这些快捷键转发为 `EmbeddedBrowserHost` 命令/事件给 React；并显式处理 `Cmd+W` 不得关闭整个 App 窗口
  （Tauri 默认菜单/快捷键需核对）。该项纳入打包 Journey。

### 10.5 几何与清理门修正（Minor）

- 几何父视图明确为 Tauri 主窗口 content view 内主 WKWebView 的同级容器；frame 用点坐标，
  左下原点翻转：`frame_y = contentView.bounds.height - (cssTop + cssHeight)`；
  多显示器不同 DPR 时监听窗口 `didChangeBackingProperties`/屏幕切换并重新上报；
  增加 bounds 心跳（如 1s 仅在可见时校验/补发）防 ResizeObserver 漏报导致孤儿 frame。
- 清理证据门不再用 `pgrep browser-sessions`（外壳自身就是 WKWebView，WebContent 进程常驻且不含
  browser-sessions 参数）：改为 ① CU/AX 核查窗口内无子浏览器视图残留、② Rust 句柄表为空、
  ③ 每会话 `WKWebsiteDataStore` 目录已删除、④ 无新增 `Google Chrome` 产品进程。

### 10.6 治理与文档同批更新（Minor 中关于登记/知识）

- D11 已实际追加到 `decisions.md`（本文档不再写「§9 追加 D11」的将来时；README 阅读顺序已加第 12 项，
  并把第 8 项「TW-D01–TW-D10」表述更新为含 D11 proposed）。
- 实现 PR 同批：更新 `docs/knowledge/invariants/desktop-browser-local-host.md`（今日仍 active 且强制
  CDP+可见 Chrome）——旧 screencast 不变量标记 `superseded-by` 本设计/新 invariant，新增
  `desktop-embedded-browser.md` invariant（面板=内嵌原生 WebView、几何/租约/数据隔离/清理约束）；
  更新 `docs/architecture/engineering/architecture-governance/architecture-modules.json`：
  登记 `embedded_browser` 模块（root `apps/desktop/src-tauri/src/application/embedded_browser` +
  前端 workbench/browser），并把现有 browser 相关 gate（约 :639 consumer、:655 两条 browser gate）
  remap 到新模块与 CDP 后端的真实消费者。

### 10.7 Slice-0 反转门（实现前的打包 spike）

在投入完整切片前，先做一个最小打包 spike（不接 Agent、不接完整 store）：在 Workbench 视口区域用
objc2 创建一个 WKWebView 加载 `https://www.baidu.com`，验证：① 编译所需 objc2 features 与委托；
② frame 翻转/Retina/分栏拖拽/窗口缩放/跨屏贴合；③ 原生中文 IME 与滚动/选择；④ 遮挡（React 模态）
能隐藏原生视图；⑤ 关闭后视图/数据仓释放。若②或④在打包环境不可行，触发 ED-01 反转条件
（改 Tauri 子 WebView `unstable` 或升级壳技术栈决策），不继续大规模实现。Slice-0 证据回填本设计 §7。

**Slice-0 结果（2026-12-08，提交 `a74c22fca`，打包包 23:28 真机 PASS）**：最高风险已退役——
release 包内 objc2 WKWebView 作为 Tauri React WKWebView 同级子视图成功创建并直接渲染百度
（窗口截图证据在 `.local/development/ui-batch-20261208/30/31/32-*.png`），`pgrep browser-sessions`
为 0（无 CDP/Chrome 进程）；React ResizeObserver rect → `embedded_spike_set_bounds` → 左下翻转
frame 对齐视口；关闭 Browser 标签触发槽位卸载与 `removeFromSuperview` 释放。实现约束：WKWebView 为
`MainThreadOnly`，须 `WKWebView::alloc(mtm)` + `MainThreadOnly` trait；需 feature `WKWebViewConfiguration`
与 `WKNavigation`；Tauri 命令须定义在模块根 `mod.rs`（子模块 `pub use` 不重导出 `__cmd__` 伴随项）。
遗留到 Slice 1：窄面板（~375pt）下桌面站点（百度）固定宽度溢出，需定面板宽度/UA/滚动策略；
导航委托、eval/Debug 桥、遮挡上报、快捷键、每会话数据隔离、原生 IME 交互 Journey 在 Slice 1/2 补齐。
结论：不触发 ED-01 反转，进入 Slice 1。

## 11. Owner 范围澄清与双支柱合同（2026-12-08，accepted 方向）

Owner 对内核路线的最终表述：**不需要与 opencode 的 Chromium 体系 1:1 对齐；需要的是场景覆盖——
普通常见网页能打开；有 tool 给 Agent 使用来访问页面；具备 debug 网页能力，让 Agent 能查问题、改页面。
扩展能力与渲染能力同样重要。** 据此锁定：

- **不选 CEF、不换 Electron**：内核一致性不是目标；为「1:1 Chromium」承担 +170MB、签名/公证与三端
  打包改造没有必要。macOS 用 WKWebView（与 Safari 同 WebKit，常见页面/登录/媒体兼容良好），
  Windows 的 Tauri WebView2 本身即 Chromium；Linux WebKitGTK。
- 架构按**两个同等重要的支柱**验收，缺一不可：
  1. **渲染支柱（人类）**：面板内原生真实视图覆盖常见网页场景（打开/登录/导航/滚动/选择/IME/手势/媒体），
     无投影、无帧延迟（§5、§10.3）。
  2. **扩展/调试支柱（Agent）**：对**同一个内嵌实例**提供一等 Browser Debug Bridge，使 Agent 不仅能
     navigate/click/type，还能**诊断与修改页面**并回读验证。

### 11.1 Debug/扩展能力合同（`EmbeddedBrowserDebug`，后端无关 trait 的一部分）

| 能力 | 合同（Agent 可依赖） | macOS WKWebView 实现 | 兜底/路由 |
|---|---|---|---|
| 导航/历史/标签 | navigate/back/forward/reload/tabs（§5.3/§10.2） | WKWebView 加载 + 导航委托 + 1:1 tab 视图 | CDP 后端 |
| 结构观察 | `snapshot`：可访问性树/精简 DOM（ref 代数，沿用 SNAPSHOT_JS） | 注入序列化脚本 + `evaluateJavaScript`（异步结果用 `window.__peers` 回调二次读取，§10.4） | CDP `Accessibility/DOM` |
| 执行脚本 | `evaluate(script, awaitPromise)`：返回 JSON；支持异步 | completionHandler + 回调桥处理 Promise | CDP `Runtime.evaluate` |
| Console 诊断 | `console_messages`：log/warning/error + 来源 | 页面注入 console 钩子（包装 console + window.onerror）经事件缓冲回传；原生侧不依赖 WebKit 私有协议 | CDP `Runtime.consoleAPICalled`/`Log`（无头/远程） |
| 网络诊断 | `network_requests`：URL/方法/状态/类型/耗时 | `WKNavigationDelegate` 导航级请求 + 注入 fetch/XHR 钩子覆盖页面内请求；资源级细节有限 | CDP `Network.*`（需要完整网络审计时路由 CDP 后端，同 session 无头） |
| 元素定位/高亮 | `highlight(selector/ref)`、`get_bounding_box`、`get_attribute/input_value/is_checked` | 注入脚本加高亮 overlay（DOM 覆盖层，属于页面内修改，可撤销）+ getBoundingClientRect | CDP |
| **改页面** | `mutate`：设置文本/属性/样式、插入/删除 DOM、注入 CSS、执行修复脚本；返回变更后快照 | 经 `evaluateJavaScript` 在页面上下文执行；所有变更记录为可回滚的 mutation 日志（便于「改完验证/撤销」） | CDP `DOM.*`/`Runtime` |
| 拾取/设计模式 | element pick（鼠标悬停高亮、点击取 selector/ref）、Annotate/Design 式改 CSS | 注入拾取脚本 + 原生视图 `before-input`/点击观测（参考 opencode picker 状态机与 §10.1 活动检测） | CDP 拾取 |
| 对话框 | alert/confirm/prompt 处理 | `WKUIDelegate` 运行 JS 面板委托 → 事件 + 自动/策略应答（§10.2） | CDP `Page.javascriptDialog*` |
| 截图/产物 | `take_screenshot`（视口/元素）→ artifact + fresh-screenshot 门 | `WKSnapshotConfiguration`（§10.2 隐藏 tab 限制） | CDP Page.captureScreenshot |
| 下载/文件 | 下载触发与保存 | WKDownload（macOS 11+）/导航委托 + 下载目录策略；能力有限时返回 typed 并路由 | CDP Browser.setDownloadBehavior |

约束：

- Debug 桥作用于**人类正在看的同一内嵌 tab**；Agent 的修改对人类可见（这正是「让 agent 确认能查问题、
  改页面」的闭环），并受 D10 租约/审批与 untrusted-data 边界约束；人工持约时 Agent 写入按 §10.1 被拒。
- 不允许为补齐 Debug 能力而在产品路径暗开第二个可见 Chrome；CDP 后端仅作为**同 session 的无头/远程/
  高级审计**后端，由 trait 路由，且在 UI 上明确「后台调试引擎」状态。
- 验收 Journey 必须包含一个真实「查问题→改页面→验证」闭环：例如打开一个含前端问题的本地/测试页，
  Agent 读取 console/DOM 定位、用 mutate 修正样式/文本/脚本、重新 snapshot 确认、人类在面板看到结果。

### 11.2 对切片计划的影响

- Slice-0 仍为原生嵌入反转门（§10.7），但 spike 同时验证 `evaluateJavaScript` 双向桥与一次 DOM 读取/修改。
- Slice 1（渲染支柱）：WKWebView 子视图 + 几何/遮挡/生命周期 + React 外壳导航 + 每会话数据隔离 + 快捷键。
- Slice 2（扩展支柱）：`EmbeddedBrowserDebug` 桥（snapshot/evaluate/console/network/highlight/mutate/pick/
  dialog/screenshot）+ 现有 6 个 Agent 工具接入 + 新增 debug 工具目录与 Capability 合同 + 租约互锁（§10.1）。
- Slice 3：CDP 后端收敛为无头/远程/高级审计；知识 invariant 与 architecture-modules 登记同批更新；Win/Linux 平台实现。
- 每个切片都以打包 macOS 运行时 Journey 为证据门；文档/测试/提交按簇落地。
