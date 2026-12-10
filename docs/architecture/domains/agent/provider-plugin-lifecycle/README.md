# Provider 插件受管生命周期

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-12-08 | **Updated**: 2026-12-08
> **Owner**: Peers-Touch Agent Team（Agent domain 与 Station infrastructure 共同所有）
> **Module**: `apps/station/app/subserver/agent/service/providerplugin/`（目标）、`apps/station/app/subserver/dashboard/`、`model/domain/agent/provider.proto`

---

## 1. Document Scope

本文档集定义 Peers-Touch **外部 Provider 插件（HTTP Model 插件与 Runtime 插件）的受管安装、持久化台账、运行时热注册、版本切换、崩溃监督、停用与卸载** 的目标架构。

本文档定义：

- 插件包格式（`provider-plugin.json` manifest）、不可变包存储与安装校验合同；
- Dashboard 管理员控制面的插件管理 API 与授权边界；
- 插件安装台账（持久化）与启动对账（reconcile）语义；
- 热激活/原子版本切换、进程监督与有限重启、单插件故障隔离；
- 插件生命周期状态机、失败分类与可观测性要求；
- 旧 `PT_PROVIDER_PLUGINS` 环境变量注册路径及其文档的**删除/改写清单**。

本文档不定义：

- Provider 一次模型调用的 wire 合同与 Backend 最小接口，归 [../provider-station-ownership/design.md](../provider-station-ownership/design.md) 与 `model/domain/provider_plugin/provider_plugin.proto`；
- Provider 连接、凭据加密、Grant 与模型目录的资源所有权，归 [../provider-control-plane.md](../provider-control-plane.md)；
- 完整 CLI Agent 的 Runtime Executor 合同，归 [../provider-station-ownership/integration.md](../provider-station-ownership/integration.md) 与 `model/domain/runtime_plugin/runtime_plugin.proto`；
- Channel 插件包体系（`subserver/channel/pluginpkg`），它是本设计的参考先例但不被本模块接管；
- 分阶段任务拆分与实施顺序——架构接受后由 `pt-architecture-execution-methodology` 产出冻结执行计划。

## 2. 背景与问题

当前外部 Provider 插件只有一条注册路径：Station Agent 子系统启动时读取 `PT_PROVIDER_PLUGINS` 环境变量中的 JSON 数组，逐个 `exec` 绝对路径并完成 stdio 握手（[provider_plugin.go](../../../../../apps/station/app/subserver/agent/service/provider_plugin.go) 的 `LoadConfiguredProviderPlugins`，唯一生产调用点在 [agent.go](../../../../../apps/station/app/subserver/agent/agent.go) 的 `Start`）。

2026-12-08 以 LLMBox Provider（`peers-provider-llmbox`）为首个接入对象核实，该机制存在已验证的结构性缺陷：

1. **安装即部署变更**：新增/更换插件必须修改部署环境（compose env 文件）并重建/重启 Station 进程；没有管理 API、目录投放或安装入口。
2. **契约漂移直接导致 Agent 子系统启动失败**：12-02 的 LLMBox 二进制按已被收敛的旧 SDK 契约构建（自报 `prepare_backend` capability、携带已 `reserved` 的 `backend_protocols` 字段）；用当前分支（`94ebcde17`，与运行镜像同提交）的 SDK Client 实测，Describe 先后被 protojson 未知字段拒绝与 `ValidateDescriptor` capability 白名单拒绝。
3. **故障不隔离**：配置数组中任一插件加载失败，会关闭已加载的全部插件并使整个 Agent 子系统 `Start` 失败。
4. **进程无监督**：共享 supervisor 不重启子进程；插件退出后 Exit 监听直接注销适配器与目录，只能等下次 Station 启动。
5. **注册信息与连接资源混在部署配置里**：`exec_path` 是操作员部署事实，却没有持久台账、版本状态或管理投影。

项目内已有可复用的成熟先例：Channel 插件的 `plugin.json` manifest + `pluginpkg.Installer`（zip/目录安装、路径逃逸校验）+ catalog 运行时导入；Dashboard AI 控制面的管理员会话鉴权与 Managed CLI 的异步安装作业/原子激活/失败保留旧版本合同。本模块把这些既有模式统一到 Provider 插件域。

## 3. 设计目标

