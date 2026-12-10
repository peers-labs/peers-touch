# Provider 插件受管生命周期 — 架构设计

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-12-08 | **Updated**: 2026-12-08
> **Owner**: Peers-Touch Agent Team
> **Module**: `apps/station/app/subserver/agent/service/providerplugin/`（目标）

---

## 1. 核心原则

1. **安装事实持久化，进程注册是派生投影**。插件"装了什么包、哪个版本、什么状态"以 RDS 台账 + 不可变包目录为真源；内存中的适配器表、catalog 投影和子进程都是可由台账重建的派生状态。
2. **管理员权威是唯一安装入口**。插件是 Station 直接 `exec` 的原生代码，安装权等价于以 Station 服务账户执行代码；该权力只属于 Dashboard 管理员会话，不向 Actor JWT、普通 Desktop 或运行时业务接口开放。
3. **身份与合同在激活前强校验**。manifest 声明的 `id/version/kind` 必须与子进程 Describe 自报完全一致，capability/protocol 必须通过当前 SDK 的同一套校验；任何不匹配都在探测阶段失败，且不触碰当前活跃版本。
4. **故障域单插件化**。安装、探测、运行、崩溃、换版的失败只影响该 `plugin_id`；启动对账逐插件隔离，Agent 子系统与其它适配器不因一个坏插件而启动失败。
5. **稳定协议标识，版本原子切换**。连接记录永远引用 `plugin:<plugin_id>`；版本是安装台账与 adapter revision 的属性。换版 = 新包探测 → 同协议下原子替换注册 → 快照按 revision 失效，Provider 记录 ID、Grant 与历史不变。
6. **删除旧路径，不做双轨兼容**。`PT_PROVIDER_PLUGINS` 环境变量聚合加载及其 compose 透传在本机制落地的同一变更中删除；历史由 Git 承载，active 文档只描述新机制。

## 2. 证据台账（设计依据）

| 主张 | 分类 | 证据 |
|---|---|---|
| 插件仅在 Agent Start 时从 `PT_PROVIDER_PLUGINS` 加载一次，无运行时注册入口 | verified_fact | `service/provider_plugin.go:153-174`；`agent.go:207-213`；`LoadProviderPlugin` 调用方仅 env 加载器与 `*_test.go` |
| Dashboard AI 管理端点统一要求 admin/super 会话，Actor JWT 被拒 | verified_fact | `dashboard/handler_ai.go:17-38,40-126`；`docs/architecture/domains/agent/provider-control-plane.md:5-7` |
| 既有合同明确"Actor JWTs MUST NOT authorize shared mutations or installation" | accepted_decision（知识不变量） | `docs/knowledge/invariants/provider-execution-owner-boundary.md` |
| 共享进程监督器不重启；插件退出即注销适配器与 catalog | verified_fact | `infrastructure/pluginruntime/supervisor.go:79-106,134-151`；`service/provider_plugin.go:127-130,176-193` |
| 当前 SDK 严格拒绝未知 capability 与未知 protobuf 字段 | verified_fact | `packages/sdk/go/provider/v1/validation.go:30-46`；`model/domain/provider_plugin/provider_plugin.proto:54-55,102-103`（reserved） |
| 12-02 LLMBox 二进制被当前 SDK Describe 拒绝（`unknown field backendProtocols` → `unknown provider capability prepare_backend`） | verified_fact（时点证据） | 事故核实时点为 2026-12-08 16:2x：用 peers-lark 工作树 `94ebcde17`（16:09 HEAD）的 SDK Client 实测 `/tmp/llmbox-handshake-check`；当时运行镜像 `pt-station-c-station` label `org.opencontainers.image.revision=94ebcde17…`、由 `/home/shuxian/peers-touch/repo@94ebcde17` 构建；`peers-provider-llmbox/llmbox/backend.go:46-52,192-241` 仍引用已移除契约。同日 16:45 后并行会话把 peers-lark 与运行栈推进到 `a410bcc9e`；本文代码行号经第二轮评审在最新工作树复核仍成立 |
| backend-prepare/CLI 上下文从 Model SDK 有意移除，CLI 走独立 Runtime 轨道 | accepted_decision | 知识不变量 `provider-plugin-contract-and-process-owner.md`（"Model SDK CLI context, backend preparation … are removed"）；`packages/sdk/go/README.md` |
| Channel 已有 manifest + 安全安装器 + 运行时导入先例 | verified_fact | `subserver/channel/pluginpkg/manifest.go:14-117`、`install.go:25-79`；`subserver/channel/service/catalog.go:98-110` |
| Managed CLI 已有异步安装作业、进度、原子激活与失败保留旧版合同 | accepted_decision | `provider-control-plane.md:146-150`；`handler_ai.go:114-121`；`ProviderManagementPort.Install/InstallStatus` |
| LLMBox 网关经 JWT 换 SK 后 OpenAI 兼容链路可用（10 模型、真实对话标记） | verified_fact | 2026-12-08 实测 `llmbox.bytedance.net`：`/api/v1/auth/exchange`、`/v1/models`、`/v1/chat/completions`（glm-5.3-flash 返回 `PEERS_SK_PATH_OK`）；插件 stdio ListModels 同样成功 |
| Station 持久化迁移为编号 SQL，最新 `017_provider_station_ownership.sql` | verified_fact | `apps/station/app/subserver/agent/infrastructure/persistence/migrations/` |
| 运行栈为 compose 项目 `pt-station-c`，数据在命名卷 `/app/data`，当前 `PT_PROVIDER_PLUGINS` 为空 | verified_fact | `docker inspect pt-station-c-station-1`（labels/mounts/env）；`/home/shuxian/peers-touch/station.env` |
| 不存在依赖 env 注册的已评审 Profile/env 仓库定义 | verified_fact | 对 `/home/shuxian/peers-some/env` 全仓 grep `PT_PROVIDER_PLUGINS|llmbox` 无匹配 |

