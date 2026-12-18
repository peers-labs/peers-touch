# D19–D22 / OPP 落地执行计划 — Slice 1：peers-plugins 源植入与生命周期接通

- 日期：2026-12-15
- 状态：`PLAN_MODEL_READY`（自审通过后进入执行）
- 基线：`central/master` `445e82684`（PR #56 squash 已合并）
- 工作分支：`feat/official-plugin-source-lifecycle`（linked worktree `peers-applet`）
- 上游契约：`docs/architecture/shared/extensibility/plugin-entry-and-host-event-bus.md`（UEA-D19~D22，owner 已批准）；PR #53 `plugin-open-protocol.md`（OPP Draft，仅文档，未合并）

## 0. PR #53（OPP）与 #56（UEA D19–D22）矛盾核对

结论：**无硬矛盾，是两层关系**；但有三处必须显式对齐，避免烟囱。

| 主题 | OPP #53 | UEA #56 / 本计划 | 对齐裁决 |
|---|---|---|---|
| 安装记录/事实源 | §6.3 提出跨 kind 的 `plugin_installations` 统一表/proto（`[提案]`） | Desktop 已落地 `PluginInstallKernel` + `records.json`（sources/installed/收据/回滚） | Desktop `records.json` 是本平面 SoT 与投影源；**本期不新建并行表**。OPP 统一表是跨 Plane 的目标契约，后续以 proto 投影收敛，不反向双写。 |
| 来源适配器 | §5.1 `git-tap`（裸缓存/archive/SHA 钉版，`[提案]`） | 现有 `install/source.rs` 系统 git clone，无缓存/钉版；D21 定默认源 `peers-labs/peers-plugins` | 本期只做“默认源常量 + 幂等植入 + 可管理”，**不**提前做裸缓存/SHA 钉版/签名（列为 Slice 后续，属 OPP git-tap P0 加固）。 |
| 事件/背压 | §10 OPP-RPC 命令通道：request_id+sequence、幂等、重试、4MiB、Busy（可靠） | D22 宿主 `eventBus → PluginEventWrapper`：`event.<name>` 资源授权、full/min/signal、有界队列丢最旧非关键帧 + `event.lag`（扇出可丢） | 两者是**不同通道**：OPP-RPC 是外部进程可靠命令面；D22 是宿主内核事件扇出。D22 wrapper 的帧元数据复用 OPP 的 `sequence/delivery_id` 词汇，**不另造第二套事件语义**；可靠/可丢通道分离在 D22 安全评审定稿。 |
| 信任/签名 | §5.2/§17-8 提议复用 skills_market ed25519 trusted key ring | D22/UEA 用 manifest+trust tier+grant+consent+audit | 方向一致；默认 Git 源本期**仍只做指纹不做验签**，与 OPP 标注的 P0 缺口一致，不宣称已验签。 |
| 身份/category | §3.1 调和 D-22：category 两值 + plane/kind | D19–D22 不涉及 category | 无冲突。 |

PR #53 为 docs-only、对最新 master `mergeable:true`；建议在本切片代码合入后，单独把“与 UEA D19–D22 的对齐裁决”补进 OPP §17 或 Related，再由 owner 决定合并 #53。本期不修改 OPP 正文、不代合并 #53。

## 1. 目标 / 非目标

**目标（本切片一个垂直闭环）**
1. 官方 `peers-plugins` Git 源成为 Desktop 的**单一常量来源**，首启/内核初始化**幂等植入**；用户删除后**不复活**，用户改动不被覆盖。
2. 真实 Desktop 设置 → 扩展（Extensions）页提供**源管理**：列出源、添加 Git/本地源、删除源；并提供“安装官方商店（storefront）”入口，复用既有 `install_from_source` 与安装-注册编排。
3. 全程复用 `PluginInstallKernel` / `PluginSourceStore` / 既有 20 个 Tauri 命令 / `extensibilityApi`，**不新增并行存储、不复活 `feat/plugin-git-tap-m1` 的旧 `plugin_sources` 栈**。

