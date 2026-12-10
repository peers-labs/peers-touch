# Peers Touch 文档入口

> `docs/` 的目标不是堆文档，而是让人能快速找到**当前有效口径**。
> 本目录采用“按职责分层、按问题导航”的组织方式。

---

## 1. 先记住这条规则

**第一次接手项目、想先把环境跑起来？** 直接看
[GETTING_STARTED.md（开发者快速上手，实验版）](./GETTING_STARTED.md)：
一条 `make dev-up` 装齐工具链并起 Station，含测试账号、常见报错与系统全景速览，
建议交给编码 Agent 按页引导。

看文档前，先问自己：你现在要解决的是哪一种问题？

- **系统为什么这么设计**
  - 去看 `architecture/`
- **外部系统怎么调用我们（公开 HTTP/集成合同）**
  - 去看 `api/`
- **某个平台内部怎么落地**
  - 去看 `client/desktop/`、`client/mobile/`、`station/`
- **跨端客户端体验怎么保持一致**
  - 去看 `client/common/`、`client/chat/`
- **具体代码怎么写才合规**
  - 去看 `global/coding-guide/`
- **为什么历史上会这样演进**
  - 去看 `context/`

这不是为了分目录而分目录，而是因为不同文档回答的是不同层级的问题。

---

## 2. 为什么这样分层

### 2.1 核心逻辑

谁决定谁的**可能空间**，谁就在上游。

- 如果一份文档先定了“系统允许什么关系、什么边界、什么真源”，那后面的实现只能在它允许的范围内展开。
- 如果一份文档只是在这个边界内说明“某个平台怎么组织”，那它就是下游。
- 如果一份文档只规定“代码具体怎么写”，那它就更下游。

所以这里的上下游不是抽象程度，也不是行政级别，而是**约束方向**。

### 2.2 三层分别回答什么问题

#### 架构层真源

回答：

- 为什么这么设计
- 哪些运行单元存在
- 谁依赖谁
- 谁是 Owner
- 谁是真源
- 哪些调用关系允许，哪些禁止

特点：

- 定义系统边界和关系
- 上游约束平台实现
- 不下沉到具体编码细节

#### 平台层真源

回答：

- 在 Desktop / Mobile / Station 这个平台里，具体怎么落地
- 目录怎么组织
- 入口怎么划分
- 模块怎么拆

特点：

- 只能在架构层给定的边界内设计
- 不能反过来改写系统关系
- 面向该平台的开发者

#### 规范层真源

回答：

- 具体代码应该怎么写
- 命名、错误处理、日志、接口、模块组织怎么统一

特点：

- 约束具体编码动作
- 不能推翻平台层组织
- 不能推翻架构层边界

### 2.3 一句话判断法

- 如果你在回答“**系统允许什么关系**”，这是架构层。
- 如果你在回答“**这个平台怎么实现这些关系**”，这是平台层。
- 如果你在回答“**具体代码怎么写**”，这是规范层。

---

## 3. 文档目录职责

### `api/`

放**面向外部调用方的公开 HTTP/集成合同**（端点、鉴权、wire schema、状态码、幂等、限流、示例）。

分类入口与写作规范：[`api/README.md`](./api/README.md)。按能力域组织（如 `api/message-publishing.md`）。

边界：

- 一份对外合同只在 `api/` 定义一次；架构/平台文档只放链接，不复制合同正文。
- 不写内部实现名词（子服务器、表名、内部事件编号、DDD 结构）；内部设计归 `architecture/`、`station/`。
- 合同必须与已上线行为一致，数值以 `model/domain/**/*.proto` 与线上实现为准。

### `architecture/`

放**跨端、跨运行时、跨层边界**的正式架构文档。

Search 当前真源：[封闭域 Search](./architecture/domains/search/README.md)，定义 Client/Station 信任边界与 Desktop/Mobile 本机「找回 + 打开」切片；所选原生证明绑定[指定源码与环境](./architecture/domains/search/acceptance-evidence.md)。

待确认设计：[Mobile Scan Login](./architecture/domains/identity/mobile-scan-login/README.md)
与[通用 Schema / 二维码](./architecture/shared/schema/README.md)。草案不表示功能已实现。

待首轮产品对齐：[下一版 Agent](./architecture/domains/agent/next-agent/README.md)，
包含可操作工作台线框、完整旅程、模块/内部执行设计和交付路线；状态 proposed，
原型模拟不代表生产能力已可用。

