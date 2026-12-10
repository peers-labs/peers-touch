# PPL-D11 — Plugin Enrollment Token 与认证引导

> **Status**: `proposed`（r1→v2；r2 N1–N5→v3；r3→v3.1；r4 R4-M1/M2→**v3.2**，可进入执行方法论） · **Date**: 2026-12-09
> **Layer**: Architecture（`docs/architecture/domains/agent/provider-plugin-lifecycle/`）
> **Owner**: Peers-Touch Agent / Station
> **Amends**: 澄清 PPL-D02 在“运行时凭据”层面的边界；不改变 PPL-D01/D03/D04/D05/D06/D10。
> **Related**: [design.md](./design.md) · [decisions.md](./decisions.md) · [data-model.md](./data-model.md) · [integration.md](./integration.md)

---

## 0. 评审修订记录（round 1 → v2）

- **B1（收益过度宣称）**：明确 token **只移除“插件运行时加入”对密码/隐式信任的依赖**；植入中的安装/建连接/写上游密钥/授权四步仍是 Dashboard 管理员权力（PPL-D02），自动化仍需管理员会话或未来另立的“部署自动化凭据”（独立决策，不在 D11）。G4 已改写。
- **B2（enroll handler 注册竞态）**：要求 `pluginruntime.ProcessConfig` 增加“发 initialize 前注册宿主 handler”的钩子；SDK 对 `-32601` 做有限重试；补注册竞态测试。
- **B3（required 世代 token 供给鸡生蛋 / Issue 定位歧义）**：安装事务内为世代自动 mint 持久 active token；per-spawn 贯穿 `ActivationSpec→ProviderPluginConfig→env`；Issue 以 `installation_id` 或强制 `plugin_id+version` 定位；required 无可用 token 一律 fail-closed。
- **M1（安全措辞过度）**：把 v1 stdio token 定位为**显式准入 + 审计 + 世代控制 + 跨传输契约**，不宣称抵御同 UID/host 级敌手；吊销运行实例的动作明确为 stop handle。
- **M2（proto 归属）**：enroll 线消息归独立 SDK 契约 `model/domain/provider_plugin/provider_plugin.proto`（`peers.provider_plugin.v1`）；管理员 Issue/List/Revoke 归 `model/domain/agent/provider.proto`。
- **M3（轮换索引/grace 执行）**：轮换在单事务 + per-id 锁内“旧 active→rotated，再插新 active”；grace 用校验时懒过期 + 可选 sweeper，不依赖内存 timer。
- **M4（多连接）**：enroll 响应删除单一 `connection_id`，连接/凭据仍以 per-request `Connection` 为准。
- MINOR：统一 token_id 格式；legacy 分支跳过 enroll 等待；新增错误码 12；声明 token 非一次性与 `/proc/environ`、core 泄露面；HTTP 端点 v1 不开路由；补验收项。

### round 2 → v3（N1–N5）

- **N1（BLOCKING，哈希-only 无法支撑 Manager 注入）**：改为 **hash + AEAD 密文双列托管**——`token_hash` 用于校验/去重，`token_ciphertext` 用既有 `provider_secret.Seal(NewEnvKEKProvider(), …)` 同等 KEK 托管加密，供 Manager 在 spawn/Reconcile 时 unseal 注入；KEK 缺失/解密失败 fail-closed。明文交付路径：手动 Issue/Rotate 响应返回一次；~~安装事务内 auto-mint 的明文在安装完成响应中向管理员返回一次~~（**该句已被 v3.1 R3-M2 方案 A 取代：明文不随异步作业交付**）。
- **N2（索引键列）**：明确 DDL `CREATE UNIQUE INDEX … ON agent_provider_plugin_enrollment_tokens(installation_id) WHERE status='active'`，避免全局唯一。
- **N3（enroll/initialize 并发缺完成闸门）**：Station 侧用 per-generation enroll gate（channel/once + 超时）裁决；`Describe/注册/ACTIVE` 必须等待 gate 结论，失败 fail-closed；enrollment 校验端口经依赖注入进入 `BeforeInitialize` 钩子与 `ActivationSpec.Token`。
- **N4（legacy 永久旁路）**：定收敛判据——LLMBox 新 enroll 包在 Profile two 升级并转 required 作为发布门槛；第一方插件 `legacy_local` 世代在升级到 enroll 包后归零，Dashboard 暴露 legacy 计数；不为新包开放 legacy。
- **N5（状态词表）**：统一为三态 `active/rotated/revoked`；`grace_until` 是 rotated 上的时间窗而非独立状态。Q4 裁定：本期交付 API + Dashboard 最小签发/列表/吊销控件。

### round 3 → v3.1（R3-B1 + R3-M1..M6 + MINOR）

独立复审（`agent:ppl-d11-round3-independent`，报告 `/tmp/ppl-d11-round3-review/round3-review.md`）确认 N1–N5/B/M 主体真实闭环（逐行核对 peer 并发，嵌套 enroll 不死锁），但提出 1 BLOCKING + 6 MAJOR。v3.1 处置：

- **R3-B1（BLOCKING，声明契约缺失且撞 lint 白名单）**：新增包格式契约——manifest 增加**专用可选字段** `enrollment.mode`（`off`(默认)/`enroll`/`required`），**不**把 enroll 塞进封闭的业务 `capabilities` 白名单；安装 lint 校验枚举，探测时与 SDK 实际 `plugin.enroll` 支持做一致性检查。`enrollment_required` 由「manifest 要求 ∪ 服务端 rollout 策略升级」决定，且只对 enroll-capable 包生效。见 §4.4 与 data-model §2。
- **R3-M1（管理 proto 不完整）**：补全 Issue/Rotate/List/Revoke 四个 RPC 的 request/response 字段号与 `ProviderPluginVersionInfo` 投影字段 13–15（含枚举 `ProviderPluginEnrollmentState`）。见 §5.4。
- **R3-M2（明文交付与异步作业矛盾）**：采用方案 A——**auto-mint 明文不随安装作业交付**；受管路径 Manager 用密文 unseal 注入，明文只经同步 `Issue/Rotate` 响应一次返回（no-store）。幂等作业重放不返回明文，需要明文走 Rotate。删除“随安装完成响应返回”。
- **R3-M3（生命周期/索引冲突）**：明确 Issue 仅在无 active 时可建，已有 active 用 Rotate（否则 409）；卸载在同一终结操作内吊销/删除 token；verifier 强校验 installation 存在且处于可激活状态；deactivate/换版**保留** token 以支持回滚，仅卸载终结。
- **R3-M4（审计承诺失真）**：v1 把“每次 enroll 落 nonce/事件”降级为 `last_used_at` + 管理操作显式 `RecordAudit`；`enrollment_id` 即 `token_id`（稳定）。不新增事件表（留待有审计需求时另案）。
- **R3-M5（KEK/AAD 未具体化）**：新增 `secret.PurposePluginEnrollment`；固定 AAD 三元组 `(actorPTID="", purpose=plugin_enrollment, secretID="enrollment-token:<installationID>:<tokenID>")`；`token_ciphertext` 存 `secret.Envelope` JSON，`key_version` 对齐 `Envelope.KEKVersion`（不另造 `v1`）。“稳定 KEK 跨重启 + mint→重启→unseal→enroll”升为 Profile two/本地验收硬门。
- **R3-M6（错误链未打通）**：定义类型化 `EnrollmentError{Kind}`，在 `categoryFromError` 最前映射到 `enrollment_{invalid,revoked,timeout,unsupported}` 持久化类别，再映射 proto code 12 + reason，前端枚举/i18n 同步；**不新增插件状态**，enroll 只是 PROBING 的子阶段。
- MINOR：§7 补 ciphertext/key_version；handler 在 `go Serve()` 前注册；gate 等待点精确到 Start 后 Describe/注册前并覆盖 runtime 分支；token 按定长解析（secret 字母表含 `_`，不能 Split）；sweeper 不把 rotated 改写成 revoked；N4 #4 重锚到真实存在的 legacy 旁路并定义 live 计数口径；DI 端口放 `providerplugin` 包避免循环；轮换对已运行进程不生效、需 Restart。