1. **单一注册真源**：已安装插件以持久化台账 + 不可变包存储为准；Station 启动对账自动加载，删除 `PT_PROVIDER_PLUGINS` 运行时路径，不保留双轨。
2. **不重启即可安装与切换**：管理员经 Dashboard 控制面上传/安装包，探测通过后在稳定协议标识 `plugin:<plugin_id>` 下热注册或原子换版。
3. **故障域收敛到单个插件**：一个插件 manifest 非法、握手失败、崩溃或版本不匹配，不影响其它插件、内置 Provider 与 Agent 子系统启动。
4. **安全边界不降级**：安装/激活/卸载仅限 Dashboard 管理员会话；Actor JWT 与普通 Desktop 无安装权；包身份必须与 Describe 强一致；插件进程沿用清洗环境与共享 supervisor。
5. **资源所有权不变**：插件安装台账独立于 Provider 连接；连接、凭据、Grant、会话绑定仍归既有 Provider 控制面；卸载插件不删除用户配置与历史。
6. **合同正向收敛**：插件只允许当前 SDK 声明的 capability 与协议；未知字段/未知能力在安装探测阶段 fail-closed，杜绝"二进制能跑但加载即拖垮启动"。
7. **拓扑显式准入**：v1 只支持单副本 Station（当前全部评审 Profile 与运行栈均为 single）；多副本包分发与 fencing 另案（PPL-D10）。
8. **可验证交付**：每个核心不变量都有源码级测试与一个真实 LLMBox 安装→发现→对话的 exact-source Journey 作为证据门。

## 4. 文档导航

| 文档 | 说明 |
|------|------|
| [design.md](./design.md) | 核心原则、目标控制面架构、信任边界、组件与 API、失败语义、质量门 |
| [data-model.md](./data-model.md) | 管理面 proto、包 manifest、安装台账表、生命周期状态机、存储布局 |
| [decisions.md](./decisions.md) | PPL-D01～PPL-D11 关键决策、备选方案与后果（D01–D10 accepted；D11 proposed 待评审） |
| [enrollment-token.md](./enrollment-token.md) | **PPL-D11** 插件 enrollment token、启动认证引导契约、token 数据模型与 stdio/HTTPS 绑定、兼容迁移与安全分析（proposed） |
| [integration.md](./integration.md) | 与现有代码/SDK/Dashboard/compose/LLMBox 仓库的映射、影响面与旧实现/旧文档删除清单 |
| [module-layout.md](./module-layout.md) | 目标模块目录树、文件职责与依赖规则 |
| [prototype/README.md](./prototype/README.md) | 同源 Dashboard 管理区、原型入口及真实运行时证据边界 |
| [provider-plugin-lifecycle.svg](../provider-plugin-lifecycle.svg) | canonical 控制面视图（spec 为 Agent 根模块的 [provider-plugin-lifecycle.diagram.json](../provider-plugin-lifecycle.diagram.json)，经统一 renderer 生成；按治理规则图归 `agent` 模块根） |

## 5. 与既有架构的关系

本模块是 [Provider 与 CLI Agent 所有权设计](../provider-station-ownership/README.md) 的**生命周期与安装控制面**补层，不改变其执行边界：HTTP 插件仍只做一次模型调用，完整 CLI Agent 仍走 Runtime SDK；[Provider 控制面合同](../provider-control-plane.md) 的管理员鉴权、资源所有权、凭据加密与 Grant 再校验全部继续有效（计划绑定继承决策 UT-D04、MCA-D22）。本设计已经两轮独立 findings-first 评审通过（首轮阻断项全部修复，复审 DESIGN_READY_FOR_REVIEW）；`provider-control-plane.md` 中"The startup loader is the only external registration path"等表述按 [integration.md](./integration.md) 的清单在 PPL-T7 硬切变更中改写或删除。实施模型冻结于 [execution-plans/20261208-provider-plugin-lifecycle/plan.md](../execution-plans/20261208-provider-plugin-lifecycle/plan.md)（PPL-20261208）。

## 6. 实施状态（2026-12-09）

PPL-20261208 的代码纵向闭包已在 `feat/provider-plugin-sdk-lark` 工作树完成并通过当前源码验证：

