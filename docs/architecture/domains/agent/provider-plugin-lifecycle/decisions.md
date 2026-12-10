# Provider 插件受管生命周期 — 设计决策

> **Status**: active
> **Version**: v1.1
> **Created**: 2026-12-08 | **Updated**: 2026-12-09
> **Owner**: Peers-Touch Agent Team

---

## 决策索引

| ID | 决策 | 状态 |
|----|------|------|
| PPL-D01 | 注册真源从 `PT_PROVIDER_PLUGINS` 环境变量改为持久化安装台账 + 不可变包存储，启动对账加载，并删除 env 路径 | accepted |
| PPL-D02 | 安装/生命周期操作唯一入口是 Dashboard 管理员控制面 API，复用 `aiEndpoint` admin 边界；不向 Actor/Desktop 开放 | accepted |
| PPL-D03 | 采用 Provider 专用 `provider-plugin.json` v1 包格式与安全 zip 安装器，复用 Channel 包安全经验但不混用其 messaging manifest | accepted |
| PPL-D04 | 热切换以稳定协议标识 `plugin:<id>` 为锚，新包探测通过后原子替换注册，Provider 记录身份不变、adapter revision 推进 | accepted |
| PPL-D05 | 每插件独立状态机、崩溃退避重启预算与故障隔离；启动对账逐行加载，单插件失败不拖垮 Agent 子系统 | accepted |
| PPL-D06 | 卸载只移除插件包/台账/注册，保留 Provider 连接、Grant 与历史；悬空引用 fail-closed | accepted |
| PPL-D07 | v1 信任模型 = Dashboard 管理员权威 + 包不可变 + Describe 强一致；不做签名/市场，记录反转条件 | accepted |
| PPL-D08 | Model 与 Runtime 两类插件纳入同一 Manager 生命周期，按 kind 分流注册；首个落地包为 rebase 到当前 SDK 的 LLMBox | accepted |
| PPL-D09 | 安装作业采用内存作业 + 持久台账分离，上传走 Dashboard 边界，作业进度单调可轮询 | accepted |
| PPL-D10 | v1 生命周期管理仅支持单副本 Station；非 single 集群模式 fail-closed，多副本包分发/fencing 列为后续模块 | accepted |
| PPL-D11 | 引入按安装世代绑定、哈希+KEK 密文双列、可轮换/吊销的 plugin enrollment token；manifest `enrollment.mode=off|required` 二态裁决；插件启动必须 enroll 准入（host 侧完成闸门）；v1 走双向 stdio，契约预留 HTTPS | proposed（经 4 轮独立评审修订至 v3.2，0 BLOCKING，待用户批准后进入 Plan，详见 [enrollment-token.md](./enrollment-token.md)） |

---

## PPL-D01: 以持久化安装台账取代环境变量注册

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

现状唯一注册路径是 Agent Start 读取 `PT_PROVIDER_PLUGINS` JSON 数组（绝对 `exec_path` + version），由 compose env 文件注入。已验证问题：新增插件要改部署配置并重建容器；env 中一个插件失败会让整个 Agent 子系统 Start 失败；没有安装状态、版本台账或运行时管理投影。该机制处于未发版 SDK 的特性分支，env 仓库与已评审 Profile 均无引用，当前运行栈变量为空。

### Decision

新增 `agent_provider_plugin_installations` 台账与 `$PEERS_DATA_DIR/plugins/provider/` 不可变包存储；Manager 在 Agent Start 执行 `Reconcile`，按台账恢复 active 插件。删除 `LoadConfiguredProviderPlugins`、`PT_PROVIDER_PLUGINS` 读取与 compose 透传；`LoadProviderPlugin` 的启动/握手/注册主体保留为 Manager 激活原语。

### Rationale

