# Provider 插件受管生命周期 — 模块目录结构

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-12-08 | **Updated**: 2026-12-08
> **Owner**: Peers-Touch Agent Team

---

## 1. 目录树（目标态）

```text
model/domain/agent/
└── provider.proto                         # 追加 ProviderPlugin* 管理消息（proto-first）

apps/station/app/subserver/
├── dashboard/
│   ├── handler_ai.go                      # 新增 6 个 typed provider-plugin JSON 端点（aiEndpoint 管理员门）
│   ├── handler.go                         # 新增 multipart 上传 raw handler（NewHTTPHandler + auth + 显式 admin 校验，仿 OSS 上传）
│   └── web/src/
│       ├── api/client.ts                  # providerPlugin.* API client
│       └── ...（插件管理区组件落在 packages/ui/composite/src/ai-provider-settings）
└── agent/
    ├── agent.go                           # 组合根：构造 ProviderPluginManager；Start Reconcile；Close；集群模式准入
    ├── handler/
    │   └── provider_handler.go            # （不变）Actor 侧 Provider CRUD，不新增安装权
    ├── infrastructure/persistence/
    │   ├── models.go                      # AllModels() 登记 ProviderPluginInstallation GORM 模型
    │   ├── provider_plugin_installation.go # 台账 GORM 仓储 + CAS 状态推进
    │   ├── provider_plugin_index_migration.go # 【新】AutoMigrate 后幂等创建两个部分唯一索引（仿 provider_owner_migration.go）
    │   └── migrations/
    │       └── 018_provider_plugin_installations.sql # 规范 DDL 快照（Up/Down 标记；无 Go runner 注册）
    └── service/
        ├── provider_plugin.go             # 瘦身为激活原语：Start+握手+Describe 校验+注册；移除 env 聚合与内部 Exited 自注销
        ├── provider_adapter_registry.go   # （不变）model 适配器注册表
        ├── runtime_plugin.go              # （不变）runtime 适配器注册表与 activateRuntime 逻辑（被 Manager 调用）
        └── providerplugin/                 # 【新包】受管生命周期 owner
            ├── manager.go                  # ProviderPluginManager：Reconcile/List/Activate/Deactivate/Restart/Uninstall/Close（Exited 唯一订阅者、per-id 锁）
            ├── install_job.go             # 内存作业注册表（阶段/进度/TTL/去重）
            ├── package_manifest.go        # provider-plugin.json v1 结构与 Lint（id/version/kind/capabilities/protocol）
            ├── package_archive.go          # zip 安全解压：配额、zip-slip、符号链接/设备拒绝、可执行位
            ├── store.go                   # 包存储布局：staging→不可变 <id>/<version> 原子 rename、私有 runtime 目录
            ├── supervisor_policy.go        # 崩溃退避重启预算（窗口/次数）与重启定时器
            ├── activation.go              # 探测与热切换算法（事务顺序→remove/register→catalog 投影→drain→回滚）
            ├── topology.go                # 单副本集群模式准入（非 single fail-closed）
            ├── projection.go              # 台账+运行句柄 → List 管理 DTO/错误类别映射
            └── manager_test.go            # 隔离/切换/回滚/预算/幂等/拓扑等测试

apps/station/app/infrastructure/pluginruntime/
└── supervisor.go                          # （不变）共享 stdio 进程监督；Manager 复用

packages/sdk/go/provider/v1/               # （不变）model 线协议 Client/Server/校验
packages/sdk/go/runtime/v1/                # （不变）runtime 线协议
packages/locales/                          # 新增插件管理区文案 key（zh/en）

peers-provider-llmbox/（独立仓库，任务范围内跨仓改动）
├── provider-plugin.json                   # 【新】v1 manifest（kind=model, id=llmbox）
├── Makefile                               # 新增 package target：build + 组装 dist/llmbox-<version>.zip
└── llmbox/backend.go                     # rebase 当前 SDK：移除 PrepareBackend/BackendProtocols/Cli
```

## 2. 文件职责