### round 4 → v3.2（R4-M1/M2 + R4-m1..m4）

独立定向复审（`/tmp/ppl-d11-round3-review/round4-confirmation.md`）判定 0 BLOCKING，剩 2 MAJOR/4 MINOR。v3.2 收口：

- **R4-M1（三态 mode 与单 bool/二值 gate 不自洽）**：采用方案 A 的更彻底形式——v1 manifest `enrollment.mode` 收敛为**二态 `off | required`**（删除语义空缺的影子态 `enroll`），并**移除 `EnrollmentPolicy`/TCC/force-ids**（已核实 Station 全树无 TCC 依赖，策略开关无真实落点；影子非阻塞模式本期不做）。唯一判定源：`enrollment_required = (manifest.enrollment.mode == "required")`，安装时落台账 bool；`off`（含字段缺省）即 legacy，不建 gate。灰度/翻转通过“发布声明 `required` 的 LLMBox 新版本并升级”表达，与 N4 收敛判据同源；将来若需要观测/影子模式再以新增 mode + 台账 mode 列另案。
- **R4-M2（kind 无 proto 载体）**：`ProviderPluginVersionInfo` 追加 `string last_error_reason = 16`（有界类别串 `enrollment_<kind>`，非自由文本/秘密），`toVersionInfo` 透传持久化类别，供 List/Restart 路径的差异化 i18n 文案。
- **R4-m1**：按 `installation_id` 的 Revoke 同时终结该世代所有 `active` 与 grace 内 `rotated` token（置 revoked），消除 10 分钟 grace 旁路；按 `token_id` 单吊保留 grace 语义。
- **R4-m2**：§12 删除“新增 enrolling/enrollment_failed 状态”措辞，统一为“PROBING 子阶段 + enrollment_* 类别 + code 12”。
- **R4-m3**：data-model 轮换措辞改为“下次 spawn/Reconcile 取用、立即生效需 Restart”；§0 round2 历史句标注已被 v3.1 取代；`TokenInfo.status` 注释写明取值域。
- **R4-m4**：随 R4-M1 移除策略端口，KEK 等仍走 env/Profile（`PT_SECRET_KEK`），不引入 TCC。

## 1. 问题陈述（verified problem statement）

以下均为 `verified_fact`，来自当前源码与 2026-12-09 Profile two / one-slave 真机验收：

1. **植入控制面自动化需要 Dashboard 管理员密码**。`peers-plugins/llmbox/acceptance/provision-profile.mjs` 用 `DASHBOARD_USERNAME/PASSWORD` 登录拿 Bearer，随后用于 upload / provider create / credential set / access set / discover / verify。该脚本**不 spawn 插件、不参与 enroll**；插件由 Station 在 upload（`activate=true`）时拉起。签发 token 的管理端点本身也仍需 admin 会话。
2. **被管插件进程没有运行时身份**。`LoadProviderPlugin` 以固定 6 变量净化环境拉起 stdio 子进程（`service/provider_plugin.go:80-85`），信任仅来自“本地拉起 + `Describe` 的 plugin_id/version 比对”（`provider_plugin.go:100-108`）。`InitializeParams{protocol_min,protocol_max,host_name}` 无认证字段（`packages/sdk/go/pluginrpc/wire.go:77-81`）。
3. **传输支持插件→Host 反向调用**。`pluginrpc.Peer.Call` 双向可用，provider server 已用 `peer.Call(ctx, MethodEvent,…)` 上报事件（`packages/sdk/go/provider/v1/server.go:120`）。但 Station 侧宿主 handler 目前在 `Start` 返回后才经 `State.OnMethod` 注册（`infrastructure/pluginruntime/supervisor.go:74-109`），存在 B2 竞态。
4. **上游凭据短命**。LLMBox 需要 `bytecloud_jwt` 换 `sk-`；2026-12-09 正式 Gate data-plane 首次因存储 JWT 约 2.5h 过期而 `discover 500 / generate 502`，刷新凭据 v5 后恢复。凭据按请求经 `Connection` 下发（`provider_plugin.go:267-289`）。
5. **PPL-D02 曾否决“独立插件管理 token”**，语境是否决另开一套**安装/管理鉴权平面**；D11 token 是已批准安装的**运行时引导凭据**，权力层不同。

**精确问题边界**：用户要求“在 Dashboard 申请插件 token，插件启动持 token 注入后才能加入模块”。D11 解决的是**插件实例的启动准入与身份/吊销**；它**不**消除“管理员安装包、配置上游密钥、授权”这些控制面动作对管理员会话的需要。

## 2. 目标与非目标

### 目标

- G1：Dashboard 管理员可为**插件安装世代**签发/轮换/吊销 enrollment token；明文仅在同步 Issue/Rotate 响应中出现一次（不随异步安装作业交付，R3-M2）；持久化为**哈希（校验/去重）+ KEK AEAD 密文（供受管 spawn/Reconcile 还原注入）**，管理操作可审计。
- G2：插件启动必须完成 enroll 才被注册/接流量；Manager 在 enroll + Describe 身份一致后置 `ACTIVE`。
- G3：同一 enroll 契约兼容 v1 受管 stdio（本次实现）与未来独立/远端 HTTPS（仅冻结契约，随 PPL-D10 实现）。
- G4（**修正后**）：**插件运行时加入模块不再依赖 Dashboard 密码或隐式本地信任**；受管 stdio 下 token 由 Manager 自动注入，插件/操作员无需接触。植入脚本中的安装/连接/上游密钥/授权仍走管理员会话（D02）；若未来要让 CI/部署器无密码完成这些控制面动作，需另立“部署自动化凭据”决策（可能是 D12），不在 D11 内冒充已解决。
- G5：enroll 后插件获得最小运行配置锚点（`config_version`）；上游秘密仍按请求 `Connection` 下发，不进 token/enroll 长响应。
- G6：旧包有有限、可观测、不盲等的 `legacy_local` 过渡；新世代默认 required。

