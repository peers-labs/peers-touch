# 通用扩展架构（Universal Extensibility Architecture, UEA）

> **Status**: Draft（目标态设计，待架构评审）
> **Version**: v0.1
> **Created**: 2026-12-12
> **Owner**: Architecture Team
> **Layer**: `docs/architecture/shared`（跨 Client / Station / Model 的共享架构）
> **Related**: [README.md](./README.md) · [data-model.md](./data-model.md) · [decisions.md](./decisions.md) · [integration.md](./integration.md) · [module-layout.md](./module-layout.md)
> 上游约束：[../../architecture.md](../../architecture.md)、[../../../global/architecture-document-standard.md](../../../global/architecture-document-standard.md)、[../../../global/first-principles.md](../../../global/first-principles.md)

---

## 0. 这份文档回答什么

Peers-Touch 的目标是：**系统的每一个稳定接缝（seam）原则上都可以被扩展**——导航项、设置页、聊天工具、Agent 技能、模型 Provider、消息渠道、UI 面板、命令、主题、文案、验收技术，乃至未来新的运行单元，都能由官方或第三方增量供给，而不必修改内核。

但「任何地方都可插件化」不等于「任何东西都是一个独立安装、独立进程的插件」。真正要设计清楚的是三件事：

1. **颗粒度**：什么是扩展点、什么是贡献、什么是插件；它们各自的边界由什么决定。
2. **统一协议**：所有接缝共用一套身份、清单、授权、生命周期、版本与错误语义；执行方式按接缝类型多态绑定。
3. **落脚点**：理想模型如何落到今天已经散落存在的 Applet / Skill / MCP / Channel(Lark) / Provider / Theme / x-config / 物料验收等使用点，而不是另起炉灶。

本文定义**目标态架构与不变量**。今天的散点实现只是背景与迁移落点（见 [integration.md](./integration.md)），不是设计的依据；实现分期由执行方法论在架构被接受后另行展开。

---

## 1. 设计立场（目标态原则）

1. **内核封闭，接缝开放**。身份、关系、消息、权限强制、安全根、协议契约、运行时内核不允许被插件替换；它们通过**显式扩展点**开放能力，而不是被插件改写。
2. **扩展点是契约，插件是分发单元，贡献是最小可寻址单元**。三者不可混为一层（§2）。
3. **颗粒度由契约边界与信任/生命周期边界决定，不由 UI 组件大小决定**。一个插件可以向多个扩展点贡献；一个扩展点接收来自多个插件的贡献。
4. **一个控制面，多种执行绑定**。注册、身份、授权、目录、审计统一；代码如何运行（声明式 / 沙箱 UI / 标准协议进程 / 原生 SPI）按扩展点的信任等级选择绑定（§4）。
5. **协议先行、契约唯一**。跨端语义以 proto-first 契约为真源；清单与贡献描述是契约的投影，不允许各子系统再造身份与权限词汇。
6. **默认拒绝、能力最小、逐项同意、可撤销、可审计**。
7. **一切扩展对象皆物料**。扩展点、插件、贡献、契约方法都在 Material Atlas 有稳定身份、owner 与验收追溯（§7）。
8. **可被第三方独立实现**。协议必须能仅凭公开契约 + SDK 实现一个合规插件，不需要阅读宿主源码。

---

## 2. 核心模型：扩展点 / 贡献 / 插件（三级颗粒度）

### 2.1 三个概念

| 概念 | 定义 | 谁创建 | 粒度判据 | 是否独立分发 |
|---|---|---|---|---|
| **扩展点 Extension Point（EP）** | 宿主某模块声明的一个**类型化接缝**：契约、基数、信任等级、生命周期、装载方式 | 宿主模块（官方） | 一个稳定、最小、可验证的契约边界；一个 EP 只做一类装配 | 否，随宿主版本 |
| **贡献 Contribution** | 插件向某个 EP 提供的**一条具体内容/实现**：一个导航项、一个工具、一个技能、一个渠道适配器、一条文案命名空间 | 插件 | 最小可独立寻址、授权、启停、验收的条目 | 否（随插件打包） |
| **插件 Plugin** | 一个**签名、版本化、可安装**的单元，捆绑若干贡献与可选运行时资源 | 官方/第三方 | 共享同一信任域、生命周期与发布节奏的内聚贡献集合 | 是 |

关系：

```text
Host Module ──declares──> Extension Point (contract)
                                ▲ implements / supplies
Plugin (signed package) ──bundles──> Contribution ──targets──> Extension Point
```

一个插件 = `身份 + 清单 + 0..n 贡献 + 0..n 运行时适配 + 资源`。
一个 EP = `id + 契约(schema/proto) + cardinality + trustTier + binding + owner + 装载/强制规则`。

### 2.2 颗粒度规则（回答「组件该多细」）

颗粒度不是「一个按钮一个插件」，也不是「一个大而全的包」。按下列顺序判定：