中央风险（契约漂移导致加载失败）已有可复现证据，不需要诊断门即可设计；签名分发、集群多节点包分发属于未验证的未来需求，列为非目标与决策反转条件。

## 3. 目标系统架构

下图为 **Control Plane** 视角：箭头仅表示控制/状态流（管理员操作、管理调用、对账、状态投影）；数据面的模型调用不在本图展开。

![Provider 插件受管生命周期控制面](../provider-plugin-lifecycle.svg)

视图要点：

- **Dashboard 管理员会话**是唯一的人的操作入口；六个 JSON 端点经既有 `aiEndpoint` 管理员角色边界，multipart 上传 raw handler 经同一 `auth` 链并在 handler 内显式校验 super/admin 角色（见 §4.2）。
- **ProviderPluginManager**（Agent 域新组件）是安装台账、包存储、作业、进程监督与注册切换的唯一 owner；它复用 `pluginruntime` 的 stdio 进程监督与两套既有 SDK Client（model `provider/v1`、runtime `runtime/v1`），不新写 RPC 帧。
- **持久化台账 + 不可变包存储**位于 Station 既有数据卷（`PEERS_DATA_DIR/plugins/provider/` 与 Agent RDS）；启动时 Manager 逐行对账，把 `active` 台账重建为运行中的插件。
- 激活成功后 Manager 向既有 `providerAdapters`/`runtimeAdapters` 与 `catalog` 注册 `plugin:<id>`；ProviderService 数据面按既有协议分派，连接/凭据/Grant 链路零改动。
- 进程退出与作业状态回灌 Manager 的状态机与管理投影；崩溃重启策略由 Manager 拥有（共享 `pluginruntime` 保持 Channel 语义不变）。

### 3.1 运行单元与信任边界

