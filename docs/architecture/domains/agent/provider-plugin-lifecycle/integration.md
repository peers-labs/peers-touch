# Provider 插件受管生命周期 — 集成与迁移

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-12-08 | **Updated**: 2026-12-08
> **Owner**: Peers-Touch Agent Team

---

## 1. 与现有模块的映射

| 现有组件（verified） | 现状职责 | 目标关系 |
|---|---|---|
| `apps/station/app/subserver/agent/service/provider_plugin.go` | `ProviderPluginConfig`（env JSON 结构）、`LoadProviderPlugin`（启动+initialize+Describe+注册）、`LoadConfiguredProviderPlugins`（读 env 聚合）、`ProviderPlugin` 句柄、`providerPluginModels` 校验、`providerPluginCallError` | **拆分**：单插件激活主体迁入新 `providerplugin.Manager` 激活器（保留握手/身份比对/模型校验/错误分类逻辑）；删除 `LoadConfiguredProviderPlugins` 与 `ProviderPluginConfig` 的 env 解析；`ProviderPlugin` 句柄改由 Manager 持有 |
| `apps/station/app/subserver/agent/agent.go`（`agentSubServer.providerPlugins`、`Start` L207-213、`closeProviderPlugins` L296-300） | Start 时 env 加载；关闭时逐个 Close | 改为构造并启动 `ProviderPluginManager`；`Start` 调用 `Reconcile`（逐行隔离，不因插件失败返回错误）；shutdown 调 `Manager.Close` |
| `app/infrastructure/pluginruntime/supervisor.go` | 通用 stdio 进程启动、initialize 握手、Stop、Exited | **原样复用**；重启策略在 Manager 层实现（监听 `State.Exited()` 后按预算重新走激活器），不修改共享监督语义 |
| `service/provider_adapter_registry.go` | `providerAdapters.register/remove/resolve`（`plugin:<id>` → adapter） | 不变；热切换由 Manager 在切换锁内先 remove 再 register；注册冲突保护保留 |
| `service/runtime_plugin.go` | `runtimeAdapters` 与 `ProviderPlugin.activateRuntime`（kind=runtime 握手/注册） | 激活逻辑迁入 Manager 的 kind 分流；注册表不变；继续保证 runtime 不注册 Provider Generate 回调 |
| `catalog/catalog.go` + `CatalogProvider` | `catalog.Register/Unregister` 提供目录投影（ID=plugin_id，Protocol=`plugin:<id>`，Discovery=plugin/static） | Manager 在激活/换版/停用/卸载时调用；换版先 Unregister 再 Register 新描述符 |
| `service/provider_management_service.go` + `ProviderManagementPort` | Dashboard AI 控制面端口（Provider/模型/凭据/策略/Access/CLI Install/Discover/Verify） | 新增 `ProviderPluginManagementPort`（或在该端口追加 7 个方法），由同一 `ProviderManagementService` 或新 `PluginManagementService` 实现并注入 dashboard `sub.aiSvc` 同级字段 |
| `subserver/dashboard/handler_ai.go` | `aiEndpoint` 管理员鉴权 + `aiHandlers()` 中现有 20 个 `/dashboard/api/ai/*` 类型化端点 | 6 个 JSON 插件端点以 `aiEndpoint` 模式加入；multipart 上传端点按 `dashboard-oss-bucket-upload` 先例在 `dashboard/handler.go` 路由装配处用 `server.NewHTTPHandler` + 同一 `auth` 链注册，并在 raw handler 内显式做 super/admin 角色校验；统一 BizError 映射 |
| `subserver/dashboard/handler.go` L292-297、L1430-1463 | OSS multipart 上传 raw handler（`NewHTTPHandler` + auth + `MaxBytesReader` + `ParseMultipartForm`） | 插件包上传直接复用该模式与 body 上限/解析写法 |
| `subserver/dashboard/web/src/api/client.ts`、AI 设置复合层 `packages/ui/composite/src/ai-provider-settings`（包名 `@peers-touch/ui-composite`） | Dashboard Provider 管理 UI 与 API client | 新增插件管理区与 client 方法；文案入 `packages/locales`；不新增 Desktop 入口 |
| `model/domain/agent/provider.proto` | Provider 管理消息（CreateProvider 等） | 追加 data-model §3 的插件生命周期消息；经既有 proto 生成流程重新生成，禁止手改 `.pb.go` |
| `model/domain/provider_plugin/provider_plugin.proto`、`packages/sdk/go/provider/v1` | 插件 stdio 合同与 Client/Server/校验 | **不变**；LLMBox 等适配器必须收敛到该合同（capability 白名单） |
| `subserver/channel/pluginpkg/`（manifest/install） | Channel 包 manifest、zip/目录安装与 zip-slip containment（保留包内权限位，无配额/链接拒绝） | 作为路径规则参考；新 `providerplugin/package` 实现 Provider manifest 与更严归档校验（配额、符号链接/设备拒绝）；可抽取共享 containment helper，但不改变 Channel 行为、不接管 Channel 插件 |
| `tooling/docker/compose.yml` L104 | `PT_PROVIDER_PLUGINS: ${PT_PROVIDER_PLUGINS:-}` 透传 | **删除该行**；插件存储走既有 `PEERS_DATA_DIR` 卷，无需新挂载；同步检查 `.env.example` 与 env 仓库模板（当前无引用） |
| `agent/infrastructure/persistence/models.go` `AllModels()`、`migrations.go`（GORM AutoMigrate + Go 数据迁移）、`provider_owner_migration.go`（AutoMigrate 后幂等索引迁移）、`migrations/017_*.sql`（编号 SQL 快照，无 Go embed/runner） | 运行时建表走 GORM；部分索引走幂等 Go 后迁移；编号 SQL 为规范 DDL 快照 | 新增 `ProviderPluginInstallation` GORM 模型并登记 `AllModels()`；新增幂等 Go 迁移创建两个部分唯一索引；补 `migrations/018_provider_plugin_installations.sql`（带 Up/Down 标记）作为快照；**不**在 `migrations.go` 注册 SQL |