1. **先定 EP 边界（宿主侧）**：EP 是宿主拥有的稳定契约。判定一个接缝是否值得成为 EP：
   - 存在第二个供给方（官方之外的插件/模块）；
   - 契约可以稳定描述输入、输出、权限与失败；
   - 宿主能在不修改自身代码的情况下装载/卸载该贡献。
   满足则注册为 EP；不满足就先作为宿主内部实现，不提前插件化（避免「万物皆插件」的过度设计）。
2. **再定贡献粒度（插件侧）**：贡献对齐 EP 的契约条目——`rail.item` 的贡献是一个导航项，`agent.tool` 的贡献是一个工具，`channel.adapter` 的贡献是一个渠道适配器。**贡献是授权与验收的最小单位**。
3. **最后定插件打包（分发侧）**：把满足以下任一条的贡献拆成独立插件：
   - 需要独立的信任/权限集合或审批节奏；
   - 需要独立版本/发布/回滚；
   - 面向不同用户场景、可独立安装；
   - 携带独立可执行体或重资源。
   其余高内聚贡献合并为一个复合插件（如一个「研究 Agent」包内含 skill + mcp + workspace 预设）。
4. **UI 组件不直接成为插件**：宿主 UI 基元（peers-ui）属于宿主；第三方 UI 只能作为 `ui.surface` EP 的贡献，在 Applet/Lynx 沙箱或宿主注册表渲染，禁止把任意 React/原生代码直接注入宿主组件树。

> 判据一句话：**EP 由「契约能否稳定」决定，贡献由「最小可授权条目」决定，插件由「信任与生命周期是否一致」决定。**

### 2.3 扩展点目录（目标态的接缝全集，示例而非封闭清单）

EP 用 kind-first 稳定 ID（`ep.<domain>.<name>`），注册表是开放的，下面是 Peers 目标态必须覆盖的首批接缝：

| 域 | Extension Point | 贡献示例 | 绑定/信任级 |
|---|---|---|---|
| 导航与外壳 | `ui.rail.item`、`ui.nav.route`、`ui.settings.section` | 一级轨图标、路由页、设置分区 | 声明式 L0 / 沙箱 UI L1 |
| 界面面 | `ui.surface`、`ui.panel`、`ui.action`、`ui.command` | Applet 面板、右侧栏、按钮动作、斜杠命令 | L1 / L0 |
| 国际化/主题 | `i18n.namespace`、`theme.tokens` | 文案包、主题令牌 | L0 |
| Agent 能力 | `agent.skill`、`agent.tool`、`agent.knowledge`、`agent.hook`、`agent.command` | SKILL、MCP 工具、知识包、钩子、命令 | 内容 L0 + 标准进程 L2 |
| 执行环境 | `agent.workspace-preset` | 研发 Git 工作区预设 + AGENTS.md 起点 | L0 |
| 模型/运行时 | `model.provider`、`agent.runtime` | Claude/Codex/OpenCode 适配器 | 进程/gRPC L2 |
| 消息渠道 | `channel.adapter`（committed） | Lark/飞书、RPC 渠道适配器 | 进程 JSON-RPC L2 |
| Bot 编排 | （非 EP）Composition | `channel.adapter` + `agent.runtime` + binding 的组合 | 装配，不是新类型 |
| 数据/契约 | `contract.schema`、`catalog.source` | proto/JSON Schema、目录源 | L0（契约治理） |
| 工程治理 | `qa.gate`、`qa.technique`、`qa.fixture`、`material.shard` | 验收 Gate、技术卡、夹具、物料分片 | L0/受控 L2 |
| 平台内核 | `station.frame`、`desktop.native-driver` | 框架 broker/native、设备驱动 | 原生 SPI L3（仅官方/高信任） |

新增 EP 必须走「EP 注册」：有 owner、契约、信任级、 cardinality、失败语义与验收 Gate；否则不允许在代码里私开接缝。

### 2.4 三种生命周期平面（先裁定「什么算插件」）

「任何地方可扩展」不等于「任何东西都是用户可安装插件」。按供给与治理方式分三个平面，各自生命周期不同：

| 平面 | 例子 | 谁供给/安装 | 生命周期 | 是否进商店 |
|---|---|---|---|---|
| **P-user 用户安装态** | Applet、Agent 包、Skill、MCP、Channel、Provider | 用户/团队从源安装，逐项 consent | 完整安装/更新/回滚/卸载 | 是（applet/agent 两类） |
| **P-managed 托管分发态** | x-config 指令/目录、主题令牌、官方预置 | 平台签名下发，用户启用/切换 | 版本下发+灰度+吊销，**不是用户安装包** | 否（配置/外观设置） |
| **P-engineering 工程治理态** | `qa.gate/technique/fixture`、material shard、frame SPI | 工程/验收体系与官方 | CI/仓库治理，非产品运行时安装 | 否 |

因此：主题/文案在产品运行时是 **B0 贡献**，但其分发走 P-managed（或随用户插件包）；x-config 是托管配置平面，不进插件安装生命周期；`qa.*` 是工程治理扩展，不面向终端用户。§2.3 目录据此区分 **committed（目标态首批必须落地）** 与 **candidate（开放但未承诺）**，避免「必须覆盖」与「示例」的措辞矛盾。

