# 定时唤醒决定

> Status: accepted · Version: v0.2 · 2026-12-08

用户确认的范围是运行期唤醒、关闭后留痕、逐次确认和 Desktop 先行。2026-12-08
源码复核纠正了旧方案遗漏的原工具决定和执行入口，以下为当前实现合同。

| 决定 | 结果与理由 |
| --- | --- |
| SSW-D01 · 原调度真源 | 复用 ScheduledJobService；Desktop 不保存任务或计时执行 |
| SSW-D02 · 原工具审批 | 复用 ToolCall / ToolDecisionCommand 和 `/agent/tool/decision`；不新增 admission 类型或表 |
| SSW-D03 · 逐次写批准 | create/update/cancel/trigger 强制 MANUAL；创建批准不覆盖未来副作用 |
| SSW-D04 · 原会话默认 | Agent 默认附着当前 actor、同一 Agent 会话；人工和显式 dedicated 保留专属会话 |
| SSW-D05 · 原 FIFO 执行 | 保存不可变 occurrence 后进入原队列，原 worker 实际调用 Turn kernel；准入不等于执行 |
| SSW-D06 · 原执行范围 | 捕获并复核原能力、设备签名和目录／沙箱持久卷；离线只能等待同一设备，不改派 |
| SSW-D07 · 原通知通道 | 到点与终态通过原 Notification bridge 发布；不新增事件类型、连接或未读真源 |
| SSW-D08 · 运行期窗口唤醒 | 当前到点通知恢复窗口并打开原会话；OS 通知拒绝不拦住应用内导航 |
| SSW-D09 · 冷启动留痕 | Station 继续执行；设备任务等待；重开读历史，旧到点通知不补窗口唤醒，不做 OS 拉起 |
| SSW-D10 · 原身份恢复 | claim 与下次时间同事务；Run 保留原请求、Turn、通知 ACK；恢复不换 Turn，通知重试不重执行 |
| SSW-D11 · 呈现与证明 | 复用公共控件、原 Cron 面和导航；原型、源测试、原生各自记录证明范围 |

Linux / Windows 系统通知使用原 native Notification 路径，实际可见效果受操作系统
服务和权限影响。平台源码支持不代表三平台均已原生验收。Mobile 接线和 OS 冷启动
不在本次范围。旧方案与源码冲突的取证见 [implementation-review.md](implementation-review.md)。