待确认设计：[Mobile Agent](./architecture/platform/client/mobile/agent-capability-design.md)，
定义移动端完整生命周期、导航候选、原业务 Owner 接线与失败恢复；状态 proposed，
页面草图不代表正式原型或原生能力已交付。

待确认设计：[Device Login Approval](./architecture/domains/identity/device-login-approval/README.md)
定义凭据先行、登录卡等待、已登录设备审批的 claimant-first 登录模型与恢复短语兜底定位；
当前为 draft，未登记架构模块 registry，不表示功能已实现。

分类入口：[`architecture/README.md`](./architecture/README.md)。该入口按当前
代码边界使用四个物理分类：

- `architecture/domains/`：业务真源与跨端产品合同；
- `architecture/platform/`：Client、Station、contracts 与 runtime 边界；
- `architecture/shared/`：没有业务 authority 的跨域窄能力；
- `architecture/engineering/`：Workflow、治理、质量、Acceptance 与工具链。

适合放这里的问题：

- Station 和 Desktop 谁负责什么
- `desktop-web / desktop-rust / desktop-app / station` 怎么协同
- 存储、i18n、handler 等跨层统一设计

### `client/desktop/`

放 **Desktop 单端内部** 文档。

适合放这里的问题：

- Desktop 的技术栈、目录、模块组织
- Desktop 内部 Provider/Model 架构
- Desktop 平台内部的内核设计

### `client/common/`

放 **Desktop 与 Mobile 共同遵守的客户端通用契约**。

适合放这里的问题：

- 客户端 UX 问题如何从截图/案例沉淀成准则、契约、invariant
- Peers Touch 客户端 UI Identity、模块 UI ID、跨模块 patterns
- 通用表单控件、组合控件、共享交互语义
- 跨端 UI 设计方法论与 AI agent 可执行语言

### `client/chat/`

放 **Desktop 与 Mobile 共同遵守的 Chat / IM 产品体验契约**。

适合放这里的问题：

- Chat 消息结构、边界、操作、状态在双端如何保持一致
- Mobile 与 Desktop 的 IM 体验哪些必须同语义
- 消息气泡、MetaRow、ActionAnchor、Composer 的跨端关系

### `client/mobile/`

放 **Mobile 单端内部** 文档。

### `station/`

放 **Station 单端内部** 文档。

### `global/`

放 **全局原则、编码规范、统一约定**。

### `context/`

放 **历史决策、探索材料、实现报告、演进记录**。

原则：

- 可以解释为什么会变成今天这样
- 但不作为“当前正式架构真源”

### `research/`

放 **外部项目、参考实现和工程实践的研究材料**。

原则：

- 可以作为设计、执行计划和工程基建建设的输入
- 不直接作为当前正式架构真源
- 需要落地时必须回写到对应 `architecture/`、`client/`、`station/`、`global/` 或任务账本

### `.ide/`

放 **IDE / AI 工作材料、任务规格、辅助上下文**。

原则：

- 属于工作过程材料
- 不作为正式产品/架构真源
- `docs/ide/task/` 中的任务调查、排障记录、迁移草稿可能随实现演进而过期；引用时必须回到 `architecture/`、`client/desktop/`、`global/coding-guide/` 交叉确认

---

## 4. 当前真源规则

### 4.1 架构层真源

- 分类总入口：`architecture/README.md`
- 机器治理模块：`architecture/engineering/architecture-governance/architecture-modules.json`

以下列表保留高频正式真源导航；专题状态、草案/历史边界与完整分类以
`architecture/README.md` 和最近的模块 README 为准。

- 项目整体架构：
  [`architecture/architecture.md`](./architecture/architecture.md) ·
  [逻辑分层图](./architecture/architecture.svg) ·
  [运行时拓扑](./architecture/runtime-topology.svg) ·
  [权威图](./architecture/authority-map.svg)
- Desktop / Mobile 客户端关系、共享资产复用准入、portable Rust core 与平台 Host：
  `architecture/platform/client/cross-client-runtime/README.md`
- 状态机目录（全端 FSM 汇总索引）：`architecture/engineering/architecture-governance/state-machines.md`
- Station 与 Desktop 边界：`architecture/platform/station-desktop-boundary.md`
- Desktop 运行时关系：`architecture/platform/client/desktop/runtime.md`
- 统一 Handler 架构：`architecture/platform/contracts/handler-model.md`
- Service API capability ownership：`architecture/engineering/api-governance/README.md`
  （active；已接受统一业务 API owner、公开路由、真源存储与机械防重复 Gate）