### 2.5 EP 开放成熟度与稀缺接缝策展

EP 描述符带 `access: internal | partner | open` 与成熟度。首个样板（rail/settings）即使只有官方供给也成立：EP 先以 `internal` 注册，出现第二供给方并通过契约评审后升 `partner/open`（修正「必须先有第二供给方才建 EP」与样板的冲突——见 UEA-D1 修订）。

一级轨、默认 Provider、默认主题等是**稀缺产品铬/单值选择**，不能允许任意插件直接抢占：

- `ep.ui.rail.item` 默认 `partner` 且受**配额 + 策展 + 排序**约束；第三方入口进入「更多/扩展区」或用户 Pin，不直接改写一级 IA（与 D-23 的 Pin 扩展区一致）。
- 单值 EP（`cardinality: single-active`，如默认模型/主题）由用户选择器决定激活项，支持多贡献但同一时刻仅一个 active。

---

## 3. 统一协议内核（Universal Plugin Kernel）

所有 EP、所有绑定共享同一控制面协议内核。线协议的帧/握手已有落地实现（`packages/sdk/go/pluginrpc` 的 NDJSON JSON-RPC 1–4），但「OPP 统一内核」本身是本提案；协议细节以 PR #53 的 OPP 规约为线协议候选真源，本文只定义与执行方式无关的内核不变量。

### 3.1 统一身份

- `pluginId`：点分全局 ID（商业/分发身份），官方保留 `peers.` 前缀。
- `runtimeId`：执行面原生 ID（如 channel 的 `lark`），由适配层映射，不作为第二套身份。
- `materialId`：Material Atlas 的 kind-first ID（如 `external-service.channel.lark`）。
- `installationId`：Host 生成的安装实例；`contributionId`：包内唯一贡献 ID。
- 三者在注册记录中绑定，active source 不保留 alias（迁移见 [integration.md](./integration.md)）。

### 3.2 统一清单与贡献描述符

`plugin.json`（`peers.plugin/v1`）= 身份/版本/平台/依赖 + `contributes[]`（每条指向一个 EP + 载荷引用）+ `permissions[]` + `runtime`（绑定声明）+ `configSchema` + 签名/完整性。贡献不另立清单格式，统一为：

```text
Contribution { point: "agent.skill", id, version, payloadRef,
               capabilities[], permissions[], configSchema?, materialId? }
```

### 3.3 统一生命周期

`Discovered → Verified → Linted → Consented → Installed → Registered → Enabled → Running`，以及 Disable / Update(灰度+回滚) / Uninstall（对称注销）/ Revoked。状态机与失败语义见 [data-model.md](./data-model.md)。

### 3.4 统一授权、配置、事件、错误、版本

- 权限：能力声明是上限，运行时按 `installation × contribution × actor/agent/conversation` 判定；高危逐项 consent、可撤销、可审计。
- 配置：`configVersion` 传播、SecretRef、配置更新通知；密钥不进包/日志/argv。
- 事件：统一 `requestId/sequence`、取消传播、幂等键、退避重试、背压与帧/负载上限。
- 错误：统一错误 kind（`invalid_request/unauthorized/rate_limit/unavailable/rejected/cancelled/internal`）+ 传输码映射。
- 版本：清单 `schemaVersion` 与线协议 `protocol` 双版本协商，N/N-1 兼容窗。

### 3.5 第三方可独立实现的签约要点（不可留空）

要让第三方仅凭公开契约实现，以下必须在协议规约（PR #53 OPP → 本模块 data-model 的线绑定）中给出确定性定义，UEA 不重复字段、只锁定要求：

- **签名与完整性**：被签名载荷的规范化（canonical JSON / 字节拼接顺序）、`integrity.json` 每文件 sha256/size、签名文件格式、ed25519 keyId 与 trusted key ring、根信任预置、密钥轮换与吊销传播（吊销条目 + 已装实例降级）。
- **stdio 通道纪律**：stdout **只允许** JSON-RPC 帧；日志走 stderr 结构化 NDJSON（Host 采集）或扩展后的无 id `log` 通知（需先扩帧判别），第三方 SDK 必须默认不向 stdout 写非帧内容。
- **包与依赖**：目录布局、平台 entry、依赖声明（宿主最低版本/其他插件依赖）、配置 schema 与配置迁移、增量 consent（新增高危 scope 需重新同意，不静默提权）。
- **错误映射**：统一 kind 必须映射到既有 Station `ErrorResponse` 码段（10000s/20000s/30000s）与 Desktop `AppResult`/`ErrorCode`，不得另起一套孤立码表。
- **导出契约**：`channel.proto` 等内部 message 导出版本化 JSON Schema + 多语言 SDK；方法表 ↔ proto ↔ SDK 一致性测试。

在这些项定稿前，「第三方可独立实现」只能算目标，Conformance 门保持 UNPROVEN。

### 3.6 标准归属：协议与 schema 的唯一真源在 peers-touch