| 单元 | 进程/位置 | 职责 | 信任边界 |
|---|---|---|---|
| Dashboard Web + `/dashboard/api/ai/provider-plugin/*` | Station 进程内 HTTP | 管理员操作面、上传边界、状态投影 | Dashboard admin/super 会话；拒绝 Actor JWT |
| ProviderPluginManager | Station Agent 子系统内 | 安装、校验、台账、对账、监督、换版、注销 | 唯一可写插件台账与包目录的组件 |
| Package Store | 数据卷文件系统（0700/0755） | 不可变版本包与每安装私有运行目录 | 仅 Station 服务账户可写；上传内容按包约束解压 |
| Plugin 进程 | Station 的子进程（独立可执行文件） | 实现 stdio Provider/Runtime 合同 | **不受信任代码**：清洗环境、私有 HOME、无 Station 凭据注入；不是 OS 沙箱 |
| Adapter/Catalog 注册表 | Station 内存 | `plugin:<id>` 分派与目录投影 | 只由 Manager 在状态转换时变更 |
| Provider 连接/凭据/Grant | Agent 既有 RDS + KEK 加密 | 用户配置与授权 | 既有 owner/grant 合同，插件安装不触碰 |

**允许的依赖方向**：Dashboard handler → Agent 管理端口 → ProviderPluginManager →（pluginpkg 式包安全、persistence、pluginruntime、SDK 生成包、adapter/catalog 注册表）；SDK 与 `model/domain` 不 import Station；插件只 import 公共 SDK。

**禁止的关系**：

- 任何 Actor 侧 API（`/agent/provider/*`、Desktop）接受 `exec_path`、包字节或插件安装动作；
- Provider 连接记录存储可执行路径（路径只属于安装台账）；
- 插件进程环境继承 Station 的 `PT_SECRET_KEK`、数据库 DSN 或任何凭据；连接凭据只在每次 RPC 的 Connection 快照中按既有路径下发；
- Manager 之外的组件直接 `exec` 插件或写适配器注册表；
- 为兼容旧配置保留 `PT_PROVIDER_PLUGINS` 解析分支或第二套注册器。

### 3.2 部署拓扑前提（v1 单副本）

台账在共享 RDS，而包存储与插件进程在 Station 本地数据卷。仓库虽有集群租约（`PEERS_STATION_CLUSTER_MODE`/心跳），但本机制 v1 的正确运行前提是**单副本 Station Profile**——当前所有已评审 Profile 与实测运行栈 `pt-station-c` 均为 `single`（单容器 + 命名卷 `/app/data`）。

- Manager 启动时读取集群模式：非 `single`（多副本/租约活跃）时，插件管理端点返回 `409/501` 明确"插件生命周期管理仅支持单副本部署"，`Reconcile` 不把共享台账行按本地包状态 CAS 为 failed，避免一个缺包节点覆盖健康节点的活代际。
- 多副本下的正确目标（不在 v1）：包制品进入共享存储/OSS 或随发布分发，台账状态带节点 fencing（owner incarnation/租约），由 leader 执行监督或每节点本地拉起同一不可变包。该议题与发布分发模块交叉，作为 PPL-D10 的反转条件，不在本设计内静默假设。

## 4. 核心合同与接口

### 4.1 插件包 manifest（`provider-plugin.json`）

包根必须含 `provider-plugin.json`，v1 合同（字段与校验的完整定义见 [data-model.md](./data-model.md)）：

```json
{
  "schemaVersion": 1,
  "kind": "model",
  "id": "llmbox",
  "version": "0.1.0",
  "name": "LLMBox",
  "entry": { "linux/amd64": { "path": "bin/peers-provider-llmbox" } },
  "protocol": { "min": 1, "max": 1 },
  "capabilities": ["connect", "list_models", "generate", "stream", "cancel"]
}
```

- `id` 沿用加载器既有正则 `^[a-z][a-z0-9._-]{0,127}$`，且必须等于 Describe 的 `plugin_id`；`version` 必须等于 Describe 的 `version`（配置描述符一致性校验从启动期前移到安装/激活期）。
- `kind=model` 的 capability 白名单与 `providerv1.ValidateDescriptor` 完全一致（`connect/list_models/generate/stream/cancel`，且必含 `generate/cancel`）；`kind=runtime` 走 `runtime/v1` 的 Describe 校验。manifest 与 Describe 双重校验，任一未知项即拒绝安装。
- 包为 zip。路径 containment（拒绝绝对路径、盘符与 `..` 逃逸）复用 Channel `pluginpkg` 已验证的规则思路；本安装器在此之上实施更严约束：拒绝符号链接/硬链接/设备条目、解压总量 ≤ 512 MiB、单文件 ≤ 128 MiB、文件数 ≤ 2048、上传归档 ≤ 200 MiB、仅 manifest 声明的入口补可执行位。现状 Channel 安装器尚无配额与链接拒绝，不在本模块回改 Channel。
- manifest 不承载密钥、不承载用户配置；`configSchema` 不在 v1 范围（连接配置表单继续由既有 Provider 配置承担）。

