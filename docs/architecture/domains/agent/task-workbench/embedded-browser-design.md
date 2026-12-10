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

原 BrowserSession CAS 保留最近 32 项、最长 24 小时的控制回执，记录源 session、
原问题、动作、两端预期版本与规范目标。跨 session 替换后清除旧 handoff，但保留源
metadata 作为有期限的回读入口；原设备 reconciliation 在回执过期后清理已关闭且
无待决问题的入口。精确重试先解析回执，再核对原 Turn/attempt 和规范目标的现有
租约，不依赖旧可变 handoff，也不重新推进版本。目标已归还、关闭或换了问题时拒绝
旧回执。替换版本高于源与目标两个时钟，不能把目标版本重置为旧源的版本。
worker 前置核对同一规范结果，避免已确认的本地快速路径接纳被后续转移取代的回执。
这些回执不等于 worker 确认；界面仍须恢复原转移并完成 worker 核对后才能提交原决策。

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

## 7. 普通任务接管请求

> Status: accepted architecture；独立架构审查已通过，实现与原生证明尚未完成。承接用户已接受的同页操作结果，
> 补足原 `control-required` 事件没有可调用请求 Owner 的缺口。

已核对的事实：原 worker 在一次 Agent 动作后保留任务绑定；原生层会消费无 human
租约的输入。现有 Station 控制 CAS 必须引用一个真实 `ask_user` ToolCall；普通任务
没有该问题时不能创建接管。终态 Turn 也不允许通过旧问题重新取得任务控制。
证据是 `input.rs`、`browserSessions.changeControl`、`prepareBrowserHandoffTx` 与
`validateBrowserHandoffPending` 的实际调用关系；原生与正式结果仍须独立证明。

请求进入原 `agent_browser_session` 认证传输和 BrowserSession 路由；Station
`TurnService` 决定活动轮的介入边界，`ToolDispatchService` 创建原问题及事件，
`BrowserSessionService` 保留绑定、意图和控制 CAS。React 只投影请求与操作，
native monitor 只报告输入意图。用户动作先被消费，取得租约后不能自动重放。
原[所有权图](../task-browser-ownership.svg)中的 Owner 不变。

### 7.1 请求身份、状态与有限回读

共享合同先定义 `RequestBrowserHandoffRequest/Response`。调用方的 `intent_id`
与真实 `tool_call_id`、`approval_id` 分开。请求携带 conversation/session/tab、
已观察 lease version 和类型化来源预期。活动来源包含 Turn/attempt；保留页来源
不含历史 Turn。Station 从认证账号/设备、实际准入 Turn 与 browser dispatch/receipt
解析来源，不能用 BrowserSession 创建时的 TurnID 推断当前 attempt。歧义时拒绝，
不把活动请求自动改为保留页。复用已有问题须匹配当前 attempt、decision owner、
pending approval 和租约，不能仅按 tab 复用。

原 BrowserSession Owner 持久化规范摘要、revision、来源、接受时间、消费期限和
真实问题映射。摘要覆盖 actor/device、会话/标签、lease version、来源及经 Station
核对的 runtime snapshot/result consumer。每 session 一个未结束意图，同 ID 同摘要
回读，不同摘要冲突；另一个 ID 不能覆盖。状态为 `pending`、`waiting`、`human`、
`return_confirmation_pending`、`returned_but_undecided`、`closed` 或
`reconciliation_required`。响应/列表返回 revision、decision owner、canonical session
和问题映射；`pending` 不授权控制 CAS，RPC 取消不撤销已提交意图。

原 reconciliation 在消费/读取及既有周期扫描中检查期限、终态/替换的 attempt、
权限收缩和丢失的 host。活动意图最多等待 60 秒出现可恢复边界，过期关闭并返回
`boundary_expired`；未知副作用保持待核对，不重执行 Provider 或页面动作。
每 session 保留最近 32 项、最长 24 小时的结束摘要/结果，关闭后的读取保持同一期限。
BrowserSession 独立持久化单调 intent generation，不随 receipt 淘汰回退。请求须携带
已观察 generation，intent_id 的规范身份包含该 generation 与随机 nonce，摘要也覆盖
它。先匹配保留的 exact receipt，再核对新请求 generation；首次接受在原事务推进
generation。缺少 receipt 的旧 generation 返回 `replay_expired`，不能换 generation
重用同一规范 ID；新 ID 只可进入当前 generation。物理删除返回 `session_expired`。
未确认副作用不能因期限自动授予另一方控制。

