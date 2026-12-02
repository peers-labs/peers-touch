# Settings 与运行故障诊断 — 设计决策

> **Status**: draft
> **Authority**: non-normative
> **Version**: v0.1
> **Created**: 2026-11-27 | **Updated**: 2026-11-27
> **Owner**: Client Platform / Station / Business Domain Owners

补齐需求已由用户确认。以下记录详细设计方向和代价，仍待对应产品 / 平台实现
及原生验证；这些 ID 不加入当前 active 模块的已实现能力登记。

| ID | 设计方向 | 状态 |
|---|---|---|
| RD-D01 | 产品采集器与业务诊断断言各有 owner | proposed |
| RD-D02 | 优先复用 SDK / 平台，按故障类型选择观察隔离 | proposed |
| RD-D03 | 发布构建具备基础记录，详细采样显式开启 | proposed |

## RD-D01：采集属于产品，断言属于业务

**依据**：当前日志、profiler 与 Station 接收器均在产品源码中；Acceptance
Core 的[责任边界](../../design.md#411-acceptance-infra-与业务注入责任防火墙)
不允许它制造或补齐业务语义。

**决定**：Client / Station Platform 管理采集、记录和导出，Chat / Social
声明需要的操作关联与 Settings 效果，原 Runner 管理执行和证明。

**理由与备选**：把采集放进通用 Core，会令普通发布版本缺少诊断，也会把业务
日志要求隐藏在工具内部。每个模块自建一套采集器则会重复生命周期和格式。
共享产品采集机制、保留模块断言能避免这两种重复。

**代价**：需要补齐业务映射；通用框架自检通过不能替代这些产品证明。

## RD-D02：先复用 SDK，再决定线程或进程隔离

**依据**：现有 JS 上报依赖定时器，原生 watchdog 只在唤醒后观察应答；JS
应答和 DOM 存在也不能证明原生输入线程没有阻塞。

**决定**：优先评估 Tauri 的官方日志能力、`sentry-tauri`、现有 tracing 的 SDK
layer 和平台诊断。卡死观察器避开被阻塞线程，可使用 SDK watchdog 线程；
原生崩溃报告器可由 SDK 管理另一进程。只有现成能力存在可复现缺口，才评审
自建进程。先保存可取得现场，再由原运行时恢复。

**理由与备选**：仅增强 JS 心跳无法观察自身永久阻塞；仅用应用内 Rust 线程
不能覆盖整个进程停住；但这不足以证明每个卡死场景都必须自建进程。SDK 的
进程外崩溃报告与平台诊断提供现成候选，直接重载仍会丢掉定位时需要的现场。

**代价**：需要验证 SDK 兼容性、初始化顺序、平台覆盖、符号文件、采样限制和
报告进程生命周期。原生 crash、WebView 退出和 hang 分别验收，不能按插件名称
推断全部支持。

## RD-D03：基础记录与详细采样分开配置

**依据**：当前 profiler 的启用条件排除普通发布构建，React / Store 详细采样
另有显式开关；现有日志与 profiler 的存在不能保证日常故障可诊断。

**决定**：发布构建具备基础记录与可查询的采集状态，详细录制显式开启。
采样预算、保留策略和故障阈值在实施合同中明确并测量。

**理由与备选**：继续只在开发 / 验收开启会丢失用户现场；始终开启详细采样会
增加资源成本。分级采集可以保留基础诊断，同时限制详细采样的开销。

**代价**：需要验证每种模式、关闭状态和丢失记录；不能把“未采到”自动判成正常。

## 资料与适用边界

以下维护者 / 官方资料于 2026-11-27 核对，作为候选方案依据，不是本项目的
接入或运行证明。

| 方案 | 已核实能力 | 接入边界 |
|---|---|---|
| [Tauri 官方 log 插件](https://v2.tauri.app/plugin/logging/) | JS / Rust 日志入口、文件输出、过滤与轮转 | 日志能力不等于卡死 / 崩溃采集；项目已用 tracing，不能重复初始化或平行重建日志真源 |
| [Tauri 官方生态目录](https://v2.tauri.app/plugin/)及 [sentry-tauri](https://github.com/timfish/sentry-tauri) | 社区插件整合 JS 错误与 Rust 上下文、breadcrumbs、panic、原生 minidump 和支持平台的 WebView 退出观察 | 社区插件不是 Tauri 内置统一监控；WebView 独立进程的退出观察不等于取得其 minidump；平台能力各异 |
| [Sentry Rust 原生崩溃报告](https://docs.sentry.io/platforms/rust/native-crash-reporting/) | SDK 以同一程序的独立模式运行崩溃报告进程 | 崩溃捕获不等于挂起检测；SDK 初始化前的代码会在两个进程执行，应用专属启动需隔离 |
| [Sentry Native App Hangs](https://docs.sentry.io/platforms/native/app-hangs/) | SDK 进程内 watchdog 线程监控一个指定线程，超时取栈 | 官方标注 experimental；Native C SDK 与 Rust SDK / Tauri 插件不是同一集成 |
| [Sentry macOS App Hangs](https://docs.sentry.io/platforms/apple/guides/macos/configuration/app-hangs/)及 [MetricKit](https://docs.sentry.io/platforms/apple/guides/macos/configuration/metric-kit/) | Apple SDK 旧方案用 watchdog 线程；当前建议迁移到系统 hang diagnostics | 旧方案计划在 Apple SDK 10 移除；MetricKit 栈可能有限，Tauri 接入需验证 |
| [Sentry tracing 集成](https://docs.sentry.io/platforms/rust/guides/tracing/) | 复用 tracing 事件、span、错误与关联 | 业务 operation / request ID 仍须由原 owner 传递，SDK 不自动补全产品因果链 |
| [Electron crashReporter](https://www.electronjs.org/docs/latest/api/crash-reporter) | 业界实例：Electron 复用 Crashpad 处理原生崩溃 | 示例支持复用报告器，不证明 Tauri 对所有挂起已有相同能力 |
