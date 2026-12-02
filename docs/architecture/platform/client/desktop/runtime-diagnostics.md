# Desktop 运行诊断

> **Status**: active
> **Updated**: 2026-11-27
> **Owner**: Client Platform

运行诊断要回答“哪个操作在等待、哪条请求相关、哪些线程还在响应”。
采集器保存观察，业务模块判断效果；没有栈或关联时明确保留缺项。
[需求与方案评审](../../../engineering/acceptance/proposals/runtime-diagnostics/README.md)
记录更完整的跨平台目标。本页规定 Desktop 当前实现，能力存在不表示已经通过验收。

## 组件与位置

| 组件 | 源码 | 运行位置与作用 |
|---|---|---|
| 操作记录 | [runtimeDiagnostics.ts](../../../../../apps/desktop/src/kernel/runtimeDiagnostics.ts) | WebView；记录稳定操作标识，立即跨 IPC 交付；不记录 DOM 文本和输入值 |
| JS 异常位置 | [global-error.ts](../../../../../apps/desktop/src/kernel/events/global-error.ts) | 原异常入口；诊断包只保留最多 12 个文件名、行号和列号，去掉异常文本与路径 / URL |
| 命令关联 | [command_dispatch.rs](../../../../../apps/desktop/src-tauri/src/interface/command_dispatch.rs) | 原有后台分发器；保留操作 ID、命令 ID 与同步命令上下文 |
| 请求关联 | [StationClient](../../../../../apps/desktop/src-tauri/src/application/station_runtime/client.rs) | Rust；为每次请求传递 `X-Request-ID`，与 Station 原有请求日志对应 |
| 请求终态 | [request.rs](../../../../../apps/desktop/src-tauri/src/infrastructure/runtime_diagnostics/request.rs) | 包装原响应读取器；记录 EOF、读取失败和提前丢弃，不保存正文或改变缓冲 / 超时规则 |
| 本机记录 | [recorder.rs](../../../../../apps/desktop/src-tauri/src/infrastructure/runtime_diagnostics/recorder.rs) | Rust 后台写线程；队列、文件轮转、丢失计数和进程身份 |
| 响应观察 | [runtime_diagnostics.rs](../../../../../apps/desktop/src-tauri/src/application/runtime_diagnostics.rs) | Rust 后台观察线程；分别检查主队列应答和 JS 心跳 |
| 平台取栈 | [sampler.rs](../../../../../apps/desktop/src-tauri/src/infrastructure/runtime_diagnostics/sampler.rs) | 详细模式下按需启动 macOS 系统 `sample`，完成后退出 |
| SDK 适配 | [sdk.rs](../../../../../apps/desktop/src-tauri/src/infrastructure/runtime_diagnostics/sdk.rs) | Sentry Rust + 社区 Tauri 插件；panic/backtrace、Tauri 上下文及 WebView 终止事件 |
| 导出 | [export.rs](../../../../../apps/desktop/src-tauri/src/infrastructure/runtime_diagnostics/export.rs) | 本机命令；页面卡住时可由同一可执行文件的另一个短命实例读取已保存记录 |

没有新增常驻的自建采集进程。Sentry minidump 未开启，因此没有 SDK 崩溃报告
进程，也没有原生内存转储能力。当前 SDK 使用本地 Transport，禁止网络上传；
它与现有 tracing subscriber 共用日志入口，不创建第二个 logger。
JS SDK 自动注入关闭，避免重复异常捕获和无意记录 DOM、网络或正文。

## 记录与关联

一个用户操作有 `operationId`，它触发的每个命令另有 `commandId`。
前端记录开始与 promise 终态；原生分发器记录收到命令的时刻。
只有 WebView 当前正在分发的同一 Event 才共享点击的操作 ID；没有活动 Event
的命令使用自己的操作 ID，不按“最近两秒有点击”推定因果。同步命令的上下文
在 worker 退出时恢复，不泄漏到下一个命令。
Station 请求有自己的 `requestId`，由原 HTTP middleware 输出到服务端日志。

typed API 在进入节流队列前捕获原操作；Account 自动保存也在输入事件处显式捕获，
将该标识交给之后的 timer。退出诊断生命周期后的旧闭包不能继续使用旧标识。
异步 Notification 未读统计和 Profile 图片上传通过 Tauri 的 owned `CommandArg`
取得原 IPC header，再将上下文带入自己的 blocking worker，退出时恢复。