### 非目标

- 不改变安装/上传/授权 = super/admin 会话（PPL-D02）。
- 不解决 `bytecloud_jwt` 长效签发/自动续期（需上游服务账号/refresh grant，另案）。
- 不实现多副本/远端/HTTPS enrollment（PPL-D10）；v1 不开放无会话 HTTP 路由。
- 不做包签名/市场（PPL-D07）；token 不授予任何管理能力。

## 3. 信任边界与安全定位（按 M1 降级措辞）

```text
真人管理员 (Dashboard super/admin 会话)
   │ 安装/批准包、签发/轮换/吊销 token、配置上游密钥、授权
   ▼
Station 控制面 (Manager + enrollment 服务 + 台账/密钥库)
   │ 安装事务内 mint token(存 SHA-256 + KEK 密文)；spawn 时 unseal 经 env 注入
   ▼
插件进程 (同 UID 的受管子进程；非沙箱，PPL-D07 已声明)
   启动 → plugin.enroll(token) → 校验通过 → Describe/注册 → 按 Connection 调上游
```

**v1 stdio 的真实安全增量（不夸大）**：

- 它**不是**抵御同 UID 恶意进程或 host 级敌手的边界：子进程可读自身 environ，同 UID 也可读 `/proc/<pid>/environ`；stdio 是私有管道，无网络冒充面；被拉起的本就是管理员批准、以 Station 权限运行的代码。
- 它提供的是：①**显式准入步骤**（“加入模块”是一次可校验事件而非 spawn 即信任）；②**世代绑定与可追溯**（token 元数据 + `last_used_at`，管理签发/轮换/吊销写 `RecordAudit`；v1 不逐次落 enroll 事件，nonce 仅日志关联，R3-M4）；③**可吊销/轮换**（阻断后续 spawn，并可主动 stop 运行实例）；④**与未来网络/独立插件一致的契约**，避免二次设计。
- 对运行中实例，revoke 的强制力是 **Manager 停止该句柄**（`stopHandleLocked`），不是让已加载 token 失效；token 在单次进程生命周期内可重复用于崩溃重启（**非一次性**），nonce 仅用于结构化日志关联。

## 4. Token 模型（D11-D2）

### 4.1 结构与格式（统一 MINOR 格式）

- 高熵 ≥256bit；明文格式固定为 `ppet1_<tokenId>_<secret>`：
  - `tokenId` = `t_` + 12 字节 hex（公开标识，主键的一部分）；
  - `secret` = 32 字节随机数的 base64url（无填充）。
  - 例：`ppet1_t_9f3c…_<43 chars>`。
- 存储（N1）：同一行存两份材料——`token_hash = sha256(secret)`（只哈希 secret 段，tokenId 明文列存）用于校验/去重；`token_ciphertext` 用既有 `provider_secret` 的 KEK AEAD（与上游凭据同套 `Seal(NewEnvKEKProvider(),…)`）加密明文，供 Manager spawn/Reconcile unseal 注入；KEK 缺失/解密失败 fail-closed。明文不入库、不入日志/作业结果。
- 绑定 `(plugin_id, version, installation_id)`；不可跨插件/版本/世代。
- Scopes：v1 仅 `plugin.enroll`；预留 `plugin.config.read`。token **非一次性**：同世代多次 spawn/监督重启/Reconcile 复用同一 active token。

### 4.2 状态机与轮换（M3）

```text
active ──rotate(单事务)──> 旧=rotated(grace_until=now+10m) ; 新=active
active ──revoke──────────> revoked(立即拒绝新 enroll；运行句柄被 stop)
rotated ──懒过期(校验时 grace_until<now)──> 视为拒绝（行仍为 rotated，UI 派生 expired；不改写 revoked）
```

- **轮换必须在单事务 + per-installation 锁内**：先把同世代旧 active 置 `rotated`（写 `grace_until`），再插入新 active，满足“每世代至多一个 active”部分唯一索引；仿 D04 `ActivateVersion` 的 CAS/锁。
- grace 过期**懒判定**（enroll 校验时比较时间），不依赖内存 timer（Manager 重启不丢）。可选周期 sweeper **只做派生清理/指标**：过期的 `rotated` 行**保持 `rotated`**（不要改写成 `revoked`，以免与管理员主动吊销混淆、丢失 `revoke_reason` 语义，R3-m4）；UI/校验按 `grace_until` 派生 `expired`。
- **轮换对运行中进程不生效（R3-m7）**：env 在进程启动时固定，Rotate 不会改写已运行进程的环境；新 active 密文只在**下次 spawn/监督重启/Reconcile** 被取用。需要立即用新 token 准入时，Dashboard 必须显式触发 Restart（Journey 据此编排）。grace 10 分钟在 managed 路径主要覆盖新旧进程短暂重叠与 standalone/引导场景。
- 吊销：持久化 `revoked`；Manager 对该世代运行句柄调用既有 stop 路径（集成点 `stopHandleLocked`），并确保下次 spawn/Reconcile 不使用该 token。

### 4.3 签发时机、定位与明文交付（B3 + R3-M2/M3）

- **自动 mint（N1）**：安装处理须把“创建 `agent_provider_plugin_installations` 世代行 + 创建 token 行（hash 与 KEK 密文）”包在**同一数据库事务**（现状 `manager.go:265` 为单条 Create，需扩为事务）。世代的 `enrollment_required` 按 §4.4 裁决；为 `required` 世代在同事务 mint 一个 active token。Manager 激活/Reconcile 时从 token 行 `token_ciphertext` unseal 得到明文，贯穿
  `ActivationSpec.Token → ProviderPluginConfig.EnrollmentToken → pluginruntime.ProcessConfig.Env[PEERS_PLUGIN_ENROLLMENT_TOKEN]`；不得从哈希反推。
