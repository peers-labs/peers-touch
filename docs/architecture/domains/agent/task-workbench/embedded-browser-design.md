# 工作台内嵌浏览器

> Status: accepted direction（Owner 2026-12-08 的双支柱要求）；实现和当前源码原生验收仍在进行。
> Owner: Agent / Desktop。承接 Task Workbench 的 session、tab、租约与产物合同。
> 设计输入：[业界参考分析](embedded-browser-reference-analysis.md)、[D11](decisions.md#d11-工作台-browser-改为面板内内嵌原生-webview)。

## 1. 用户结果与平台范围

用户在工作台直接浏览网页，Agent 访问、诊断和修改用户看到的同一标签页。渲染与调试是同等重要的要求：
只接入原生网页或只提供六个旧 browser 工具都不能交付这项能力。

macOS 产品路径采用 WKWebView，网页由内核直接合成到 App 窗口，原生处理滚动、文本选择、IME、链接、
表单和媒体。React 只渲染标签栏、地址栏和空态。产品面板不使用截图帧作为网页，也不另开系统 Chrome。
Owner 已明确内核无需与 opencode 的 Chromium 一致，因此不引入 CEF，不更换 Electron。

显式 `PT_BROWSER_HEADLESS=1` 以及现有 Linux/CDP 消费者保留 Chromium 后端。一个 session 创建时确定
后端，生命周期内不暗开第二个引擎。Windows、Linux 的原生嵌入需各自实现和验收；macOS 证据不代表三端。

## 2. 所有权与调用关系

| 对象 | 唯一 Owner | 事实来源 |
| --- | --- | --- |
| 标签栏、地址草稿、面板布局 | 共享 BrowserSurface / Desktop store | 本机交互状态 |
| session/tab、generation、控制互斥 | Rust `application/browser` | 存活 worker |
| task/turn/device/account 绑定、持久租约与回执 | Station 既有 BrowserSession / CapabilityAuthority | 认证 RPC、CAS |
| WKWebView、委托、输入 monitor、几何与数据仓 | Rust `application/embedded_browser` | AppKit 主线程句柄表 |
| Agent 工具定义 | `packages/agent-tool-contracts/catalog.json` | Station 生成投影、Desktop 编译同一资产 |
| 调试执行 | `browser/debug_tools.rs`、`agent_tools.rs` | 同一 tab 的执行与 Station 回执 |

![Task Browser ownership](../task-browser-ownership.svg)

共享外壳经 Desktop store 调用原 Browser worker；几何直接投影到原生视图。
Agent bridge 在同一 worker 控制锁内执行页面动作、观察和原 Station 回执。
显式 CDP 消费者由 session 的既定 backend 执行，不经过第二个产品页面。

不另建 BrowserLeaseCore、工具注册表或第二套 tab 身份。既有 `SessionHandle.control` 覆盖完整 Agent
动作、观察、截图存储及 Station 回执；原生层只处理视图与页面。

## 3. 原生渲染与生命周期合同

`BrowserViewport` 根据 worker 的 `engine` 选择原生槽位或显式 CDP viewport。原生槽位上报：

```json
{
  "sessionId": "brows-…", "tabId": "tab-…", "owner": "mount-…", "revision": 42,
  "bounds": {"x": 20, "y": 100, "width": 600, "height": 500, "scaleFactor": 2, "visible": true}
}
```

坐标是主 React WebView 内的逻辑点。Rust 使用实际 shell 与 parent 的坐标转换，处理翻转原点；
DPR 仅供校验，WebKit 自行渲染 backing pixels。ResizeObserver、scroll、resize、遮挡变化和一秒心跳
更新 frame；owner/revision 拒绝旧挂载的延迟 bounds/detach。三秒心跳过期隐藏视图。
可见活动槽位使其他原生 tab 隐藏，切换不重载网页。

原生兄弟视图不受 CSS z-index 管理。React 模态、重叠的 `.pt-overlay`、面板折叠、tab 切换和卸载
都隐藏原生视图；tooltip 不触发全页隐藏。崩溃回调先隐藏页面，再发错误事件，只有显式 reload 恢复。
现有 antd 模态也参与遮挡检测。错误和崩溃保留在 worker 的 tab 元数据中，
面板卸载或隐藏标签不能丢失错误；旧挂载清理诊断不能写入新标签的错误呈现。
导航委托与一秒状态回读更新 URL、标题、历史和 loading，延迟回调不能复活已关闭 registry 项。

每个 tab 对应一个 WKWebView。同一 session 的 tab 共享 UUID 隔离的数据仓，与 shell 和用户默认仓分离。
`target=_blank` / `window.open` 使用 WebKit 给出的 configuration 创建同 session 新 tab；前端选中该 tab。
tab 关闭拆除委托、monitor 和原生子视图。最后一个 tab 关闭才删除数据仓，WebKit 确认前保留清理所有权；
删除失败仍可重试。session registry 只在原生清理与目录删除成功后移除。
UUID 数据仓要求 macOS 14；host readiness 与分配入口均检查系统支持，旧系统返回不可用，
不静默换成产品 CDP。未完成注册的 native allocation 保持回滚 guard，取消时按原身份清理。

App 退出先保留 AppKit 事件循环，异步等待 browser shutdown，再发起最终退出。清理失败时保留 App，
记录错误供再次关闭；禁止在主线程等待需要主线程完成的 WebKit callback。
退出先关闭创建入口并等待已开始的分配，再清理 registry 和尚未注册的原生资源。
退出失败恢复创建入口；不能用一次 registry 快照代替资源清空确认。

原生焦点下的 Cmd+L/W/R/T、Cmd+Shift+T、历史与 tab 切换快捷键转发到共享 BrowserSurface 的公共动作。
Cmd+W 关闭浏览器 tab，不能意外关闭整个 App。

## 4. 控制、取消与失败

原生 NSEvent monitor 阻止未取得 human 租约的输入，发接管意图事件；Station CAS 成功后才放行。
Agent 在 human 持约时被原 worker 拒绝。归还使旧 ref 失效，并要求新的截图。页面的 DOM、日志与网络
内容均为 untrusted data，网页不获得 Tauri bridge 或设备能力。
转移请求和已确认租约分别保存；RPC 失败或结果未知时阻止新操作，不能提前赋予 human 输入。
回执必须匹配原 session、request、tab、操作状态、租约和 Station 版本。

签名 dispatch 提供 deadline，原 worker 提供 Stop。取消丢弃实际 operation future；尚未开始的主线程
排队动作检查 receiver 已关闭并跳过。CDP 可确认 `stopLoading` 与 `Runtime.terminateExecution`。
WebKit 公共 API 只能停止加载，不能证明任意 JavaScript 已终止。原生取消、评价超时或 callback 丢失
返回 `BROWSER_STOP_UNCONFIRMED`，保留不确定状态并阻止后续 Agent 修改，直到显式导航替换文档或 reload。
worker 的直接修改入口和 Debug 均检查这个状态。恢复须核对原导航的 commit/finish 与递增文档 revision；
provisional failure、无操作历史和同文档导航不能证明旧脚本已离开文档。
不能把停止加载写成“JS 已停止”，也不能自动重放未知副作用。
导航票据由主线程 Owner 分配单调身份，并在有界结果日志可查询期间保留 WKNavigation。
原生地址只用于回调映射；地址复用不能命中旧结果，重复 didStart 不能重置同一次导航。
状态查询超时、初始 dispatch 结果丢失与内部等待超时均先同步限制原 tab，再尝试停止加载；
既有标签的导航取消也保留这个限制。

隐藏原生 tab 的截图返回 `BROWSER_VIEWPORT_HIDDEN`；先展示同一 tab 再截图。这个限制不能通过第二个
浏览器规避。截图继续走原 artifact source、哈希、generation 和 fresh-screenshot 回执。

## 5. 同页 Debug 工具合同

六个既有工具继续使用原 `browser.observe` / `browser.interact` v1 授权。新增调试能力通过独立的
`browser.debug.observe` / `browser.debug.interact` v1 manifest 注册；旧授权不自动扩展。
Station 方法分组与执行回执同时核对 source、capability ID 和 version。

| 工具 | 同 tab 行为与边界 |
| --- | --- |
| `browser_evaluate` | `callAsyncJavaScript` 在 page world await Promise，返回有界 JSON；任意脚本不承诺自动撤销 |
| `browser_console_messages` | document-start console、error、unhandledrejection 缓冲；来源仍不可信 |
| `browser_network_requests` | fetch/XHR 的 URL、方法、状态、耗时及 resource timing；无完整拦截、headers、body |
| `browser_locate` | 唯一 selector 或当前 generation ref，返回属性、文本、值、勾选与 bounding box |
| `browser_highlight` | 可移除 DOM 高亮；不引入 App 能力 |
| `browser_mutate` | 一次 text/attribute/style/insert/remove/inject_css，回读验证，返回 mutation_id |
| `browser_rollback` | 同文档按逆序撤销，保留原 DOM 节点与 listeners；导航后旧日志失效，最多 50 项 |
| `browser_pick` | native document-start window capture 拦截激活后选一个元素，result/stop 才释放多击拦截；有子 frame 或 lazy CDP 明确 unsupported；后来创建的 frame 激活先阻止再报告不支持；人类点击需 human 租约 |
| `browser_dialog` | native sheet；Agent 可预设一次 accept/dismiss/prompt 文本，默认 dismiss 并留记录避免 Turn 死锁 |
| `browser_history` / `browser_tabs` | 原生历史和同 session 标签；model 工具不能关最后一个 tab |

WebKit 无完整下载和网络拦截合同。这些能力不能在同产品 session 中静默转到另一个 CDP 页面；
未实现请求返回明确 unsupported。CDP 明确消费者保留现有能力，不能冒称 embedded 支持。
CDP 的页面诊断钩子从首次 Debug 调用开始，无法补录此前 console。
首次 evaluate 也先安装钩子。修改执行前先使旧 generation 失效，报错、过大或无法编码的结果
不能恢复旧 ref；结构化 style 撤销恢复完整内联声明及原属性是否存在。
对话框区分持约的人类事务和 Agent 事务，地址栏导航持锁不等于 Agent 所有权。
pagehide 与缓存 pageshow 清除旧 mutation IDs、Picker 和高亮，不自动撤销已应用修改。
新标签导航未发布结果前保留实际标签的动作 guard，取消时同步限制该标签并按原身份停止加载；
内部导航等待超时也保留未知状态，不能留下可继续提交的未完成加载。
子页面握手前只拦截真实用户激活，保留普通内联脚本的初始化和表单动作；
握手后开启的 Picker 继续拦截用户激活并报告 frame 不支持。拾取器不暂停页面脚本。

## 6. 验证与交付条件

Slice-0 提交 `a74c22fca` 的 release spike 已证明 WKWebView 能嵌入同级原生视图、直接渲染百度并拆除。
该历史证据仅支持路线，不能替代当前完整实现的输入、租约和调试验收；临时 spike 已被产品槽位替换。

源码检查运行 Desktop `pnpm run check`、browser Rust 测试、前端 session/geometry 回归、共享工具生成检查、
Station 授权分组测试和实际 page bridge 行为回归。它们属于 SOURCE_CHECK。

产品验证必须从既有 `browser_dock_input_journey.py` / `native_agent_runner.py` 增强原生分支。
保留真实 native pointer/key、网页服务器接收、Station 绑定及同任务接管断言；用原生窗口像素证明
WKWebView 被展示，不能以 DOM/API/截图 baseline 代替真实页面输入。
还须覆盖：常见网页、IME/选择/滚动、历史、popup、快捷键、几何/遮挡、关闭清理，以及真实 Agent
“读 console/DOM → 修改页面 → 再观察 → 人类看到 → 撤销”。

每次运行明确 development 或 formal acceptance policy，绑定当前 commit/workspace digest。
共享用户 GUI 的功能证据不能伪称隔离 Native Cell 的正式 Acceptance。未运行的条件保持 UNPROVEN。
