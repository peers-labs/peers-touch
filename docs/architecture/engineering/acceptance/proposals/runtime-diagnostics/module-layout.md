# Settings 与运行故障诊断 — 组件位置

> **Status**: draft
> **Authority**: non-normative
> **Version**: v0.1
> **Created**: 2026-11-27 | **Updated**: 2026-11-27
> **Owner**: Client Platform / Station / Business Domain Owners

## 1. 现有组件

现有采集器、日志接收器、Station 子服务和专项 Gate 的源码清单由
[当前模块目录](../../module-layout.md#产品采集器的现有源码位置) 唯一维护。
这里不复制另一张现有文件清单。运行位置和当前限制见
[当前架构](../../design.md#415-产品采集器与诊断边界)。

## 2. 本轮已实现的位置

Desktop 当前源码与运行位置由
[运行诊断组件表](../../../../platform/client/desktop/runtime-diagnostics.md#组件与位置)
维护。下表说明原有入口如何接入，不能据此推定所有平台和故障已经通过验收。

| 现有位置 | 本轮接入职责 |
|---|---|
| [bootstrap.rs](../../../../../../apps/desktop/src-tauri/src/bootstrap.rs) | Profile 日志目录就绪后初始化本机记录与 Sentry；先于 Station 启动 |
| [main.rs](../../../../../../apps/desktop/src-tauri/src/main.rs) | SDK 插件、WebView 终止回调和响应观察生命周期；离线导出在任何产品初始化之前执行 |
| [infrastructure/logger/mod.rs](../../../../../../apps/desktop/src-tauri/src/infrastructure/logger/mod.rs) | 原 tracing subscriber 接入 Sentry ErrorLayer，不重复初始化 logger |
| [main.tsx](../../../../../../apps/desktop/src/main.tsx)、[global-error.ts](../../../../../../apps/desktop/src/kernel/events/global-error.ts) | 安装操作观察；复用 JS 错误入口，只将有限文件位置交给诊断记录 |
| [frontendRuntimeProfiler.ts](../../../../../../apps/desktop/src/kernel/frontendRuntimeProfiler.ts) | 保留 JS 交互与性能观察，分别验证 JS 和原生输入响应 |
| [wake_watchdog.rs](../../../../../../apps/desktop/src-tauri/src/application/wake_watchdog.rs) | 保留唤醒故障的原 owner；不将该观察窗口等同于全时段卡死检测 |

## 3. 当前扩展与保留缺项

已创建的组件按当前实际路径列出；未实施的能力明确保留缺项。

| 位置 / 能力 | 状态与职责 |
|---|---|
| `apps/desktop/src/kernel/runtimeDiagnostics.ts` | 已实现；基础操作、命令开始与终态、JS 心跳和有界异常栈位置 |
| `apps/desktop/src-tauri/src/application/runtime_diagnostics.rs` | 已实现；响应观察生命周期、恢复宽限与离线导出入口 |
| `apps/desktop/src-tauri/src/infrastructure/runtime_diagnostics/` | 已实现；有界持久化、Sentry 本地适配与 macOS 系统取栈；其它平台取栈为 UNSUPPORTED |
| `apps/desktop/src-tauri/src/interface/tauri_commands/runtime_diagnostics.rs` | 已实现；原分发器下的状态、模式、记录和导出接口，以及构建开关控制的有界故障动作 |
| `tooling/acceptance/gates/desktop/runtime_diagnostics_e2e.py` | 已接入；复用一个原生运行实例，检查原始记录与同一可执行文件导出；不是 Core 采集器 |
| 独立自建常驻进程 / 新 diagnostics Proto | 未创建；本轮不需要 |
| 原生 minidump / WebView 内部栈 / 全进程暂停现场 | 未实现；分别保留能力缺项 |

Station 的接收、关联和查询扩展复用
[frontend_telemetry 子服务](../../../../../../apps/station/app/subserver/frontend_telemetry/)
和[公共 logger](../../../../../../apps/station/frame/core/logger/)，不另起第二个
日志服务。Chat、Social 在各自原有 Feature / Gate 中接入业务断言，不复制
采集进程或建立模块私有日志链路。

## 4. 依赖与生命周期

前端记录通过原 IPC 交给 Rust；SDK 与平台适配器提供各自可取得的故障现场。
写线程、观察线程由产品启动和退出管理。macOS 系统取栈与同一程序离线导出
仅按需启动，完成后退出。导出器只读本机诊断文件，Station 日志仍需单独查询。

产品运行时拥有采集组件的启动、退出和资源释放。Acceptance Suite 借用原运行时
能力并登记清理，Scenario 只执行声明的故障动作和断言。源码、Profile 或目标
进程身份变化后，旧绑定不能继续用于新现场。