## 2. 影响面分析

- **Station Go**：Agent service 新增一个包与若干测试；`agent.go` 启动/关闭接线改变；dashboard handler/proto 生成；compose 一行删除。分派主链（ProviderService、turn、grant、credential）无合同变化，风险集中在生命周期接线与并发切换。
- **Model/SDK**：管理面 proto 新增消息（向后兼容追加）；stdio SDK 零改动。
- **Dashboard Web**：新增一个管理分区与上传/轮询交互；需要 i18n key 与组件测试；不影响既有 Provider 编辑器。
- **部署/运维**：不再通过 env 配置插件；升级后首次需经 Dashboard 安装插件包。现有 `pt-station-c` 栈的 `PT_PROVIDER_PLUGINS` 本就为空、无 `plugin:` Provider 记录（加载器从未成功配置），无数据迁移。
- **跨仓库 `peers-provider-llmbox`**：源码当前与当前 SDK 不兼容（`PrepareBackend*`、`BackendProtocols`、`request.Cli`），必须 rebase：
  1. `Describe` capabilities 去掉 `prepare_backend`、删除 `BackendProtocols` 字段；
  2. 删除 `PrepareBackend` 方法及 `request.Cli` 条件；
  3. 调整 `backend_test.go`/`live_test.go` 中 PrepareBackend 用例（CLI controlled backend 已属 Runtime 轨道，不在 model 插件范围）；
  4. 新增 `provider-plugin.json` 与 `Makefile` `package` target（`make build` 后打 zip 到 `dist/peers-provider-llmbox-0.1.0.zip`，含 manifest 与 `bin/` 入口）；
  5. `GOWORK=off go test -race ./...` 恢复通过；`LLMBOX_LIVE=1` 真实网关用例（发现/responses/anthropic/流式/工具/取消）作为包验收证据；
  6. README 安装章节改写为 Dashboard 上传安装 + 连接配置（`plugin:llmbox`、`https://llmbox.bytedance.net`、`bytecloud_jwt`），删除 `/opt/peers/plugins` + `PT_PROVIDER_PLUGINS` JSON 配方。
