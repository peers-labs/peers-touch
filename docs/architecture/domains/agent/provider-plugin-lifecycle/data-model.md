# Provider 插件受管生命周期 — 数据模型与状态机

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-12-08 | **Updated**: 2026-12-08
> **Owner**: Peers-Touch Agent Team
> **Module**: `model/domain/agent/provider.proto`（管理面）、`apps/station/app/subserver/agent/infrastructure/persistence/migrations/`

---

## 1. 合同分层

本模块涉及三类不可混淆的合同：

| 合同 | 真源 | 方向 | 本设计是否修改 |
|---|---|---|---|
| 插件 stdio 线协议 | `model/domain/provider_plugin/provider_plugin.proto`（`peers.provider_plugin.v1`）与 `packages/sdk/go/provider/v1` | Station ↔ 插件进程 | 否（仅消费现有 Describe/ListModels/Generate 等） |
| Runtime 插件线协议 | `model/domain/runtime_plugin/runtime_plugin.proto` 与 `packages/sdk/go/runtime/v1` | Station ↔ Runtime 插件进程 | 否 |
| 安装管理面合同 | `model/domain/agent/provider.proto`（`peers_touch.model.agent.v1`，新增本节消息） | Dashboard Web ↔ Station Dashboard HTTP | **是，新增** |
| 安装台账持久化 | Agent RDS 迁移 `018_provider_plugin_installations.sql`（新增） | Manager ↔ RDS | **是，新增** |

`provider-plugin.json` 是**包格式合同**（文件 JSON，不是运行时 proto），其字段在本文 §2 定义；它不进入 Station 对外 RPC，也不替代 proto-first 管理合同。

## 2. 插件包 manifest（`provider-plugin.json` v1）

包为单个 zip 归档，根目录含 `provider-plugin.json` 与 manifest 声明的入口文件；允许 `bin/`、`assets/` 等相对子路径。

```json
{
  "schemaVersion": 1,
  "kind": "model",
  "id": "llmbox",
  "version": "0.1.0",
  "name": "LLMBox",
  "description": "Independent LLMBox HTTP provider",
  "entry": {
    "linux/amd64": { "path": "bin/peers-provider-llmbox", "args": [] }
  },
  "protocol": { "min": 1, "max": 1 },
  "capabilities": ["connect", "list_models", "generate", "stream", "cancel"],
  "models": [],
  "provenance": { "source": "admin-upload", "importedAt": "2026-12-08T00:00:00Z" }
}
```

字段规则（安装期 `Lint` 一次性返回全部问题，风格对齐 channel `Manifest.Lint`）：

| 字段 | 规则 |
|---|---|
| `schemaVersion` | 必须为 `1`；不识别的更高版本拒绝（不做前向猜测） |
| `kind` | `model` 或 `runtime`；决定握手使用哪套 SDK 与注册到哪个注册表 |
| `id` | `^[a-z][a-z0-9._-]{0,127}$`；与 Describe `plugin_id` 一致；同时是协议标识 `plugin:<id>` 与台账分组键 |
| `version` | 非空、长度 ≤ 64；与 Describe `version` 一致；同一 `(id,version)` 的包哈希不可变 |
| `name` | 非空 ≤ 128；仅展示用，运行时以 Describe `name` 为准并在激活时比对 |
| `entry.<GOOS>/<GOARCH>` | 必须包含 Station 宿主平台键（`runtime.GOOS+"/"+runtime.GOARCH`）；`path` 为包内相对路径，禁止绝对路径与 `..`；`args` 为固定参数，不接受管理员在安装时追加任意 argv |
| `protocol` | `min ≥ 1` 且 `max ≥ min`，且与 SDK peer 协议区间（当前 1..4；Provider 业务 Protocol=1）存在交集；实际握手由 SDK `initialize` 协商 |
| `capabilities` | `kind=model`：每项必须属于 `{connect, list_models, generate, stream, cancel}` 且含 `generate,cancel`，无重复；`kind=runtime`：按 runtime Describe 能力白名单校验。**`prepare_backend`、`backend_protocols` 等已移除契约不得出现**。enroll 不是业务能力，**不得**加入此白名单（见下 `enrollment`，R3-B1） |
| `enrollment` | **D11 可选对象** `{ "mode": "off"\|"required" }`，缺省 `off`（v3.2 定稿为二态，不设影子 `enroll`）。`off`=旧包免 enroll（legacy）；`required`=实现 `plugin.enroll` 且必须 enroll 才准入。lint 拒绝未知 mode；声明 `required` 但探测期运行时不支持 `plugin.enroll` → `ENROLLMENT_UNSUPPORTED`。安装时唯一裁决 `enrollment_required = (mode=="required")` 落台账 bool；无服务端策略端口。见 enrollment-token.md §4.4 |
| `models` | 可选静态目录；若提供则逐项满足 `ValidateDescriptor` 模型规则（id 非空、context_window>1、protocols 合法）；运行时仍以 Describe/发现为准 |
| `provenance` | 归因信息（source/importedAt），不是安全边界；由安装作业写入/校正，不信任包自报的来源声明 |

