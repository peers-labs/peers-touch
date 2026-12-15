# Universal Extensibility Architecture（UEA）

> **Status**: Draft（目标态，待架构评审） · Owner: Architecture Team · Created 2026-12-12

Peers-Touch 的**通用插件化目标架构**：任何稳定接缝原则上都可扩展，同时用统一的颗粒度模型与信任分级避免「万物皆重插件」。

## 一句话

- **Extension Point（扩展点）**＝宿主拥有的类型化契约；**Contribution（贡献）**＝插件供给的最小可寻址条目；**Plugin（插件）**＝签名、版本化、可安装的分发与信任单元。
- **一个控制面内核**（身份/清单/授权/生命周期/目录/审计）＋**多种执行绑定**（B0 声明式内容 · B1 沙箱 UI · B2 标准协议进程 · B3 原生 SPI）。
- 颗粒度由**契约边界与信任/生命周期边界**决定，不由 UI 组件大小决定。
- **标准真源在 peers-touch 根项目**（proto + `plugin.schema.json` + SDK + Conformance）；`peers-plugins` 只是官方插件仓与 follower，按版本消费标准（UEA-D12）。
- 今天散落的 Applet / Skill / MCP / Channel(Lark) / Provider / Theme / x-config / 物料验收都是这套模型在不同 EP 上的**落脚点**，不是设计依据。

## 文档

| 文档 | 回答 |
|---|---|
| [design.md](./design.md) | 目标态架构、三级颗粒度模型、统一内核与绑定、挂载/通信链路、多方关系、官网专章、边界/禁止关系、质量门 |
| [data-model.md](./data-model.md) | EP/Contribution/Plugin/Installation 契约、身份语法、**统一生命周期总览（主状态+绑定子状态）**、线协议语义 |
| [decisions.md](./decisions.md) | UEA-D1~D22 决策、替代方案与反转条件（D14–D18 为 C1–C8 安全/复合/版本决策；D19–D22 为入口迁移/通知归属/插件事件总线） |
| [plugin-entry-and-host-event-bus.md](./plugin-entry-and-host-event-bus.md) | D19–D22 目标设计（accepted North Star）：删铃铛与通知模块归属、插件/storefront 入口、默认 peers-plugins 源手动安装、全开放 eventBus + 统一 wrapper/PEP 事件能力、storefront 信任授权开放 |
| [integration.md](./integration.md) | 跨运行时集成；现状使用点 → 目标 EP/绑定/处置映射 |
| [module-layout.md](./module-layout.md) | 目标模块树、单一事实源与依赖方向 |

## 执行计划

| 计划 | 状态 | 回答 |
|---|---|---|
| [2026-12-13 UEA 完整落地计划](./execution-plans/2026-12-13-uea-complete-landing.md) | draft（待批准开工） | **唯一总计划**：标准上收、统一安装内核、EP Registry、B0–B3、Station 安全网关、复合包、三端、存量迁移、官网/验收；含 R0–R4 标杆插件明细、C0–C8 闭环与 M0–M6 里程碑 |

## 与既有插件文档的关系

- 产品分类/场景：[../../platform/applet-runtime/plugin-product-landscape.md](../../platform/applet-runtime/plugin-product-landscape.md)
- 协议细节与历史取证（PR #53 评审中，尚未合入 master）：http://10.37.246.80:3000/shuxian/peers-touch/pulls/53/files
- Agent 包载荷专项：[../../platform/applet-runtime/agent-plugin-package-capabilities.md](../../platform/applet-runtime/agent-plugin-package-capabilities.md)
- 物料架构：[../../engineering/material-atlas/README.md](../../engineering/material-atlas/README.md)

## 评审重点

1. 三级模型与颗粒度判据是否成立（design §2）。
2. L0–L3 信任分级与「第三方代码默认 out-of-process」是否接受（decisions UEA-D4）。
3. EP 首批目录是否覆盖真正想开放的接缝（design §2.3，committed/candidate）。
4. 是否同意把硬编码 rail/settings 重构为 EP Registry 作为首个样板。
5. 权威分层（目录归 Station/源、安装态归 Host，UEA-D9）与三类生命周期平面（UEA-D10）。

## 进入正式评审前的完备项

- 按架构文档标准补 `architecture-modules.json` 正向模块投影（accepted 后）。
- 用 `*.diagram.json` + 渲染器产出正式 SVG（当前为文本视图）。
- 把 PR #53 OPP 的签约级线规约（签名规范化/日志通道/吊销）重构并入本模块 data-model。