- **T1 合同/内核**：`model/domain/agent/provider.proto` 管理面消息与 Go/TS 绑定；`service/providerplugin` 的 manifest v1 校验与安全 zip 内核（12 个 race 测试，含旧 LLMBox 漂移 fixture 与 SDK 白名单一致性）。
- **T2 台账**：`infrastructure/persistence/provider_plugin_installation*.go`、`018_*.sql`、两个部分唯一索引与 CAS/切换仓储（8 个 race 测试证明蓝绿共存与唯一活代际）。
- **T3 Manager**：安装作业、包存储、per-id 锁、热切换/回滚、崩溃退避监督、重启对账、单副本准入、卸载（Manager 编排测试含崩溃重启、交换回滚、对账隔离、拓扑 fail-closed，全部 race 通过）；`LoadProviderPlugin` 重构为不含 env 读取、不再自带退出自注销的激活原语，既有 Provider/Runtime 插件测试 `-race` 全绿。
- **T4 控制面**：`dashboard/handler_ai_plugin.go` 7 个端点（6 typed + multipart 上传，super/admin 门）与 subserver 兄弟接口注入；端点测试通过；`agent.go` 启动改为 `Manager.Reconcile`、关闭走 Manager，并调用 018 索引迁移。
- **T5 UI**：Dashboard AI 页新增 `ProviderPluginManager` 面板（上传/作业进度/列表/激活/停用/重启/卸载），`api/providerPlugins.ts`，中英 `dashboard.json` 键齐备且 locale parity 通过；`tsc --noEmit` 与 dashboard vitest（18 测试）通过。
- **T6 参考包**：`peers-provider-llmbox` 已 rebase 到当前 SDK（移除 PrepareBackend/BackendProtocols/Cli），`make package` 产出 `peers-provider-llmbox-0.1.0.zip`；新二进制通过当前 SDK `ValidateDescriptor`，Station 内核接受真实 zip，`LLMBOX_LIVE=1` 真实网关套件通过（10 模型；Responses gpt-5.5 / Anthropic glm-5.3-flash 的一次性/流式/工具续跑/取消，17.8s）。
- **T7 硬切**：删除 `LoadConfiguredProviderPlugins` 与 `PT_PROVIDER_PLUGINS` 读取、compose 透传；更新 SDK README、provider-control-plane、provider-station-ownership/integration；新增知识不变量 `provider-plugin-managed-lifecycle.md` 并登记索引。`go build ./...`、`go test ./subserver/agent/... ./subserver/dashboard/...` 全绿；diagram/document-index/module-governance/planctl 四门通过。

**Profile two 真机验收（2026-12-09，FUNCTIONAL_PASS）**：checkpoint `851c58cb8` 经 rsync `--delete` 对齐到 `shuxian@10.37.118.48:~/peers-touch/repo` 并重建 `pt-station-two`（首次构建因旧基线孤儿 `channel/pluginrpc/wire.go` 重复声明失败，对齐后第二次 `DEPLOY_EXIT=0`）。随后经 Dashboard API 完成：上传真实 `peers-provider-llmbox-0.1.0.zip`（作业 3s done）→ `llmbox 0.1.0 ACTIVE` 热注册 → 创建 `plugin:llmbox` Station 连接并写入 bytecloud_jwt → 部署态发现 10 个真实模型 → 全 actor 授权后 `/ai/model/verify` 对 glm-5.3-flash 返回 `response_received:true` → `docker restart` 后 Manager 从台账 Reconcile 恢复 active 且再次发现 10 模型。完整证据见 `deliverables/provider-plugin-lifecycle-20261209/profile-two-journey.md` 与同目录 `evidence/`。临时验收管理员已清理；llmbox 插件/连接/授权保留在 Profile two。

**真实浏览器面板 Journey 与收尾硬化（2026-12-09）**：在同一 Profile two 上用真实 Chromium 驱动部署态 Dashboard 面板，17/17 步通过（登录、中文枚举标签、刷新、重启、停用→`已停用`、激活→`运行中`、Popconfirm 卸载确认、空态、真实 19MB zip 上传重装作业 `819eccc5` done、绿色“插件安装完成”），UI 周期后发现 10 模型与 glm-5.3-flash 真实生成再次 PASS（证据 `evidence/ppl-ui-journey-evidence.json`、`ppl-ui-postcycle-verify.json`、`ui-00..ui-06*.png`）。浏览器验收额外暴露并修复了 4 个静态检查/API Journey 未覆盖的缺陷，均带回归测试并重新部署复验：