| 路径 | 职责 | 不允许做什么 |
|---|---|---|
| `providerplugin/manager.go` | 生命周期编排、切换锁、对账、对外端口实现、关闭顺序 | 不直接写 HTTP、不 import dashboard |
| `providerplugin/package_manifest.go` | manifest 解析与全量校验；capability 白名单与 SDK 校验同源 | 不执行包内任何文件 |
| `providerplugin/package_archive.go` | 归档解压与安全约束 | 不调用插件、不做业务错误映射之外的网络 |
| `providerplugin/store.go` | 版本目录/暂存/私有 runtime 目录的文件布局与原子替换 | 不持有台账状态（台账归 repository） |
| `providerplugin/install_job.go` | 短时作业状态与轮询视图 | 不作为持久真源、不跨重启恢复 |
| `providerplugin/supervisor_policy.go` | 崩溃检测、退避计时、重启预算 | 不修改共享 `pluginruntime` |
| `providerplugin/activation.go` | 复用 `service` 层激活原语完成探测/注册/换版/回滚 | 不绕过 adapter/catalog 注册表 |
| `persistence/provider_plugin_installation.go` | 台账 CRUD、唯一 active 索引、CAS 状态转换 | 不启动进程、不解析包内容 |
| `dashboard/handler_ai.go` | 管理员鉴权、端点绑定、上传边界、错误映射 | 不包含包校验/生命周期规则 |
| `model/domain/agent/provider.proto` | 管理面契约唯一真源 | 不手写生成代码 |

## 3. 依赖关系与方向

```text
dashboard handler ──► ProviderPluginManagementPort ──► providerplugin.Manager
                                                          │
              ┌───────────────────────────────────────────┼──────────────────────┐
              ▼                        ▼                    ▼                      ▼
     package(manifest/archive/     persistence          pluginruntime         service 激活原语
       store)                      (RDS migrations)         (共享进程监督)        ├─ providerAdapters
                                                                              ├─ runtimeAdapters
                                                                              └─ catalog.Register
                                                                                     │
                                                                                     ▼
                                                              ProviderService 数据面（既有，不变）
                                                                                     │
                                                                                     ▼
                                                              plugin:<id> 子进程 ──► 外部网关
```

依赖规则：

- `providerplugin` 可以依赖 `service` 的激活原语与注册表、`persistence`、`pluginruntime`、SDK 生成包；`service` 不反向依赖 `providerplugin`（`agent.go` 作为组合根负责装配）。若实现中出现循环，把激活原语下沉到 `providerplugin/activation.go` 或 `infrastructure`，而不是让 `service` 导入新包。
- Dashboard 只依赖 `model` 与管理端口接口；不直接依赖 `providerplugin` 具体类型（沿用 `ProviderManagementPort` 模式）。
- SDK 与 `model/domain` 不 import 任何 Station 包（既有铁律，由 `GOWORK=off` 独立构建与测试守护）。
- 前端依赖生成的 API 类型与 `packages/locales` key；不内置任何插件执行路径。

## 4. 与架构治理的对应

- 本模块是 registry 中既有 `agent` 模块（`docs/architecture/domains/agent`、`apps/station/app/subserver/agent`、`model/domain/agent` 均在其 `governedPaths` 内）的子文档集，不新增 registry 模块 ID；设计接受并实现后，在 `architecture-modules.json` 的 `agent.capabilities` 增加正向能力投影（如 `agent.provider-plugin.lifecycle`，owner `agent.station`，contractRoots 指向 `model/domain/agent/provider.proto` 与本目录），并把 PPL-D 决策 ID 纳入 `decisionIds`。
- 文档集特征：`protocol=true`、`stateMachine=true`、`persistence=true`、`ownership=true`、`moduleLayout=true`、`crossRuntime=true`、`integration=true`，故必选六件齐全（README/design/decisions/data-model/module-layout/integration）加 canonical 图。
- 按 `diagram-render.mjs` 的治理规则，spec 所在目录必须等于 registry 模块根；本设计不新增 registry 模块（归既有 `agent` 模块），故 canonical 图 spec 与 SVG 位于 Agent 模块根：`docs/architecture/domains/agent/provider-plugin-lifecycle.diagram.json` 与 `provider-plugin-lifecycle.svg`，由本目录 `design.md` 以 `../provider-plugin-lifecycle.svg` 嵌入。