归档安全约束（安装器强制）：zip 条目数 ≤ 2048；压缩归档 ≤ 200 MiB；解压总字节 ≤ 512 MiB 且单文件 ≤ 128 MiB；拒绝绝对路径、盘符、`..` 逃逸、符号链接/硬链接与设备条目；解压后入口必须是常规文件且具备宿主可执行位（缺失时安装器仅对 manifest 声明的入口补 `0755`，其余文件不加执行位）；所有写入目录 `0700`。

## 3. 管理面 proto（新增消息，落入 `model/domain/agent/provider.proto`）

沿用该文件既有 `peers_touch.model.agent.v1` 包与生成流程（`./model/build.sh` 或仓库根 `make model-gen MODEL_DOMAIN=agent`，以当前 Makefile 目标为准）。六个生命周期端点是 Dashboard 类型化 HTTP 端点（`server.NewTypedHandler` + POST JSON，经 `aiEndpoint` 管理员门），不新增 gRPC service；唯一例外是归档上传 `/install/upload`，它是 raw multipart handler（见 design §4.2），作业/响应消息仍用本节 proto 合同。

```proto
// ---- Provider plugin lifecycle (Dashboard admin only) ----

enum ProviderPluginKind {
  PROVIDER_PLUGIN_KIND_UNSPECIFIED = 0;
  PROVIDER_PLUGIN_KIND_MODEL = 1;   // HTTP Provider backend -> providerAdapters/catalog
  PROVIDER_PLUGIN_KIND_RUNTIME = 2; // Native Agent Executor -> runtimeAdapters/ExternalRuntime
}

enum ProviderPluginStatus {
  PROVIDER_PLUGIN_STATUS_UNSPECIFIED = 0;
  PROVIDER_PLUGIN_STATUS_STAGED = 1;    // package extracted & linted, not probed
  PROVIDER_PLUGIN_STATUS_PROBING = 2;   // handshake/validation in flight
  PROVIDER_PLUGIN_STATUS_ACTIVE = 3;    // registered and supervised (or restarting)
  PROVIDER_PLUGIN_STATUS_DEGRADED = 4;  // process exited; bounded restart in progress
  PROVIDER_PLUGIN_STATUS_DISABLED = 5;  // admin deactivated; package retained
  PROVIDER_PLUGIN_STATUS_FAILED = 6;    // probe/activation/restart budget exhausted
}

enum ProviderPluginErrorCategory {
  PROVIDER_PLUGIN_ERROR_NONE = 0;
  PROVIDER_PLUGIN_ERROR_MANIFEST_INVALID = 1;
  PROVIDER_PLUGIN_ERROR_ARCHIVE_UNSAFE = 2;
  PROVIDER_PLUGIN_ERROR_PACKAGE_MISSING = 3;
  PROVIDER_PLUGIN_ERROR_SPAWN_FAILED = 4;
  PROVIDER_PLUGIN_ERROR_HANDSHAKE_FAILED = 5;
  PROVIDER_PLUGIN_ERROR_IDENTITY_MISMATCH = 6;
  PROVIDER_PLUGIN_ERROR_CAPABILITY_REJECTED = 7;
  PROVIDER_PLUGIN_ERROR_PROTOCOL_UNSUPPORTED = 8;
  PROVIDER_PLUGIN_ERROR_CRASH_BUDGET_EXHAUSTED = 9;
  PROVIDER_PLUGIN_ERROR_REGISTRATION_FAILED = 10;
  PROVIDER_PLUGIN_ERROR_INTERRUPTED = 11; // Station 重启时残留的 staged/probing 行
}

message ProviderPluginVersionInfo {
  string plugin_id = 1;
  string version = 2;
  ProviderPluginKind kind = 3;
  ProviderPluginStatus status = 4;
  repeated string capabilities = 5;
  repeated string protocols = 6;      // model: openai/responses/anthropic/ollama
  string name = 7;
  string sha256 = 8;                  // archive digest
  int64 installed_at_unix = 9;
  int64 activated_at_unix = 10;
  int32 restart_count = 11;
  ProviderPluginErrorCategory last_error = 12;
}

message ProviderPluginGroup {
  string plugin_id = 1;
  string active_version = 2;          // empty when no active version
  repeated ProviderPluginVersionInfo versions = 3;
}

message ListProviderPluginsRequest {}
message ListProviderPluginsResponse { repeated ProviderPluginGroup plugins = 1; }

// The archive itself travels as the multipart file field of the raw
// /install/upload endpoint (not as a JSON proto body). The form fields below
// are the job options; the response is the proto-first job reference.
message InstallProviderPluginStartRequest {
  bool activate = 1;                  // form field; true (default): probe+activate; false: stage only
  string expected_sha256 = 2;         // form field; optional client-side integrity hint
}
message InstallProviderPluginStartResponse { string job_id = 1; }

message ProviderPluginInstallJob {
  string job_id = 1;
  string phase = 2;                   // received|validating|extracting|probing|activating|done|failed
  int32 progress_percent = 3;         // monotonic 0..100, coarse phases
  string plugin_id = 4;
  string version = 5;
  ProviderPluginErrorCategory error = 6;
  string error_message = 7;           // bounded, category-safe; never plugin diagnostics
}
message GetProviderPluginInstallJobRequest { string job_id = 1; }
message GetProviderPluginInstallJobResponse { ProviderPluginInstallJob job = 1; }

message ActivateProviderPluginRequest { string plugin_id = 1; string version = 2; }
message ActivateProviderPluginResponse { ProviderPluginVersionInfo installation = 1; }

message DeactivateProviderPluginRequest { string plugin_id = 1; }
message DeactivateProviderPluginResponse { ProviderPluginGroup group = 1; }

message RestartProviderPluginRequest {
  string plugin_id = 1;
  string version = 2;                 // optional; empty => resolve the current active/degraded generation;
                                      // if none is live and multiple rows exist, the request fails with
                                      // invalid_request and the caller must name the failed version.
}
message RestartProviderPluginResponse { ProviderPluginVersionInfo installation = 1; }

message UninstallProviderPluginRequest {
  string plugin_id = 1;
  string version = 2;                 // exact version to remove when all_versions=false;
                                      // empty => remove the active/degraded generation, or the sole
                                      // installed row when no live generation exists; ambiguous
                                      // (multiple non-live rows) => invalid_request.
  bool all_versions = 3;             // true: stop and remove every version of the plugin_id
}
message UninstallProviderPluginResponse { repeated string removed_versions = 1; }
```