安装是需要审计、状态机和多版本共存的持久事实，环境变量是部署期静态配置，无法表达作业进度、失败类别、重启计数或原子换版。数据卷已是 Station 持久真源（凭据、OSS、workspace），台账与包同卷使备份/恢复后可对账自愈。干净删除符合项目"单一真源、不留兼容包袱"的重构纪律，且当前无生产依赖。

### Alternatives Considered

- **保留 env 作为引导、新增热加载并存**：被否。双注册路径造成身份冲突（同一 `plugin:<id>` 两个 owner）、文档双份与长期维护包袱；用户明确要求不留历史包袱。
- **只做目录扫描（drop-in folder）**：被否。目录投放仍是宿主文件系统操作，没有上传授权、manifest 校验作业、台账状态与原子激活；无法覆盖 Dashboard 管理员产品路径。
- **把配置放进现有 `agent_providers` 表加 `exec_path` 列**：被否。连接记录是 actor/station 资源（含凭据与 Grant），安装包是操作员级共享制品，生命周期与授权不同；混表会让连接 CRUD 触及可执行路径，扩大攻击面。

### Consequences

正面：安装/换版/卸载全部运行时完成；启动行为可对账、可观测；部署 compose 不再携带插件 JSON。负面：首次安装必须经 Dashboard API（或其薄 CLI 客户端），离线/纯文件部署场景需要 CLI 走同一管理 API；实现需要新增迁移与 Manager。反转条件：若未来支持无 Dashboard 的纯边缘部署，可增加受评审的本地引导导入，但仍以台账为唯一运行真源，不恢复 env 解析。

## PPL-D02: 安装权归 Dashboard 管理员，不复用 Actor Provider API

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

插件进程以 Station 服务账户执行任意代码。既有控制面合同明确：Dashboard 用独立管理员会话鉴权，"Actor JWTs never authorize shared resource mutations"，知识不变量进一步规定"Actor JWTs MUST NOT authorize shared mutations or installation"。现有 `/dashboard/api/ai/*` 端点统一由 `aiEndpoint` 校验 `super/admin` 角色。

### Decision

新增 `/dashboard/api/ai/provider-plugin/*` 端点，全部挂在 `aiEndpoint` + `authWrapper` + private-response 包装之后，委托新的 `ProviderPluginManagementPort`（或扩展 `ProviderManagementPort`）。Agent 侧 `/agent/provider/*` 与 Desktop 不新增任何安装能力。

### Rationale

安装插件是共享、跨 Actor 的代码执行授权，与"配置自己的模型连接"是不同权力层。复用已验证的管理员边界与撤销会话 401 语义，避免新建第二套鉴权。

### Alternatives Considered

- 允许 Station owner（首个管理员之外的 actor）在 Desktop 安装：被否，违反既有控制面所有权（Desktop 无 Provider 管理导航）且把代码执行权扩散到客户端会话。
- 用独立的插件管理 token/服务：被否，重复鉴权体系；Dashboard 管理员会话已是该权力的既定载体。

### Consequences

Dashboard Web 需要新增管理区与 API client；自动化/CLI 安装需以管理员会话认证后调用同一 API（薄客户端，不另开权威路径）。所有安装动作天然进入 Dashboard 管理审计与既有会话撤销模型。

## PPL-D03: Provider 专用 manifest 与安全包格式

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

Channel 插件已有 `plugin.json`（schemaVersion/id/entry 多平台/protocol range/capability allowlist）与经过路径安全处理的 Installer，但其 manifest 绑定 messaging 平台语义（`providerKind`、`messaging.*` 能力）。Provider 插件的能力集合由 `provider_plugin.proto` 与 `ValidateDescriptor` 定义，且 2026-12-08 的事故正是包内声明与宿主合同漂移。

### Decision

定义 Provider 专用 `provider-plugin.json` v1（字段见 data-model §2）：`kind=model|runtime`、宿主平台入口、协议区间、与 SDK 校验同源的 capability 白名单、身份字段必须与 Describe 一致。包格式为 zip，安装器实施与 Channel 同级的归档安全约束；包按 `<id>/<version>` 内容不可变存储，同 `(id,version)` 哈希冲突拒绝。

