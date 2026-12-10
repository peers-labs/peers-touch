# 内嵌真实浏览器 — 外部参考实现分析

> **Status**: evidence input（DESIGN 阶段产物，2026-12-08）
> **Purpose**: 为「Workbench Browser 从 CDP 截屏投影改为面板内原生真实浏览器」提供业界做法证据。
> 本文是设计输入，不是设计本身；Peers 因 Tauri/Rust、Station 归属、proto-first、三端分层而允许 diverge。
> 证据分级：`verified_fact`（读到的源码/官方文档/本机文件）、`inference`、`hypothesis`。

## 1. 问题边界（来自 Owner 2026-12-08 指令）

Owner 明确：面板里的 Browser「要的是 browser 和访问网页没区别，不是系统浏览器的投影」；
过渡期产品路径**不再弹出独立系统 Chrome 窗口**。当前实现是 CDP screencast 镜像 + 输入坐标转发
（`apps/desktop/src/components/agent/workbench/browser/BrowserViewport.tsx` 的 `<img src=dataUrl>`
与 `sendMouse/sendKey`；Rust `application/browser/mod.rs` 用 chromiumoxide 拉起系统 Chrome）。
该形态的物理本质是远程画面投影，必然存在帧延迟、JPEG 压缩、坐标映射、IME/选区/手势差异。

## 2. 业界两类拓扑

| 拓扑 | 人类面板载体 | Agent 如何操作同一页面 | 代表 | 与「无差别访问网页」的符合度 |
|---|---|---|---|---|
| **A. 内嵌原生 WebView，人机同一实例** | 应用内嵌入真实浏览器内核视图（Electron `WebContentsView`/`BrowserView`=Chromium；Tauri 子 WebView=系统 WKWebView/WebView2/WebKitGTK），原生渲染与输入 | 对同一 WebContents/WebView 暴露 CDP 或自动化/JS 桥（navigate/click/type/snapshot/evaluate） | Cursor 内置浏览器（`cursor-ide-browser` + CDP）、多数原生 AI IDE、VS Code Simple Browser | **完全符合**：面板就是浏览器本身，原生滚动/选择/IME/手势 |
| **B. 独立自动化浏览器 + 画面投影** | 受控的 Playwright/CDP Chromium 或云端浏览器，面板显示截图/流并转发输入 | Agent 直接驱动该 CDP 实例；人类经投影接管（租约） | Devin/Manus 等云端 Agent、Trae `TRAE-browseruse-external`（外部 Chrome + CDP）、Peers 现状 | 不符合 Owner 要求：是投影/远程桌面感 |

### 2.1 Cursor（verified_fact，官方 release notes + 社区）

- Cursor 内置浏览器是 **sandboxed webview-based browser tool + CDP**（`cursor-ide-browser`），
  工具面为 navigate/click/type/scroll/screenshot/snapshot/Runtime.evaluate/network（Cursor 论坛与
  Clawbrowser 分析均描述其 CDP 本质；Cursor 官方 Release Notes 有 Browser Annotate/Design Mode、
  子 agent 浏览器可经 Task 卡 “Show” 在 **browser panel** 打开同一浏览器）。
- 关键模式：**Agent 与人类面板共享同一个浏览器实例/tab**；Agent 用 CDP 驱动，人类在面板原生查看/接管。
- 证据链接：cursor.com/docs/release-notes（Browser / Watch a browser subagent's browser）、
  forum.cursor.com `Built-in Browser: CDP ... cursor-ide-browser + CDP`。
- `inference`：Cursor 基于 Electron，内嵌 Chromium WebContents 可天然开 CDP；Peers 基于 Tauri
  （系统 WebView），没有自带 Chromium，因此同一实例的 Agent 桥需要走 WebKit/WebView2 自动化或 JS 桥，
  不能照搬 chromiumoxide 直连。

### 2.2 Trae CN（verified_fact，本机内置技能与插件清单）

- 插件 `~/.trae-cn/plugins/trae-remote-official/browser/1.0.4/.trae-plugin/plugin.json`：
  `name=browser`，description「AI-driven built-in browser automation / 用 TRAE 内置浏览器自动完成网页操作」。
- 内置技能 `~/.trae-cn/builtin/baseline/trae/buse/skills/TRAE-browseruse/SKILL.md`（v1.0.3, 2026-10-13）
  定义工具集 `browser_navigate/back/tabs/snapshot/take_screenshot/click/type/fill/hover/scroll/press_key/
  evaluate/network_requests/...`，带 `viewId`（省略=最近 tab）、`browser_tabs` 用 positional index、
  `browser_navigate({url,newTab,position:"active"|"side"})`——`side` 即侧边浏览器面板，
  多 tab 经 viewId 共享。