`peers-plugins` 是**官方插件仓与样例消费方（follower）**，不是标准制定方。所有可互操作标准必须在 **peers-touch 根项目**维护、版本化并发布：

- **契约真源**：跨端消息/方法/枚举在 `model/domain/extensibility/*.proto`（proto-first），复用既有 `model/domain/{channel,runtime_plugin,provider_plugin,applet,agent}`。
- **描述符 schema 真源**：由契约导出/评审的 `plugin.schema.json`（`peers.plugin/v1`）落在根项目（建议 `model/domain/extensibility/schema/` 或 `packages/sdk` 发布物），带 `$id` 与版本。
- **SDK / Conformance**：`packages/sdk` 与 `tooling/scripts/plugin-conformance` 在根项目，第三方与 peers-plugins 都消费发布产物。
- **peers-plugins 的角色**：只放官方插件包与可运行样例（`applets/ skills/ agents/ mcp/ providers/ storefront/` 及未来 channel）；其根目录 `plugin.schema.json` 改为**按版本钉住的消费副本/校验依据**，不得在该仓独立演进 `type` 枚举或字段；标准变更先在 peers-touch 走 ADR + proto，发布后再更新 peers-plugins 的 pin。
- **当前差距（已核实）**：现行 `type` 枚举 `applet|storefront|skill|agent|mcp|provider` 的 schema 物理上只在 peers-plugins 仓，且缺 `channel`；这是标准归属倒置 + 枚举不全。UEA 接受后第一件治理动作是把 schema 上收根项目并补 channel/统一 plane-kind。

---

## 4. 执行绑定多态（同一个内核，不同装载方式）

内核统一控制面；**数据面按 EP 的信任级与形态选择绑定**。这是「协议能用在每个组件上」但「不让每个组件都变成重进程」的关键。

| 绑定 | 装载什么 | 隔离/执行 | 典型 EP | 现状对应（背景） |
|---|---|---|---|---|
| **B0 声明式内容** | JSON/Markdown/令牌/文案/目录 | 不执行代码，Host 直接渲染/索引 | rail.item、settings.section、i18n、theme、command-template、workspace-preset、knowledge | 硬编码 rail、x-config、locales、Skill 正文 |
| **B1 沙箱 UI** | Lynx/Applet bundle + service | 独立运行时 + Capability Gateway 强授权 | ui.surface、applet | Applet Runtime、Note/Atelier |
| **B2 标准协议进程** | 外部可执行/服务，stdio JSON-RPC 或 gRPC 或 MCP | 进程隔离 + 能力白名单 + 资源限制 | channel.adapter、model.provider、agent.runtime、agent.tool(MCP) | channel pluginrpc、providerplugin、runtime_plugin、MCP |
| **B3 原生 SPI** | 编译进/受控加载的原生模块 | 同进程最高信任，仅官方/ vetted，稳定 SDK/ABI | station.frame.plugin、native-driver | `frame/core/plugin`、Desktop driver |

绑定选择规则：

- 能用 B0 表达的，禁止要求代码执行；
- 需要 UI 的第三方贡献一律 B1，不得 B3；
- 需要访问外部平台/模型/工具的，优先 B2（MCP/JSON-RPC/gRPC），不开放任意 HTTP 工具插件；
- B3 仅用于无法跨进程满足的内核级扩展，且必须有独立 ADR 与 owner。

**信任级挂在 `(EP, binding)` 维度而非 EP 单值**：同一 EP 的不同绑定隔离级可能不同（如 `agent.skill` 的 Markdown 正文是 L0，其附带脚本执行是受控 L2；`ui.settings.section` 可用 B0 声明或 B1 沙箱 UI）。EP 描述符给出允许的绑定集合，每个绑定各自声明 `trustTier/contractRef/failureSemantics` 与所需 consent。

**复合插件可多绑定**：一个 Plugin 可含多个 runtime adapter / 多种绑定（如研究 Agent = skill B0 + MCP B2 + workspace B0；Lark Bot = channel B2 + agent 组合）。运行时声明从插件级单值改为 `runtimes[]`，并由 **Composition** 表达跨 EP 的装配（见 data-model §1）。

每种绑定实现同一组控制面回调（register/health/config/apply/teardown），差异只在数据面传输。

### 4.1 B2 独立后端拓扑与授信扩展点（UEA-D17 落地契约）

插件自有后端一律是独立进程/服务，平台只做**受管通信代理 + 授信校验 + 审计**，不新增 Station subserver。拓扑与安全规则已在 Station 网关库 `apps/station/app/subserver/extensibility/gateway/backend.go` 落为可测契约：

