# Settings 与运行故障诊断 — 接入与验收

> **Status**: draft
> **Authority**: non-normative
> **Version**: v0.1
> **Created**: 2026-11-27 | **Updated**: 2026-11-27
> **Owner**: Client Platform / Station / Business Domain Owners

## 1. 当前已有的入口

| 内容 | 现有声明 / 实现 | 能说明什么，尚缺什么 |
|---|---|---|
| Settings 通用表面 | [desktop-settings-surface](../../../../../../tooling/acceptance/features/desktop-settings-surface.yaml)、[settings_surface.py](../../../../../../tooling/acceptance/gates/desktop/settings_surface.py)、[settings_effects.py](../../../../../../tooling/acceptance/gates/desktop/settings_effects.py) | 可达性、几何和弹窗观察；新增 Display name / Bio 的真实保存、Station 读回、页面重建、完整进程重启和原值恢复；不证明每个设置生效 |
| Chat storage 设置 | [chat-storage-observability](../../../../../../tooling/acceptance/features/chat-storage-observability.yaml)、[cache-cleanup](../../../../../../tooling/acceptance/features/chat-storage-cache-cleanup.yaml)、[retention](../../../../../../tooling/acceptance/features/chat-storage-retention.yaml)、[batch-clear](../../../../../../tooling/acceptance/features/chat-storage-batch-clear.yaml) | 已有统计、清理和保留规则的行为声明；不能据此声称所有 Chat 设置都覆盖 |
| Mobile 账号 / 设备设置 | [mobile-profile-settings](../../../../../../tooling/acceptance/features/mobile-profile-settings.yaml) | 已有跨设备收敛和设备隔离声明；各平台有效证明仍单独检查 |
| Social 权限 | [social-private-moments-desktop](../../../../../../tooling/acceptance/features/social-private-moments-desktop.yaml) | 有受众与授权要求；仍须对账对应设置控件的保存和业务效果 |
| 原生 IPC 响应 | [desktop-command-dispatch](../../../../../../tooling/acceptance/features/desktop-command-dispatch.yaml) | 有同步等待期间的独立命令与 UI 响应要求；不覆盖所有长挂起和卡死诊断 |
| 本机运行诊断 | [desktop-runtime-diagnostics](../../../../../../tooling/acceptance/features/desktop-runtime-diagnostics.yaml)、[共享原生 Journey](../../../../../../tooling/acceptance/gates/desktop/runtime_diagnostics_e2e.py) | 已登记源码与原生必验 Gate；真实控件的命令关联、主队列与 JS 卡顿、panic 和卡顿期间离线导出各有断言 |
| Desktop 性能遥测 | [desktop-performance-telemetry.json](../../../../../../tooling/acceptance/plans/desktop-performance-telemetry.json) | 已有专项 Gate 集合；未由 Chat / Social 总 Gate 自动选入，也不证明 SDK 卡死 / 崩溃采集已接入 |

上表是声明与源码对账，不是当前源码通过清单。补齐后仍用同一个 Runner 显式
选择范围，不根据文章标题、模块名称或 AI 判断自动跳过要求。

## 2. 模块如何声明完整范围

业务 owner 从实际产品要求逐项登记功能、Settings、异常恢复和日志诊断。
每项关联产品来源、适用平台 / 角色 / 站点范围、原操作、预期结果和 required
Gate；缺项显式报告，不适用项说明理由，不建立第二套手写通过总表。

Settings Gate 操作真实控件，并检查保存、生效、重启读回、账号设置跨设备收敛、
设备设置本地隔离、权限拒绝与失败后的显示。Social 受众或 Chat 保留期限变化，
需要后续真实发布 / 接收 / 存储行为证明效果。

已有业务断言按原 owner 接入，适用范围如下。该表说明应选择哪些 Gate，
不替代它们的原始结果。

| 业务要求 | 原断言与 required Gate | 尚不能据此声称的范围 |
|---|---|---|
| Desktop 账号公开文本保存与重启保留 | [desktop-settings-surface](../../../../../../tooling/acceptance/features/desktop-settings-surface.yaml) 保留 `desktop-primary-navigation-e2e`，由 [原生 Settings 行为 Journey](../../../../../../tooling/acceptance/gates/desktop/settings_effects.py) 检查 Display name / Bio 控件、Station revision 和完整进程替换 | 不能证明通知、隐私、本地个性化、权限拒绝或 Desktop↔Mobile 收敛 |
| Desktop 账号文本向 Mobile 收敛 | [chat-mixed-client-convergence](../../../../../../tooling/acceptance/features/chat-mixed-client-convergence.yaml) 的原 `chat-lifecycle-mixed-client-multi-device-e2e` 增加真实 Desktop 控件 → Station 保存 → 同 actor Mobile owner 和可见字段 → 原 runtime owner 完整替换 Desktop 进程 → 双端原值恢复；原资源选择器在准备前核对三个客户端的 actor 和 `station-secondary` 绑定，只准备该 Station、两个 Desktop 和一个 iOS 模拟器 | 断言已接入不表示运行通过；这是单 Station 的同账号多设备 Gate，不能泛化为 Chat / Social 模块全量 |
| Profile / 通知账号设置跨设备收敛 | [mobile-profile-settings](../../../../../../tooling/acceptance/features/mobile-profile-settings.yaml) 要求 `mobile-simulator-settings-e2e`；[Settings Journey](../../../../../../tooling/acceptance/gates/mobile/simulator_settings_e2e.py) 对账 owner 更新与第二设备读回 | 当前是双 iOS 模拟器；不证明 Desktop↔Mobile 控件与权限效果 |
| 设备设置重启保留、互不泄漏 | 同一 Settings Journey 检查 WebView 重启后的设备读回与另一设备原值 | 不等于操作系统完整进程重启或物理设备证明 |
| Chat 保留规则确实清理且重启后不复原 | [chat-storage-retention](../../../../../../tooling/acceptance/features/chat-storage-retention.yaml) 要求 `chat-storage-retention-e2e`，包括真实设置、释放字节与重启后的消息保留 / 删除 | 不证明全部 Desktop Chat Settings，亦不证明 Station 受众权限 |
| Chat 缓存与批量清理 | 各自 [cache-cleanup](../../../../../../tooling/acceptance/features/chat-storage-cache-cleanup.yaml) 与 [batch-clear](../../../../../../tooling/acceptance/features/chat-storage-batch-clear.yaml) 保留 required Gate | 不把其中一个清理成功泛化成其他设置生效 |
| Social 受众、撤销与接收效果 | [social-private-cross-platform-native](../../../../../../tooling/acceptance/features/social-private-cross-platform-native.yaml) 保留跨端原生必验 Gate；[desktop-private](../../../../../../tooling/acceptance/features/social-private-moments-desktop.yaml) 明确自己的 AS20 / AS23 范围 | Desktop 消费 Gate 不证明完整受众设置、权限拒绝或 Mobile parity |