### 4.2 管理面 API（Dashboard 管理员，POST JSON / 上传边界）

六个 JSON 端点在 [handler_ai.go](../../../../../apps/station/app/subserver/dashboard/handler_ai.go) 的 `aiHandlers()` 中按现有 `aiEndpoint` 模式新增（请求/响应消息 proto-first 落入 `model/domain/agent/provider.proto`）；**归档上传端点例外**：200 MiB multipart 不能走 `aiEndpoint` 的泛型 JSON 编解码，按 OSS 上传先例（[handler.go](../../../../../apps/station/app/subserver/dashboard/handler.go) 的 `dashboard-oss-bucket-upload`：`server.NewHTTPHandler` + 同一 `auth` 链 + `ParseMultipartForm`/`MaxBytesReader`）在 Dashboard 路由装配处注册 raw handler，并在 handler 内部显式执行 `getClaims` 的 super/admin 角色校验（raw handler 不经过 `aiEndpoint` 的角色门）。

| 端点 | 形态 | 作用 | 关键语义 |
|---|---|---|---|
| `/dashboard/api/ai/provider-plugin/list` | typed JSON | 列出台账分组投影 | 每 `plugin_id` 的版本、状态、active 版本、能力/协议、进程态、重启计数、最近错误类别 |
| `/dashboard/api/ai/provider-plugin/install/upload` | raw multipart | 上传 zip，校验后创建安装作业 | `MaxBytesReader` 限制 200 MiB、解析超时与请求上下文取消；返回 `jobId`；作业阶段 `received→validating→extracting→probing→activating→active/failed`；v1 作业启动后不可中途取消（各阶段有界，探测握手 ≤10s），客户端断开只中止上传 |
| `/dashboard/api/ai/provider-plugin/install/status` | typed JSON | 轮询安装作业 | 单调阶段进度 + 有界错误类别；作业为内存态（有 TTL/容量上限），台账行为持久真源 |
| `/dashboard/api/ai/provider-plugin/activate` | typed JSON | 激活指定 `(id,version)`（含换版/失败重试） | 探测新包 → 事务+注册原子切换；失败自动回滚上一 active 版本；并发由 per-id 锁与状态矩阵约束 |
| `/dashboard/api/ai/provider-plugin/deactivate` | typed JSON | 停用 `id` | 取消重启定时器、停进程并 join、注销适配器/catalog；包与台账保留，可再激活 |
| `/dashboard/api/ai/provider-plugin/restart` | typed JSON | 手动重新拉起/重试 | 可选 `version`，缺省解析当前活代际；对 active/degraded 重置预算立即重启；对 failed 版本等价 activate 重试（若有另一 active 版本则走换版路径）；多 failed 版本且未指定时返回 invalid_request |
| `/dashboard/api/ai/provider-plugin/uninstall` | typed JSON | 卸载指定版本或整个 `id` | `all_versions=true` 删全部；否则按 data-model §3 的 version 解析规则确定目标；取消定时器、停进程、注销、删不可变包与私有运行目录、删台账行；Provider 记录/Grant 保留 |

所有端点都经过既有 `auth`（`connectionMaterialResponseWrapper` + `authWrapper`）；六个 typed 端点额外经 `aiEndpoint` 的 admin/super 角色校验，raw 上传在 handler 内做同一校验。业务错误映射为有界 HTTP 错误与错误类别，**不回传插件 stderr、远程响应体或凭据**（沿用 `providerPluginCallError` 的诊断纪律）。

### 4.3 Manager 核心接口（目标 Go 合同）