- 统一存储架构：`architecture/platform/runtime/storage.md`
- Station 对象存储与 OSS：`architecture/platform/station/object-storage.md`
- 大前端运行时架构：`architecture/platform/client/frontend-runtime/README.md`
- i18n 架构：`architecture/shared/i18n/i18n-architecture.md`
- 通知系统架构：`architecture/domains/notification/notification-architecture.md`
- 实时平面：`architecture/shared/communication/event-stream.md`
- 语音 / 视频通话架构：`architecture/domains/chat/calling/voice-video.md`
- 群聊音视频：`architecture/domains/chat/calling/group/README.md`（active；共享媒体 SDK、设备 grant 与 SFU 授权生命周期）
- Chat 端到端加密、设备级投递与恢复：`architecture/domains/chat/encryption/README.md`
- 跨领域 Secure Content：`architecture/shared/security/secure-content/README.md`
  （active；定义 Social/Conversation 共用的 Native 加密、endpoint key envelope、
  opaque object 协议、stateless validation、恢复与 hard-cut 边界；不新建业务 authority）
- 服务协调（Relay/Station/Desktop/Mobile 依赖 DAG 与凭据契约）：`architecture/platform/runtime/service-coordination.md`
- 外部实体 / 三方服务总登记（OpenMLS 式编译库 vs SearXNG 式运行期服务、PG/LiveKit/S3/OAuth/模型/MCP、凭据边界、架构图与全量 BOM/部署清单位置）：`architecture/platform/runtime/external-services.md`
- Node Connectivity：`architecture/platform/runtime/node-connectivity/README.md`
  （active；已评审的逻辑 Station/Node 身份、Frame 内置接入、libp2p Circuit v2、
  canonical HTTP/protobuf 与集群就绪目标；候选执行计划待批准，运行时未证明）
- Runtime Secrets 配给：`architecture/platform/runtime/runtime-secrets/README.md`
  （active；Class A/Class B 密钥权威分类、per-role git-crypt runtime.env、
  部署期幂等对账与 fail-closed 预检；SSH stdin 传值、远端 0600 原子落盘）
- Relay Attachment 生命周期：
  `architecture/platform/runtime/node-connectivity/relay-attachment/README.md`
  （active；定义 Relay Operator 永久邀请/撤销与 Station Operator
  接受/迁移/卸载的双边挂载闭环；不引入第三角色或自研 mount wire）
- 本机多 worktree 开发控制面：[Local Dev](./architecture/engineering/local-dev/README.md)
  （含 Profile 的 Station/Simulator 同级依赖、按 ID 分配共享与覆盖确认）
  （active；定义 `~/.peers-touch/dev/` 机器级注册表、独立 worktree 绑定、slot 与
  Station capability lease，当前仅有 observed snapshot，尚未接管运行时）
- 开发工作流控制面：`architecture/engineering/development-workflow/README.md`
  （active；以北极星和用户选定 worktree 为上游，定义轻量普通工作、可选复杂任务
  恢复、提示降级、真实运行保护、当前源码验证与 Acceptance 晋级边界）
- 架构模块治理：`architecture/engineering/architecture-governance/README.md`
  （active；定义架构模块内容完整性、正向能力登记、编辑前上下文回执，以及
  Plan、Review、CI 共享的 fail-closed 校验）
- [项目 Skill 总入口](../tooling/skills/README.md)与
  [模块开发指引](../tooling/skills/modules/README.md)
  （九个领域集中导航；发现只读 metadata，正文按任务加载）
- Experience Design 控制面：
  `architecture/engineering/experience-design/README.md`
  （active；定义 Agent 从 Product Intent、内容语义、信息架构、任务路径、
  状态恢复、动作表达和 Wireflow 到 UI Grammar、L1-L4 证据的可执行合同，
  并以内置推理内核执行 source-fenced Journey、信任、恢复和 Finding 排序；
  评估器只产出 findings，不自批）
- 联邦 IM 历史架构：`context/architecture/chat/federated-im/README.md`（superseded；保留
  consolidation 前的决策与实现证据，当前 Chat 架构以 Messaging Platform 和
  API Ownership 为准）
- Chat 全生命周期：`architecture/domains/chat/lifecycle/README.md`（active；定义从找人、
  好友建立、会话进入、文本与富媒体、语音消息、实时一对一语音/视频、群聊到跨设备/跨 Station
  恢复的唯一产品完成口径与当前执行计划）