- `3ceb89e94`：Dashboard SPA 由 `//go:embed web/dist` 嵌入且 Dockerfile 不构建前端，T5 漏重建提交 dist → 重建并提交嵌入产物（**约定：改 `dashboard/web/src` 必须重建提交 `web/dist`**）。
- `732322c4b`：插件 API 客户端 BASE 含 `/dashboard/api` 与 axios baseURL 双前缀导致 404 → 改相对路径 + 7 端点 URL 回归测试。
- `a923c9607`：前端数字枚举/数字 i18n 键与服务端 protojson `UseProtoNames` 名字符串契约不匹配 → 枚举改为 proto 名映射、locale 键改名、新增 jsdom 组件契约测试（Web 22/22）。
- `0e394569e`：`handleExited` 未与 per-id 生命周期锁串行，计划内 Restart/Deactivate 的句柄关闭被误判崩溃（DEGRADED 回写 + 竞争重启，覆盖 DISABLED）→ 退出监督在同一 per-id 锁内做身份判定与状态转移；新增确定性竞态回归测试（旧码必失败、修复 + `-race` 通过）。

以上提交（含 `abf1e4dd1` 图站集成、`1c0416735` 文档、`796f1e313` gofmt）均在本机 `feat/provider-plugin-sdk-lark`，**尚未 push/开 PR**；独立仓库 `peers-provider-llmbox` 的包适配提交为 `233e682`（同样未 push）。

## 7. PPL-D11 进展（2026-12-09，proposed）

在 PPL-20261208 已合并（peers-touch master PR #9 `126f68b9`）、跨仓 Journey 注入/发现入口合并（PR #10 `8f7cb3ff`、PR #11 `ddf9477`）并在分配的 Profile two 经正式 Gate 双 scenario 验收 FUNCTIONAL_PASS 后，Owner 确认 Journey 方案，启动 **PPL-D11 插件 enrollment token**：用 Dashboard 签发、插件启动持有的世代 token，把“本地拉起即信任”升级为可吊销、跨 stdio/HTTPS 的显式准入；受管 stdio 下 token 由 Manager 自动注入，**插件运行时加入不再依赖密码/隐式信任**。注意边界：安装/建连接/写上游密钥/授权四步仍是 Dashboard 管理员权力，植入控制面去密码归后续 D12「部署自动化凭据」，不在 D11 内。

设计见 [enrollment-token.md](./enrollment-token.md)，当前为 `proposed` **v3.2**，已经 4 轮独立架构评审（r1/r2/r3/r4），最终 `DESIGN_READY_FOR_PLAN`（0 BLOCKING）：manifest `enrollment.mode=off|required` 二态、hash+KEK 密文双列、per-generation EnrollmentGate、四个管理 RPC 与字段 13–16、KEK/AAD 硬门、类型化错误链、legacy 收敛判据。

执行模型已由架构执行方法论派生并经独立 plan-model 评审（`PLAN_READY`），冻结为 Plan Version `plugin-enrollment-token-20261209-v2`（plan digest `aad3ce52…346`，outcome digest `b85e46a9…daad`）：[execution-plans/20261209-plugin-enrollment-token/plan.md](../execution-plans/20261209-plugin-enrollment-token/plan.md)（含 outcome-comparison 与 T1–T8 纵向切片）。待 Owner 批准 Plan North Star 后进入 EXECUTE（SDK enroll、token 表/019 迁移、管理 API/UI、Manager 准入闸门、LLMBox required 新版重打包、KEK 重启与 Profile two 正式 Gate）。

## 8. PR7 集成修复的证据边界

合入上述生命周期后，Dashboard 管理区按设计 §6 移入共享复合层，
原型与产品共用完整呈现和协议类型，旧宿主 DOM/CSS 已删除。生产适配器
串行轮询并核对作业、代次、账号和挂载身份；终态停止进度，列表保留最新请求。
原有枚举、相对 URL 和管理员客户端合同继续有效，嵌入 SPA 已按当前源码重建。

当前源码的 Dashboard 套件 28 项通过，其中 6 项覆盖真实呈现和 axios 的
不利响应顺序；类型检查和带共享界面守卫的构建通过。原型已实测三种宽度、
深浅主题、长身份、失败恢复与卸载确认，记录在工程原型总账。
这些是源码与原型证据；本轮 Station 安装、完整原生 Journey 与正式
Acceptance 仍须对最终来源独立执行。上节的 Profile two 证据属于其原提交。