- `BackendTopology = local-process | sidecar | remote`。`BackendEndpoint.Validate()` 强制：`local-process` 不走 URL（由 Host 监督器 spawn）；`sidecar` 的 `baseUrl` 必须是 loopback（`localhost/127.x/::1`）的 http(s)；`remote` 必须 https。
- 代理默认拒绝：`BackendEndpoint.ProxyTargetAllowed` 在未声明 `allowedPaths` 时返回 false；路径按段模板匹配（`{param}`/`*`，`*` 至少一段），拒绝前缀误配与 `..` 穿越。
- 受管转发器 `gateway/proxy.go`（Desktop 侧对应 `apps/desktop/src-tauri/src/application/extensibility/runtime/proxy.rs`）每次转发前重算端点与白名单，剥离入站 `Authorization/Cookie/Host/Content-Length`（后端鉴权只走平台授予的 `TrustGrant`/签名），可选用 `RequestSigner` 附加签名，限制响应体上限，不可达归类 `ErrProxyUnreachable`。

授信对标开放平台，本期**只预留接口与占位，不实现完整一次性 code/签名流程**（D17 决策 3）：

- `CodeExchanger.ExchangeCode(ctx, code) (TrustGrant, error)`：一次性授权码换取预注册凭据授予。
- `RequestSigner.SignRequest(method, path, body, grant) (headers, error)`：Host→后端请求签名。
- `CallbackVerifier.VerifyCallback(headers, body) error`：后端→Host 回调的签名+时间戳校验。
- `TrustGrant` 只存 `CredentialRef`（SecretRef/标识），绝不存原始密钥；含 `ExpiresAt` 与窄 `Scopes`，可吊销。

这三个扩展点的真实实现、密钥保管与轮换、开放注册均在网关与审计成熟后另立决策；M3 阶段可被网关路由的 Station service 仅限官方。本地独立进程后端（如 R3 vocab）已由 Host 监督器 + 受管代理跑通真实 install→spawn→proxy Journey，证明拓扑可迁移而无需 Station subserver。

---

## 5. 逻辑架构与视图

**视图：Logical Layer（主）+ Control Plane**。箭头含义：`──▶` 注册/装载/调用；控制面与数据面分开。

```text
┌─────────────────────────────── 控制面（统一治理） ───────────────────────────────┐
│ Extension Point Registry（宿主声明的接缝+契约+owner）                              │
│ Plugin Registry / Catalog（包、版本、签名、贡献、安装记录）                         │
│ Policy & Consent（能力/授权/审批/审计）        Distribution & Trust（源/签名/密钥） │
│ Material Atlas 投影（EP/插件/贡献/契约/门禁 的稳定身份与证据）                      │
└───────────────▲───────────────────────────────────────────────▲──────────────────┘
                │ register contributions / manifest              │ policy decisions
┌───────────────┴───────────────────────────────────────────────┴──────────────────┐
│                                 数据面（按绑定装载）                                │
│ B0 Content Loader   B1 Applet/Lynx Runtime+Gateway   B2 RPC/gRPC/MCP Supervisors  │
│ B3 Native SPI（高信任）                                                            │
└───────────────▲───────────────────────────────────────────────▲──────────────────┘
                │ 宿主模块拥有并强制执行契约                          │ 外部进程/服务
   Client UI/页面/Agent ── consumes EP ──▶ Host Modules ◀── Channel/Provider/MCP/插件
                              │
                     Station（跨端目录/凭据/服务端适配器/权威数据）
```

- **System Context**：开发者/官方供给插件 → 分发源（Git Tap / 签名目录 / Station Store / 本地）→ Peers（Client + Station）→ 最终用户；外部平台（飞书、模型厂商、MCP 服务）经 B2 接入。
- **Authority Map**：**目录/签名/跨端分发权威归 Station 与源**；**安装状态（installed/enabled/consent/本地句柄）归各 Host（Desktop Rust records / Mobile / Station）为唯一本地 SoT**，Station 只做跨设备聚合与目录，不取代 Host 安装态（与 D-23、在途 `plugin_sources` M1 的 Desktop records.json 一致）；Client 拥有本地装载、UI 注册表与设备态；Model/domain 拥有共享契约语义（被两端消费，不是运行跳点）；Material Atlas 只拥有身份/追溯，不拥有运行时行为。

### 5.1 前端挂载注入与前后端通信链路（Dynamic Flow）

「前端挂载注入」与「插件后端通信」是两条不同的链路，按绑定区分；宿主前端从不直接信任插件。

**A. B1 沙箱 UI 插件（Applet / storefront）——前端挂载注入 + Bridge**

```text
Host 页面/EP Registry
  → Surface Manager 按 contribution 挂载容器（Desktop: DOM 内 <lynx-view>；Android/iOS: LynxView；Web: WebHost 适配）
  → Applet Kernel(TS, 宿主侧) 创建 session/lifecycle/resource
  → 加载 main.lynx.bundle（插件前端运行在沙箱运行时，不 import 宿主 API）
  → 插件经 SDK 发起 RuntimeInvokeEnvelope(protocol=peers-touch.applet.bridge)
  → Bridge Host Module / BridgeDispatcher 收 envelope：validate protocol/session → parse method
  → Capability Gateway（Desktop Rust / Mobile native / Station）做权限+审计+配额
  → 结果/错误按同一 envelope 返回；Host→Applet 事件走 BridgeEvent 订阅
```