- **其它插件/测试**：`provider_plugin_test.go`、`runtime_plugin_test.go`、`provider_http_live_test.go` 等直接调用 `LoadProviderPlugin` 的测试保留该原语（签名可调整为接收 Manager 式依赖）；env 聚合相关测试删除或改为 Manager Reconcile 测试；acceptance 中若有设置 `PT_PROVIDER_PLUGINS` 的夹具需改为经管理 API 安装（实现期全仓 grep 确认）。

## 3. 切换与交付策略（架构约束，非排期）

目标态是**一次性干净切换**，不设 env 兼容期：

1. 先落地 Manager + 台账 + API + Dashboard 区（新能力），此时旧 env 路径可作为过渡仍在代码中，但新机制已可安装 LLMBox；
2. LLMBox rebase 打包并在评审 Profile 上完成 exact-source Journey；
3. 同一分支连续变更中删除 env 聚合与 compose 透传、把 runtime kind 接入 Manager、迁移全部夹具与文档；
4. 删除后跑全量受影响检查与架构治理校验；旧文档表述按 §4 清单同变更改写。

不做"双读"：若 env 与台账同时存在会产生同一 `plugin:<id>` 的双重注册冲突，且违背单一真源。开发期如需并行验证，使用独立 Profile/栈，而不是在同一 Station 内保留两条注册链。

## 4. 旧实现与旧文档删除/改写清单（用户明确要求不留历史包袱）

| 位置 | 当前内容 | 目标处理 |
|---|---|---|
| `apps/station/app/subserver/agent/service/provider_plugin.go` | `LoadConfiguredProviderPlugins` + `os.Getenv("PT_PROVIDER_PLUGINS")` + `ProviderPluginConfig` | 删除 env 聚合与配置结构；激活原语迁入 `providerplugin` 包 |
| `tooling/docker/compose.yml:103-104` | "Independently built adapters …" 注释与 `PT_PROVIDER_PLUGINS` 透传 | 删除 |
| `tooling/docker/.env.example`、`tooling/docker/.env.orangepi-station.template`、`/home/shuxian/peers-touch/station.env`（运行时本地文件，非仓库） | 无该变量（已核实） | 无需改仓库模板；本地 station.env 若曾追加则在切换时移除 |
| `packages/sdk/go/README.md` L16-17、L119-124 | "Configure the existing `PT_PROVIDER_PLUGINS` entry … JSON array …" | 改写为"插件包经 Station Dashboard 受管安装；stdio 合同不变"，指向本模块文档 |
| `docs/architecture/domains/agent/provider-control-plane.md` L13-14 | "The startup loader is the only external registration path; installing a vendor adapter does not add a second Provider service…" | 改写为受管生命周期控制面表述并链接 `../provider-plugin-lifecycle/`；保留"安装不自动授权模型"的语义 |
| `docs/architecture/domains/agent/provider-station-ownership/README.md` | 文档导航（未直接描述 env，但作为模块入口） | 增加新模块链接与一句生命周期归属 |
| `docs/architecture/domains/agent/provider-station-ownership/integration.md` | 该文件不含 `PT_PROVIDER_PLUGINS` 字样；真实锚点是 L251-253 插件合同小节" `LoadProviderPlugin` 继续负责独立模型插件加载"与 L177 已退出的 PrepareBackend 表述 | 把"启动加载器"接入描述改写为 Manager/台账/API 生命周期；L177 的旧契约退出结论保持有效 |
| `docs/knowledge/invariants/provider-plugin-contract-and-process-owner.md` | "Plugin registration MUST preserve the existing Provider authority boundary" 等 | 规则继续有效；实现落地后增补受管生命周期/隔离/热切换不变量（新条目或修订本条目，append-only 治理），并登记 README 索引 |
| `peers-provider-llmbox/README.md`（独立仓库） | `make build` + `/opt/peers/plugins` + `PT_PROVIDER_PLUGINS` JSON 安装法 | 按 PPL-D08 改写为包构建 + Dashboard 安装 |
| `docs/architecture/domains/agent/README.md`、`docs/README.md` | Agent 文档索引 | 登记新模块（draft→active 后更新状态） |

