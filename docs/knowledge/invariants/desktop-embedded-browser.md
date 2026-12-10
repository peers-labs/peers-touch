---
kind: invariant
title: Native task browser keeps one page and one control owner
status: active
owns:
  - apps/desktop/src-tauri/src/application/browser/
  - apps/desktop/src-tauri/src/application/embedded_browser/
  - apps/desktop/src/store/browserSessions.ts
  - apps/desktop/src/components/agent/workbench/browser/
  - apps/desktop/src-tauri/src/interface/tauri_commands/browser.rs
  - apps/station/app/subserver/agent/service/browser_session_service.go
  - apps/station/app/subserver/agent/infrastructure/persistence/browser_session.go
  - model/domain/agent/browser_session.proto
referenced-by: []
related:
  - docs/architecture/domains/agent/task-workbench/embedded-browser-design.md
detected: 2026-12-09
owner: desktop-agent-runtime
review-cadence: on-change
next-review: 2027-03-09
---

# Native task browser keeps one page and one control owner

macOS 的产品 Browser 直接呈现 WKWebView。Agent、native input 和截图必须引用
同一 worker session/tab；不能把人类视图改为截图投影，或在调试时另开 Chrome。
显式 headless/CDP 消费者保留自己的既有后端，不冒称原生视图。

几何来自 React 槽位，旧 owner/revision 不得覆盖新挂载。模态遮挡、卸载、
过期心跳和崩溃必须先隐藏原生视图。切 tab 保留页面，关 tab 才释放视图。
同 session 的 tabs 共享隔离 UUID 数据仓，shell 与不同 session 不共享。
最后一个视图移除后，数据仓删除确认前仍保留清理所有权；失败不能伪称关闭完成。
UUID 数据仓在 macOS 14 起可用，readiness 和分配都须检查系统支持。
创建回滚 guard 持续到 registry 接手。退出关闭创建入口、等待正在分配的页面，
并清空未注册 native inventory；失败恢复入口，不能漏掉取消的创建。

控制互斥与 Station CAS 仍归原 browser worker。新增 Debug manifest 不能扩展
旧 Browser 授权，Station 的方法分组和执行回执须保留原 source/version。
所有页面内容为不可信观察，网页不得获得 Tauri IPC。
控制转移 pending 不等于 human 租约。真实 Station 回执确认前阻止页面输入和新 Agent 动作；
失败按原请求重试，回执须匹配 session/request/tab、操作、租约与版本。
原 CAS 的控制回执在源 session 中有限保留（32 项、24 小时），跨 session 替换不能
删掉唯一的原请求回读身份。重试先解析回执，再以 Turn-first 顺序核对原 attempt、
问题和规范目标。规范目标的版本、handoff 或状态已变时拒绝旧回执；worker 已确认
快速路径也须先核对当前 Station 结果。替换版本高于两端时钟，不能回退目标版本。
原设备 reconciliation 只清理回执过期且已关闭、无待决 handoff 的源 metadata。
原 Q ToolBatch 保留不可变 B/C → Q 来源关联。上下文、direction 和 media reader
不得依赖有限 BrowserSession intent receipts；请求回读过期不能删除未消费的批次来源。

停止加载不证明任意 JS 已停止。原生未知执行结果返回
`BROWSER_STOP_UNCONFIRMED`，后续 Agent 修改须等待显式 reload；禁止自动重放。
直接 worker 和 Debug 入口同样执行这个限制。只有原导航 commit/finish 及递增文档 revision
证明恢复；加载结束、provisional failure 和同文档导航不能解除未知结果。
任意 evaluate 不承诺撤销，结构化 mutate 才有同文档、逆序、有限日志的回滚。
执行前失效旧 generation，报错或结果过大也不例外。Style undo 恢复完整内联块及原属性存在性。
Picker 必须在 document-start 的 window capture 先于站点处理激活事件；
lazy CDP 拒绝该能力。持有人类租约的地址栏导航可展示 native dialog，不能把忙锁当作 Agent 事务。
Picker 在 result/stop 前保留激活拦截，双击不能穿透。有 frame 的页面拒绝 start，
后创建的 frame 在顶层握手前拦截真实用户激活，普通脚本初始化继续执行；
握手确认 Picker 开启后仍拦截用户激活并报告 frame 不支持。Picker 不承诺暂停页面脚本。
pagehide/cache pageshow 清除旧 undo IDs、Picker 和高亮，不重放或自动撤销已应用修改。
新标签及既有标签导航取消均按实际 tab 保留未知状态；
导航内部超时、状态查询超时及 dispatch 结果丢失都先同步阻止后续修改，再尝试停止加载。
导航票据使用主线程单调 occurrence 身份，原生对象保留到其有界结果过期；
WebKit 地址仅用于委托映射，不能作为异步票据身份。

## How to verify

Desktop `pnpm run check`, Rust browser/geometry regressions, page-bridge
behavior tests, and Station `TestBrowserCapabilityToolGroupKeepsOriginalAuthority`
plus shared generated checks. These are source evidence. Real native input,
page-server receipt, same-task lease, same-page Debug, native pixels, occlusion
and cleanup must pass the original browser Dock Journey; historical spikes and
mocks cannot replace that product proof. The original `clarification_test.go`
replace-response loss/restart, removed-source, conflict-retry, target-clock and
expired-receipt cleanup cases, plus Rust control-precheck regressions, must keep
passing.