权威表达：挂载/平台差异见 [../../platform/applet-runtime/runtime-architecture.md §4–§10](../../platform/applet-runtime/runtime-architecture.md)，Bridge envelope/方法/错误/会话见 [../../platform/applet-runtime/data-model.md §4–§8](../../platform/applet-runtime/data-model.md)，SDK 能力面在 `packages/applet-sdk/src/capabilities/`。硬边界：禁止 iframe/postMessage 桥、禁止插件直接调 Tauri command/import desktop_api，敏感能力只在 Gateway 执行。

**B. B2 后端/进程插件（Channel/Provider/Runtime/MCP）——宿主与插件后端通信**

```text
Host Supervisor 启动插件进程（平台 entry，环境白名单+SecretRef）
  → stdio NDJSON JSON-RPC：initialize 协商 protocol →（Provider）plugin.enroll
  → 业务方法（channel: bindingStart/deliver/inboundEvent/cardAction…；runtime: Execute/Event/Approval/Hook；provider: Generate/ListModels）
  → Host Policy/PEP 校验 installation×scope×identity → 适配器/外部平台或模型
  → 事件流/取消/健康/重启重放 binding；凭据经 getCredential/派生令牌，不进 argv/日志
```

权威表达：帧/错误码/握手在 `packages/sdk/go/pluginrpc/{wire,peer}.go`，Channel 方法与消息在 `channel/pluginrpc/methods.go` + `model/domain/channel/channel.proto`，Agent 执行在 `runtime_plugin.proto`，Provider/enroll 在 `provider_plugin.proto`。MCP 走标准协议，不经私有帧。

**C. 声明式 B0**：无运行时通信；前端 EP Registry 直接把贡献（导航项/设置分区/文案/主题/命令模板）渲染进宿主组件树，数据经同一清单/配置通道。

> 一句话：**「挂载注入」是 Host 把插件 UI 放进受管 Surface 并经 Bridge/Gateway 收口；「后端通信」是 Host 经标准协议与插件进程/服务对话。两者共用同一身份、授权与审计内核，但传输与隔离不同。**

### 5.2 插件与 Peers-Touch 的多方关系（System Context）

**Viewpoint: System Context。** 箭头只表示在线/构建期交互与标准依赖方向。

```text
插件开发者 / 官方团队
   │ 编写包(plugin.json + 贡献 + 资源)
   ▼
peers-plugins 官方插件仓（follower：包与样例，pin 消费标准）
   │ 发布产物 / Git Tap / 提交到源
   ▼
分发源与目录 ──(签名 catalog / Git / Station Store / 本地导入)──┐
                                                              ▼
┌──────────────────────── Peers-Touch 标准与运行时 ────────────────────────┐
│ peers-touch 根项目（标准源）                                              │
│   model/domain proto + plugin.schema.json + packages/sdk + Conformance  │
│                          │ 发布版本/契约                                  │
│   ┌──────────────────────┴───────────────────────┐                      │
│   │ Client Host（Desktop/Mobile/Web）              │                      │
│   │  EP Registry · Surface 挂载 · Bridge · 本地PEP │                      │
│   │  安装态 records(SoT) · Applet Runtime          │                      │
│   └──────────────────────┬─────────────────────────┘                      │
│                          │ 目录/凭据/服务端适配器/聚合                       │
│   ┌──────────────────────┴─────────────────────────┐                      │
│   │ Station（跨端目录/签名源/Channel·Provider 监管） │                      │
│   └──────────────────────┬─────────────────────────┘                      │
└──────────────────────────┼───────────────────────────────────────────────┘
                           │ B2 协议（JSON-RPC/gRPC/MCP）/ B1 Bridge
              ┌────────────┴─────────────┬──────────────────────────┐
              ▼                          ▼                          ▼
        插件进程/外部服务          外部平台（飞书/Lark）        模型厂商/MCP Server
        (channel/provider/
         runtime)
最终用户 ──使用──▶ Client UI（挂载的插件 Surface / 工具 / 渠道 Bot）
```

各方权责：

| 参与方 | 角色 | 拥有/不拥有 |
|---|---|---|
| peers-touch 根项目 | **标准制定者**：proto/schema/SDK/Conformance、Host 运行时与强制 | 拥有协议与安全根；不拥有具体插件内容 |
| peers-plugins 仓 | 官方插件内容仓 + 样例（follower） | 拥有包内容；按版本消费标准，不定义协议 |
| 第三方开发者 | 插件供给方 | 拥有自己的包；只能用公开契约/SDK，受权限与签名约束 |
| Client Host | 前端挂载、本地安装态、Bridge/PEP、设备能力 | 本地 SoT；不做跨端目录权威 |
| Station | 跨端目录/签名/凭据/服务端适配器与聚合 | 服务端插件运行；不覆盖 Host 安装态 |
| 外部平台/模型/MCP | 被接入的外部系统 | 不取得 Peers authority |
| 最终用户 | 安装/同意/使用/撤销 | consent 与数据所有权 |
| Material Atlas | 身份/BOM/证据投影 | 不参与运行时决策 |

---

## 6. 运行时单元、边界与依赖规则