```go
// ProviderPluginManager is the single owner of installed external plugins.
type ProviderPluginManager interface {
    Reconcile(ctx context.Context) error                 // startup: isolated per-row load
    List(ctx context.Context) ([]ProviderPluginGroup, error)
    StartInstallJob(ctx context.Context, pkg ArchiveUpload, activate bool) (JobID, error)
    InstallJob(ctx context.Context, id JobID) (InstallJobView, error)
    Activate(ctx context.Context, pluginID, version string) error
    Deactivate(ctx context.Context, pluginID string) error
    Restart(ctx context.Context, pluginID string) error
    Uninstall(ctx context.Context, pluginID, version string, allVersions bool) error
    Close() error
}
```

激活原语复用并重构现有 `LoadProviderPlugin`：它负责“启动进程 → initialize → 按 kind Describe 校验 → 构造 client”，但不再读取环境变量、不再把自建临时目录作为长期 HOME。激活拆为两阶段：`probeProviderPlugin` 只准备候选句柄与未发布投影、不改动在线注册表；Manager 在台账事务成功后显式调用句柄的 `AttachProjections` 发布。原有直接加载调用方的 `LoadProviderPlugin` 复用同一探测原语、随后发布，不另建加载器或监督器。私有 runtime 目录仍由句柄拥有并在进程关闭时清理；包与安装台账由 Manager 长期拥有。

### 4.4 热切换算法（同协议换版）