### Rationale

复用经过验证的安全规则与用户熟悉的包形态，但合同语义必须由 Provider/Runtime SDK 拥有，避免 messaging 能力白名单错误放行模型插件。manifest 门禁 + Describe 实测双保险，使漂移包在安装期而非 Station 启动期失败。

### Alternatives Considered

- 直接复用 Channel `pluginpkg.Manifest`：被否，`providerKind`/messaging capabilities 不表达 Provider 合同，且会让两个域的校验耦合演进。
- 只靠 Describe 握手、不要 manifest：被否，无法在解压/落盘前做包级校验、无法支持作业进度与静态台账（capabilities 也可从 Describe 获得，但入口/平台/归档完整性仍需 manifest）。
- 引入签名包（cosign/minisign）：v1 不做，见 PPL-D07。

### Consequences

LLMBox 等适配器需要新增打包步骤（manifest + 二进制 zip + Makefile target）；未来多平台包可在 entry map 扩展，但 v1 只要求宿主平台条目。归档上限与解压配额需要在实现期用真实 60MB Go 二进制验证并写入测试。

## PPL-D04: 以 `plugin:<id>` 为稳定锚的原子热换版

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

现有注册协议标识是 `plugin_id` 派生的 `plugin:<plugin_id>`（`provider_plugin.go:60`），Provider 记录的 `protocol` 引用它；Describe 同时携带 `plugin_id+version`，加载时强制与配置一致。知识不变量要求"plugin version changes invalidate model and capability snapshots without changing that Provider's identity"，且 `CredentialCacheEntry` 已有 `plugin_version` 维度。

### Decision

协议标识永不带版本；版本是台账与 adapter revision。换版走"新包不注册探测（新行 `probing` 与旧 active 共存）→ per-id 锁 → 单台账事务按固定顺序切换（旧活代际先 `disabled`、新行后 `active`，以满足部分唯一索引谓词）→ 同协议 remove/register 与 catalog 重投影（旧进程保留至注册成功以便回滚）→ drain 旧句柄"，注册失败反向回滚台账并重注册旧句柄。

### Rationale

连接、Grant、会话绑定与历史都按稳定协议/record 身份工作；若把版本放进 protocol，每次升级都要迁移全部 Provider 记录与授权，违背资源所有权合同。原子切换 + 回滚提供与 Managed CLI"失败安装保留先前活跃版本"一致的体验。

### Alternatives Considered

- 新旧版本并行注册为 `plugin:<id>@version`，连接显式选版本：被否，破坏单一执行选择器与既有 `plugin:<id>` 引用，产品模型复杂化。
- 换版即重启 Station：正是本次要消除的体验。
- 直接 kill 旧进程再注册新包（无 drain/回滚）：被否，在途 Turn 被粗暴中断且切换失败会留下无适配器的协议。

### Consequences

Manager 需要处理在途调用与旧句柄生命周期（adapter 闭包持有句柄，drain 有界）；注册表 register 的"已存在即报错"语义要求切换路径严格先 remove；测试需覆盖换版期间并发分派与回滚。

## PPL-D05: 单插件状态机、监督重启与启动隔离

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

当前 `pluginruntime.State` 是一次性进程监督器（Wait 后 close exited），`ProviderPlugin` 的 Exit 监听直接 `Close()` 注销；`LoadConfiguredProviderPlugins` 对配置数组 fail-all。LLMBox 事故证明一个不兼容插件可以阻断整个 Agent 子系统启动。

### Decision