- Station 接入生命周期：`architecture/platform/station/access/README.md`
  （active；定义同一接入地址自动识别直连 Station 或 Relay、签名 Station identity、
  route-aware binding、protobuf Access Gate 与 scope 隔离；Relay transport
  内部合同由 Node Connectivity 定义）
- X Config：`architecture/platform/client/control-plane/README.md`
  （active；定义单体云控控制台、Git CAS 签名发布、Vercel 公开快照、
  Relay/Public Station 候选、升级描述、双端缓存与 Station selector 初始化；
  云控只提供 discovery seed，不拥有身份或 binding）
- Federation 虚拟网络与治理账本：`architecture/domains/federation/README.md`
  （active；定义 Federation membership、Ledger、policy 与跨站业务授权；
  Node Connectivity 提供无业务 authority 的传输）
- OAuth Login Broker：`architecture/domains/identity/oauth-login-broker/README.md`
  （active；定义 Vercel 跨实例 OAuth 事务、GitHub 私有仓库存储、
  AES-256-GCM 凭据、Provider refresh 与只读管理面）
- Chat 本机存储治理：`architecture/domains/chat/storage-governance/README.md`
  （active；定义当前设备 Chat 空间统计、缓存、保留周期、消息 redaction、单会话及
  显式批量清理与物理回收）
- Messaging Platform：`architecture/domains/chat/messaging/README.md`（active；Device
  Messaging Engine、Conversation authority、ordered device delivery 与 recovery；
  Conversation 是唯一 Chat 入口，Device、Inbox、Recovery、Key Exchange 与
  Federation API 由各自 resource owner 暴露；其 20260808 执行计划已终止并作为
  Chat Lifecycle 的下游历史实现证据）
- 双端社交 Runtime 架构：`architecture/domains/social/runtime/README.md`
- Social 私密 Moments 产品合同：`architecture/domains/social/core/product-definition.md`
  （active；定义好友/关注者语义、私密内容 E2EE、设备恢复、Browser 降级和验收矩阵）
- Mobile Shell 产品与跨运行时架构：`architecture/platform/client/mobile/README.md`
  （active；W2-E2 physical OAuth proof amendment 见
  `architecture/platform/client/mobile/native-oauth-proof/README.md`；MOP-D01..MOP-D04 与
  MOP-D03-A/MOP-D04-A 均已于 2026-08-29 接受）
- Mobile Social Desktop parity：`architecture/platform/client/mobile/social-parity/README.md`
  （active；定义完整 Social 用户结果、Mobile 原生交互适配、单一 Social facade、
  iOS/Android 与 Desktop↔Mobile 两 Station 证据边界；原型 amendment confirmed）
- 群生命周期历史设计：`context/architecture/social/group-lifecycle.md`（superseded；当前真源为 Chat Lifecycle 与 Messaging Platform）
- 双端社交/聊天产品闭环执行计划：`architecture/domains/social/runtime/execution-plans/20260604-social-chat-product-closure.md`
- Applet / 小程序运行时架构：`architecture/platform/applet-runtime/README.md`
- Agent 架构总入口：`architecture/domains/agent/README.md`（active；Station 单一真源、
  Desktop 本机能力执行、统一能力绑定与 Native 最小可用 Agent Chat 证明边界）
- Bot 产品架构：`architecture/domains/bot/README.md`（active；定义 Bot 产品身份、
  owner-scoped 生命周期及其对 Conversation Message Publishing 的依赖边界）
- A2A 协议集成：`architecture/domains/agent/a2a/`（文档集，入口 `README.md`）
- Agent Canvas 编排架构：`architecture/domains/agent/agent-canvas-orchestration.md`
- Modern Chat Agent 产品与单 Agent 运行时：`architecture/domains/agent/modern-chat-agent/README.md`
  （product-accepted / design-accepted；包含 LobeHub benchmark disposition、
  产品旅程/状态/验收，以及 Station 单一真源下跨 Desktop/未来 Mobile 的运行时契约）
- Agent 外网检索与 SearXNG 实体登记：`architecture/domains/agent/web-search.md`
  （accepted 决策 WS-D01；`web_search` Provider SPI，免-key 自托管 SearXNG 为可选外部实体，
  与联邦社交 Search 域边界分离；运维部署见 `station/web-search.md`）