**非目标（后续切片）**
- `store.*` 特权网关与 storefront 远程安装/授权（需在 applet invoke PDP 增 capability 臂 + consent）。
- D22 事件 Wrapper/PEP 真实桥接（下一切片，先安全评审投影分级表）。
- D19/D20 真实通知页/好友角标迁移（独立切片）。
- Git 裸缓存、SHA 钉版、ed25519 验签、catalog 签名（OPP git-tap/签名 P0）。
- Mobile 侧。

## 2. 现状证据（master `445e82684`）

- 安装闭环已完整：`application/extensibility/install/mod.rs`（`register_source/list_sources/remove_source/install_from_source/install/set_state`）、`records.rs`（`SourceRecord{id,name,locator,kind,reference,enabled,added_at}`、`RecordsFile{sources,installed,schema_version}`、原子写、`upsert_source/remove_source`）。
- 进程单例 `application/extensibility/mod.rs::shared_install_kernel()` 用 `OnceLock` + `for_desktop_data()`，初始化**不 seed 任何源**。
- Tauri 命令 `extensibility_list_sources/register_source/remove_source/install_from_source` 已注册；TS `extensibility/api.ts` 已有对应 client，但**全 `.tsx` 无调用方**。
- 真实 UI：`components/settings/ExtensionsSettingsTab.tsx` + `ExtensionsInstalledPanel.tsx` + `InstallPluginForm.tsx`（手填 locator）。
- 官方仓 `peers-labs/peers-plugins`（本地参考检出由 `PEERS_PLUGINS_HOME` 指定）：`storefront/`（id `peers.storefront`）、`applets/peers.hello|dashboard|vocab`，main 已含 `frontend/dist` 产物。
- M1 `feat/plugin-git-tap-m1` 独有旧 `application/plugin_sources/*` 已被现 kernel 吸收并超越；**不合并其代码**。

## 3. 垂直闭包与依赖 DAG

- **Closure A（后端事实源）**：官方源常量 + 一次性幂等 bootstrap（含删除不复活标记）→ 单测。
  - 依赖：无（契约已存在）。产出：`list_sources` 首启含官方源；删除后重启不复活。
- **Closure B（设置 UI 投影）**：Extensions 页 SourcesSection 接既有 api；一键装 storefront 走 `installFromSource` + 现有 register 编排；i18n。
  - 依赖 A 的常量语义（前端只按已知 id 提供按钮，不重复 URL 真相；URL 以后端 list 返回为准）。
- DAG：A → B → 聚焦验证。可并行度：无（B 依赖 A 的 id 契约，但可先按约定 id 开发）。

## 4. 关键设计（优雅、单源、无烟囱）

### 4.1 单一官方源常量（Rust）
在 `install` 模块新增 `builtin.rs`（或 `mod.rs` 常量区）作为**唯一真相**：
- `OFFICIAL_SOURCE_ID = "peers-plugins"`
- `OFFICIAL_SOURCE_NAME`（英文稳定名；展示名由前端 i18n 投影）
- `OFFICIAL_SOURCE_LOCATOR = "https://github.com/peers-labs/peers-plugins.git"`
- `OFFICIAL_SOURCE_REFERENCE = None`（跟踪默认分支 main；SHA 钉版留给 git-tap 加固）
- `OFFICIAL_STOREFRONT_SUBDIR = "storefront"`

### 4.2 幂等 bootstrap 且尊重删除
`RecordsFile` 增加 `#[serde(default)] builtin_seeded: Vec<String>`（已完成一次性播种的内建源 id）。
`PluginInstallKernel::ensure_builtin_sources(&self) -> Result<Vec<SourceRecord>, InstallError>`：
1. 对每个 builtin spec：若 id 不在 `builtin_seeded`：
   - `get_source(id)` 不存在才插入（**不覆盖**用户同名源/改动）；存在则保留。
   - 无论本次是否插入，都把 id 记入 `builtin_seeded`（表示“已处理过首启植入”）。
2. 一次 `mutate` 原子落盘 marker + sources。
语义：首启植入；用户改 URL/enabled 不被覆盖；用户删除后因 id 已在 marker，**不复活**；未来新增 builtin id 自动获得播种。
在 `shared_install_kernel()` 的 `get_or_init` 中调用；失败仅 `tracing::warn!` 带上下文，不阻断内核（源是非关键路径），但错误可见。