同一 `plugin_id` 的全部状态变更由 Manager 的 per-id 锁串行；DB 部分唯一索引（见 [data-model.md](./data-model.md#4-持久化台账)）与该锁共同保证至多一个活代际。

1. **候选进程（探测句柄即未来代际，不二次启动）**：Manager 从台账读取目标版本包，创建候选句柄：用激活原语启动进程（每安装私有 runtime 目录、10s initialize、按 kind 做完整 Describe/SDK 校验与 `id/version/kind` 身份比对），但**不注册**适配器/catalog。目标行置 `probing`（与旧 active 行共存，索引允许）；候选句柄的 `Exited()` 通道自始由 Manager 接管。校验失败即停止并 join 候选进程、清理句柄，保证同版本只有一个进程。
2. 取 per-id 锁，复核目标行与当前活代际行状态及候选描述符；校验通过的候选句柄在锁内直接**提升**为新活代际句柄（同一进程），不存在"探测进程 + 常驻进程"双句柄。
3. **台账切换事务**（单事务、固定语句顺序）：① 旧活代际 `active/degraded → disabled`；② 新行 `probing → active`、写 `activated_at`。这一顺序满足 `uq_provider_plugin_active_one` 谓词。
4. **注册表切换**（旧进程此时仍存活，可供在途调用与回滚）：`providerAdapters.remove`/`catalog.Unregister` 旧投影 → register 提升后的新句柄与 catalog 投影；`kind=runtime` 对称走 `runtimeAdapters` 与 ExternalRuntime 注册。
5. 注册成功后对旧句柄发起有界 drain（在途调用继续走旧适配器闭包，上限建议 5s 可配置），到期停止旧进程并 join；推进 adapter revision，既有派生凭据缓存按 `(source, plugin_version, endpoint)` 版本域自然隔离（`CredentialCacheEntry.plugin_version` 已存在）。
6. **失败回滚与候选清理**：步骤 1–3 失败时旧代际完全未受影响，候选进程按失败路径停止清理。步骤 4 注册失败时，在同一 per-id 锁内停止并 join 新候选句柄，再使用独立于管理员请求取消的 5 秒补偿上下文恢复旧代际台账、新行置 `failed(registration_failed)`；台账事务成功后才重新发布仍存活的旧句柄。台账恢复或旧投影发布失败时，删除并关闭旧句柄、注销该插件投影、将相关行标为 `failed` 并发出告警，不保留已发布但台账不匹配的代际。原子激活合同与 Managed CLI"失败保留先前活跃版本"一致。

## 5. 生命周期与失败语义

完整状态机与转换表见 [data-model.md](./data-model.md#6-生命周期状态机)。关键语义：

- **启动对账隔离**：`Reconcile` 逐行处理台账：`active/degraded` 行重建句柄并纳入监督；残留 `staged/probing` 行（上次 Station 崩溃时未完成）置 `failed(interrupted)`。单行失败（包缺失、握手失败、校验拒绝）只把该行置 `failed(category)` 并继续；Agent 子系统 `Start` 不再因插件问题返回错误。
- **退出所有权与崩溃监督**：Manager 是插件句柄 `Exited()` 通道的唯一订阅者，激活原语不再自带"退出即 Close 注销"监听。运行中进程意外退出进入 `degraded`，注册表/catalog 投影在重启窗口内保留，分派经失效句柄快速失败为 `unavailable` 类别（不排队、不静默回退到其它 Provider）；Manager 按 1/2/4/8/16s（上限 30s）退避重启，10 分钟窗口最多 5 次，每次重启重新握手并校验身份、确保注册存在。窗口耗尽置 `failed` 并注销运行投影，等待管理员 restart/activate；停用/卸载/换版必须取消重启定时器并 join 进程退出。
- **发现失败不等于插件死亡**：`ListModels` 上游失败保留 Station 上一份同源有效目录（现有语义），进程与 active 状态不变。
- **卸载与绑定解耦**：存在引用 `plugin:<id>` 的 Provider 记录时允许卸载；这些记录保留，后续分派返回 typed `adapter_uninstalled`（映射 502/409 由错误分类器决定，实现期在 errcode 登记），管理员重装同 `id/version` 后恢复，无需重建连接。
- **取消/关闭**：Station 关停时 Manager 按既有 StopGrace 逐插件 `shutdown`→关 pipe→必要时 kill，并 join 进程退出；删除每个安装的私有 runtime 临时态仅在卸载时发生，正常重启保留包与台账。
- **幂等**：安装作业以归档内容哈希 + `(id,version)` 去重；重复安装同版本同哈希返回既有台账/作业；同版本不同哈希拒绝（版本不可变，需升版本）。激活/停用/卸载对当前状态幂等返回。

## 6. 组件关系

- **Dashboard handler 层**：只做管理员鉴权、请求绑定、错误映射与作业 DTO；不含包处理逻辑。
- **ProviderPluginManager（新）**：编排 `package.Store`（解压/校验/寻址）、`installation.Repository`（RDS 台账 CAS）、`job.Registry`（内存作业）、`supervisor.Policy`（重启预算）、激活器（复用现 `LoadProviderPlugin` 主体）与注册表/catalog 门面。
- **包安全**：新 `providerplugin/package` 实现 Provider manifest 与更严格的归档校验；路径 containment 规则可从 Channel `pluginpkg` 抽取共享 helper，但配额/符号链接策略属于新安装器；本模块不重构、不改变 Channel 插件行为。
- **既有消费方不变**：`ProviderService`/`providerAdapters`、`catalog`、`ProviderModelDiscoveryService`、凭据 owner、ExternalRuntime 与 Dashboard Web API client 只增加新的管理调用，不改分派合同。
- **前端**：Dashboard AI 设置复合层实际路径 `packages/ui/composite/src/ai-provider-settings`（npm 包名 `@peers-touch/ui-composite`）新增"Provider 插件"管理区（列表/上传/作业进度/启停/卸载/错误类别），API client 落在 `subserver/dashboard/web/src/api/client.ts`，所有文案走 `packages/locales`；Desktop 不新增任何插件管理入口。

## 7. 安全与授权要点

- 授权矩阵：Dashboard `super/admin` 可全部操作；Dashboard 普通只读会话（若存在）与 Actor JWT 调用返回 403；已撤销管理员会话经既有 private-response 边界返回 401（沿用 `TestAIControlPlane` 覆盖模式）。
- 上传内容按不可信输入处理：大小/数量/解压比上限、zip-slip、符号链接、可执行位、manifest 白名单、Describe 身份绑定、帧大小（SDK peer 4 MiB 帧上限不变）。
- 插件进程环境沿用最小投影（`PATH`、每安装私有 `HOME/XDG_CONFIG_HOME/XDG_CACHE_HOME/TMPDIR`、`LANG`），不继承 Station 密钥与 DSN；插件拿不到进程环境凭据，只在调用快照中收到当次 Connection。
- 审计与诊断：管理动作沿 Dashboard 既有管理审计；日志只含 `plugin_id/version/作业阶段/错误类别`，禁止记录插件错误文本、远程响应体、JWT/SK。
- 残余风险（显式接受）：Dashboard 管理员账户本身具备安装任意可执行代码的能力，这与"能改部署 env/进宿主"的操作员权力同级，但应用层管理员不等同宿主 root；v1 不引入签名验证。若未来开放给非宿主级管理员或远程插件市场，必须先落地包签名/来源策略（见 [decisions.md](./decisions.md) PPL-D07 的反转条件）。

## 8. 可观测性与质量门

架构的核心主张"插件可在不重启 Station 的情况下安全安装、隔离运行与恢复"必须可证伪：

- 结构化日志事件：`provider_plugin.install_*`、`activate_swap`、`process_exit`、`restart_scheduled`、`reconcile_row_failed`，字段仅身份与类别。
- 指标（沿用 `gopkg/metrics` 既有打点方式）：安装作业结果计数、激活切换耗时、进程重启计数、台账状态 gauge、分派 `adapter_unavailable/uninstalled` 计数。
- 自动化证据门：
  1. `cd apps/station/app && go test -race ./subserver/agent/service/... ./subserver/dashboard/... ./infrastructure/pluginruntime/...`；
  2. SDK 合同 `cd packages/sdk/go && GOWORK=off go test -race ./...`；
  3. 新增 Manager 单测/集成测试：包校验与 zip-slip、身份/能力拒绝（含 2026-12-08 漂移二进制的回归 fixture）、热切换回滚、崩溃重启预算、对账隔离、卸载后绑定 Provider fail-closed、管理员鉴权矩阵；
  4. 架构治理门全部通过：`node tooling/scripts/architecture/diagram-render.mjs --check`、`node tooling/scripts/architecture/document-index.mjs --check`（新图/新链接后先运行生成器更新 `docs/architecture/references.md` 与架构 README 索引）、`node tooling/scripts/architecture/module-governance.mjs`（按其实际 CLI）；Dashboard Web `pnpm check` + 相关 vitest；
  5. **exact-source Journey（CLOSURE 门）**：rebase 后的 LLMBox 打包 → 经 Dashboard 管理员 API 安装到评审 Profile 的 Station → list/active 投影正确 → 建 `plugin:llmbox` 连接（`bytecloud_jwt`）→ 发现 10 个模型 → 真实 one-shot/流式/工具续跑通过 → 重启 Station 后由台账自动对账恢复（全程不设置 `PT_PROVIDER_PLUGINS`）。
- 未跑上述 Journey 前，"热加载可用"只能标记为源码检查通过，不得声明功能完成。

## 9. 目标态删除与替换（摘要）

- 删除：`PT_PROVIDER_PLUGINS` 环境变量解析与 `LoadConfiguredProviderPlugins`；`tooling/docker/compose.yml` 的变量透传；`packages/sdk/go/README.md` 与 LLMBox README 中的 env JSON 安装法；本模块之外所有把"startup loader"描述为唯一注册路径的 active 文档表述（完整清单与改写目标见 [integration.md](./integration.md)）。
- 保留并重构：`LoadProviderPlugin` 的单插件启动/握手/校验主体（成为 Manager 激活器；移除其内部 `Exited→Close` 自注销监听，退出所有权归 Manager）、`pluginruntime` 共享监督、两套 SDK、adapter/catalog 注册表、Provider 控制面与凭据链。
- 新增：`providerplugin` 包、GORM 台账模型（登记 `AllModels`）+ AutoMigrate 后幂等部分索引 Go 迁移 + `018_provider_plugin_installations.sql` DDL 快照、管理 proto 消息与 7 个 Dashboard 端点（其中上传为 raw multipart）、Dashboard 插件管理区、单副本拓扑准入、LLMBox manifest 与打包目标及其 SDK 契约 rebase。