### 7.2 direct-model 的原子介入

RPC 只接受意图，不调用缺少执行 generation 的 `lockTurnExecutionOwnership`
冒充执行锁。原 Turn Owner 返回 `not_pending`、`deferred`、`materialized` 或 `closed`。
它等待冻结批次 B 的全部真实 terminal receipts 和要求的观察/成果可用；
worker mutex 释放与 tabs metadata report 不能证明 B 已结算。

选择关联后继算法：原 continuation C 已被合法认领且尚未跨过 emission fence 时，
原 ToolDispatch 的 transaction-taking helper 在同一 Turn-first 事务核对
attempt、claim lease/fencing token、冻结 runtime、当前收缩后的权限和预算，分配
下一 iteration 的真实问题批次 Q，发布原 ToolCall/approval/handoff，保存 B/C → Q
的来源关联，标记意图 waiting，并完成 C 而不发出 Provider 请求。失败全部回滚；
成功后原 resume 不再 release C。Q 沿原 ToolDecision/continuation 恢复，是唯一
后续 emission Owner，不另建 continuation runner。

不可变 B/C → Q 关联由原 Q ToolBatch 保存，生命周期与 Q 的消费历史一致。
有限 BrowserSession intent receipts 只负责请求回读，不作为后续上下文的来源仓。

B 的调用、结果、consumer、数量及消息来源不变。原 boundary/direction validator
只沿合法 B/C → Q 关联接纳 B 尚未消费的 directions，不放开任意旧批次。Q 的
continuation 组装 B 的原结果、Q 的真实回答和按 seq 排列的 directions，在原提交
中消费 directions 并设置 emission fence；事件沿原序列与去重 Owner 发布。

`ResumeReadyToolContinuation` 在 Provider 准备前消费，
`commitContinuationDirections` 在 emission 提交时再检查竞态，
`processToolCalls` 在零工具结果的继续/完成分支检查意图。Provider 已发出时等待
真实结果及其新冻结批次结算，不重放请求。正常最终回答、完成 Hook、预算耗尽、
取消或替换不再有可恢复边界时关闭活动意图，用户可用新 ID 申请保留页；
unknown-effect 批次进入待核对，不能制造完成回执或批准接管。

### 7.3 native CLI 的原回调等待

WKWebView renderer 与 native CLI consumer 是独立维度。CLI 不走 direct 后台
continuation claimant。活动请求核对真实 CLI session/attempt，在
`executeExternalRuntimeTurn` 原 ToolDispatch callback 中、原结果结算而尚未
交还 CLI 时取得该原 callback 的控制等待所有权。

原 `dispatchCallerOwnedTool` 使用 consumer 专属的关联问题批次，来源为 Station
control interruption，关联真实 callback、原批次和 runtime snapshot；不能伪称
CLI 发出了 ask_user，也不能构造 wire call ID。真实回答由同一 callback 等待/
消费，归还后向原 CLI 交付原工具结果一次。失去 callback custody 则关闭活动请求，
保留真实结果/未知状态，交原取消/恢复 Owner 处理；不换 direct consumer，不重启
ExecuteTurn/Provider。没有可验证边界立即返回 `runtime_boundary_unavailable`，
不能永久 pending。Hooks 保留原私有 consumer，不作为介入适配器。

### 7.4 保留页预留与归还确认

保留页使用原 BrowserSession CAS，decision owner 为 `retained_browser`，不引用、
锁定或修改历史 Turn/attempt/ToolCall。锁序为 Conversation → BrowserSession；
活动请求/投影/取消保持 Turn-first，不能持 BrowserSession 等 Turn，也不能在
Conversation 锁下等待活动 Turn。