- Actor 隔离环境平面：`architecture/platform/station/actor-isolation.md`
- 质量保证闭环：`architecture/engineering/quality/README.md`
- 合码放行与行为回归：[`integration-review`](architecture/engineering/quality/integration-review.md)
- 产品验收框架：`architecture/engineering/acceptance/README.md`
- Human 联邦社交活动层：`architecture/domains/social/federation/README.md`
 - 跨 Station 私密 Social：`architecture/domains/social/cross-station/README.md`
  （active；执行计划
  `architecture/domains/social/cross-station/execution-plans/20261003-native-private-social/plan.md`
  覆盖 Native Desktop 的私密 Post/Media/Comment/Reaction/Recovery/Revocation；
  Mobile 通过独立 platform adaptation 消费该合同，Browser Social prohibited）
- Agent LobeHub 蓝本重构：`architecture/domains/agent/agent-lobehub-blueprint.md`
- Atelier 个人 Agent 工作台 × Peers Agent Collaboration：`architecture/domains/applets/atelier/README.md`（文档集，入口 `README.md`；Station projection endpoints 已登记为 `/sub-agent/agent/atelier/workspace/load`、`/sub-agent/agent/atelier/project/create-from-goal`、`/sub-agent/agent/atelier/message/send`、`/sub-agent/agent/atelier/escalation/resolve`、`/sub-agent/agent/atelier/task/set-status`、`/sub-agent/agent/atelier/task/purge`，Desktop applet capabilities / contract permissions 已登记为 `atelier.workspace.load`、`atelier.project.createFromGoal`、`atelier.message.send`、`atelier.escalation.resolve`、`atelier.task.setStatus`、`atelier.task.purge`、`atelier.events.subscribe`，projection event topic 为 `atelier.projection.event`；Artifact/Gate projection mapper 已支持 `artifact.upsert` / `gate.upsert`，真实生产与端到端验证后置；prototype 入口已通过 `runtimeBootstrap` 在 Lynx / Web Host 中走 applet-sdk bridge，在 standalone / unavailable 中回退 mock；runtime manifest 草案位于 `apps/applets/atelier/applet.manifest.json`，真实 bundle integrity 待正式 applet 化补齐）
- 原型统一入口（Prototype Portal + 统一登记 + 确认门）：`architecture/engineering/prototypes/README.md`
- 跨平台开发工具链：`architecture/engineering/toolchain/README.md`
  （active；`devctl` 是 profile、诊断、本地运行时生命周期与检查的统一控制面，
  Make、PowerShell 和 package scripts 只保留薄入口）
- 发布与分发通道：`architecture/engineering/release-distribution/README.md`
  （active；GHCR 不可变 candidate→public→stable 发布链、digest 校验、
  install/upgrade/backup/rollback/purge 生命周期、fail-closed 的原生更新校验）

### 4.2 平台层真源

- 客户端 UX 方法论：`client/common/ux-design-methodology.md`
- 客户端交互设计方法论：`client/common/interaction-design-methodology.md`
- 客户端 UI Identity：`client/common/ui-identity/README.md`
- 客户端前端组件树 / Alive 标准：`client/common/ui-identity/frontend-component-tree.md`
- 客户端前端组件树 Alive 登记表：`client/common/ui-identity/frontend-component-tree-registry.md`
- 表单控件 UX 契约：`client/common/form-control-ux-contract.md`
- Desktop 平台总纲：`client/desktop/base.md`
- Desktop 登录态状态机：`client/desktop/identity-lifecycle.md`
- Desktop PIN 恢复：`client/desktop/pin-recovery.md`
- Desktop 页面 / 运行时 / 启动契约：`client/desktop/runtime-projections.md`
- Desktop GlobalContext 内核：`client/desktop/global-context-kernel.md`
- 跨端 Chat UX 契约：`client/chat/chat-ux-contract.md`
- Desktop Chat 布局契约：`client/desktop/chat-layout-contract.md`
- Mobile 平台总纲：`client/mobile/base.md`
- Mobile Chat 布局契约：`client/mobile/chat-layout-contract.md`
- Mobile 表单控件布局契约：`client/mobile/form-control-layout-contract.md`
- Station 平台总纲：`station/base.md`
- Station Agent 外网搜索部署（免-key 自托管 SearXNG）：`station/web-search.md`

### 4.3 规范层真源

- 本地开发环境与 Profile 规范：`global/local-dev-environment.md`
- 通用规范：`global/coding-guide/common/`
- **API 字段放置标准**：`global/coding-guide/api-field-placement.md`
- Desktop 规范：`global/coding-guide/desktop/`
- Mobile 规范：`global/coding-guide/mobile/`
- Station 规范：`global/coding-guide/station/`
- **架构文档标准**：`global/architecture-document-standard.md`
- **Code Review 框架**：`global/code-review-framework.md`