约定：管理响应中的 `error_message` 只允许 Manager 生成的有界类别说明（如"manifest capability not allowed: prepare_backend"这类**合同校验结论**可以保留，因为它是宿主侧校验产物；插件进程的 stderr/远程错误体永不进入）。

## 4. 持久化台账

落地机制（已核对仓库现状）：Agent 运行时以 GORM `AutoMigrate(persistence.AllModels()...)` 建表/加列（`persistence/models.go` 的 `AllModels`、`migrations.go:531+`），编号 SQL 目录没有被 Go `go:embed` 或启动 runner 引用，部分索引等后迁移由 `provider_owner_migration.go` 这类"AutoMigrate 后幂等 Go 迁移"执行。因此本模块的持久化落地为三件套：

1. 新增 GORM 模型 `ProviderPluginInstallation` 并登记进 `AllModels()`（表与普通列由 AutoMigrate 创建）；
2. 新增幂等 Go 后迁移创建下面的两个部分唯一索引（启动时执行，已存在则跳过，风格对齐 `MigrateProviderOwnerIndexes`）；
3. 同时补 `migrations/018_provider_plugin_installations.sql` 作为规范 DDL 快照（带仓库 SQL 约定的 `-- +migrate Up` / `-- +migrate Down` 标记），供仓库外部署/审计使用；**不**在 `migrations.go` 注册 SQL 文件。

