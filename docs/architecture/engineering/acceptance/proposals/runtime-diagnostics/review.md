# 运行诊断方案评审与落地范围

> **Status**: active review record
> **Updated**: 2026-11-27

用户授权“review 下没问题就开始搞”。评审发现以下问题，已据此收窄当前
实现合同；完整目标仍保留在 proposal 中，不能把本轮源码检查当成全部目标通过。

| 问题 | 修正及当前负责位置 |
|---|---|
| SDK 崩溃捕获与卡死观察混为一谈 | 分别声明 panic、WebView 终止、原生 minidump、主线程应答和平台栈；当前 minidump 未开启 |
| 假定安装插件自动完成操作关联与持久化 | 在原 typed API、分发器和 StationClient 传递显式标识；本地有界时间线单独补齐 |
| 页面导出无法应对页面本身卡住 | 增加同一程序的离线导出分支，在任何产品初始化之前执行 |
| 未定义采集成本和丢失 | 固定队列、事件、磁盘、采样次数/时长与恢复阈值；失败与丢失均可查 |
| SDK 默认 JS 注入可能重复采集及携带私密内容 | 关闭自动注入和自动 breadcrumbs；本地 SDK 记录只保留有限栈位置，不发送云端 |
| 单一运行名和时间相近不能证明来源及因果 | 每次进程生成 run ID；命令与请求显式关联；异步缺上下文时标记 UNLINKED |
| 点击后两秒内的后台命令可能误归到点击 | 使用正在分发的 Event 对象身份；没有该身份时不借用最近一次点击 |
| 节流队列与自动保存 timer 丢失原输入身份 | 在原 typed API 入队前和 Account 输入处捕获 Event 标识；闭包跨诊断生命周期后失效 |
| 异步 worker 无法继承同步分发器的 thread-local | Notification 未读统计和 Profile 图片上传使用 owned IPC `CommandArg`，显式传入原 worker；其他入口仍逐项检查 |
| 响应头被误作请求完成 | 原 StationClient 包装响应读取器，分别记录正文完成、失败与丢弃；不改变业务的缓冲、解码和超时规则 |
| Settings 页面走查被误作保存与重启证明 | 原 Settings Feature 增加 Display name / Bio 真实控件与 Station revision 读回，要求整个原生进程替换；其余设置仍保留缺项 |
| 跨端 owner 读回正确，但 Mobile 控件可能仍显示旧值 | 原 mixed-client Gate 复用真实 Desktop Settings Journey，并通过原 Mobile Driver 精确比较当前 input / textarea 值；空值也不能用通配匹配 |
| 普通 Info 日志被 SDK 当成错误记录，弱断言可能误认 panic | ErrorLayer 限定 ERROR；SDK 明确标记 panic 来源；Gate 检查 Fatal panic 和应用栈 |
| macOS sample 的符号读取错过短时挂起或超过完成截止时间 | 去掉先读取符号的 `-mayDie`；先采样后解析，保持 1 秒采样、10 秒总时限与 2 MiB 文件硬限 |
| 4.5 秒测试故障不足以覆盖 3 秒观察阈值加系统采样启动 | 构建开关内的主队列故障延长为有界 8 秒；仍要求平台栈包含故障应用函数，未放宽取栈断言或生产阈值 |

Desktop 已接受的实现合同见
[runtime-diagnostics.md](../../../../platform/client/desktop/runtime-diagnostics.md)。
Settings 的保存、生效、重启、跨端与权限要求继续注入原业务 Gate；
各项尚无本轮原生结果时保持 `UNPROVEN`。

Sentry Native experimental app-hangs 和 Apple MetricKit 没有在当前 Rust/Tauri
组合中的已验证适配，不将其标作已接入。当前先使用 macOS 原生 sample，
保留 WebView 内部栈、全进程暂停和其它平台的缺项，不新增常驻自建进程。