- **明文交付口径（R3-M2，方案 A）**：安装是**异步作业**（`StartInstallJob` 返回 job_id，客户端轮询 `GetInstallJob`，作业合同无 token 字段），因此 **auto-mint 明文不进入作业 DTO、不随安装/轮询响应返回，也不在 JobRegistry 内存留存**。受管 stdio 路径由 Manager  unseal 注入，管理员无需接触明文。管理员确需明文（standalone 启动、脚本引导）时，调用**同步** `RotateProviderPluginEnrollmentToken`（或对无 active 的世代 `Issue`），其响应一次性返回 `plaintext_token`，该响应经 `connectionMaterialResponseWrapper` 同类 `Cache-Control: no-store` 处理；之后任何 List 只回元数据。幂等 `(id,version,hash)` 作业重放提前返回既有作业，**不**重新 mint、不返回明文；需要明文只能 Rotate。
- **Issue 与 Rotate 的区分（R3-M3，避免撞部分唯一索引）**：
  - `Issue`：仅当该世代**当前没有 active token** 时插入新 active（典型用途：legacy 世代升级补签、或 active 已被 Revoke 后重新签发）。若已有 active，返回 `FAILED_PRECONDITION/409` 并提示改用 Rotate；不得直接 INSERT（必撞 `uq_enrollment_token_active_per_installation`）。
  - `Rotate`：无条件在单事务 + per-installation 锁内“旧 active→rotated(写 grace_until) → 插新 active”，同步返回新明文一次。
  - `Revoke`：按 `token_id` 单吊仅终结该 token（保留其它 rotated 的 grace 语义）；按
    `installation_id` 吊销该世代时，在同一事务把该世代**所有 `active` 与 grace 窗口内
    `rotated`** token 一并置 `revoked`（写 `revoked_at/revoke_reason`），避免旧 grace token
    在 10 分钟内旁路吊销意图（R4-m1）；随后联动停止运行句柄。
- **请求定位**：首选 `installation_id`（无歧义）；或 `plugin_id + version`（version 必填，蓝绿多版本可唯一定位版本行）。仅给 `plugin_id` 且存在多世代时返回 409，要求补 version/installation_id。
- **required 世代无可用 token**：返回/记录类型化 enrollment 错误（见 §5.5）并 fail-closed，**不得**静默回退 legacy。
- **生命周期绑定（R3-M3）**：
  - **卸载**：在 `Uninstall` 的 per-id 锁内，停进程后与台账删除同一终结操作把该 `installation_id` 的全部 token 行吊销并删除（项目无 FK，应用层保证）；`EnrollmentVerifier` 校验时 join installation，行不存在即拒绝（卸载后旧 token enroll 必须失败，补测试）。
  - **deactivate / 换版**：**保留** token（旧版可能回滚/重新激活）。verifier 除 token 状态外，还要求 installation 行存在且状态属于可激活集合 `probing/active/degraded`；`disabled/failed/staged` 不允许 enroll 通过。换版切换事务把旧行置 disabled 后，其 token 虽仍 active 但 verifier 因台账状态拒绝，回滚重新置 probing 时即可复用原 token。
- 管理端点（super/admin 会话，沿用 aiEndpoint/authWrapper；**审计需显式调用** `authSvc.RecordAudit`，authWrapper 本身不写审计）：
  `IssueProviderPluginEnrollmentToken`、`RotateProviderPluginEnrollmentToken`、
  `ListProviderPluginEnrollmentTokens`（仅元数据）、`RevokeProviderPluginEnrollmentToken`；
  Issue/Rotate/Revoke 成功与失败都写审计（action `provider_plugin_enrollment_issue|rotate|revoke`，target=installation_id），审计内容不含明文/哈希/密文。**不**对 Actor JWT 开放，也不接受 token 自身调用。

### 4.4 包如何声明 enroll：manifest 契约与 required 裁决（R3-B1 / R4-M1 定稿）

`enrollment_required` 是 gate/legacy 分支的唯一开关，其来源必须是显式包契约，不能是实现期
临时判断。现状 `Manifest`（`package_manifest.go:55-71`）无该字段，且业务 `capabilities` 是
封闭 5 项白名单（L44-50），未知能力在 lint（L201-202）直接拒绝并有漂移一致性测试。
v3.2 按 round4 R4-M1 把语义收敛为**二态**，避免“影子 enroll”与单 bool/二值 gate 矛盾：

- **新增专用可选字段**（不污染业务能力白名单）：

```json
{
  "schemaVersion": 1,
  "pluginId": "llmbox",
  "version": "0.2.0",
  "enrollment": { "mode": "required" }
}
```

  - `enrollment.mode` 枚举仅两个值：`off`（**缺省**；旧包/不实现 enroll，走 legacy 旁路）
    与 `required`（包实现 `plugin.enroll` 且只接受 enroll 准入，业务方法前必须完成 enroll）。
  - 不设 `enroll` 影子态：v1 没有“注册 handler 但不阻塞”的观测模式（该模式需要额外的
    mode 列、状态派生与计数口径，本期不做；将来需要灰度观测再以新增枚举值 + 台账
    `enrollment_mode` 列另案）。
  - 安装 lint 校验：未知 mode（含拼写错误/未来值）拒绝（`invalid manifest enrollment mode`）；
    `enrollment` 是对象而非把 `enroll` 塞进 `capabilities`。`schemaVersion` 维持 1，新字段
    可选、向后兼容。
- **唯一判定源**：安装时 `enrollment_required = (manifest.enrollment.mode == "required")`，
  作为 bool 落台账行；此后 gate 创建、状态派生、legacy 计数全部只读这个 bool（与
  `mode==required` 等价）。`off`/缺省 ⇒ false ⇒ legacy，不 mint token、不建 gate。
- **与运行时一致性检查**：探测阶段确认插件确实实现 `plugin.enroll`（SDK Describe descriptor
  或能力位）。manifest 声明 `required` 但运行时不支持 → 探测失败 `ENROLLMENT_UNSUPPORTED`，
  不得静默当 legacy。
- **灰度/翻转方式（无服务端策略端口）**：已核实 Station 应用树无 TCC/动态配置中心，策略开关
  的既定落点是 env/Profile（如 `TopologyGate` 读 `PEERS_STATION_CLUSTER_MODE`）。v1 **不引入
  `EnrollmentPolicy`/force-ids**：required 是包契约，灰度通过“先在 Profile two 发布并验收
  声明 `required` 的 LLMBox 新版本（0.2.0，新哈希），再把该版本作为舰队升级目标”表达；旧
  0.1.0（off）世代保持 legacy，直到升级。需要紧急停用某个 required 世代时，用既有
  deactivate/disable（运维动作），不新增“全局免认证开关”。将来若确需服务端按插件强制，再
  以 env/Profile 配置 + 明确的 mode 升级语义单独立项。

### 4.5 KEK/AAD 与密文序列化（R3-M5）