### 6.1 运行时单元与生命周期 owner

- **EP Registry**：每个运行时（Desktop/Mobile/Station）内的进程内注册表；EP 由宿主模块在启动时声明，契约来自 proto/类型包。
- **Plugin Supervisor**：按绑定管理 B1/B2/B3 实例的启动、握手、健康、退避重启、取消、停止与资源配额。
- **Content Indexer**：B0 贡献的校验、索引与热更新。
- **Policy Engine（PDP/PEP）**：集中策略判定（PDP，可由 Station/本地策略服务提供）+ 各 Host 本地执行点（PEP）。Client 的 B0/B1 与离线装载必须有**本地 PEP 与 consent 缓存判定**，不能每次依赖在线 Station；敏感调用在进程内 Gateway 强制。
- **Distribution Client**：源发现、拉取、验签、完整性、安装。
- 跨端一致性由 Station 目录与 proto 契约保证；本地装载态归 Client。

### 6.2 允许 / 禁止关系（架构不完整必须有禁止项）

允许：

- 插件 → 其声明的 EP（经 Policy）；
- 宿主模块 → EP Registry 查询贡献并按契约调用；
- 控制面 → 数据面下发配置/生命周期；数据面 → 控制面上报事件/健康/凭据请求；
- 任意绑定 → MCP/标准协议外部能力。

禁止：

- 插件修改/替换 EP 契约本身或 Registry 的其他贡献；
- 插件直接访问凭据存储、其他插件数据、宿主内部模块（只能经 Gateway/SDK 暴露的能力）；
- B0 贡献携带可执行代码；第三方 UI 以 B3 注入宿主进程；
- 绕过 Policy/Gateway 的网络、进程、文件、消息发送；
- 插件自定义身份/权限/清单词汇形成第二套事实；
- 在运行时调用路径上把 Model 当作请求跳点；
- 未声明/未授权能力的隐式提权，或把 provenance 当信任边界。

---

## 7. 与物料架构（Material Atlas）的关系

UEA 是 Material Atlas 的一个**治理域消费者与供给者**：

- 每个 EP、Plugin、Contribution、协议方法、权限项都映射为 kind-first 物料（如 `ep.agent.skill`、`external-service.channel.lark`、`contract.channel.DeliveryRequest`），T1 对象必须有身份证与 owner。
- 注册表可由 `plugin.json` / EP 声明 / proto / methods 表 **federated 生成**分片，人工补 owner 与验收。
- 「物料化」回答的是**身份、BOM、追溯与证据**；UEA 回答的是**运行时如何装配与强制**。二者正交：物料图谱不是插件协议本身。
- 公开 Product Atlas 只投影已签名、active、证据达标且 `visibility=public` 的插件；UNPROVEN/第三方信任态不外显为可用。

---

## 8. 关键运行语义（必须完备，详见 data-model）

- 注册/发现：EP 先于插件存在；插件安装后按 `point` 挂载；重复贡献按 `(point, contributionId, version)` 去重与灰度。
- 版本/兼容：清单 schema 与线协议双版本；EP 契约语义化版本；major 不兼容拒绝装载并提示。
- 配置：`configVersion` 单调；更新走通知 + 回执；密钥只以 SecretRef/短期派生凭据下发。
- 事件/流：`requestId+sequence`、可重放/读回、取消传播、幂等键、退避重试、有界队列与背压、大负载走引用/分块。
- 故障：统一错误 kind + 传输码；进程崩溃退避重启并重建 binding；安装失败回滚上一稳定版；fail-closed（缺签名/契约/授权即不装载）。
- 多窗口/多实例：一个安装可有多 binding/账号；UI 贡献按窗口/会话隔离；关闭即释放资源。

---

## 9. 质量结果与可证伪门

UEA 的核心主张是「任意合规接缝可被第三方安全扩展且不破坏内核」。它必须可证伪：

1. **契约完备性**：每个 EP 有类型契约、owner、trustTier、cardinality、失败语义；material-id-gate 对缺失/悬空引用失败。
2. **第三方可实现性**：仅凭公开 SDK + 契约，用官方参考插件（一个跨 B0/B2 的 echo + 一个 Lark 式渠道）跑通 安装→同意→注册→调用→事件→卸载。
3. **隔离与授权**：红队用例覆盖路径逃逸、明文密钥、越权调用、跨身份访问、伪造签名、能力提权；全部 fail-closed。
4. **一致性**：EP 方法表 ↔ proto ↔ 导出 JSON Schema/SDK 三方一致；身份三轨映射无冲突。
5. **回归与性能**：插件装载对冷启动/首屏的预算影响有测量门；B0 贡献数量增长下注册表查询与渲染不退化。
6. **真实旅程**：至少一个真实端到端扩展（Lark 渠道或一个 Agent 包）在真实账号链路上 FUNCTIONAL_PASS。

证据入 Acceptance Evidence Store；未跑的门保持 UNPROVEN，不宣称通过。

---

## 10. 决策与替代（摘要）

完整 ADR 见 [decisions.md](./decisions.md)。关键取舍：