接受保留页请求时确认没有 Running、WaitingLocalTool 或已认领 successor，并创建
原 BrowserSession-owned reservation。它从接受持续到 worker 确认归还或资源关闭，
覆盖待接管、人类持约及归还不确定；不能只检查 lease==human。原 `Admit` 立即启动、
`AdmitNext` FIFO 认领和 process 来源晋升共用该谓词。新输入仍进入原有界队列，
保留身份/内容/位置；process-exit 事实仍记录。同会话任一 reservation 均暂停
successor，归还一个 session 不释放其他 session。
最后一个 reservation 释放后，普通立即 Send 还须确认没有更早 pending entry；
否则继续进入原 FIFO，不能赶在 AdmitNext 前越过原队列头。原显式重排/Run Now
保留自己的优先级合同，但不得越过 live reservation。upstream 的 QueuePaused、
QueueRunNextEntryID 和事务外 promotion preparation 都不是 browser hold 的替代品，
最终认领事务必须重验同一 reservation 谓词。

每次 retained CAS 按相同锁序重验 reservation/successor。Station return CAS 更新
租约/generation/fresh-screenshot，保留 `return_confirmation_pending`。worker 核对
原请求/revision/decision owner/lease receipt 后，经同 Owner 确认 API 提交精确版本，
这次持久确认才释放预留并唤醒队列。事务中不等网络，确认丢失回读重试。
关闭 tab、撤权、过期请求、worker restart/unknown host 沿原 reconciliation 结束或
要求恢复；不确定 live host 的预留不能靠超时静默释放。

### 7.5 worker 准入和原 decision 恢复

native Owner 区分 agent_bound、确认租约、busy-unbound human 操作、pending intent
和 unknown execution；忙碌但未绑定的输入不创建任务问题。input 意图和显式按钮
调用持久 `browserSessions.requestControl`，按原 session 解析 conversation，不用
当前 Topic。AppKit 只消费事件并报告，取得 human 后不能重放被消费的物理输入。

原 SessionHandle 在等待长操作 mutex 前记录带 session/tab/lease/intent/revision 的
pending gate，阻止后续批次 browser 准入，许可经 Station 核对的原冻结批次成员、
原操作、metadata、成果、receipt recovery、控制事务及归还后的 fresh screenshot。
Provider 在途时只能由原 Station 边界绑定实际结果批次，客户端不猜 batch ID；
不为原 sibling calls 制造失败。FencedExecutor/LiveReceiptReporter 在 bridge guard
释放后提交 signed terminal receipt，物化必须等它们，report_tabs 不是 terminal。

本地 pending 在持久终态或明确 reconciled 前保持；取消 future/响应丢失/panel
卸载不能清除。成功回执核对 actor/Station epoch、原 conversation/session/tab、
intent/revision、真实问题映射、decision owner、动作、租约和版本。worker restart
不能把丢失的原生页恢复为可控页，晚回调按原身份拒绝。

active return 保留两步：原 changeControl(return) 确认浏览器归还，再由原 ToolRuntime
提交真实 approval 的 browser_returned。第二步失败显示 returned_but_undecided，
只重试原 decision，不能再次 transfer 或另建 Turn。结束/拒绝仍沿 ToolDecision；
retained return 只确认 reservation，不调用 ToolDecision。

### 7.6 验证条件

原 Journey 从没有预设 ask_user 的活动任务开始，覆盖原子 B/C → Q、真实 CLI
callback 或明确边界不可用、长操作/整个多工具批次结算、保留页与立即 Send/FIFO/
process 来源/多个 session 竞争、归还确认丢失、原 decision 重试、同 ID 回读/摘要
冲突/有限 replay、Topic/账号切换和 Station/worker 断连。每例核对真实问题/attempt
或 retained owner、native 新输入、网页接收、signed receipts、CAS 版本和 fresh
screenshot。PostgreSQL 行锁和原生页面效果各需运行证据，SQLite/source checks
不能冒充这些证明。