```sql
CREATE TABLE agent_provider_plugin_installations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plugin_id       TEXT NOT NULL,
    version         TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('model','runtime')),
    name            TEXT NOT NULL DEFAULT '',
    manifest_json   JSONB NOT NULL,
    archive_sha256  TEXT NOT NULL,
    package_path    TEXT NOT NULL,          -- 相对 PEERS_DATA_DIR 的不可变版本目录
    entry_path      TEXT NOT NULL,          -- 包内入口相对路径（冗余自 manifest，便于对账）
    capabilities    JSONB NOT NULL DEFAULT '[]',
    protocols       JSONB NOT NULL DEFAULT '[]',
    status          TEXT NOT NULL,          -- staged|probing|active|degraded|disabled|failed
    last_error      TEXT NOT NULL DEFAULT '',
    restart_count   INTEGER NOT NULL DEFAULT 0,
    installed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    activated_at    TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_provider_plugin_version UNIQUE (plugin_id, version)
);

-- 每个 plugin_id 至多一个"活代际"（active 或崩溃重启中的 degraded）。
-- 注意：probing/staged 是激活前状态，蓝绿换版时新版本 probing 与旧版本 active
-- 必须能共存，因此不纳入本索引。
CREATE UNIQUE INDEX uq_provider_plugin_active_one
    ON agent_provider_plugin_installations (plugin_id)
    WHERE status IN ('active','degraded');

-- 同一 plugin_id 至多一个正在探测的版本（DB 级防并发探测；Manager 另有 per-id 锁）。
CREATE UNIQUE INDEX uq_provider_plugin_probing_one
    ON agent_provider_plugin_installations (plugin_id)
    WHERE status = 'probing';

CREATE INDEX idx_provider_plugin_status ON agent_provider_plugin_installations (status);
```

规则：

- 台账是"安装了什么"的唯一持久真源；`providerAdapters`/`runtimeAdapters`/catalog 投影是内存派生状态，不持久化。
- 状态推进使用带旧状态条件的 CAS 更新（对齐既有 Provider record version CAS 风格）；`activated_at` 仅在进入 active 时写入。
- **换版事务顺序（解决蓝绿与唯一索引的冲突）**：Manager 持 per-`plugin_id` 切换锁；新行先以 `probing` 完成不注册探测；切换在**一个 DB 事务**内按序执行：① 旧活代际行 `active/degraded → disabled`（语句提交约束检查后即离开活代际谓词）；② 新行 `probing → active`。事务提交后再做注册表/catalog 的 remove/register 与进程句柄切换；若注册阶段失败，执行回滚路径（旧版本重新激活，见 design §4.4）。事务内不得先把新行置 active。
- 卸载删除台账行；包目录与私有 runtime 目录在同一操作中删除（先停进程并 join、取消重启定时器，再删文件；删除失败则返回错误且行保留原状态，不谎报卸载成功）。
- 不新增 `agent_providers` 列：Provider 记录继续以 `protocol='plugin:<id>'` 引用插件；`cli_adapter_id` 等既有字段语义不变。
- **拓扑 fencing**：台账在共享 RDS、包存储在 Station 本地数据卷；v1 仅支持单副本 Profile（见 decisions PPL-D10）。多副本部署下本机制 fail-closed，不允许各节点把共享台账行 CAS 为本地失败状态。

## 5. 文件存储布局

根目录由既有 `PEERS_DATA_DIR` 推导（容器内即命名卷 `/app/data`，无需新挂载）：