其它异步命令、后台维护与绕过 typed Desktop API 的直接 invoke 仍可能没有操作上下文，
记录为 `UNLINKED`。普通请求、带截止时间的读取和指定 Station 的请求共用原
StationClient 观察入口。响应头之后分别记录 `body_completed`、`body_failed` 或
`body_abandoned`；流式请求要等 EOF 才有完成记录，不能把响应头当成正文已经读完。
这些记录只说明传输阶段，业务成功、冲突和权限结果仍消费原 typed response。
这些缺项不得用时间相近补造关联。跨端 Settings 同步与权限效果仍由业务
Feature 的真实操作断言证明，采集器不能代替它们。
账号文本的原 [Settings Journey](../../../../../tooling/acceptance/gates/desktop/settings_effects.py)
只消费调用者的当前会话、完整进程替换结果与可选第二设备 oracle。
跨端调用者是 [mixed-client 原 Gate](../../../../../tooling/acceptance/gates/chat/lifecycle_mixed_client_multi_device.py)，
负责同 actor / 同 Station 检查、Mobile owner 读回与可见字段观察、旧会话替换和最终清理。
完整 Desktop 重启后，session 身份可能先于 Chat 投影恢复。
原重启 owner 在同一个身份等待期限内继续读取当前端点，再严格比较原 actor、
Station 与设备身份；观察不触发另一次登录或数据 hydration。
该断言只覆盖 Display name / Bio；通知类别、隐私字段和本地偏好仍需各自的业务证明。
本地语言、截图快捷键和日志控件由
[Settings 偏好 Journey](../../../../../tooling/acceptance/gates/desktop/settings_preferences.py)
操作，接入同一个 `desktop-primary-navigation-e2e`。语言与快捷键检查实际页面、
原生插件注册终态、完整进程重启及退出账号后的默认值；第二账号隔离只在调用者
显式提供第二账号时检查。原生注册成功不代表物理全局按键或截图权限已验证。
日志检查真实记录的文本 / 级别筛选、暂停、手动刷新、恢复和导出行边界。
普通日志的写入和 `logs_tail` 读取均使用 Bootstrap 绑定的 `AppState.storage`。
Tauri 与本地 HTTP 入口传递同一个存储布局，不读取固定 `desktop` Profile，
也不在每次请求时重新选择 Profile。
增量读取的游标位于上一轮文件末尾。游标前一个字节是换行时，下一条记录必须完整返回；
只有有界窗口从一行内部开始时，才跳过这一条不完整的首行。初次尾读也使用同一边界判断，
避免刚写入的第一条记录被当作残行丢弃。
日志页恢复时立即读取一次，然后继续原两秒轮询；暂停状态同时更新轮询读取的
引用和控件状态。读取仍使用原单请求保护、游标和有界尾部窗口。
高频日志可能淘汰窗口内的旧记录，文本和级别筛选不代表搜索完整日志文件。

基础模式默认开启。`PT_DIAGNOSTICS_MODE=detailed` 或原生
`runtime_diagnostics_set_mode` 显式开启本次进程的栈采样；重启恢复启动配置。
原有 React / Store profiler 的开关和启用边界保持独立，不能用详细模式冒充
这些 profiler 已开启。

## 卡死观察与限制

观察线程每秒提交至多一个尚未完成的主队列探针，同时读取 JS 应答时间。
前台或可见页面超过 3 秒未应答时记录 `suspected_stall`，只说明超时。
恢复与前后台变化使用 8 秒宽限；观察线程自身停顿超过 3 秒时重新开始观察，
记录无法区分系统休眠和进程暂停，避免把这段空白直接归为卡死。

详细模式下每个运行实例最多取栈 3 次，两次至少间隔 30 秒。
macOS `sample` 先采样 1 秒，再解析符号，整个子进程最长等待 10 秒，
单份文件上限 2 MiB。挂起观察不使用 `-mayDie`，因为它先读取符号信息，
可能错过短时故障。`nativeSamplingPending` 表示采样尚未完成；
超时、次数耗尽和间隔不足均记录明确状态与原因。
取栈在独立 worker 上完成，普通操作不等待采集或上传。

原生栈只覆盖 Tauri 进程。它不包含 WebView 内容进程内部栈；整个进程被暂停
时也无法继续观察。Linux / Windows 取栈当前为 `UNSUPPORTED`。
WebView 终止回调记录平台可得信息；macOS 不提供退出原因，随后沿用重载恢复。
上述类型各自验收，不得将 panic 捕获成功泛化为原生崩溃或挂起捕获成功。

## 存储、成本与导出

记录存放在 Profile 的 `logs/diagnostics/<runId>`。目录权限为 `0700`，
文件为 `0600`。单条事件上限 4 KiB；队列最多 512 条；
时间线最多 4 个各 2 MiB 的文件，最多另有 3 份各 2 MiB 的栈。
保留最近两个不再持有 writer lease 的旧实例，正在运行的实例不得被清理。
损坏或不属于本组件的目录不自动删除。

写满、写失败和不可用都有丢失/失败计数。采集器初始化失败时应用仍可启动，
状态显示 `DEGRADED` 和原因。实时导出允许文件继续变化，并明确这种一致性限制。
导出逐项给出摘要、缺项和失败，不把空记录当作完整证据。

在另一终端使用当前可执行文件：

```bash
peers-touch-desktop --diagnostics-export RUN_DIRECTORY NEW_DIRECTORY
```

该分支在 Profile、Station、窗口和 SDK 初始化之前执行，不占用原应用锁。
源目录由状态接口返回；目标必须不存在，且不在源目录内。符号链接、超大文件
和身份不一致的目录拒绝导出。导出仅包含本组件的记录，不自动携带普通业务日志、
Station 查询或 minidump。Sentry 错误记录仅保留错误 ID、级别及有限栈位置，
排除错误文本、输入值、用户、请求正文和附件。

tracing ErrorLayer 只接收 ERROR；SDK 也只保存 Error / Fatal，避免普通日志挤占
诊断队列。panic 记录保留 SDK 的明确来源标记及有限应用栈，排除 SDK 取栈内部帧。
SDK 版本与构建符号由 Cargo.lock 和原构建 owner 管理。前端已有 source map；
运行记录里的 commit 不是 dirty workspace 的完整证明。正式验收继续由原
Runner 和 Evidence Store 检查构建输入、运行身份、原始操作和清理。
资源上限已定义，空闲/繁忙成本及各故障场景的实测结果由验收报告给出。