### 4.4 同主题多文档时怎么判断

如果同一个主题出现多份文档，按下面顺序判断：

1. 先看这份文档在回答哪个层级的问题
2. 再看它是不是该层级的正式真源
3. 非真源文档只能：
   - 引用真源
   - 补充实现细节
   - 记录历史演进
4. 非真源文档不能平行定义一套新边界

---

## 5. 按问题找文档

### 我想把开发环境跑起来 / 新人第一天

- [GETTING_STARTED.md](./GETTING_STARTED.md)：`make dev-up` 一键引导、测试账号、
  Desktop/Mobile、远程 Station、起步排障（实验版，Linux 已实测）

### 我想从外部系统接入 / 调用公开 API

- 先看 `api/README.md`（对外合同归属与写作规范、合同索引）
- Message publishing：`api/message-publishing.md`

### 我想看项目整体

- `global/project-identity.md`
- [`architecture/architecture.md`](./architecture/architecture.md)
- [逻辑分层图](./architecture/architecture.svg)
- [运行时拓扑](./architecture/runtime-topology.svg)
- `global/domain-model.md`

### 我想看 Desktop

- 先看 `client/desktop/base.md`
- 再看 `architecture/platform/client/desktop/runtime.md`（跨进程边界）
- 再看 `client/desktop/runtime-projections.md`（desktop-web 内部 Page / Runtime / Boot 契约）
- 再按主题看：
  - `client/desktop/global-context-kernel.md`
  - `client/desktop/provider-model-target-architecture.md`
- Agent / Tool / MCP / Skill 重构：
  - `architecture/domains/agent/agent-lobehub-blueprint.md`
  - `architecture/domains/agent/execution-plans/20260616-agent-lobehub-rebuild.md`
- 写代码前的规范层：
  - `global/coding-guide/desktop/page-component.md`
  - `global/coding-guide/desktop/store.md`
  - `global/coding-guide/desktop/kernel-events.md`

### 我想看 Station 与 Desktop 谁负责什么

- `architecture/platform/station-desktop-boundary.md`

### 我想看 Mobile

- 先看当前平台真源：`client/mobile/base.md`
- 再看跨客户端关系：`architecture/platform/client/cross-client-runtime/README.md`
- 再按主题看：`client/mobile/sync-protocol.md`、`client/mobile/native-plugin-layer.md` 等

### 我想看 Station

- `station/base.md`
- `station/app-layer.md`
- `station/frame-layer.md`

### 我想看怎么写代码

- `global/coding-guide/common/`
- `global/coding-guide/desktop/`
- `global/coding-guide/mobile/`
- `global/coding-guide/station/`

### 我想看历史决策或研究过程

- `context/`
- `meta/INDEX.md`

### 我想看系统里有哪些状态机

- `architecture/engineering/architecture-governance/state-machines.md`（前后端全端 FSM 汇总，含状态/触发/Owner/设计索引）

### 我想看通知系统

- 先看 `architecture/domains/notification/notification-architecture.md`
- 再看执行计划 `architecture/domains/notification/execution-plans/`

### 我想看联邦 / Federation

- 先看 `architecture/domains/federation/README.md`
- 再看跨站用户目录 `architecture/domains/identity/federation-catalog.md`
- 再看 Actor 身份模型 `architecture/domains/identity/unified-actor-system.md`

---

## 6. 阅读顺序建议

### 新成员

0. 先跑起来：[GETTING_STARTED.md](./GETTING_STARTED.md)
1. `global/project-identity.md`
2. `architecture/architecture.md`
3. 对应平台 `base.md`
4. 对应平台相关架构文档

### 做架构或迁移

1. `architecture/architecture.md`
2. `architecture/`
3. 对应平台 `base.md`
4. `context/decisions/` 和相关历史材料

### 做具体编码

1. 对应平台 `base.md`
2. 相关架构真源
3. 对应 `global/coding-guide/`

---

## 7. 目录入口

- 扩展索引：`meta/INDEX.md`
- 术语表：`meta/GLOSSARY.md`
- 文档变更记录：`meta/CHANGELOG.md`
- Peers 自有 UI 系统：`architecture/platform/client/ui-system/README.md`（语义合同、资产、Web 渲染、风格北极星与证明边界）。