### 4.3 前端（投影，不持有第二份 URL 真相）
- 新增 `components/settings/PluginSourcesSection.tsx`：
  - `extensibilityApi.listSources()` 渲染（id/name/locator/kind/enabled）。
  - “添加源”用现有 `registerSource`（Git URL / 本地目录，复用 InstallPluginForm 已有的输入与校验风格）。
  - 每行“删除”用 `removeSource`（官方源也允许删，删除后不复活由后端保证）。
  - 当列表含 `peers-plugins` 且未安装 storefront 时，显示“安装官方插件商店”主按钮 → `installFromSource('peers-plugins','storefront')`，成功后走既有 `syncUeaApplets`/刷新已装面板。
- 在 `ExtensionsSettingsTab` 组合该 Section（不新建页面、不新增 Tauri command）。
- 所有文案进 locale（zh-CN/en），禁止硬编码用户可见字符串。

## 5. 原子切换 / 删除 / 回滚

- 无旧路径删除（新增能力）。旧 `InstallPluginForm` 手填 locator 保留（高级/本地安装），SourcesSection 是其上的源管理投影，二者共用同一 api/kernel。
- 回滚：本切片为纯新增（常量+marker 字段+UI 区块）。`builtin_seeded` 带 `#[serde(default)]`，旧 records.json 可读；回滚 = `git revert` 本切片原子提交，旧二进制忽略未知字段、新字段缺省。
- 不做双写/兼容层。

## 6. 风险与验证（按风险，不凑用例）

- **R1 播种幂等/不复活/不覆盖**（核心语义）：Rust 单测（临时数据根）：
  1. 首次 ensure 插入官方源且字段正确；2. 再次 ensure 不重复、不覆盖用户改名；
  3. 删除后再 ensure 不复活；4. 旧 RecordsFile（无 builtin_seeded）能加载并完成播种。
- **R2 存储兼容**：serde 默认值测试（旧 JSON fixture）。
- **R3 前端契约**：`pnpm run check` + 相关 vitest；组件测试覆盖列表/添加/删除/安装按钮调用 api（若现有设置页测试基建允许）。
- **R4 真实外网/Git/产物路径（UNPROVEN）**：`install_from_source('peers-plugins','storefront')` 依赖外网 git clone 与 `frontend/dist` bundle 路径；用 `PEERS_PLUGINS_HOME=<peers-plugins-checkout>` 本地仓的 `#[ignore]` exact-source 测试或 `make desktop` Journey 验证；本机无显示/外网不确定性时如实标 UNPROVEN，不宣称商店可启动。
- 命令：`cd apps/desktop/src-tauri && cargo test --lib extensibility::install`；`cd apps/desktop && pnpm run check`。

## 7. 完成标准与非宣称

- 后端单测全绿、前端 check/test 通过、`git diff --check` 干净。
- 不宣称：storefront 已能在真实 Desktop 启动、已验签、跨 Mobile 可用、D22 事件桥已落地。
- 提交到本特性分支；**不 push**，除非 owner 确认；随后可开 PR（Gitea）。

## 8. 自审记录（findings-first）

- [x] 闭包垂直：A/B 各自可独立验证，B 依赖 A 的 id 契约但不依赖其实现细节。
- [x] 无烟囱：复用 kernel/store/commands/api；不引入 M1 旧栈、不建并行表。
- [x] 删除/回滚边界明确，serde 向后兼容（含旧 records 夹具测试）。
- [x] “删除不复活”用 `builtin_seeded` marker 而非每次 upsert，避免复活。
- [x] 独立代理评审：无 P0；P1（官方展示名走 i18n）、P2（Git 文案复用 key、官方源去重并在卡片内删除、移除未用 Rust 常量、计划去绝对路径、补旧档测试）均已修复。
- [x] 验证：`cargo test --bin peers-touch-desktop extensibility::install` 45 passed/2 ignored；`PluginSourcesSection`+Tab 前端 8 tests passed；`pnpm run check`（locales/wire/tsc）通过。
- [ ] 未做（如实标 UNPROVEN）：真实 Tauri 桌面 `make desktop` 下首启播种、一键装 storefront 与启动的 exact-source Journey（依赖外网 git 与 bundle 路径）。

