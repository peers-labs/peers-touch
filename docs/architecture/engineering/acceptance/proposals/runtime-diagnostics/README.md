# Settings 与运行故障诊断

> **Status**: draft
> **Authority**: non-normative
> **Version**: v0.1
> **Created**: 2026-11-27 | **Updated**: 2026-11-27
> **Owner**: Client Platform / Station / Business Domain Owners

本目录记录用户已确认的补齐需求：模块验收应说明 Settings 是否生效，前后端
日志能否关联，以及卡死时能否留下可定位的现场。这里定义目标组件和验收要求，
完整跨平台诊断与模块全量接入仍需逐项验证。Desktop 的当前实现和限制见
[运行诊断合同](../../../../platform/client/desktop/runtime-diagnostics.md)，
本轮发现的问题见[评审记录](review.md)。

先复用 Tauri 生态、现有 tracing 和平台诊断。卡死观察器需要避开被阻塞的线程，
可以是 SDK 的后台 watchdog 线程；原生崩溃转储可由 SDK 的进程外报告器处理。
只有验证证明现成能力不足，才评审是否新增自建采集进程。依据和覆盖限制见
[设计决策](decisions.md#资料与适用边界)。

现有组件及限制先读[当前架构 §4.15](../../design.md#415-产品采集器与诊断边界)，
可跳转的源码清单见[当前模块目录](../../module-layout.md#产品采集器的现有源码位置)。

## 要补齐的内容

每个模块的范围清单同时说明功能、Settings、异常恢复、日志与诊断。
这些内容仍在显式选择的单站或跨站范围内执行，不另造一个数字级别。
某模块没有可修改设置时，清单写明不适用及理由；有设置但没有行为断言时，
报告缺口，不能用页面可达性替代。

| 对象 | 应能回答的问题 |
|---|---|
| 产品 Infra | 记录由谁采集、在哪运行和保存，采集失败或关闭时是否可见 |
| Chat / Social Settings | 保存后是否生效、重启是否保留、跨设备是否符合账号 / 设备所有权 |
| Chat / Social 日志 | 一次业务操作是否能关联到前端、原生命令和 Station 的结果 |
| 卡死诊断 | JS、原生输入线程或 Station 请求阻塞时，是否能在恢复前取得现场 |

## 文档导航

- [design.md](design.md)：采集器职责、运行位置、故障记录与证明边界。
- [module-layout.md](module-layout.md)：现有源码入口、SDK 候选接入位置与可选扩展位置。
- [data-model.md](data-model.md)：操作关联、采集状态、时间和诊断包。
- [integration.md](integration.md)：Settings、产品日志和业务 Gate 的接入与验收。
- [decisions.md](decisions.md)：组件归属、独立观察和发布构建采集策略的理由。
- [review.md](review.md)：本轮评审、修正与当前实现范围。

实现与正式证明状态由实际源码、Gate 声明和封存证据
决定，文档里的组件名称不计作已经接入或已经通过验收。