- 复用 `channel/secret` 信封：`secret.Seal(kek, actorPTID, purpose, secretID, plaintext)` 为 5 参，AAD=`domain|purpose|actorPTID|secretID|kekVersion`，`Open` 必须用完全相同四元组（`envelope.go:90-148,223-231`）。
- 新增用途常量 `secret.PurposePluginEnrollment = "plugin_enrollment"`（不得借用 `PurposeAgentRuntime`）。
- 系统级 token 固定绑定三元组：`actorPTID=""`（buildAAD 支持空串，表示系统托管而非某用户）、`purpose=plugin_enrollment`、`secretID="enrollment-token:"+installationID+":"+tokenID`。Seal/Open 共用同一不可变值；token 轮换产生新 tokenID 即新 secretID，旧密文与旧 token 行一一对应。
- `token_ciphertext` 存 `secret.Envelope` 的 JSON（与现有 `providerSecretEnvelope` 同风格），自描述 KEKVersion/nonce；`key_version` 列直接取 `Envelope.KEKVersion`（现有 16 hex），**不**另造 `'v1'` 字面量。读取时若 `key_version` 与信封内不一致或 Open 失败 → fail-closed（`ENROLLMENT_UNAVAILABLE`），不尝试其它 KEK。本期不做 KEK 重封，但保留按 `key_version` 选择/未来重封的可能。
- **KEK 供给硬门（Q6 升级）**：KEK 仅来自 `PT_SECRET_KEK`/`PT_SECRET_KEK_FILE`，无自动生成/开发默认，缺失即 `ErrKEKNotConfigured`。因此：①部署/Profile 文档必须要求配置稳定的 `PT_SECRET_KEK(_FILE)`（跨重启不变）；②把“安装 mint → 重启 Station → Reconcile unseal → enroll 成功”列为 Profile two 与本地 `make station` 的 exact-source 验收硬门；③缺 KEK 时安装事务的 Seal 与 required 激活明确报错分类，不降级、不生成明文替代。Profile two 已有“重启后经同一 KEK 解密 bytecloud_jwt 成功”的间接证据，但 D11 自身闭环仍需新 Journey 证明。单副本 PPL-D10 下不存在多节点 KEK 一致性问题；多副本时各节点 KEK 必须一致，随 D10 另案。

## 5. Enrollment 契约（D11-D3，proto-first，修正归属）

### 5.1 线消息归属（M2）

- **插件 SDK 线契约**放入独立契约文件 `model/domain/provider_plugin/provider_plugin.proto`
  （`package peers.provider_plugin.v1`，`go_package .../packages/sdk/go/provider/v1;providerv1`），
  因为 SDK `Serve` 不依赖 Station（`provider/v1/server.go:15`）。新增：

```proto
message PluginEnrollRequest {
  string token = 1;          // ppet1_... 明文，仅 enroll 通道
  string plugin_id = 2;
  string version = 3;
  string instance_nonce = 4; // 插件随机 nonce；v1 仅进结构化日志做关联，不落库（R3-M4）
  int32  sdk_protocol = 5;
}
message PluginEnrollResponse {
  string enrollment_id = 1;  // v1 即服务端 token_id（稳定标识该凭据世代，R3-M4）
  string installation_id = 2;
  string config_version = 3;
  int64  heartbeat_seconds = 4;
  // 不含 connection_id（M4）；连接/凭据以 per-request Connection 为准。
}
```

- token 解析必须按固定格式定长切分（R3-m3）：`ppet1_` 后 `t_` + 24 hex（12 字节）为 tokenId，其余为 secret；secret 是 base64url（字母表含 `_`），**不能**用 `strings.Split(..., "_")`。校验路径：由明文算出 `sha256(secret)`，按 `token_hash` 唯一索引取行，再用 `subtle.ConstantTimeCompare` 复核（避免对不存在哈希的计时差异）。
- **Station 管理面消息**（Issue/Rotate/List/Revoke 的 request/response）放入
  `model/domain/agent/provider.proto`（`peers_touch.model.agent.v1`，已 import provider_plugin.proto），字段见 §5.4。
- 新增错误分类 `PROVIDER_PLUGIN_ERROR_ENROLLMENT = 12`（现有 enum 止于 11）；子原因链见 §5.5。

### 5.2 v1 绑定：双向 stdio + 注册时序（B2）

- token 经 **env** `PEERS_PLUGIN_ENROLLMENT_TOKEN` 注入（不进 argv；显式加入 env 白名单）。
- 新 SDK 在 peer 建立后、处理任何 `provider.*` 业务前，通过插件→Host 反向调用方法
  `plugin.enroll`（`Peer.Call`）。
- **消除注册竞态（B2 + R3-m2）**：扩展 `pluginruntime.ProcessConfig`，增加
  `HostHandlers map[string]pluginrpc.RequestHandler`（首选，构造 Peer 时即注入初始 handlers）
  或 `BeforeInitialize func(peer *pluginrpc.Peer) error` 钩子。注册必须发生在
  `go peer.Serve()`（supervisor.go:75）**之前**（或作为 `NewPeer` 的初始 handler 集），使
  “插件可能发出的首个 enroll 请求”在结构上必有 handler，而不是靠 -32601 重试兜底；
  `State.OnMethod` 仍保留给 `Start` 返回后的动态注册。SDK 侧对 `-32601` 的有限重试
  （3 次、指数退避）仅作纵深。
- Station 准入顺序（N3：enroll/initialize 并发完成闸门）：为该进程世代
  （generation）创建一次性 `EnrollmentGate`，把 `plugin.enroll` handler 作为初始 handler
  注入；supervisor 发出 `initialize` 后，插件可能在 initialize 处理中或紧随其后并发发起
  enroll（已逐行核对 `peer.go`：入站请求在容量 8 的信号量后独立 goroutine 执行、写锁不跨
  等待，嵌套反向 Call 不会死锁/耗尽）。**gate 等待点精确落在 `LoadProviderPlugin` 内
  `supervisor.Start` 返回之后、`Describe`（provider_plugin.go:98-108）与
  `registerModelProjections`（约 L133）之前**；runtime/model 两个返回分支（约 L89-96 的
  runtime 提前返回）都必须经过同一 gate。`gate.Wait(ctx, 10s)`：
  1. handler 调 `EnrollmentVerifier` 校验明文 token（哈希常量时间比较 + 状态/grace +
     installation 存在且可激活 + `(plugin_id, version, installation_id)` 绑定），通过则把
     声明身份写入 gate 并关闭；
  2. 激活序列取得 gate 身份后再做 `Describe` 比对，二者一致才注册 adapter/catalog/`ACTIVE`；
  3. 校验失败或超时：gate 以 typed error 结束，停止该世代进程并按 PPL-D05 退避，
     不注册目录、不接流量。
- **预算对齐（R3-m2）**：supervisor initialize 现有 10s 超时（supervisor.go:50-52,88）。
  若插件在 initialize handler 内嵌套 enroll，enroll 往返受 initialize 预算约束；因此 gate
  等待取 `min(10s, initialize 剩余预算)`，并让 SDK 尽快完成 enroll，避免两个 10s 叠加误判。
- **once 与世代隔离**：一个 gate 只接受首次成功 enroll；重复 enroll 返回幂等成功或
  `ENROLLMENT_INVALID`，不改变身份。每个进程世代持有独立 gate；旧世代 gate 随 stop 废弃，
  防止上一进程的延迟 enroll 批准新进程。实现为 `chan struct{}` + `sync.Once` + 不可变
  claim/error，等待侧用 `context.WithTimeout`。