## 9. D20 / D22 / D21-store 落地状态（2026-12-16）

本节是 D19–D22 后续切片的落地台账，回答“是否又做了一座孤岛”。所有切片共用同一套安装内核与网关，不新增并行存储或第二授权源。

| 切片 | 内容 | PR / 分支 | 状态 |
| --- | --- | --- | --- |
| D20 | Chat 通讯录“待处理好友”角标（纯选择器 + Contacts 分段角标 + 双语） | #82 | 已合并 `d4f285b2d` |
| D22 | Rust 授权内核 `event_policy.rs` + TS 生产 Wrapper/队列（权威裁决在 Rust） | #83 | 已合并 `a2002a23c`（含重订阅/规范名修复） |
| D21 | `store.*` 授权内核 + 网关分发接线 + tap 清单目录读模型 | #84 | 已合并 `ac8291165` |
| OPP | 插件开放协议草案 + §17 八项决策收敛为 §18 决议 | #53 | 已合并 `b51b7caf3` |
| 官方 tap 产物 | peers-plugins 根 bundle 自包含 + 统一构建编排 + 去硬编码 branch/补全 PluginType | peers-plugins `fix/self-contained-plugin-artifacts` (`d1bc653`) | 分支已推 GitHub，待开 PR/合并 |

### 9.1 D21 store.* 端到端接线（#84）

调用链（全部复用既有设施）：

1. storefront `sdk.invoke('store.*')` → Lynx host 拆出 `capability=store, action=<method>` → `applets_invoke`。
2. 网关既有两道关：活跃 session + `authorize_manifest_permission` **精确匹配** `store.<method>`（storefront 的 `applet.manifest.json` 已声明这 5 个精确权限）。
3. 新增 `dispatch_applet_capability` 的 `"store"` 臂 → `handle_store`。
4. `handle_store` 从 `shared_install_kernel()`（与设置页 Tauri 命令、TS API 同一单例）读取调用方安装记录，得到 `trust_tier` 与来源，再做变更类信任判定，最后调用内核执行。

模块划分：

- `application/extensibility/store_gateway.rs`：纯策略 + 契约映射。方法解析、精确能力串、信任矩阵、来源身份/kind 映射、官方子目录映射、SDK JSON 形状、清单 `capabilities/permissions` 提取。
- `application/extensibility/store_catalog.rs`：只读目录模型。物化已注册 source 的 tap（复用 `fetch_source`），遍历真实 `plugin.json` 投影 `StoreEntry`，叠加已装/可更新状态；不写任何存储。
- `application/applets/mod.rs`：薄适配 `handle_store`，负责取信任事实、错误映射、参数→内核请求。

### 9.2 “不是孤岛”的核对结论

- **单一存储**：设置页源管理（`extensibility_*` Tauri 命令）与 storefront 的 `store.*` 走同一个 `shared_install_kernel()` / `records.json`；`store_catalog` 只是读投影，没有第二张源表/已装表。
- **单一授权裁决**：store 臂没有自造同意系统。安装期同意就是受信 manifest 的精确授权（与 `network`/`skills` 一致），外加本切片新增的**变更类信任门**。该门复用同一个 `authorize_manifest_permission`，不产生与外层矛盾的第二清单；信任等级只取自内核记录（签名/验签或 Station 目录写入），绝不取自请求参数或插件自报。
- **契约对齐**：返回形状逐字段对齐 `peers-plugins/storefront/src/store.ts`（`StoreSource` 的 `git-tap/local-dir` 词汇、`StoreEntry` camelCase、数组直返而非 `{sources}` 包装、`install` 返回 `{id,revision,status:'installed'}`）。
- **授权链已 traced**：`extensibility_resolve_applet` 优先读 `applet.manifest.json`（含精确 `store.*` 权限）→ `ueaAppletBridge` 仅收养 `enabled` 记录 → `AppletManager.toGatewayManifest` 带入会话。官方一键装 storefront 经 `install_from_source('peers-plugins','storefront')`，记录绑定 `source_id=peers-plugins`。

### 9.3 独立评审与修复（findings-first）

独立只读代理对 #84 工作区做实现/架构/孤岛评审，结论 FIX-FIRST；P0/P1 已修并补回归：