```text
$PEERS_DATA_DIR/plugins/provider/
├── .staging/<jobId>/                 # 上传解压暂存，作业结束（成功/失败）后清理
│   ├── provider-plugin.json
│   └── bin/...
├── llmbox/                           # plugin_id 分组
│   ├── 0.1.0/                        # 不可变版本目录（原子 rename 自 staging）
│   │   ├── provider-plugin.json
│   │   ├── package.zip               # 原始归档留存（可选，用于审计/重装；大小计入配额）
│   │   ├── bin/peers-provider-llmbox # 0755
│   │   └── runtime/                  # 该安装的私有 HOME/XDG/TMP（0700，进程环境投影）
│   └── 0.1.1/...
└── <other-plugin-id>/<version>/...
```

- 版本目录在探测通过、台账写入成功后才对 Manager 可见；staging → 版本目录用同文件系统原子 `rename`。
- 容器内 Station 以 root 运行、卷为 root 所有；本地非容器 `make station` 以当前用户运行，权限模型同样为 `0700` 目录/`0755` 入口。
- 备份/卷恢复后台账与包同在 `peers_data` 卷内，对账可自愈；若台账存在但包缺失，行置 `failed(package_missing)`，不自动从网络重装（v1 无市场）。

## 6. 生命周期状态机

**进程退出所有权（对现状的关键修正）**：现有 `LoadProviderPlugin` 内部启动了 `state.Exited() → plugin.Close()` 监听，退出即 remove 注册表与 catalog。目标态下该自注销行为从激活原语中移除：激活器只返回句柄与 `Exited()` 通道，**ProviderPluginManager 是 Exited 的唯一订阅者**，由它执行状态转换、重启预算与（仅在预算耗尽/停用/卸载/换版时）注销。这样 DEGRADED 窗口内注册表投影可以保留，分派经已死亡句柄快速失败为 `unavailable`，避免重启抖动导致目录反复消失。

```text
                 install/start(activate=true)
  (upload) ──► STAGED ──► PROBING ──► ACTIVE ◄──────────────┐
                 │            │  │       │  ▲                │
                 │ lint/unsafe│  │身份/   │  │ restart ok    │ activate(旧版回滚)
                 ▼            ▼  │合同失败 │  │               │
              FAILED ◄──────────┘  │       │  │               │
                 ▲                 │       │ 进程意外退出     │
                 │ admin retry     │       ▼                │
                 └───── DEGRADED (自动退避重启, 预算 5/10min) ┘
                          │ 预算耗尽
                          ▼
                        FAILED（注销投影；可 admin restart/activate 重试）
  ACTIVE ──admin deactivate──► DISABLED ──admin activate(同版本重新探测)──► PROBING→ACTIVE
  ACTIVE/DISABLED/FAILED/DEGRADED ──uninstall──► (行删除 + 包删除) ──► 不存在
  换版: 新 (id,v2) 与旧 v1 ACTIVE 共存探测: STAGED→PROBING；切换事务旧 v1→DISABLED、新 v2→ACTIVE
  切换失败: v2→FAILED；v1 保持/恢复 ACTIVE
  启动对账: ACTIVE/DEGRADED → 重新拉起监督；STAGED/PROBING 残留 → FAILED(INTERRUPTED)
```

转换规则表：