历史设计（为何最初选择 env 加载、旧 PrepareBackend 合同）由 Git 历史与 `docs/context/` 承载，不在 active 文档保留迁移说明或兼容章节。

## 5. 验证与证据映射

- 源码检查：Station agent/dashboard/pluginruntime 受影响包 `go test -race`；SDK `GOWORK=off go test -race ./...`；`gofmt -l`；proto 生成 diff 检查；Dashboard `pnpm run check` 与相关 vitest；架构治理三门：`node tooling/scripts/architecture/diagram-render.mjs --check`、先运行 `document-index.mjs` 再 `document-index.mjs --check`（references.md/架构 README 索引由生成器维护）、`node tooling/scripts/architecture/module-governance.mjs`（按其 CLI 参数）。
- 新增契约测试（要点见 design §8）：包校验/安全、安装作业、身份与能力拒绝回归（含 2026-12-08 旧二进制描述符 fixture）、热切换与回滚、崩溃预算、对账隔离、卸载悬空引用、管理员鉴权矩阵。
- 功能 Journey（CLOSURE）：在评审 Profile（优先专用非 stable Profile，避免与在跑 acceptance 争用）用 rebase 后的 LLMBox 包完成 安装→list→建连接（`gdpa-cli login -p cn` JWT 作为 `bytecloud_jwt`）→发现→真实对话/流式/工具→重启对账；证据按 Acceptance 流程归档，未跑前声明 UNPROVEN。
- 本设计文档自身的评审：按架构方法论执行独立 findings-first 评审并修复后，状态才可从 draft 进入 accepted，随后交接 `pt-architecture-execution-methodology` 产出冻结执行计划。

---

## 附：PPL-D11 enrollment token 集成点（proposed，2026-12-09）

详见 [enrollment-token.md](./enrollment-token.md)。