- **P0 来源冒充（已修）**：初版“官方来源”只判 `source_id=='peers-plugins'`，而 `addSource` 按 URL basename 派生 id 且 upsert，`https://evil/peers-plugins.git` 可顶替官方定位器。现改为 **id + 规范化定位器双匹配**（`is_official_source`），`addSource` 拒绝保留 id 配非官方定位器、拒绝把已存在 id 改写到不同定位器；新增冒充回归测试。
- **P1 硬编码 `branch:'frontend-release'`（已缓解）**：该分支只存在于官方 tap，第三方 URL 会 checkout 失败导致目录为空。catalog 拉取在指定 ref 失败时回退默认 HEAD 并记 warn；安装用目录解析出的提交 SHA 钉版。
- **P1 社区/skill/mcp 条目装不上（已修）**：新增 `find_plugin_subdir`，安装时若无显式/官方映射则重新发现该 id 在 tap 内的真实子目录，不再只靠硬编码映射。
- **P2**：`listEntries(sourceId)` 的“仅已装”回退现在也遵守 source 过滤；applet 网关禁止删除钉死的官方源（设置页 Tauri 命令仍可管理）。

### 9.4 验证（本机源码检查，非 runtime）

- `cargo test --bin peers-touch-desktop extensibility::store`：17 passed；`application::applets::tests::store`：8 passed。
- `cargo test --bin peers-touch-desktop extensibility`：111 passed / 5 ignored；`application::applets`：64 passed。
- 全量 `cargo test --bin peers-touch-desktop`：**1220 passed / 3 failed / 7 ignored**。3 个失败均在本次未触碰的模块且与环境/并行时序有关：`active_profile::production_root_...`（本机 profile 指针为 `corpstable-app`，断言期望 `desktop`）、`browser::debug_tools::first_cdp_...`（需浏览器/CDP 环境）、`supervisor::terminal_artifact_bulk_http_delay...`（全量并行下时序 flaky，单独运行通过）。
- 新文件无编译告警；仅对本 PR 新增文件 `store_gateway.rs`/`store_catalog.rs` 运行本机 rustfmt；`applets/mod.rs` 等既有大文件存在本机 rustfmt 版本漂移，只手工格式化本次新增段，未整文件重排。

### 9.5 仍为 UNPROVEN / 已知缺口（不宣称完成）

- 真实 `make desktop` 的首启播种、一键装 storefront、商店浏览/安装 exact-source Journey 未在本机运行，按用户安排后续统一验收。
- 远程目录 `catalog.json`（OPP §5.2）尚未实现；当前目录是“扫描已注册 tap 的真实清单”，不是托管目录。逐 entry revision 钉版已支持（用扫描到的 SHA），但跨源缓存、`--depth 1`、异步化与 30s 网关超时下的大 tap 性能仍待优化。
- D22 事件桥接切片尚未做（#83 目前是内核 + TS wrapper）；接缝结论见 §9.6。
- 已解决：peers-plugins 产物路径错配、`PluginType` 缺项、`addSource` 硬编码 branch（见 §9.7，修复在 peers-plugins 分支待合并）；#82/#83/#84/#53 已按序合并，`mod.rs` 模块声明无遗留冲突。

### 9.6 事件桥的正确接缝（下一切片，先固定结论）

全链路核对后，Lynx 插件的真实事件通路是 **Rust 每会话订阅集合 + outbox + `events.poll/drain`/响应内 `__events`**（`application/applets/mod.rs` 的 `handle_events` / `enqueue_gateway_events` / `drain_gateway_events`，Lynx 侧 `lynx-host-element.ts` 消费）。渲染层 `kernel/events/bus.ts` 的域事件（moment/chat/auth/presence）目前**不进入**该 outbox；既有 `task.event`/`skill.stream`/`agent.stream`/`atelier.projection.event` 是请求相关的 RPC 派生流，已由各自能力授权。

因此事件桥不新增第二条通道，按两类处理：