生命周期状态机（data-model §6）由 Manager 拥有，且 **Manager 是插件句柄 `Exited()` 的唯一订阅者**：重构激活原语，移除现状 `LoadProviderPlugin` 内"退出即 Close 注销"的监听。崩溃进入 `degraded` 并按退避策略自动重启（1/2/4/8/16s，上限 30s；10 分钟窗口 5 次）；DEGRADED 窗口保留适配器/catalog 注册，分派经失效句柄快速失败为 typed `unavailable`；预算耗尽才置 `failed` 并注销投影。`Reconcile` 逐插件处理（active/degraded 重建；残留 staged/probing 置 interrupted/failed）并隔离错误；运行期不做静默回退。共享 `pluginruntime` 不加入重启策略（Channel 等其它使用方语义不变）。

### Rationale

重启策略是插件安装生命周期的一部分，放在 Manager 可结合台账状态与重启预算；共享监督器保持单一职责。隔离是"插件是可选扩展"这一架构定位的必然要求——内置 Provider 与其它插件的可用性不能被第三方包绑架。

### Alternatives Considered

- 在 `pluginruntime` 内建通用重启：被否，会改变 Channel 与测试夹具依赖的一次性退出语义，影响面跨域。
- 崩溃即永久注销、等管理员手动恢复（现状）：被否，对偶发崩溃（网关无关的进程问题）过于脆弱。
- 崩溃后自动无限重启：被否，坏包会形成重启风暴并刷日志/消耗资源；必须有预算与 failed 终态。

### Consequences

需要新增重启定时器与窗口计数（内存态，重启计数持久化到台账用于投影）；`degraded` 期间 catalog 投影保留还是注销需要实现时按本文 §5 语义（重启窗口内保留注册、快速失败；预算耗尽注销）并测试。进程组回收继续依赖容器 `init: true` 与既有 configureProcessGroup。

## PPL-D06: 卸载不级联删除连接与历史

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

`ProviderPlugin`（适配器包）与 `AgentProvider`（命名连接 + 凭据 + Grant）在现有设计中已是不同对象（知识不变量："An installed plugin is distinct from each configured Provider"）。会话、Turn、ProviderCallRecord 可能长期引用该协议。

### Decision

卸载删除安装台账行、不可变包与私有目录、运行注册；不删除 `agent_providers`、凭据信封、Grant、会话与调用记录。存在引用时允许卸载，分派路径解析不到适配器时返回 typed `adapter_uninstalled`；重装同 `id/version` 即恢复。

### Rationale

插件是可替换的适配器实现，用户配置与历史是 Station 业务真源；级联删除会摧毁审计与对话历史，且与"删除 Provider 记录"的既有显式操作重复。fail-closed 优于静默回退到内置同名协议。

### Alternatives Considered

- 卸载前强制删除/迁移所有引用 Provider：被否，把安装操作变成高危数据删除，管理员无法安全试用插件。
- 保留适配器壳但标记不可用：被否，形成僵尸注册与第二套状态。

### Consequences

错误分类器/errcode 需要新增 `adapter_uninstalled` 类别与客户端可读文案（i18n key）；Dashboard 卸载确认对话框需明示"连接与历史保留，调用将不可用直到重装"；验收需覆盖卸载后既有会话的失败语义。

## PPL-D07: v1 信任模型与签名/市场的边界

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

插件包是将在 Station 服务账户下执行的原生可执行文件。当前部署模型中，能改 `station.env`/compose 或宿主文件的操作员本就具备同等代码执行能力；新机制把安装权收敛到 Dashboard 管理员会话，应用层管理员可能是被委派的运维角色，权限边界小于宿主 root。Channel 包的 Provenance 明确"attribution, not a security boundary"。

### Decision

v1 安全保证 = 管理员会话鉴权 + 上传归档安全约束 + 包不可变与哈希台账 + manifest/Describe 身份与合同强一致 + 最小化进程环境。不实现签名验证、不建设插件市场、不提供远程包拉取。文档明确残余风险：管理员账户失陷即等于插件代码执行。

### Rationale

