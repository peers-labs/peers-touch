# UEA 设计决策（Decisions）

> Status: Draft（proposed，待架构评审）。每条含上下文、决策、理由、替代方案、正负后果与反转条件。

## UEA-D1：采用 Extension Point / Contribution / Plugin 三级模型

- **Context**：Peers 已有多套扩展机制（Applet、Skill、MCP、Channel、Provider、x-config、frame plugin、硬编码 rail/settings），散点且各自定义身份与生命周期。诉求是「任何地方都可插件化」。
- **Decision**：区分宿主拥有的**扩展点（契约）**、插件供给的**贡献（最小可寻址条目）**、签名分发的**插件（信任/生命周期单元）**。
- **Rationale**：把「能不能扩展」（EP 契约）、「扩什么」（Contribution）、「怎么分发信任」（Plugin）三个变化速率不同的问题解耦；既支持任意接缝开放，又避免每个组件都成为重插件。
- **Alternatives**：
  - 万物皆插件（每个 UI 组件/工具都是独立包/进程）：信任、进程、版本、UI 一致性成本不可接受。
  - 只做硬编码 SPI（编译期 trait）：无法第三方生态、无法热安装。
- **Consequences**：需要 EP 注册治理与契约版本；宿主初期要把硬编码接缝重构为 EP，但这正是落脚点。
- **Reversal trigger**：若 EP 抽象在多数接缝上反而增加间接层且无第二供给方，回退为「仅在有生态需求处开 EP」。

## UEA-D2：统一控制面内核 + 多态执行绑定

- **Decision**：身份/清单/授权/生命周期/目录/审计统一；执行按 B0 内容、B1 沙箱 UI、B2 标准协议进程、B3 原生 SPI 绑定。
- **Rationale**：内容、UI、外部进程、原生模块的隔离与语义本质不同，单一传输无法同时满足；但治理语义必须一致，否则再次碎片化。
- **Alternatives**：单一 JSON-RPC 统包（UI/内容也要进程化，过重）；每套机制独立治理（现状的碎片化）。
- **Consequences**：要维护内核规范与各绑定 SDK；新增绑定需经架构评审。

## UEA-D3：颗粒度由契约与信任边界决定，而非组件大小

- **Decision**：EP 边界看契约稳定性与第二供给方；贡献对齐 EP 条目；插件打包看信任域/发布节奏/独立资源。
- **Rationale**：UI 组件尺寸与安全/分发边界无关；按文件或按钮切分会制造大量无法独立授权的碎片包。
- **Consequences**：需要打包指南与评审判据；复合 Agent 包成为一等形态。

## UEA-D4：第三方代码默认 out-of-process，信任分级 L0–L3

- **Decision**：B0 无代码；第三方 UI 仅 B1（Lynx 沙箱 + Gateway）；外部能力走 B2（MCP/JSON-RPC/gRPC）；B3 同进程 SPI 仅限官方/vetted 且独立 ADR。
- **Rationale**：Peers 是去中心化、含凭据与社交关系的产品，任意 in-process 代码破坏安全根；Custom HTTP Plugin 已被正式否决即为例证。
- **Alternatives**：允许任意原生插件（生态最强但安全/稳定性/跨端成本最高）。
- **Consequences**：某些高性能/深集成场景需 B3 白名单；以 SDK/ABI 稳定化控制成本。

## UEA-D5：单一身份模型，三轨映射、无 active alias

- **Decision**：商业 pluginId / runtimeId / materialId 在注册记录绑定；迁移一次性原子完成（含 channel `lark` 硬编码），active source 不保留别名。
- **Rationale**：多 ID 长期并存是当前碰撞与追溯困难之源；Material Atlas 已确立 no-legacy 原则。
- **Consequences**：需要一次性迁移与兼容窗；历史证据/Run ID 不改写。

## UEA-D6：商店仍只有 applet | agent 两类，plane/kind 正交

- **Decision**：维持 D-22 的 `category` 两值；Channel/Provider 等用 `plane=station-adapter`、`kind` 表达，默认进管理面而非 C 端 Tab。
- **Rationale**：避免商店分类膨胀；渠道/Provider 是运维/团队能力，不是普通消费者商品。
- **Consequences**：未来「渠道市场」是同一内核 + 新 visibility/审核策略，不新增 category。