Desktop 生产端当前没有通知类别与社交隐私字段的 Settings 控件，原型有对应页面。
原 [message-publishing Gate](../../../../../../tooling/acceptance/gates/chat/message_publishing_native_e2e.py)
已有通知关闭后消息继续接收、通知数为零的行为断言；Social 原 Gate 检查受众和授权。
这些 API / 业务验证不能证明缺失控件已保存或生效。

本地语言、快捷键和日志控件由
[原 Settings 偏好 Journey](../../../../../../tooling/acceptance/gates/desktop/settings_preferences.py)
接入 `desktop-primary-navigation-e2e`，检查页面变化、原生注册、完整进程重启、
退出登录后的默认值及日志导出行边界。调用者提供第二账号时再验证账号隔离；
单账号 Gate 不承担该证明。该原生注册检查不代替物理全局按键和截图权限。
混合客户端启动若只恢复了 Mobile 账号与 Station 绑定，消息 endpoint 仍未激活，
原 runtime owner 在清理前读取现有 `lifecycle.waitReady` 的诊断错误链。
启动失败保持失败；该记录用来定位原因，不能代替跨端 Settings 或消息收敛断言。

Desktop 的通知、隐私及跨端权限要求仍有缺口，必须
继续向这些原业务 owner 加断言；不把采集器的 Native Gate 加到每个模块后便
称为模块全量。当前统一单站 / 模块范围入口的缺项继续由
[范围设计](../scope-dimensions/README.md) 跟踪。

日志 Gate 不只搜索“出现某字符串”。它核对一次原操作的开始与终态、跨层关联、
错误原因、持久化与导出，以及缺项 / 丢失状态。设置日志筛选、暂停、刷新或导出
也要通过真实日志页面验证；完整故障包另由不依赖页面的导出器验证。

## 3. 必须注入的故障

| 场景 | 所需观察与断言 |
|---|---|
| JS 长任务 / 停止响应 | 被阻塞 JS 线程之外的 SDK / 平台观察能保存其支持的现场，明确 JS / WebView 证据与缺项 |
| Rust 同步等待、锁或网络阻塞 | 保存命令等待和原生线程栈；检查 JS 存活、独立 IPC 与真实原生输入，不能只靠 JS 心跳 |
| Station 慢响应、拒绝或不可用 | 请求开始 / 结束、状态与等待边界可关联，客户端超时有终态，本机记录在离线时仍可导出 |
| 休眠、恢复、后台切换 | 正常休眠不误报前台卡死，恢复窗口有明确阈值；输入阻塞与空白画面分别验证 |
| 上报失败、队列压力、磁盘满 | 业务不等待诊断写入；降级、失败、丢失数量可读取，导出不伪装成完整 |
| 日志轮转、重启与采集器退出 | 可取得的故障前记录保留，来源身份不混淆，退出与重启由原资源 owner 管理 |
| Rust panic / 原生崩溃 / WebView 进程退出 | 分别验证 SDK 事件、原生 minidump 和平台退出回调；不把一种捕获成功泛化成另外两种 |
| 采样关闭、平台不支持或权限不足 | 记录明确状态和原因，不用“没有记录”判性能正常，不把受阻采样写成通过 |

故障动作仅作用于声明的测试实例，不改变正式环境或别的 Profile。
Suite 一次准备并复用客户端、Station 和实际需要的 SDK 资源，Scenario 只执行原操作、
声明的故障和断言。所有操作、采样和清理消费原有绝对 deadline。

## 4. 落地完成条件

先验证选定 SDK 对当前 Tauri、平台和发布构建的兼容性；Sentry Native 的
experimental app-hang API 与 Sentry Rust / Tauri 插件不是同一集成，不能假定
安装插件后自动可用。macOS 评估 MetricKit 的系统诊断与实际可取得的栈，
不把旧 Apple SDK App Hang 方案固化为长期依赖。

SDK 初始化、必要的业务关联、运行资源生命周期、符号文件和发布打包都接入后，
才能称为对应采集能力已实现。业务 Feature / Capability / Registry / Catalog 映射补齐后，才能称为
对应模块全量入口已覆盖。

最后在实际声明的发布 / 开发构建和平台 Cell 中执行，验证日志脱敏、资源成本、
故障现场、设置效果及清理。原 Runner 封存源码、原始观察和缺项，proof reader
判定精确范围；平台现场未取得、设置未验证或证据失效时保留 `UNPROVEN`。