在自托管联邦框架的当前部署形态下，这一边界与既有操作员信任模型一致，且显著优于"env 里写任意路径 + 重启"的旧体验（有了认证、校验、台账与隔离）。签名体系需要密钥分发/轮换与包来源治理，应作为独立架构模块，不应阻塞生命周期主链。

### Alternatives Considered

- v1 即强制签名包：被否，LLMBox 等内部包尚无签名分发链，会使机制不可用；可先支持 `expected_sha256` 提示与台账哈希留痕。
- 引入 OS 沙箱（容器/seccomp）隔离插件：被否，Provider 插件需要出网访问网关，且现有控制面合同明确私有 HOME/env "do not constitute an operating system sandbox against hostile executable code"；沙箱是独立议题（可复用 workspace-sandbox 经验另案设计）。

### Consequences

需要在 Dashboard 安装 UI 展示包来源/哈希与"插件以 Station 权限运行"的风险确认；治理文档记录反转条件：当安装权授予非宿主级管理员、或出现第三方插件分发/市场时，PPL-D07 必须被签名与来源策略决策取代。

## PPL-D08: Model 与 Runtime 插件统一生命周期，LLMBox 为首个参考包

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

`PT_PROVIDER_PLUGINS` 配置本就支持 `kind=model`（HTTP Provider）与 `kind=runtime`（完整 Native Agent Executor），共用 `LoadProviderPlugin` 与同一 supervisor，仅握手 SDK 与注册目标不同（`activateRuntime`）。知识不变量要求二者共享合同与进程 owner，且 `kind=runtime` 不得注册 Provider Generate 回调。LLMBox 是 model 类插件，但其仓库源码停留在已移除的 `prepare_backend` 旧契约。

### Decision

新 Manager 以 `kind` 分流管理两类安装的完整生命周期与状态机；管理 API 与台账共用，激活时分别走现有 model/runtime 注册逻辑。首个端到端参考包为 rebase 到当前 SDK 的 `peers-provider-llmbox`：删除 `PrepareBackend`/`BackendProtocols`/`GenerateRequest.Cli` 引用与对应测试分支，capabilities 收敛为五项白名单，新增 `provider-plugin.json` 与 `make package` zip 目标；其 README 安装章节改写为 Dashboard 安装流程。

### Rationale

若只迁移 model 类而保留 runtime 的 env 路径，`PT_PROVIDER_PLUGINS` 就无法删除，违背 D-PPL-01 与用户"不留历史包袱"的要求；统一 Manager 让两类插件共享监督/隔离/台账。LLMBox 的契约漂移修复同时成为安装校验的回归 fixture。

### Alternatives Considered

- 本设计只覆盖 model，runtime 维持 env：被否（见上）。
- 顺手重构 Runtime 插件的全部既有测试与 ExternalRuntime 安装链：被否，执行计划按垂直闭包分阶段（先 model 全链 + Manager 骨架，再把 runtime 激活接入同一 Manager 并迁移测试），架构合同一次定齐。

### Consequences

实现跨度包含 Station 管理面与跨仓库适配器；执行计划必须把"runtime 接入 Manager 并删除 env 加载"作为删除旧路径的完成门，在此之前代码中可保留内部激活原语但不再有 env 入口（或按阶段在同一分支连续交付）。LLMBox rebase 后需重跑其 `GOWORK=off go test -race ./...` 与 `LLMBOX_LIVE=1` 真实网关测试。

## PPL-D09: 内存安装作业 + 持久台账的职责分离

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

Managed CLI 安装使用作业对象报告单调阶段进度并支持轮询（`Install/InstallStatus`）；插件安装包含上传解压与 ≤10s 握手，整体为秒级到十几秒，但上传 60–200MB 归档需要进度反馈，且 Dashboard 模式是轮询作业。

### Decision

安装作业（阶段、百分比、临时错误）由 Manager 内存 `job.Registry` 持有（带 TTL 与并发去重）；安装结果的持久事实写台账。作业 API 只返回作业视图；进程重启后作业丢失不影响台账对账。