- **proto 归属（M2/R3-M1/R4-M2）**：enroll **线消息** `PluginEnrollRequest/Response` 放入 `model/domain/provider_plugin/provider_plugin.proto`（`peers.provider_plugin.v1`，go_package 指向 `packages/sdk/go/provider/v1`），重新生成；管理面 `Issue/Rotate/List/RevokeProviderPluginEnrollmentToken` 的 request/response、`ProviderPluginEnrollmentTokenInfo`、`ProviderPluginEnrollmentState` 与 `ProviderPluginVersionInfo` 字段 13–16（13 required / 14 enrolled_at / 15 state / 16 `last_error_reason`）放入 `model/domain/agent/provider.proto`（字段号见 enrollment-token.md §5.4）；新增错误码 `PROVIDER_PLUGIN_ERROR_ENROLLMENT = 12`。
- **manifest 契约（R3-B1/R4-M1）**：`package_manifest.go` 的 `Manifest` 增可选 `Enrollment *EnrollmentManifest{Mode string}`，v3.2 取值仅 `off|required`（缺省 off），lint 校验枚举；**不**改封闭 `capabilities` 白名单与漂移测试。安装时唯一裁决 `enrollment_required = mode=="required"` 落台账 bool；探测期校验运行时确有 `plugin.enroll`，否则 `ENROLLMENT_UNSUPPORTED`。**不引入 EnrollmentPolicy/TCC**（Station 无 TCC 落点），灰度靠 required 包新版本发布。
- **SDK（`packages/sdk/go/pluginrpc`、`provider/v1`）**：新增 `plugin.enroll` host 反向调用与 `PEERS_PLUGIN_ENROLLMENT_TOKEN` 读取；`Serve` 在业务方法前完成 enroll；对 `-32601` 有限重试；旧插件（mode off）不发送时进入 `legacy_local` 兼容且不等待。
- **pluginruntime 时序（B2/R3-m2）**：`ProcessConfig` 增初始 `HostHandlers`（首选，`NewPeer` 时注入）或 `BeforeInitialize`，在 `go peer.Serve()` **之前**注册 `plugin.enroll`，从结构上消除竞态；补注册竞态测试。
- **Enrollment 服务与 DI（N1/N3/R3-m8）**：端口 `EnrollmentVerifier/EnrollmentGateFactory` 定义在 `service/providerplugin` 包，实现在 service/persistence；在装配根 `agent.go:167-173` 注入 `NewPluginActivator(verifier, …)`，避免 `providerplugin→service` 循环（v3.2 无 EnrollmentPolicy）。token 行存 `token_hash` + `token_ciphertext`（`secret.Envelope` JSON，新增 `secret.PurposePluginEnrollment`，AAD 三元组见 §4.5）；spawn/Reconcile 用相同五元组 Open 还原。
- **Station Manager（`service/providerplugin`、`service/provider_plugin.go`、`providerplugin_activator.go`）**：安装扩为事务，创建世代行 + token 行；**明文不随异步作业返回**（R3-M2），经 `ActivationSpec.Token→ProviderPluginConfig.EnrollmentToken→ProcessConfig.Env` 贯穿。每世代一次性 `EnrollmentGate`；gate 等待位于 `LoadProviderPlugin` 的 Start 后、Describe/注册前并覆盖 runtime 分支，预算与 initialize 对齐；身份+Describe 一致才 ACTIVE。Issue 仅无 active 可用、Rotate 单事务换发；卸载同操作终结 token 且 verifier join 台账状态；deactivate/换版保留 token。吊销联动 `stopHandleLocked`，轮换后需显式 Restart 才对运行进程生效。
- **审计与错误（R3-M4/M6）**：Issue/Rotate/Revoke 显式 `authSvc.RecordAudit`（不含秘密）；typed `EnrollmentError` 在 `categoryFromError` 最前映射 `enrollment_*` 类别，再映射 code 12 + kind；`last_used_at` 更新。
- **持久化（`.../agent/infrastructure/persistence`）**：enrollment token 模型/仓储/CAS、019 SQL Up/Down（含 `(installation_id) WHERE status='active'` 部分唯一索引，installation_id 与安装表 uuid/varchar(36) 兼容）、幂等 Go 索引迁移、`AllModels()` 三方一致。
- **Dashboard（`handler_ai_plugin.go`、`web/src/api/providerPlugins.ts`、`ProviderPluginManager.tsx`、locales）**：Rotate/Issue 同步明文一次（no-store）+复制、元数据列表、吊销、`enrollment_state`/legacy 徽标与计数、错误 kind 文案；重建提交 `web/dist` 与 locale parity。
- **LLMBox（`peers-plugins/llmbox`）**：升级 SDK（经 go.mod `replace => ../peers-lark/packages/sdk/go`）、读取 env token 并 enroll、manifest 加 `enrollment.mode`、以**新版本号**重打包（不复用 0.1.0 哈希）。Provision 脚本的安装/凭据/授权四步仍用管理员会话；去密码控制面自动化另立 D12。
- **验收（peers-plugins acceptance）**：扩展 Journey 覆盖 Rotate 明文→ENROLLED→吊销后重启被拒→Rotate→Restart 恢复→卸载拒绝，以及 KEK 重启 unseal 硬门；主仓 Gate/registry 不变，仍由 `agent-provider-llmbox-journey` 注入。