1. **RPC 派生流**：维持现有能力门与 outbox，不套用域事件目录，避免破坏 task/skill/agent/atelier。
2. **域事件总线（D22 目标）**：新增唯一入口——受信渲染层把 `kernel/events/bus.ts` 的目录事件经一个 Tauri ingress 命令送入 Rust；订阅时用 `event_policy::authorize`（manifest 的 `event.<resource>` 权限 + 内核 trust tier + grant/consent）裁决并记录每会话 `Projection`，入 outbox 前用 `event_policy::project_payload` 按该会话投影。授权/投影权威全部在 Rust，TS `PluginEventWrapper` 作为渲染层对等实现/校验参考，不另建投递通道。

该切片需要一个精确源码 Journey（无头 Chromium 挂载测试插件订阅 `moment.commented`，验证授权→收帧→deny→无 grant 收不到）；在用户统一安排 runtime 前标 UNPROVEN。

**Rust 侧已落地（#89 `7ae7b9377f`）**：订阅存储升级为单一 `EventSubscriptionState { topics, projections }`（成员关系唯一来源，不新增并行表）；`handle_events` 对规范域事件走 `event_policy::authorize`（信任等级取内核 `InstalledRecord.trust_tier`，manifest 的 `event.*` 权限即声明资源/一期 grant，无 consent 源时敏感族 fail-closed），记录每会话 Projection；`with_gateway_events`/`enqueue_gateway_events` 在投递前按会话 `project_payload`；新增唯一 ingress `applets::ingest_host_event` 与 Tauri 命令 `applets_ingest_host_event`。新增 7 个 hermetic 测试（策略矩阵 + ingress 投影/最小化），`application::applets` 71 passed、全量 bin 1257 passed（3 个既有环境/时序失败与本次无关）。

**渲染层适配器已落地（feat/d22-host-event-adapter）**：`extensibility/events/hostEventBridge.ts` 提供纯映射/桥接类——显式 allowlist 把宿主 bus 事件翻译为 D22 规范名（`realtime.message_received→chat.message.received`、`realtime.typing_state→presence.typing` 等；未在表内的宿主内部事件不转发），串行投递保证顺序、失败经 `onError` 上报不中断；`services/hostEventBridge.ts` 是薄装配（eventBus + `applets_ingest_host_event` + logger，`isTauri()` 守卫，幂等安装/拆卸），并在 `main.tsx` 平台初始化安装。新增 10 个 vitest，`src/extensibility/events` 共 64 passed，`tsc` 干净。至此 bus→Rust ingress→PDP→投影 outbox→`__events` 链路代码闭合。

**仍缺（不宣称端到端 FUNCTIONAL_PASS）**：无头 Chromium 精确源码 Journey（挂载测试插件订阅 `moment.commented`，验证授权→收帧→deny→无 grant 收不到）与真实 `make desktop` 运行验证，按用户安排统一验收。

### 9.7 peers-plugins 打包根因修复（跨仓）

问题不是“清单少写 `dist/`”，而是**源码仓 ≠ 可安装包**：rspeedy 产物在 `dist/`（被 gitignore、零 bundle 入库、无构建/发布步骤），而清单与 conformance 契约要求包根 `main.web.bundle`/`main.lynx.bundle`；Host 直接 clone 子目录、不构建。按 peers-applet conformance 夹具既有的 `build.mjs`（build `dist` → copy 到包根）约定，在 peers-plugins 落地（分支 `fix/self-contained-plugin-artifacts`，提交 `d1bc653`，已推 GitHub）：

- 新增仓根 `build-plugins.mjs` + `package.json`：统一构建 storefront/hello/dashboard 并把双端 bundle 提升到各包根；根 bundle 入库（`.gitignore` 只忽略 `dist/`），git tap 因此自包含。
- `storefront/src/store.ts`：删除对所有 URL 硬编码 `branch:'frontend-release'`（该分支仅官方 tap 有），由 Host 解析默认 ref；`PluginType` 补齐 `mcp|provider` 并注明与 Rust `PluginType` 同构。
- 已重建 storefront/hello 并提升 dashboard 既有产物；重建后的 storefront bundle 已不含 `frontend-release`。
- 待办：在 GitHub 开 PR 并合并到 peers-plugins `main`（本机无可用 GitHub CLI，已给出 compare 链接）；dashboard 需在具备完整依赖的环境重跑一次 `build:plugins` 以保证产物与源码完全同步。