### Rationale

作业是用户交互态而非业务真源，持久化作业会引入额外表与恢复语义；台账状态机已能表达最终结果。与 Managed CLI 作业体验一致，前端可复用轮询模式。

### Alternatives Considered

- 同步安装请求（HTTP 长连接等到激活）：被否，大上传 + 握手可能超过网关/前端超时，且无法报告阶段。
- 作业落库：被否，v1 无跨重启作业恢复需求，增加迁移与清理负担。

### Consequences

作业注册表需要有界容量与 TTL，防止大量上传作业堆积；安装中残留的 `staged/probing` 台账行在 Station 重启后由 Reconcile 统一置 `failed(interrupted)`（无存活句柄可恢复），管理员经 activate/restart 重新探测，规则与测试在执行计划中固化。

## PPL-D10: v1 限定单副本拓扑，集群分发另案

**Status**: accepted（两轮独立架构评审通过，2026-12-08） · **Date**: 2026-12-08

### Context

台账表在 Station 共享 RDS，而插件包目录与子进程位于各 Station 节点的本地 `PEERS_DATA_DIR` 卷。仓库支持 `PEERS_STATION_CLUSTER_MODE` 与租约心跳；实测当前开发栈 `pt-station-c` 为单容器、`PEERS_STATION_CLUSTER_MODE=single`、命名卷挂载 `/app/data`，所有已评审 Profile 同为单节点形态。若多副本共享同一 RDS，一个缺少包文件的节点在 Reconcile 时可能把共享台账的 active 行 CAS 为 failed，覆盖健康节点的活代际。

### Decision

本机制 v1 的部署前提显式为单副本 Station：Manager 启动与管理端点检查集群模式，非 `single` 时插件管理面 fail-closed（端点返回 409/501 与可读类别），Reconcile 不依据本地包状态改写共享活代际。多副本的包分发（共享存储/OSS 或发布制品）、台账节点 fencing（incarnation/租约 owner）与监督归属不在本模块实现。

### Rationale

当前没有多副本插件部署需求，而正确的集群方案需要制品分发与 leader/fencing 设计，静默假设"台账共享即一致"会制造跨节点状态破坏。显式拓扑准入把限制变成可观测的合同而非隐性 bug。

### Alternatives Considered

- v1 直接支持多副本 + 每节点本地包：被否，安装 API 只写接收节点本地卷，其它节点包缺失且会污染共享台账。
- 把包写入 RDS bytea 随台账复制：被否，Go 二进制数十 MB、归档上限 200 MiB，不适合数据库存储与启动加载。
- 等集群方案完整后再做本机制：被否，单副本已是项目当前全部运行形态，LLMBox 接入与开发者体验问题可在单副本闭环。

### Consequences

执行计划的 Journey 在单副本评审 Profile 上验证；Dashboard 在非 single 部署显示"插件管理仅支持单副本"。反转触发条件：出现多副本 Station 部署或插件需要跨节点一致分发时，本决策被新的"插件制品分发与 fencing"架构模块取代，届时 PPL-D01 的存储布局与 Reconcile 语义相应演进。

---

## PPL-D11: Plugin Enrollment Token 与启动认证引导

**Status**: proposed（r1 B1–B3/M1–M4、r2 N1–N5、r3 R3-B1/M1–M6、r4 R4-M1/M2；已修订 v3.2，评审 0 BLOCKING，可进入执行方法论） · **Date**: 2026-12-09
**Detail**: 完整设计见 [enrollment-token.md](./enrollment-token.md)（含评审修订记录）。

### Context