## UEA-D7：UEA 与 Material Atlas 正交，物料化是治理投影

- **Decision**：UEA 管运行时装配与强制；Atlas 管稳定身份/BOM/证据。EP/插件/贡献必须可投影为物料，但图谱不参与运行时决策。
- **Rationale**：避免把验收/文档图谱变成第二运行时；满足「插件化要统筹物料架构」。
- **Consequences**：需要 federated 生成器与 T1 身份证门禁；运行态不入图谱。

## UEA-D8：契约 proto-first，跨端语义唯一真源在 model/domain

- **Decision**：EP 的跨端消息/方法以 proto 定义并导出版本化 JSON Schema/SDK；清单是契约投影。
- **Rationale**：现状 channel.proto 已有 106 条 message 但仅内部 protojson，第三方无法据此实现；必须公开版本化契约。
- **Consequences**：协议变更走 proto 治理与兼容矩阵；短期需补导出与一致性测试。

## UEA-D9：目录权威与安装权威分离

- **Context**：在途 M1（`plugin_sources`）与 D-23 已定 Desktop Rust `records.json` 为安装态 SoT；早期 UEA 草稿曾写 Station 为安装记录权威，二者冲突。
- **Decision**：源/目录/签名/跨端分发权威归源与 Station；安装状态（installed/enabled/consent/本地句柄）归运行所在 Host；Station 仅聚合跨设备视图。
- **Rationale**：安装是设备本地运行事实（离线可用、本地句柄/进程），集中权威会造成双写与离线失效；与既有 M1 切片一致。
- **Consequences**：需要跨设备聚合契约；Station 不覆盖 Host 记录。
- **Reversal trigger**：若未来要求安装态强一致跨设备漫游，再引入 Station 权威 + Host 缓存。

## UEA-D10：三类生命周期平面，不把一切都做成用户插件

- **Decision**：区分 user-installed / managed-distribution / engineering-governance 三套生命周期；x-config/主题令牌走托管下发，qa.* 走工程治理，均不进用户安装商店。
- **Rationale**：「可扩展」不等于「可安装」；托管配置与工程 Gate 没有用户 consent/卸载语义，强行套插件生命周期会制造错误交互。
- **Consequences**：EP 目录标 committed/candidate；清单增加 plane；商店只暴露 P-user。

## UEA-D11：复合包多绑定 + Composition，而非单 runtime

- **Decision**：Plugin 支持 `runtimes[]` 多绑定；跨 EP 装配（Bot、研究 Agent）用 Composition 表达，Bot 不是独立 EP/类型。
- **Rationale**：D-22 复合 Agent 包与 Lark Bot 是一等形态，单 runtime 基数不成立。
- **Consequences**：安装/授权按绑定拆分，组合级权限取并集并分别 consent。

## UEA-D12：标准真源在 peers-touch，peers-plugins 仅为官方消费仓

- **Context**：跨类型 `plugin.schema.json`（`peers.plugin/v1`，type 枚举 applet/storefront/skill/agent/mcp/provider）当前物理上只存在于独立仓 `peers-labs/peers-plugins`，peers-touch 根内无该 schema，且枚举缺 channel；D-16 只声明 schema 是唯一真源、未规定物理归属。
- **Decision**：协议、proto、JSON Schema、SDK 与 Conformance 的唯一标准源在 **peers-touch 根项目**（`model/domain/extensibility/` + `packages/sdk` + `tooling`）。`peers-plugins` 是官方插件包/样例仓与标准 follower：按发布版本钉住并消费 schema/SDK，不独立演进标准。
- **Rationale**：标准由宿主与契约方维护才能保证跨端一致、可版本治理与第三方可信；把标准放在某个插件内容仓会让 follower 反向定义协议，且 root 无法对其做门禁/生成。
- **Alternatives**：继续以 peers-plugins 为 schema 源（标准与样例同仓，轻量但归属倒置、root 无法强制一致性）；另立独立 standards 仓（多一个治理面，当前规模不必要）。
- **Consequences**：需要一次性把 schema 上收 root、补 channel 类型与 plane/kind 对齐、让 peers-plugins 改为 pin 消费；D-16 的后果条款据此澄清物理归属。
- **Reversal trigger**：若未来标准需要多宿主/多组织共治，再评估独立 standards 仓 + root 消费。