| From | Event | To | 条件/副作用 |
|---|---|---|---|
| （无） | install | STAGED | 归档落 staging、manifest lint 通过；否则作业 failed(manifest/archive)，无台账行 |
| STAGED | begin probe | PROBING | 原子 rename 到版本目录、写台账行（status=staged 后 CAS probing）；`uq_..._probing_one` 兜底同 id 并发探测 |
| PROBING | Describe+校验+注册成功 | ACTIVE | 身份/能力/协议一致；注册表与 catalog 注册；写 activated_at |
| PROBING | 任一校验失败 | FAILED | 错误类别落台账与作业；停止探测进程；不影响任何 active 版本；包保留供排查（管理员可重试或卸载） |
| ACTIVE | 子进程意外退出 | DEGRADED | Manager 唯一 Exited 订阅者记录类别（不保留错误文本）；保留注册投影；调度退避重启；期间分派快速失败 `unavailable` |
| DEGRADED | 重启+握手+重新注册成功 | ACTIVE | restart_count 累加（10 分钟窗口最多 5 次，退避 1/2/4/8/16s 上限 30s） |
| DEGRADED | 窗口预算耗尽 | FAILED | Manager 注销适配器/catalog；取消后续定时器；等待管理员 restart/activate |
| FAILED | admin restart/activate（同版本） | PROBING | 复用已存包重新探测；若该 id 另有 active 版本，此操作按换版/回滚路径处理（探测成功后走切换事务），不直接抢占 |
| ACTIVE | admin deactivate | DISABLED | 取消重启定时器；优雅停止进程并 join；Manager 注销投影；包/台账保留 |
| DISABLED | admin activate | PROBING | 复用已存包重新探测；通过后 ACTIVE |
| ACTIVE/DEGRADED | 新版本激活成功 | DISABLED（旧版） | per-id 锁内：新包不注册探测 → 切换事务（旧行先 disabled、新行后 active）→ drain 在途（有界 5s）→ 停旧进程 → 同协议换注册/catalog；失败回滚旧版 |
| 启动时任意 STAGED/PROBING 行 | Reconcile | FAILED(INTERRUPTED) | 上次进程已随 Station 退出，无句柄可恢复；管理员重新安装/激活 |
| 启动时 ACTIVE/DEGRADED 行 | Reconcile | ACTIVE（重建句柄） | 逐行隔离；包缺失/握手失败只把该行置 FAILED(category)，不阻断其它行与 Agent 启动 |
| 任意非卸载态 | uninstall | （删除） | per-id 锁内取消重启定时器 → 停进程并 join → 注销 → 删台账行与目录；失败保持原状态并返回错误 |

操作 × 状态并发矩阵（同一 `plugin_id` 的所有变更经 per-id 锁串行；作业去重键为 `(plugin_id, version, jobKind)`）：

| 操作 | STAGED/PROBING | ACTIVE/DEGRADED | DISABLED | FAILED |
|---|---|---|---|---|
| install 同 `(id,version)` 同哈希 | 返回既有作业/台账（幂等） | 同左 | 同左 | 同左（重试走 activate） |
| activate `(id,v)` | 等待探测作业或拒绝（作业进行中） | 若即当前 active：幂等成功；否则走换版 | 允许（重新探测） | 允许（重试，必要时换版） |
| deactivate | 取消作业/探测进程后置 FAILED 或拒绝 | 允许 | 幂等 | 幂等（确保注销） |
| restart | 拒绝（探测中） | 重置预算并立即重启 | 拒绝（先 activate） | 等价 activate 重试 |
| uninstall | 取消作业并清理 | 允许 | 允许 | 允许 |

## 7. 与既有数据/缓存的类型映射

- 管理面 `ProviderPluginVersionInfo` ↔ 台账行 + 运行时 `ProviderPlugin` 句柄（进程态/重启计数来自 Manager 内存，不入库的瞬时字段在 List 时合并）。
- 线协议 `Model.Protocols`（`openai/responses/anthropic/ollama`）↔ 管理投影 `protocols` 直接透传；manifest `capabilities` 是宿主准入集合，Describe `capabilities` 是运行时实际声明，**安装时要求 manifest 集合与 Describe 声明在 model 白名单内一致**（以 Describe 为注册依据，manifest 为安装门禁）。
- `Connection`/`Credential`/`DerivedCredential` 结构不变；`CredentialCacheEntry.plugin_version` 已提供派生凭据的版本域隔离，换版后旧派生缓存不会被新版本复用（现有 `matchingDerivedCredential` 按 adapter version 匹配）。
- 既有 `agent_providers.protocol` 值 `plugin:<plugin_id>` 成为稳定外键式引用（无 DB 外键，跨表生命周期由 Manager/删除服务在应用层保证 fail-closed）。

---

## 附：PPL-D11 enrollment token 数据模型（proposed，2026-12-09）