正式 Gate 验收（2026-12-09，Profile two）暴露两点：植入/验收自动化必须持有 Dashboard 管理员密码（Owner 明确否定），且被管插件进程只有“本地拉起 + Describe 身份比对”的隐式信任、无可吊销的运行时身份；同时存储的上游 `bytecloud_jwt` 短过期会导致 data-plane 500/502。Owner 要求改为“Dashboard 申请插件 token，插件启动持 token 注入后才能加入模块”。源码证据：`LoadProviderPlugin` 净化 env 且无认证字段（`service/provider_plugin.go:80-108`）；`InitializeParams` 无 token（`packages/sdk/go/pluginrpc/wire.go:77`）；双向 `Peer.Call` 已被插件用于 `provider.event`，支持插件反向 enroll。

### Decision

1. **权力分离**：安装/签发/授权仍是 Dashboard super/admin 会话专属（PPL-D02 不变）；新增的 enrollment token 只授予“证明本安装世代身份 + 领取本代运行配置”，不是管理凭证。此条是对 D02 当年否决“独立插件管理 token”的边界澄清：被否的是第二套**管理/安装平面**，而非运行时引导秘密。
2. **世代绑定 token（哈希 + KEK 密文双列，N1）**：每安装世代签发 ≥256bit 高熵 `ppet1_*`；`token_hash=sha256(secret)` 用于 enroll 常量时间校验，`token_ciphertext` 用既有 KEK AEAD 密封同一明文，供 Manager 重启/Reconcile unseal 后继续经 env 注入——只存哈希无法还原注入。明文仅签发响应一次。状态**三态** `active/rotated/revoked`，grace 不是独立状态而是 `rotated + grace_until`（N5）；每世代至多一个 active，由 `(installation_id) WHERE status='active'` 部分唯一索引保证（N2）。不可跨插件/版本/世代。
3. **统一 Enroll 契约 + host 完成闸门（N3）**：proto-first 定义 `PluginEnrollRequest/Response`；v1 经双向 stdio 的插件→Host `plugin.enroll` 实现，token 经 `PEERS_PLUGIN_ENROLLMENT_TOKEN` env 注入。supervisor 在发送 initialize 前预注册 enroll handler；每个进程世代一个一次性 `EnrollmentGate`（chan+Once+不可变 claim），激活序列在 Start 后、Describe/注册前 `Wait(10s)`，校验通过且 Describe 身份一致才注册/置 ACTIVE，失败即停进程退避。`EnrollmentVerifier` 经装配根注入 `PluginActivator`。契约同时冻结未来 HTTPS enrollment 端点形态（随 PPL-D10 另案实现）。
4. **配置/凭据边界**：enroll 只返回连接锚点与 `config_version`；上游凭据仍管理员配置、加密存储、按请求 `Connection` 下发。token 不替代上游 `bytecloud_jwt`，也不解决其长效化。
5. **兼容过渡与收敛判据（N4）**：旧包（manifest `mode=off`/缺省）在既有世代上以可观测的 `legacy_local` 模式有限过渡，不等待 gate；`mode=required` 世代在安装事务内 auto-mint。收敛以可验证条件为准（非日历期限，计数仅 live 世代）：LLMBox required 新版在 Profile two 通过完整 Gate（含吊销重启拒绝/Rotate 重启恢复/KEK 重启硬门）→ 该版本成为舰队升级目标、新安装即 required → Dashboard 暴露 legacy 计数与升级动作 → legacy live 计数为 0 后下一 major 移除 legacy 免 enroll 旁路（控制面管理员密码自动化归 D12，不在此列）。
6. **交付面（Q4）**：本期同时交付管理 API 与 Dashboard 最小控件（签发/轮换/一次明文/列表元数据/吊销 + legacy 徽标计数），文案走 i18n、`web/dist` 重建提交。
7. **包声明契约（R3-B1/R4-M1，v3.2 二态）**：manifest 新增专用可选对象 `enrollment.mode = off|required`（缺省 off；不设影子 `enroll`），**不**进入封闭业务 `capabilities` 白名单；lint 校验枚举，探测期与运行时 `plugin.enroll` 支持做一致性检查。唯一裁决 `enrollment_required = (mode=="required")` 落台账 bool，gate/状态/计数全读它。v1 **不引入服务端 EnrollmentPolicy/TCC**（Station 无 TCC 落点）；灰度由“发布并升级到声明 required 的 LLMBox 新版本”表达。
8. **明文交付与作业解耦（R3-M2）**：安装是异步作业，auto-mint 明文**不**进作业 DTO/内存/日志；受管路径由 Manager 用密文 unseal 注入。明文只在同步 `Issue/Rotate` 响应返回一次（no-store）；幂等重放不返明文。Issue 仅在无 active 时可用，已有 active 走 Rotate（否则 409）。
9. **生命周期终结与审计（R3-M3/M4/R4-m1）**：卸载同操作吊销并删除该世代全部 token，verifier 强校验 installation 存在且状态 ∈ probing/active/degraded；deactivate/换版保留 token 以支持回滚。按 installation 级 Revoke 同时终结 active 与 grace 内 rotated（token_id 单吊保留 grace）。`enrollment_id` 即 `token_id`；v1 审计落 `last_used_at` + 管理操作显式 `RecordAudit`，不新增逐次 enroll 事件表。
10. **KEK/AAD 硬约束（R3-M5）**：新增 `secret.PurposePluginEnrollment`，固定 AAD `(actorPTID="", purpose, secretID="enrollment-token:<installationID>:<tokenID>")`；密文存 `Envelope` JSON，`key_version` 对齐 `KEKVersion`。稳定 `PT_SECRET_KEK` 跨重启 + “mint→重启→unseal→enroll”是验收硬门，缺 KEK fail-closed。
11. **错误链（R3-M6/R4-M2）**：类型化 `EnrollmentError{Kind}` 经 `categoryFromError` 最前映射到 `enrollment_*` 持久化类别，再映射 proto `PROVIDER_PLUGIN_ERROR_ENROLLMENT=12`；`ProviderPluginVersionInfo.last_error_reason=16` 透传 kind 供 List/重启路径 i18n，前端枚举/locale 同步；不新增插件状态，enroll 仅为 PROBING 子阶段。