## UEA-D13：重要架构必须在官网 App 有专门章节，且为生成式公开投影

- **Context**：用户要求整体架构、生命周期等重要架构在官网 App 有专门章节展示；官网已有 `architecture.astro`、`docs/[module].astro`、`atlas.astro`、archify 生命周期渲染器与 Material 公开投影规范。
- **Decision**：UEA 的总览、统一生命周期、挂载/通信、EP 目录、接入五类内容必须在官网有可导航专章（中英），复用现有路由与渲染器；内容由权威 docs/diagram/registry 生成脱敏投影，官网不维护第二事实源；Draft 标 Proposed，验证后才标 Available。
- **Rationale**：架构需要对开发者/公众可发现、可下钻；手写第二份官网内容会与 docs 漂移，违反 Material Atlas「one graph multiple projections」。
- **Alternatives**：只放仓库 docs（可发现性差）；官网手写营销页（事实漂移、无法自动脱敏/状态门禁）。
- **Consequences**：需要 diagram→archify JSON/官网数据的生成与双语、脱敏、状态一致性门禁；官网章节落地归入执行计划，不在本设计排期。

## UEA-D14：Applet/插件 → Agent 显式绑定（accepted 2026-12-14）

- **Context**：现有 `agent.send` 请求体只有 `agentSessionId/message`，没有目标 Agent 标识，`startSession` id 由客户端本地拼接；复合插件无法声明并被授权使用某个 Agent。
- **Decision**：定义 `agent.invoke` EP 绑定；插件以 `agentRef`（固定能力 ID 或 `default`）声明需求，Host 网关解析为当前用户授权的具体 Agent，调用经 consent；插件不得指定他人 Agent。
- **Consequences**：需要清单/组合字段与 Host↔Station 的 Agent 解析契约；详见 [UEA 完整落地计划](./execution-plans/2026-12-13-uea-complete-landing.md) §2、§4。
- **Reversal trigger**：若所有插件只用用户默认 Agent 且无差异化人设，退化为单一 `agent.invoke`。

## UEA-D15：Station Plugin Gateway 作为插件→核心唯一安全入口（accepted 2026-12-14）

- **Context**：Host 侧已有能力网关（禁裸 URL、服务白名单），但 Station 侧没有统一的插件能力代理；Dashboard JWT 是用户登录态，不能下发给插件。
- **Decision**：新增 default-deny 的 Station Plugin Gateway，统一身份、scope 授权、**新发窄 scope、短 TTL、可吊销的 capability token**（不在现有 JWT 上堆 scope/audience）、method/path 白名单、限流与审计；不做通用反向代理。插件经两级网关访问核心能力。
- **Consequences**：新增网关组件与 token/吊销机制；Dashboard Web 现有 JWT 中间件保留，插件流量只走新网关。契约细节见 [UEA 完整落地计划](./execution-plans/2026-12-13-uea-complete-landing.md) §4「D15 网关契约细节」。
- **Reversal trigger**：若出现更轻的、经评审的同效内核级鉴权中间件方案，可合并，但 default-deny 与审计不可降级。

## UEA-D16：复合包多运行时与单事务安装（accepted 2026-12-14）

- **Context**：背单词类插件同时是 applet + 后端 + Agent 绑定，现行 schema 仅单值 `runtime.kind`；D11 已定方向但未落地。
- **Decision**：落地 `runtimes[]` 多绑定 + Composition；一个插件版本多绑定，安装/授权为单事务，失败整体不生效，权限按绑定拆分并分别 consent。复合字段以可选增量进入现行 `peers.plugin/v1`，不新增 v2（见 D18）。
- **Consequences**：依赖 D12 schema 上收 root 与版本化扩展；需要安装事务与回滚。落地闭环见 [UEA 完整落地计划](./execution-plans/2026-12-13-uea-complete-landing.md) C5。
- **Reversal trigger**：若复合需求长期只由官方包承担，可先用“多包 + Composition 清单”过渡，但安装事务语义不变。

## UEA-D17：插件后端独立部署，平台只做通信代理与授信，不新增 Station subserver（accepted 2026-12-14）