详见 [enrollment-token.md](./enrollment-token.md) §4/§7。

### `agent_provider_plugin_enrollment_tokens`

| 列 | 类型 | 约束/说明 |
|---|---|---|
| `token_id` | text | PK，公开标识 `t_<12hex>`；明文展示串才带 `ppet1_` 前缀 |
| `token_hash` | text | NOT NULL UNIQUE，`sha256(secret)`（只哈希 secret 段），用于 enroll 常量时间查找/比对 |
| `token_ciphertext` | text | NOT NULL，`secret.Envelope` JSON（`secret.Seal(kek, "", PurposePluginEnrollment, "enrollment-token:<installationID>:<tokenID>", plaintext)`，AAD 绑定）；用于 Manager 重启后 Open 还原同一明文并经 env 注入。**不是明文、也不是哈希**；与 `token_hash` 双列并存（N1，R3-M5） |
| `key_version` | text | NOT NULL，取 `secret.Envelope.KEKVersion`（现有 16 hex），不另造 `v1`；与信封内不一致即 fail-closed，保留未来换 KEK 重封（R3-M5） |
| `plugin_id` | text | NOT NULL，绑定插件 |
| `version` | text | NOT NULL，绑定版本 |
| `installation_id` | uuid | NOT NULL，绑定 `agent_provider_plugin_installations.id` 世代 |
| `scopes` | jsonb/text[] | 默认 `["plugin.enroll"]` |
| `status` | text | 三态 `active` / `rotated` / `revoked`（**无独立 `grace` 态**；grace 是 `rotated` + `grace_until`，N5） |
| `created_by` | text | 签发管理员 ptid（审计）；auto-mint 时记 `system:install` |
| `created_at` / `last_used_at` / `rotated_at` / `revoked_at` / `grace_until` / `expires_at` | timestamptz | 生命周期；`expires_at` 可空，v1 不写入（默认不过期，Q2） |
| `revoke_reason` | text | 可空 |

索引（N2：部分唯一索引必须以 `installation_id` 为键，约束的是“每世代至多一个 active”，而不是每插件）：

```sql
CREATE UNIQUE INDEX uq_enrollment_token_active_per_installation
    ON agent_provider_plugin_enrollment_tokens (installation_id)
    WHERE status = 'active';

CREATE UNIQUE INDEX uq_enrollment_token_hash
    ON agent_provider_plugin_enrollment_tokens (token_hash);

CREATE INDEX idx_enrollment_token_installation
    ON agent_provider_plugin_enrollment_tokens (installation_id);

CREATE INDEX idx_enrollment_token_plugin_status
    ON agent_provider_plugin_enrollment_tokens (plugin_id, version, status);
```

轮换必须在单事务 + per-installation 锁内按序“旧 active→rotated（写 `grace_until`/`rotated_at`）→ 插入新 active（含新 hash 与新 ciphertext）”，否则撞 `uq_enrollment_token_active_per_installation`。env 在进程启动时固定，**Rotate 不改写运行进程环境**：新 active 密文只在下次 spawn/监督重启/Reconcile 被取用，需立即生效由 Dashboard 显式 Restart（R4-m3/m7）。grace 过期采用 enroll 校验时懒过期（`rotated AND grace_until < now()` 即拒）；可选 sweeper 只做指标/派生清理，**不**把过期 rotated 改写成 revoked，不依赖内存 timer。按 installation 级 Revoke 同时把该世代 active 与 grace 内 rotated 置 revoked（R4-m1）。**仅存 hash 无法在 Manager 重启后还原明文注入**，故 `token_ciphertext` 为 NOT NULL；密文列的读取/解密只发生在受管启动路径，不进入任何管理列表响应（列表只回前缀/元数据）。

`agent_provider_plugin_installations` 增补：`enrollment_required bool NOT NULL DEFAULT false`、`enrolled_at timestamptz`、`last_enrollment_id text`。迁移走 GORM `AllModels()` + 幂等 Go 迁移 + `migrations/019_provider_plugin_enrollment_tokens.sql` 快照（Up/Down）。token 明文只在签发响应出现一次；密文/哈希不写入安装作业结果、日志或证据。