### Rationale

token 把“隐式本地拉起信任”升级为“世代绑定、可吊销、跨传输一致”的显式准入，满足 Owner 的启动准入模型；受管 stdio 下 token 由 Manager 自动注入，插件运行时加入不再依赖密码。注意边界（评审 B1）：安装/建连接/写上游密钥/授权四步仍是 D02 管理员权力，植入控制面自动化是否可去密码需另立“部署自动化凭据”决策（D11 Q5），不在本决策内宣称已解决。复用已验证的双向 stdio 与管理员控制面，避免在单副本阶段过度建设网络端点。v1 stdio token 不是同 UID/host 级敌手边界（评审 M1），价值在显式准入/审计/世代控制与未来传输契约。

### Alternatives Considered

- 继续用管理员密码做自动化：被 Owner 否定，密码扩散、不可按世代吊销。
- 直接做 HTTPS 独立/远端插件自注册：目标形态正确但依赖 PPL-D10 多副本/网络与限流，当前过度建设；先冻结契约。
- 把 `bytecloud_jwt` 当插件 token：信任域错误且会过期，拒绝。
- 维持纯本地 spawn 信任：不满足启动准入与吊销/未来独立插件需求。

### Consequences

新增 token 表/迁移、管理 API、SDK enroll、Manager 握手前 handler 注册与准入闸门、Dashboard 签发 UI；LLMBox 需升级 SDK 重打包。收益是插件运行时准入显式化、可审计/吊销/轮换且为未来独立部署定契约；代价是协议/迁移与一套新密钥生命周期。**不**消除控制面植入对管理员会话的需要（另案 D12）。反转触发：若插件全面走向独立网络部署，则以 HTTPS enrollment + 短期 session token 取代 stdio 绑定（契约已预留）。