- 同目录另有 `TRAE-browseruse-external`（外部 Chrome + CDP）技能，对应拓扑 B，用于需要本机 Chrome
   profile/扩展的场景。
- `inference`：Trae 产品主路径是「内置浏览器 + 工具共享 tab + side 面板」，外部 Chrome/CDP 是备选；
  这与 Owner 对 Peers 的取向一致：产品路径用内嵌真实浏览器，CDP/外部 Chrome 退为可选/无头后端。
- 未在本次读取到 Trae 内置浏览器的渲染进程实现（闭源插件），其面板是原生 WebView 还是 CDP 流
  无法从本机文件确证（`hypothesis`，不作为 Peers 架构事实）。

### 2.3 Tauri / wry 平台能力（verified_fact，官方文档 + 本仓 Cargo.toml）

- Tauri v2 可向现有窗口添加**子 WebView**：JS `new Webview(...)` 与 Rust `tauri::webview::WebviewBuilder`；
  向现有窗口挂子 webview 的能力在部分 2.x 版本受 `unstable` feature 保护
  （v2.tauri.org.cn JavaScript webview 参考明确标注 `tauri` crate `unstable` feature）。
- 本仓 `apps/desktop/src-tauri/Cargo.toml`：`tauri = "2.12.2"`，features 仅
  `image-png/protocol-asset/tray-icon/macos-private-api`，**未启用 `unstable`**；
  但 macOS 目标已直接依赖 `objc2-web-kit = 0.3.2`（features 含 `WKWebView`、`WKSnapshotConfiguration`）
  与 `objc2-app-kit`（含 `NSView/NSWindow/NSLayoutConstraint` 等），且
  `src/application/window_presentation.rs` 已有把 Tauri 主 WKWebView 取为 `Retained<WKWebView>`
  并做快照/几何处理的先例。
- 结论（verified_fact + inference）：macOS 切片可**直接用 objc2 创建 WKWebView 作为主窗口内容视图的
  子 NSView**，自行同步 frame、导航委托、`evaluateJavaScript`、`WKSnapshotConfiguration`，
  无需启用 Tauri unstable、无需新增内核依赖；Windows/Linux 再分别用 WebView2 / WebKitGTK
  （Cargo 已有可选 `webkit2gtk` 与 acceptance webdriver feature）或评估 Tauri 子 WebView。

## 3. 架构映射表（参考 → Peers 目标 →  divergence 理由）

| 业界机制 | Peers 目标方案 | divergence / 理由 |
|---|---|---|
| Electron 内嵌 Chromium + 天然 CDP 共享 | macOS 内嵌原生 WKWebView 子视图；Agent 经 Rust `EmbeddedBrowserHost` 桥（导航/JS 观察/动作/快照）驱动同一实例 | Peers 壳是 Tauri 系统 WebView，不捆绑 Chromium；不引入 CEF 重型依赖；CDP 富能力由保留的 chromiumoxide 后端承担无头/远程场景 |
| Cursor/Trae 人机共享 tab/viewId | 保留 `browser-sessions` 的 session/tab/device/task/turn/租约/回执合同，把 session 的渲染载体从「CDP Chrome + 帧」换成「内嵌 WebView」 | 合同与 Station 归属不变（符合 accepted task-workbench v2.0 的 Browser attachment 语义），只替换设备本地呈现/执行后端 |
| 面板原生交互 | React 只保留标签栏/工具栏（地址、前进后退、刷新、标签），视口区域由原生 WKWebView 覆盖；删除 `<img>` screencast 与鼠标键盘坐标转发作为产品主路径 | 消除帧延迟/压缩/坐标映射/IME 差异，达成「和访问网页无差别」 |
| 外部 Chrome/CDP 用于特殊场景 | 保留 `application/browser` chromiumoxide 模块，作为 headless CI/验收、远程设备/Station attachment、以及 WKWebView 桥暂不具备的 CDP 能力后端；产品工作台不再弹出可见系统 Chrome | 不删除已验证的 CDP 资产与测试；按 D05「共享能力按真实消费者判定」保留真实消费者 |
| 云端 Agent 投影（Devin/Manus） | 不在本地方案采用；Mobile/远程 Cell 的浏览器仍可走 CDP/流 | Peers 三端分层与设备 attachment 模型允许远程后端存在，但 Desktop 产品面板是原生内嵌 |

## 4. 对目标设计的约束输入

1. 中央质量主张「面板内浏览器与直接访问网页无差别」必须用**打包后的原生运行时 Journey** 证伪
   （原生滚动/文本选择/IME 输入/手势/媒体、输入到呈现延迟、与 Safari 同 URL 对比），单测与 tsc 不能证明。