- **依赖注入与分层（B3/N3 + R3-m8）**：端口 `EnrollmentVerifier`（`Verify(ctx, plaintext, claimed)
  (EnrollmentClaim, error)`）与 `EnrollmentGate` 工厂定义在 `service/providerplugin` 包
  （Activator 同包），实现在 `service`/`infrastructure/persistence`（token repo + `secret`
  KEK + 哈希）。`providerplugin` 已依赖 `persistence`，但**不得**反向 import `service`（避免循环）。
  在装配根 `agent.go:167-173` 构造 `NewManager(...)` 与 `NewPluginActivator(verifier, ...)`，
  透传到 `service.LoadProviderPlugin`/连接工厂与 supervisor 初始 handlers；`ActivationSpec`
  增 `Token`（及 gate 工厂）。`PluginActivator` 不再是空结构，单测用 fake verifier/gate。
  v3.2 无 `EnrollmentPolicy`（见 §4.4）。
- 失败归类见 §5.5（`enrollment_invalid/revoked/timeout/unsupported/unavailable`），进入
  PPL-D05 probing/degraded/退避；错误中绝不带 token/哈希/密文。
- **legacy 分支不等待 enroll**：以台账 `enrollment_required=false` 判定，不创建/不等待 gate，
  直接走现有 initialize/Describe，避免旧包每次多等 10s（MINOR）。

### 5.3 未来绑定：HTTPS enrollment（仅契约，v1 不开放路由）

- `POST /dashboard/api/ai/plugin-enroll`（无管理员会话、凭 token）：须在 authWrapper 显式
  allowlist、限流、TLS、nonce+时间戳防重放、短期 session 交换。v1 **不注册该路由**，
  避免暴露未加固网络面；随 PPL-D10 多副本/远端另案设计与 gate。

### 5.4 管理面 proto 合同（R3-M1，字段号冻结）

全部追加到 `model/domain/agent/provider.proto`（`peers_touch.model.agent.v1`），只做向后兼容
追加，不改既有字段号。

`ProviderPluginVersionInfo` 现有字段止于 12 `last_error`，追加：

```proto
enum ProviderPluginEnrollmentState {
  PROVIDER_PLUGIN_ENROLLMENT_STATE_UNSPECIFIED = 0;
  PROVIDER_PLUGIN_ENROLLMENT_LEGACY   = 1; // enrollment_required=false（manifest off/缺省）
  PROVIDER_PLUGIN_ENROLLMENT_PENDING  = 2; // required 但尚未成功 enroll
  PROVIDER_PLUGIN_ENROLLMENT_ENROLLED = 3; // 最近一次 enroll 成功且当前 active
  PROVIDER_PLUGIN_ENROLLMENT_REVOKED   = 4; // 无可用 active（被吊销/失效）
}
// 在 ProviderPluginVersionInfo 内追加：
bool enrollment_required = 13;
int64 enrolled_at_unix = 14;
ProviderPluginEnrollmentState enrollment_state = 15;
string last_error_reason = 16; // R4-M2：有界类别串 enrollment_<kind>，供 List/重启路径 i18n
```

状态由台账列 + token 派生（不持久化该 enum），唯一判定源是 `enrollment_required`：
`!enrollment_required → LEGACY`；required 且 `enrolled_at` 为空 → PENDING；
ENROLLED 需**同时**满足 `enrolled_at` 非空、存在 active token 且
`installations.last_enrollment_id == active_token.token_id`（轮换后旧 `last_enrollment_id`
指向 rotated 旧 token，此时若新进程尚未用新 token enroll，状态不应谎报 ENROLLED）；
否则 active 被吊销/轮换失效且无匹配 active → REVOKED。rotated grace 内、且运行世代仍用旧
token 时按 ENROLLED 展示宽限（以运行句柄/最近成功为准）。`last_error_reason` 直接透传持久化
类别串（如 `enrollment_revoked`），无错误为空；禁止放自由文本或秘密。

Token 元数据与四个 RPC：

```proto
message ProviderPluginEnrollmentTokenInfo {
  string token_id = 1;
  string token_prefix = 2;   // 仅展示前缀，如 ppet1_t_9f3c…（不含 secret）
  string status = 3;         // 取值域固定为持久化小写串 active | rotated | revoked（对齐 DB，勿再做数字映射）
  string plugin_id = 4;
  string version = 5;
  string installation_id = 6;
  int64 created_at_unix = 7;
  int64 last_used_at_unix = 8;
  int64 grace_until_unix = 9;
  int64 revoked_at_unix = 10;
  string key_version = 11;
}
message IssueProviderPluginEnrollmentTokenRequest {
  string installation_id = 1; // 优先
  string plugin_id = 2;       // 与 version 一起用于定位
  string version = 3;
}
message IssueProviderPluginEnrollmentTokenResponse {
  ProviderPluginEnrollmentTokenInfo token = 1;
  string plaintext_token = 2; // 仅本次响应；无 active 时签发，no-store
}
message RotateProviderPluginEnrollmentTokenRequest {
  string installation_id = 1;
  string plugin_id = 2;
  string version = 3;
}
message RotateProviderPluginEnrollmentTokenResponse {
  ProviderPluginEnrollmentTokenInfo token = 1; // 新 active 元数据
  ProviderPluginEnrollmentTokenInfo previous = 2; // 旧 rotated（含 grace_until）
  string plaintext_token = 3; // 仅本次响应
}
message ListProviderPluginEnrollmentTokensRequest {
  string installation_id = 1;
  string plugin_id = 2;
  string version = 3;
  bool include_rotated = 4; // 默认 false 只回 active/revoked 摘要；排障时可含 rotated
}
message ListProviderPluginEnrollmentTokensResponse {
  repeated ProviderPluginEnrollmentTokenInfo tokens = 1;
}
message RevokeProviderPluginEnrollmentTokenRequest {
  string token_id = 1;          // 优先
  string installation_id = 2;   // 或吊销该世代 active
  string reason = 3;
}
message RevokeProviderPluginEnrollmentTokenResponse {
  ProviderPluginEnrollmentTokenInfo token = 1;
}
```

- List/Info **永不**返回 `plaintext_token/token_hash/token_ciphertext`；`token_prefix` 只含
  tokenId 与固定前缀。
- 路由沿用现有 ai plugin admin endpoint 风格（super/admin 会话），在 provider service 增加
  四个 unary；错误用既有 `ErrorResponse` 结构与 gRPC/HTTP 状态映射（Issue 撞 active →
  `FAILED_PRECONDITION`/409）。

### 5.5 类型化 enrollment 错误链（R3-M6）

不新增插件运行状态（`enrolling` 只是 PROBING 内的子阶段；失败仍走 PROBING→FAILED 与既有
状态机，避免枚举/CAS/UI 膨胀）。定义类型化错误并打通四层：