- **Context**：owner 明确：插件后端是独立运行单元；原则上不再新增 Station subserver，存量 subserver 还要做减法/插件化，但短期内不改动既有实现。插件后端不一定与 Station 同机——可能是 Station 同环境进程（如今日 provider）、未来 sidecar、或完全远端（典型 applet 后端、Dashboard 后端都可能与 Station 分离）。
- **Decision**：
  1. 插件后端一律按独立进程/独立服务建模，部署拓扑抽象为 `local-process | sidecar | remote`，不得假设与 Station 同进程。
  2. Peers 不内置插件业务后端；对 **Desktop/Mobile ↔ 插件自有后端**提供受管通信代理（proxy）与安全确认机制，而不是把后端收编为 Station subserver。
  3. 授信对标微信开放平台/抖音开放平台：平台与插件后端通过预注册凭据 + 一次性 code/请求签名/回调验签建立可信通道，可吊销。本期只**预留接口、proto 占位与文档/注释**，不实现完整 OAuth/开放平台复杂度。
  4. 第三方注册可被网关路由的 Station service 在 M3 阶段仅限官方；开放注册待网关与审计成熟后另立决策。
- **Rationale**：避免烟囱架构与新的中心化耦合；后端可独立演进/远端部署，平台保持“代理 + 授信 + 审计”的克制角色。provider 今日与 Station 同环境、未来可 sidecar，证明拓扑必须可迁移。
- **Alternatives**：把官方复合后端做成新的 Station `station-subserver`（owner 否决：违背减法、制造新烟囱、无法远端）；做通用裸反代（否决：绕过授权审计）。
- **Consequences**：C4/C5 的服务绑定以“外部后端端点 + 授信”为目标模型；`plugin_package.proto` 用拓扑枚举与 `BackendEndpoint`/`TrustGrant` 占位消息表达，注释标明未来 code-exchange/签名扩展点；R3 vocab 后端按独立服务设计（本期可用本地独立进程/桩验证代理链路，不新增 subserver）。
- **Reversal trigger**：若某官方能力确需与 Station 强一致同进程且独立进程无法满足，需单独 ADR 并走严格 subserver 审核，不默认开放。

## UEA-D18：未发布前只有 `peers.plugin/v1`，只做可选增量，不引入 v2（accepted 2026-12-14）

- **Decision**：标准尚未正式发布，任何演进都在 `peers.plugin/v1` 内以**新增可选字段/可选枚举值**完成；不创建 `v2`、不做版本号跳跃、不维护双版本。破坏性变更在正式发布后才允许走新版本治理。
- **Rationale**：当前无外部稳定消费者，过早版本化只制造迁移与双源负担。
- **Consequences**：D14–D17 字段（agentRef、runtimes、backend 拓扑、trust grant）一律 optional 增量并入 v1 schema；Conformance 持续校验向后兼容（旧样例不改即通过）。

## UEA-D19：删除左下角消息铃铛，通知数据面保留、表现层按模块归属（accepted 2026-12-15）

- **Context**：`NotificationBell` 是聚合好友请求/Moments/@/Agent/系统通知的唯一 Popover（`AppSideNav.tsx:212`），价值随各业务模块自有收件箱成熟而下降；owner 判定该入口“没什么用”，但消息 bus 与通知数据链路必须保留。
- **Decision**：彻底删除铃铛入口与聚合面板；保留 `eventBus`、SSE/实时摄入、notification store 的去重/已读/持久化。系统/任务类通知迁入设置中**独立的 Notifications 页签**（系统/任务历史 + 全部已读/删除 + 全局通知偏好）。迁移顺序为“各模块落点先就位并验证，再删 Bell”。
- **Rationale**：入口合并掩盖了模块所有权；按 runtime-projection 原则让每个模块消化自己的消息，数据面不重复建设。
- **Alternatives**：保留铃铛做纯系统通知兜底（owner 否决：入口冗余）；连通知 store 一起删（否决：丢失已读/去重/持久化与深链数据）。
- **Consequences**：新增 Settings → Notifications 页签；更新 navigationOwnership、i18n、引用 Bell 的 e2e；Mobile `MobileNotificationCenter` 不在本次范围，后续按同原则对齐。