2. 几何同步是主要工程风险：React 视口容器尺寸随分栏拖拽、窗口缩放、标签栏换行、面板折叠/切换变化；
   需要 ResizeObserver + 窗口 resize 的有界上报与 Rust 主线程 frame 设置，并处理 Retina scale 与
   坐标系翻转（NSView 左下原点 vs CSS 左上原点）。
3. 原生子视图位于 Tauri React WebView 之上，只能覆盖视口矩形；工具栏/标签栏必须留在 React 层且在该矩形之外，
   避免原生视图盖住 React 控件；面板隐藏/关 tab/切会话必须隐藏或拆除原生视图并释放 WKWebView。
4. Agent 与人类同一实例意味着控制租约/人工接管语义仍需成立：Agent 动作经同一 host 桥执行，
   人类直接操作原生视图时 Agent 的观察需重新 snapshot/DOM 读取（沿用 design.md L75 的归还后重新观察）。
5. 跨平台一致性分阶段：macOS 先交付 Owner 当前机器的完整体验；Windows/Linux 以同一
   `EmbeddedBrowserHost` trait 补平台实现，不在 macOS 切片里假装跨平台完成。

## 5. 三家深读对照（2026-12-08，verified_fact）

| 产品 | 壳/内核 | 面板浏览器载体 | Agent 与人类是否同一实例 | 关键证据 |
|---|---|---|---|---|
| **VS Code** | Electron（内置 Chromium） | 旧 **Simple Browser** 是 webview 内 `<iframe>`，受 X-Frame-Options/登录限制（Google/GitHub/StackOverflow 打不开、无法认证）；**2026-01 v1.109 推出新 Integrated Browser(Preview)**，改为真实内嵌浏览器，「browse any page, just as you would in a regular browser」，数据存储范围可选 global/workspace/in-memory | Agents 窗口目前「agent 还不能直接打开 integrated browser」（Preview 限制），可经命令/run menu/localhost 链接打开 | code.visualstudio.com/updates/v1_109；code.visualstudio.com/docs/agents/agents-window；Webview API 文档（webview≈受控 iframe） |
| **Cursor** | Electron（内置 Chromium） | `cursor-ide-browser` 真实内嵌浏览器面板（CDP），有 Annotate/Design Mode；子 agent 的浏览器可经 Task 卡 “Show” 在 browser panel 打开同一浏览器 | 是：Agent 工具（navigate/click/type/screenshot/snapshot/Runtime.evaluate）经 CDP 驱动面板同一 WebContents | cursor.com/docs/release-notes；forum.cursor.com `Built-in Browser: CDP ... cursor-ide-browser + CDP`；Cursor CDP 性能讨论 |
| **opencode** | Electron（`packages/desktop`，electron 类型 + 主进程插件宿主） | 内置 browser 是 GUI 插件 `packages/gui-plugins/src/browser/`：每个 tab `new electron.WebContentsView({ webPreferences:{ partition, contextIsolation:true, sandbox:true, webSecurity:true, focusOnNavigation:false } })`（chromium.ts:214-228），经宿主 `options.embeds.create(view, win)` 挂到面板并同步可见性（chromium.ts:555-560），`view.setBounds` 给几何（:554） | 是：对同一 `view.webContents` 建 CDP（`createCdp`，import devtools-protocol）供 Agent；CDP `Page.javascriptDialogOpening`→对话框状态机；`before-input-event` 在原生视图边界路由 Cmd+R/Escape/缩放/DevTools 拾取（:232-269）；网络经 `network.attach(contents)`；每 tab `partition` 做数据隔离 | 本地源码 `~/Documents/Projects/agent-repo/opencode/packages/gui-plugins/src/browser/chromium.ts`、`renderer.tsx`、`packages/plugin-browser/package.json`（"OpenCode's desktop browser plugin"）、`packages/gui-plugins/AGENTS.md` |

**对 Peers 的直接映射**：opencode 的「`WebContentsView` 每 tab 一个真实视图 + 宿主 embed 几何/可见同步 +
`setBounds` + 原生 `before-input-event` 快捷键路由 + 每会话 `partition` 数据隔离 + 同一 WebContents 上 CDP 给 Agent」
与本设计 §5/§10 的合同逐条对应；唯一内核差异是 Peers 用 Tauri 系统 WKWebView（objc2 子 NSView）而非 Electron
捆绑 Chromium，因此 Agent 桥用 WK `evaluateJavaScript`/快照替代 CDP（CDP 保留给无头/远程后端）。
VS Code 从 iframe Simple Browser 迁移到真实 Integrated Browser 的官方理由（iframe 无法登录、被 X-Frame-Options
拦截、体验不等同普通浏览器）与 Owner 对 Peers 的判定完全一致，构成「不要用 iframe/webview 套网页、要原生真实视图」
的行业佐证。