```go
type EnrollmentErrorKind string
const (
    EnrollmentInvalid     EnrollmentErrorKind = "invalid"
    EnrollmentRevoked     EnrollmentErrorKind = "revoked"
    EnrollmentTimeout     EnrollmentErrorKind = "timeout"
    EnrollmentUnsupported EnrollmentErrorKind = "unsupported"
    EnrollmentUnavailable EnrollmentErrorKind = "unavailable" // KEK/存储/解密
)
type EnrollmentError struct { Kind EnrollmentErrorKind; Reason string } // 实现 Error/Is
```

1. **领域/服务**：verifier/gate 返回 `*EnrollmentError`；
2. **持久化类别**：在 `categoryFromError`（projection.go:71-97，现靠文本子串匹配、未命中落
   `spawn_failed`）**最前面**加 `errors.As` 类型断言，映射到新字符串类别
   `enrollment_invalid / enrollment_revoked / enrollment_timeout / enrollment_unsupported /
   enrollment_unavailable`（迁移常量加在 `provider_plugin_installation.go:39-52`）；
3. **proto 映射**：`toProtoErrorCategory` 把上述类别统一映射到
   `PROVIDER_PLUGIN_ERROR_ENROLLMENT = 12`，并在错误详情/`last_error` 携带 kind（不含秘密）；
4. **前端/i18n**：`web/src/api/providerPlugins.ts` 的 `ProviderPluginErrorCategory` 镜像加
   `ENROLLMENT=12` 与 kind→locale key 映射；`packages/locales/{en,zh-CN}/dashboard.json` 增
   `providerPlugin.error.enrollment.*`，跑 locale parity；Dashboard 据 kind 给“token 无效/已
   吊销/超时/包不支持/密钥不可用”的可操作文案。补单测证明普通 `fmt.Errorf` 不会被误归类。

## 6. 凭据与配置交付（D11-D5，M4）

- 上游凭据（LLMBox `bytecloud_jwt/sk-`）仍管理员配置、加密存储，按请求 `Connection` 下发；
  enroll 响应**不**携带秘密，也不含单一 `connection_id`（同一 `plugin:<id>` 可对应多条
  Provider 记录）。enroll 仅返回 `installation_id` 与 `config_version` 供审计/缓存。
- D11 **不解决**上游 JWT 短过期；这是独立的上游凭据生命周期问题（服务账号/refresh grant）。
  今天 data-plane 的 500/502 即该问题，不应被误记为 token 改造已修复。

## 7. 数据模型（详见 data-model.md 增补）

新表 `agent_provider_plugin_enrollment_tokens`：

| 列 | 类型 | 说明 |
|---|---|---|
| `token_id` | text PK | `t_<12hex>`（不含 `ppet1_` 前缀；前缀仅在明文/展示层） |
| `token_hash` | text NOT NULL UNIQUE | `sha256(secret)`，校验/去重 |
| `token_ciphertext` | text NOT NULL | `secret.Envelope` JSON（KEK AEAD），供重启 unseal 注入（N1） |
| `key_version` | text NOT NULL | 对齐 `Envelope.KEKVersion`（不另造 v1，R3-M5） |
| `plugin_id` / `version` | text NOT NULL | 绑定 |
| `installation_id` | uuid/varchar(36) NOT NULL | 世代行；类型与安装表 `id`（PG uuid、GORM varchar(36)+go uuid）兼容（R3-m6） |
| `scopes` | jsonb | 默认 `["plugin.enroll"]` |
| `status` | text | active/rotated/revoked 三态（无 grace 态） |
| `created_by` | text | 签发管理员 ptid；auto-mint 为 `system:install` |
| `created_at/last_used_at/rotated_at/revoked_at/grace_until/expires_at` | timestamptz | 生命周期；`expires_at` 可空、v1 不写 |
| `revoke_reason` | text | |

索引/约束：`UNIQUE(token_hash)`；`(plugin_id,version,status)`；`(installation_id)`；
**部分唯一索引** `(installation_id) WHERE status='active'`（每世代至多一个 active，N2）。
轮换写顺序见 §4.2。GORM `AllModels()` + 幂等 Go 索引迁移 + `migrations/019_...sql`（Up/Down）
三方一致。

台账增补 `enrollment_required bool NOT NULL DEFAULT false`、`enrolled_at timestamptz`、
`last_enrollment_id text`（存最近成功 enroll 的 `token_id`，即 `enrollment_id`）。全新
required 世代安装事务内即有 active token；Reconcile 复用密文 unseal，不重新签发。

## 8. 兼容与迁移（D11-D6）

- 协议：`initialize` protocol 协商维持 v1 线方法集合，新增 `plugin.enroll` 为可选方法；
  新 SDK 声明支持 enroll。
- 策略（唯一判定源见 §4.4，二态）：
  - 新安装且 manifest `enrollment.mode=required` → `enrollment_required=true`，同事务 mint
    token、建 gate 并等待 enroll。
  - 既有世代（two / one-slave 已装的 0.1.0 旧包，manifest 无 enrollment 字段=`off`）→
    `false` + `legacy_local`，不 mint token、不等待 enroll，Dashboard 标记“legacy 准入，建议
    重装升级”。
  - LLMBox 升级 SDK、重打包为**新版本号**（禁止复用 0.1.0 同哈希；manifest 声明
    `enrollment.mode=required`），在 Profile two 完成「Rotate 明文→enrolled→发现/生成→
    吊销后重启被拒→Rotate→Restart 恢复」正式 Gate 后，该 required 版本即作为舰队升级目标。
- 不提供“全局关闭认证”开关，也不做服务端强制策略（v3.2 移除 EnrollmentPolicy）；过渡按
  世代可观测、可收敛。

### 8.1 legacy 收敛判据（N4 + R3-m5）

legacy 不得永久旁路，收敛以可验证条件为准（不设日历期限，Q3 据此关闭）。**legacy 计数口径**：
只统计 **live 世代**——安装台账状态 ∈ `probing/active/degraded` 且 `enrollment_required=false`
的行；`disabled/failed/staged` 与已卸载行不计（disabled 是临时停用，恢复时仍会升级）。

1. LLMBox `required` 新版本（0.2.0）在 Profile two 通过上述完整 exact-source Journey（含吊销后
   **重启**被拒、Rotate 后**显式 Restart** 恢复、KEK 重启 unseal；轮换本身不重启已运行进程），
   作为目标形态发布门槛；
2. 该 required 版本发布并成为舰队升级目标后，llmbox 所有新安装/升级即 `enrollment_required`，
   安装事务内 auto-mint；不再新增任何 legacy 免 enroll 启动分支的使用面；
3. Dashboard 对 legacy live 世代显示显式「legacy 准入模式」标识与计数，并提供「升级到
   enrollment」动作（升级 required 包 + 自动/手动 token + Restart）；legacy 计数进入舰队
   就绪快照/验收快照；