## UEA-D20：好友请求主家定为 Chat/通讯录（accepted 2026-12-15）

- **Decision**：好友请求列表、接受/拒绝、待处理提醒归 Chat/通讯录；Profile 上的关系操作保留。Chat rail 角标纳入好友请求待处理数。
- **Rationale**：接受/拒绝与 `socialChat.friendRequests` 投影、`acceptFriendRequest` 已在 Chat 通讯录与 Profile 落地，铃铛只做聚合。
- **Consequences**：Chat 通讯录置顶请求区并补角标；Bell 的 200/201 处理与深链删除。

## UEA-D21：左下角槽位改为插件/商店入口；Hub 默认 peers-plugins 源、仅手动安装（accepted 2026-12-15）

- **Decision**：
  1. 原铃铛槽位替换为插件/商店入口，点击解析“当前激活的 storefront 插件”并导航到 `applet:<id>`（复用批44 桥）；无 storefront 时给宿主空态与显式安装引导，不自动安装。
  2. 设置 → Extensions 增加“显示插件入口”开关（仅控制 rail 显隐，不是运行时 kill switch）、默认商店选择、信任/授权/吊销/登记等宿主治理；插件自身业务配置归插件（`ep.settings.section`）。
  3. Hub 第一期预置默认 Git 源为 GitHub `peers-labs/peers-plugins`（可加镜像/其它源）；只提供手动显式安装，**不做“安装即植入”/零交互开通**，以保证各关节点可用性。
  4. 该增量在 PR #56 合并后以独立新 PR/堆叠分支落地；吸收 `feat/plugin-git-tap-m1` 的 `plugin_sources` 存储基座，不重复造。
- **Rationale**：市场在既定格式里是 `type=storefront` 的特权自渲染插件，宿主不内置市场页；默认源与手动安装平衡生态开放与节点可用性。
- **Consequences**：新增设备本地“默认 storefront/入口显隐”状态；`store.*` 源/安装网关需补齐并复用 M1 source 记录；入口契约进 navigationOwnership。

## UEA-D22：插件事件能力以“全开放总线为底座 + 统一 wrapper/PEP”，复用同一安全控制面（accepted 2026-12-15）

- **Context**：owner 要求把消息 bus 开放给插件，但明确“以全开放为底座、wrapper 控制机制”，且必须与插件现有安全控制一脉相承，不做烟囱式控制架构。
- **Decision**：
  1. 宿主内部 `eventBus` 保持完整类型化事件词表与发布/订阅，作为全开放底座，不做插件专用残缺总线。
  2. 插件不得直连 bus/window；唯一通道是会话级 `PluginEventWrapper`，把事件建模为能力资源 `event.subscribe` + `event.<name>`（支持段通配），纳入与 `store.*`/网络代理/`applets_invoke` 相同的 manifest 声明 → trust tier → owner grant/consent → D15 scope → audit 裁决链。
  3. wrapper 按授权做载荷投影：高信任全量、低信任最小信号；`auth.*`/身份/PII/完整消息默认不授；事件帧带 seq、有界队列与背压/丢帧计数；订阅绑定会话生命周期，停用即退订。
  4. storefront 从“id 硬钉 `peers.storefront`”放宽为任意合法 id + 持有 `store.*` grant（trust+consent+风险确认）；`store.install/addSource` 仍由 Host 内核权威执行。该放宽是 `peers.plugin/v1` 约束的可选演进，不引入 v2（D18）。
- **Rationale**：开放底座保证能力完整与模块一致，控制收敛到既有 PDP/grant/audit 避免第二套授权；资源化事件让同一套机制覆盖调用与订阅。
- **Alternatives**：硬编码事件白名单（否决：烟囱且与全开放诉求冲突）；直接暴露 bus（否决：破坏隔离、PII/审计不可控）；宿主自建市场页（否决：违背 storefront 插件格式与三方植入）。
- **Consequences**：新增 SDK `events.subscribe/on/unsubscribe` 与 bridge 下行帧、Rust/TS wrapper 与授权资源、schema/Conformance 放宽 storefront；细节契约与默认投影分级在执行计划/安全评审定稿。设计详见 [plugin-entry-and-host-event-bus.md](./plugin-entry-and-host-event-bus.md)。