- 选 **EP/Contribution/Plugin 三级模型**，否决「万物皆独立插件」（运维/信任爆炸）与「只做硬编码 SPI」（无法生态供给）。
- 选 **统一控制面 + 多态绑定**，否决「一种传输统包所有插件」（UI/内容/进程语义差异过大）。
- 选 **颗粒度由契约与信任边界决定**，否决按 UI 组件或代码文件切插件。
- 选 **L0–L3 信任分级**，第三方代码默认 out-of-process；否决任意 in-process 插件。
- 选 **单一身份三轨映射**，否决多套 manifest/ID 长期并存。

---

## 11. 官网 App 专门章节（Public Projection）

整体架构、生命周期等重要架构必须在**官网 App 有专门、可下钻的章节**，而不是只存在于仓库 docs。官网是 Material Atlas 的公开投影，遵守 [material-atlas projections](../../engineering/material-atlas/projections.md)：**只渲染由权威图谱/文档生成的、脱敏的公开内容；官网不是第二事实源**。

### 11.1 章节地图（落到现有官网路由与组件）

| 官网章节 | 路由/载体（已有机制） | 内容来源（权威） | 视图 |
|---|---|---|---|
| 扩展架构总览 | `/[lang]/architecture` 新增「插件与扩展」章节组（`AtlasPreview.astro` sections + archify JSON） | 本文 §1–§4、§5.2 多方关系 | System Context + Logical Layer |
| 插件生命周期 | architecture 章节内独立「生命周期」章，用 archify `lifecycle` renderer | data-model §5.3 主状态机+绑定子状态 | Lifecycle/State |
| 挂载与通信 | architecture 章节「挂载注入与前后端通信」 | 本文 §5.1 | Dynamic Flow（时序只在此处） |
| 扩展点目录 | `/[lang]/docs/extensibility` 模块章（`docs/[module].astro` + i18n `docs.modules`） | data-model §3 EP 描述符、§2.3 EP 目录 | 目录/表格 |
| 插件类型与接入 | docs 模块内「类型与接入」章 + Developer role lens（`atlas.astro` Graph/RecipeExplorer） | integration §2 映射、peers-plugins 样例 | Recipe/BOM |
| 架构图谱下钻 | `/[lang]/atlas` 的 `developer` 角色镜片 | Material 联邦分片（`packs/plugin`） | Graph-first |

现有可复用资产：`apps/official-site/architecture/*.{en,zh}.json`（66 个 archify 规格，已含 `applet-runtime`、`provider-plugins`、`provider-plugin-loading` 等中英文章节）、`tools/archify/renderers/lifecycle`、`AtlasPreview`、`GraphExplorer/RecipeExplorer`。UEA 新增图按项目规范用 `*.diagram.json` + `diagram-render.mjs` 产出 SVG，再转成官网 archify 章节，Markdown/官网都只嵌成品。

### 11.2 公开/脱敏与状态门禁

- 公开章节只呈现：理念、EP/类型模型、生命周期、通信拓扑、开发者如何接入、公开样例。
- 不公开：内部 owner 路径、凭据/密钥、租约、UNPROVEN 证据、未发布计划、内部仓库绝对路径。
- **状态即文案**：Draft/proposed 的 UEA 章节在官网标「设计中 / Proposed」，不得呈现为「已支持/可用」；只有经 Conformance + 真实旅程验证的能力才标 Available（与 Atlas `public` 投影和 UNPROVEN 规则一致）。
- 中英双语（`en`/`zh`）同步；章节 JSON 与 i18n 字典缺译不发布。
- 生成链：docs/diagram/registry → 校验 → 生成官网 JSON/数据 → 构建；官网不手写第二份架构事实。

### 11.3 验收

- 官网存在可从导航到达的「插件与扩展」专章，含总览、生命周期、挂载通信、EP 目录、接入五节（中英）。
- 生命周期图与 data-model §5.3 一致（同一规格生成，不手工维护两份）。
- 公开投影脱敏检查通过；Proposed/Available 状态与证据一致。
- 这些是实现期任务，归属执行计划；本设计只定章节契约与来源。

---

## 12. 与既有文档的关系

- 本文是**目标态北极星**。
- [../../platform/applet-runtime/plugin-product-landscape.md](../../platform/applet-runtime/plugin-product-landscape.md)：产品分类与场景全景（背景与产品视图）。
- `platform/applet-runtime/plugin-open-protocol.md`（协议细节与历史取证，正在 PR #53 评审；合入后路径如上）：其内容应被本文 §3–§4 收编为「内核 + 绑定」的详细规约，后续按本文重构归属。在线：http://10.37.246.80:3000/shuxian/peers-touch/pulls/53/files
- [../../platform/applet-runtime/agent-plugin-package-capabilities.md](../../platform/applet-runtime/agent-plugin-package-capabilities.md)：Agent 包载荷专项，是 `agent.*` EP 的细化。
- [integration.md](./integration.md)：现状使用点 → 目标 EP/绑定的落脚点映射与收敛原则（不含分期排期）。