4. 当全部受管 Profile 的 LLMBox live 世代均为 required 且 **legacy live 计数为 0**，
   在随后一个大版本移除 Station 内的 **legacy 免 enroll 旁路**（`enrollment_required=false`
   时跳过 gate 的分支）与仅依赖 Describe 的隐式准入路径。注意：现有源码并不存在
   `credential_path`/“写密码到 plugin.json”的运行时路径（R3-m5 已核实），故移除对象是
   **legacy 启动分支本身**；而 peers-plugins provision 脚本里的 Dashboard 管理员密码四步属于
   控制面自动化，归 Q5/D12「部署自动化凭据」独立决策，不在本判据内。

### 8.2 v1 交付面（Q4 裁定）

Q4 裁定本期同时交付 **API + Dashboard 最小控件**：插件详情/安装区的「Enrollment tokens」
列表（前缀/状态/签发与最后使用时间）、「签发/轮换 token」（明文仅在同步响应展示一次 +
复制，`no-store`）、「吊销」（二次确认），以及 `enrollment_state`/legacy 徽标与计数。
安装作业本身**不**展示 token（R3-M2）；受管启动由 Manager 自动注入。文案走
`packages/locales`，`web/src` 改动后重建并提交 `web/dist`。完整轮换策略/审计导出/事件流
不在本期。

## 9. 安全分析与泄露面（按 M1/MINOR 补全）

- token ≥256bit；持久化同时保存随机哈希（登录校验/查重）与 KEK AEAD 密文（受管重启还原
  注入），常量时间比较；明文仅签发响应一次；日志/错误/证据/截图全链路脱敏 `ppet1_*`。
- 泄露面：env 对同 UID 子进程可见，同 UID 可读 `/proc/<pid>/environ`；core dump 可能含 env；
  因此 token 不是对抗同 UID/host 敌手的边界，需配合 `core_pattern`/容器隔离与文件权限
  （记录为后续加固，不在 D11 宣称已解决）。不进 argv/compose 打印/作业结果。
- 重放/跨代：stdio 私有管道 + 绑定校验；HTTP 绑定时强制 nonce/时间戳。token 非一次性，
  崩溃重启复用是预期。
- 吊销：持久化 + spawn 校验 + 运行句柄 stop；grace 懒过期。
- 隔离：单插件 enroll 失败不影响其它插件/Agent（PPL-D05）。

## 10. 质量结果与验收 Gate

- Go 单测（`-race`）：token 生成/定长解析/哈希/常量时间校验；Issue/Rotate/Revoke + grace
  懒过期；Issue 遇 active 返回 409、Rotate 单事务避开部分唯一索引；enroll 成功/错 token/
  跨代/吊销/超时/不支持/KEK 不可用；**enroll handler 在 `Serve()` 前注册的竞态测试**；
  gate 等待点与预算；Manager 仅 enroll 后 ACTIVE；revoke→stopHandle；Reconcile 用密文 unseal
  复用同一 token；**卸载后 token 终结且旧 token enroll 被拒**；deactivate/disabled 世代 token
  被台账状态拒绝、回滚 probing 后可复用；legacy 不等待；required 无 token/缺 KEK fail-closed；
  manifest `enrollment.mode` lint（off/required、未知枚举拒绝、不污染 capabilities 白名单、
  required 但运行时不支持→UNSUPPORTED）；installation 级 Revoke 同时终结 grace rotated；
  `last_error_reason=16` 透传 kind；typed error→类别→code12 映射且普通 error 不误分类；
  RecordAudit 被调用且不含秘密。
- KEK/AAD：Seal/Open 使用固定五元组往返；`key_version` 与信封一致；mismatch/解密失败
  fail-closed。
- SDK 单测：新 SDK 发 `plugin.enroll`；无 token/被拒不进入业务；`-32601` 重试。
- 安全：token 不入 argv/日志/证据/作业 DTO；管理端点 Actor JWT 403；List 不含 hash/密文/明文；
  审计无秘密；`token_ciphertext` 为信封 JSON。
- Journey 扩展（peers-plugins）：Dashboard/Rotate 同步取得明文（一次）→ 新包 `ENROLLED` →
  发现+生成 PASS → **吊销后显式重启被拒**（`enrollment_revoked`/code12）→ Rotate 取新明文 →
  **显式 Restart 恢复** → 卸载后旧 token 拒绝。另加 **KEK 硬门**：mint→重启 Station→
  Reconcile unseal→enroll 成功（Profile two 与本地 `make station` 各一次 exact-source）。
- Profile two exact-source 复跑 `panel-lifecycle` + `data-plane` 全绿；治理四门
  （acceptance-validate / module-governance / document-index / diagram-render）+
  proto 生成 + dashboard tsc/vitest + locale parity + `web/dist` 重建一致性。

## 11. 备选方案

- 继续管理员密码自动化：被 Owner 否定；且 B1 证明 token 不覆盖控制面四步，控制面自动化需另案。
- 独立插件管理账号/第二登录平面：D02 已否；token 仅限 enroll。
- 直接 HTTPS 自注册：依赖 D10，先冻结契约。
- 把 `bytecloud_jwt` 当插件 token：信任域错误且过期。
- 维持纯 spawn 信任：不满足启动准入/吊销/未来独立形态。

## 12. 对既有决策的影响

- **PPL-D02**：澄清边界，不推翻；安装/管理仍 admin，token 非管理凭证。
- **PPL-D05**：enroll 作为 PROBING 的子阶段，新增 `enrollment_*` 失败类别与错误码 12（kind 经 `last_error_reason=16` 透传）；**不新增插件状态枚举**；退避/预算复用 D05。
- **PPL-D09**：token 元数据持久化、明文不入作业结果。
- **PPL-D10**：enroll 契约为远端/集群预留；v1 单副本。
- 新增 **PPL-D11**（decisions.md，状态随评审更新）。

## 13. 问题裁定状态（v3.2）

- **Q2（设计默认，待用户确认）**：轮换 grace 默认 10 分钟；v1 token 不设 `expires_at`
  （长期受管进程需持久凭据，吊销/轮换即失效手段），`expires_at` 列保留为可空以备未来。
- **Q3 已裁定（N4）**：不设日历期限，改用 §8.1 的可验证收敛判据（two Gate 通过 → 新安装
  默认 required → legacy 计数为 0 → 下一 major 移除写入路径）。
- **Q4 已裁定**：本期交付 API + Dashboard 最小签发/列表/吊销控件（§8.2）。
- **Q5（保留，需独立决策）**：是否单独立项“部署自动化凭据”（受限 scoped deploy token）以
  让 CI/Agent 无密码完成安装/连接/授权；这会部分扩展 D02，需要独立产品/安全决策，不纳入
  PPL-D11。
- **Q6（N1 衍生，实现期确认）**：KEK 复用 `NewEnvKEKProvider` 的现有密钥来源；需确认其在
  Profile 部署中稳定可解密（同一 KEK 跨重启），否则密文列无法还原注入。实现时以 Profile
  既有 secret 配置为准并补重启解密测试。
