# UEA 数据模型与契约（Data Model）

> **Status**: Draft · 目标态契约
> 本文定义扩展架构的规范对象、身份语法、状态机与跨端契约根。proto-first：跨端语义最终落在 `model/domain`；本文是模型设计，字段在实现阶段按 proto-first 落 `*.proto`，不手改生成码。

## 1. 对象模型

```text
ExtensionPoint 1──* Contribution *──1 Plugin
Plugin 1──* RuntimeAdapter            # 复合包可多绑定（skill B0 + mcp B2 + …）
Plugin 1──* Composition               # 跨 EP 装配（如 Bot = channel + agent + binding）
Plugin 1──* Installation
Installation 1──* Binding            # 渠道/Provider 的账号或租户连接
ExtensionPoint 1──* BindingContract  # (EP,binding) 维度的 trustTier/contract/失败语义
```

- **ExtensionPoint（EP）**：宿主拥有的类型化接缝。
- **Contribution**：插件对 EP 的一条供给，绑定到一个具体 binding。
- **Composition**：把多个贡献装配成一个产品形态（Bot、研究 Agent）；它是装配关系，不是新插件类型/新 EP。
- **Plugin / Package**：分发与信任单元，可含多个 RuntimeAdapter。
- **Installation**：某 Host（Device/Station）上某插件版本的一次安装实例；**安装态权威在 Host**。
- **Binding**：进程类插件与外部账号/租户的连接（一安装可多 binding）。

## 2. 身份语法

| 身份 | 语法 | 示例 | 权威 |
|---|---|---|---|
| EP ID | `ep.<domain>.<name>`，kebab | `ep.agent.tool` | EP Registry |
| Plugin ID（商业） | 反向域名/点分 kebab，官方 `peers.` | `peers.lark-channel` | Catalog |
| Runtime ID | `^[a-z0-9-]{2,64}$`（沿用 channel 现状，禁点） | `lark` | 执行面 |
| Material ID | kind-first（Atlas 语法） | `external-service.channel.lark` | design-registry |
| Installation ID | Host 生成 UUID/ULID | `inst_01J…` | Host |
| Contribution ID | `<pluginId>/<point>/<local>` | `peers.research/ep.agent.skill/web` | 插件+Host 校验 |

映射记录（不保留 active alias）：

```json
{ "pluginId": "peers.lark-channel", "runtimeId": "lark",
  "materialId": "external-service.channel.lark", "migration": { "from": "lark" } }
```

## 3. ExtensionPoint 描述符

```jsonc
{
  "id": "ep.channel.adapter",
  "owner": "station.channel",
  "domain": "channel",
  "kind": "process-adapter",
  "access": "partner",                 // internal | partner | open
  "cardinality": "many",               // single | many | single-active
  "contract": { "schema": "peers.channel.v1", "messages": ["BindingStartRequest", "DeliveryRequest", "NormalizedInboundEvent"] },
  "bindingContracts": [
    { "binding": "stdio-jsonrpc", "trustTier": "L2",
      "contractRef": "peers.channel.v1", "allowedCapabilities": ["messaging.send","messaging.receive","messaging.longconn"],
      "requiresConsent": true, "failureSemantics": "reject-load-on-version-mismatch" }
  ],
  "lifecycle": "supervised-process",
  "curation": { "placement": "managed-zone", "quota": 0 }
}
```

不变量：没有 contract/owner/至少一个 bindingContract 的 EP 不得注册；信任级挂在 `(EP,binding)`；EP 契约变更走语义版本与兼容窗。`cardinality=single-active` 表示多贡献可并存但仅一个激活（默认模型/主题）。

## 4. Plugin 清单（`peers.plugin/v1` 规范投影）

```jsonc
{
  "schema": "peers.plugin/v1", "opp": "1",
  "id": "peers.lark-channel", "version": "1.4.0",
  "name": { "zh-CN": "飞书渠道", "en-US": "Lark Channel" },
  "category": "agent",                 // 商店口径仍仅 applet|agent（D-22）
  "plane": "station-adapter",          // consumer-store|agent-component|station-adapter|kernel-config
  "kind": "channel",                   // 决定默认绑定
  "visibility": "admin",               // public|team|admin
  "platforms": ["linux/amd64","darwin/arm64"],
  "minHostVersion": "0.6.0",
  "contributes": [
    { "point": "ep.channel.adapter", "id": "lark",
      "payloadRef": "adapter/channel.json",
      "capabilities": ["messaging.send","messaging.receive","messaging.cards"],
      "permissions": [{ "id": "credential.lark", "risk": "high" }] }
  ],
  "runtimes": [
    { "binding": "stdio-jsonrpc", "protocol": { "min": 1, "max": 4 },
      "entry": { "linux/amd64": { "path": "bin/lark", "args": [] } } }
  ],
  "composition": { "bot": { "channel": "ep.channel.adapter/lark", "agent": "agent-profile:research" } },
  "configSchema": { },
  "integrity": { "algorithm": "sha256", "manifest": "signature/integrity.json" },
  "signature": { "algorithm": "ed25519", "keyId": "peers-official-2026q4" },
  "materialId": "external-service.channel.lark"
}
```

约束：`category/plane/kind` 必须自洽；`contributes[].point` 必须是已注册 EP；所有 `payloadRef/path` 包内相对且进入完整性哈希；禁止任意 shell 安装指令。

## 5. 安装记录与状态机

### 5.1 状态

```text
Discovered → Fetched → Verified → Linted → ConsentRequested → Consented
→ Materialized → Registered → Enabled ⇄ Disabled
Enabled → (health fail) → Degraded → (restart budget) → Running
任何阶段失败 → Failed(retryable|rejected) → 回滚上一稳定 Revision
Revoked（签名吊销/下架）→ 禁用高危能力 → Uninstalled
```

### 5.2 安装记录

```jsonc
{ "installationId": "inst_…", "pluginId": "peers.lark-channel", "runtimeId": "lark",
  "version": "1.4.0", "revision": "sha256:…", "source": "git-tap|signed-catalog|station-store|local-dir",
  "trust": { "signedBy": "peers-official", "signatureValid": true },
  "consent": { "scopes": ["messaging.send","credential.lark"], "decidedAt": "…", "version": 3 },
  "state": "running", "contributionHandles": ["…"], "bindingIds": ["bnd_…"],
  "configVersion": 7, "rollbackRevision": "1.3.2", "updatedAt": "…" }
```

Channel 现状四态 `registered/active/failed/disabled` 是目标状态机的子集投影；签名/consent/完整态为待补能力（见 integration）。

**权威分布**：目录/版本/签名信任归源与 Station 目录服务；上述 Installation 记录由**运行所在 Host** 持有为本地 SoT（Desktop 即 Rust `records.json`，与在途 `plugin_sources` M1 同一安装内核），Station 仅聚合跨设备视图。两端不得互相覆盖安装态。

### 5.3 统一生命周期总览（主状态 + 绑定子状态）

安装主状态机是唯一的「插件级」生命周期；各绑定的运行实例状态是 `Running` 之下的**子状态机**，由对应 Supervisor 拥有并上报，不另立插件级状态。

```text
插件级（Installation，Host SoT）
Discovered → Fetched → Verified → Linted → Consented → Installed
          → Registered → Enabled ⇄ Disabled
                              │
                              ▼
                          Running（绑定子状态，见下表）
                              │ health fail
                              ▼
                          Degraded ──退避重启(replay)──▶ Running
                              │ 预算耗尽/不可恢复
                              ▼
                          Failed(retryable|rejected) → 回滚上一 Revision / Disabled
Revoked(签名吊销) → 禁用高危能力 → Uninstalled（对称注销）
```

`Enabled` 表示「已授权且期望运行」；`Running/Degraded` 是该期望在具体绑定上的实况。`Disabled` 保留安装与数据但停止所有绑定。

| 绑定 | Running 下的子状态（权威下层文档） | 关键转换/回收 |
|---|---|---|
| B0 声明式 | Indexed → Published（可查询） | 清单热更新；无进程；禁用即从注册表摘除 |
| B1 Applet/Storefront | `loading→active⇄paused→suspended→destroyed`（[applet data-model §7](../../platform/applet-runtime/data-model.md)、[applet-lifecycle §3](../../platform/applet-runtime/applet-lifecycle-architecture.md)） | validated 前不建 Runtime；loading 超时；LRU/TTL/内存压力回收；session 失效 |
| B2 Channel | `registered/active/failed/disabled` + binding 维度（[channel catalog/runtime](../../../../apps/station/app/subserver/channel/service/catalog.go)） | initialize/health、bindingStart/Stop、崩溃指数退避重启并重放 binding |
| B2 Provider/Runtime | `enrolling→ready→executing→idle` + heartbeat（[provider lifecycle](../../domains/agent/provider-plugin-lifecycle/README.md)、enrollment-token） | enroll 一次性 token、心跳、凭据轮换、Cancel/超时 |
| B2 MCP | `disconnected→connecting→connected→tools-listed` | 标准 MCP 握手/健康/重连；工具经审批 |
| B3 SPI | loaded→active→unloaded（进程内，随宿主） | 高信任、版本/ABI 协商；宿主关闭即卸载 |

规则：

- 插件级状态迁移必须持久化到 Host 安装记录；绑定子状态是运行时投影，可不持久化（Channel binding 需可重放的除外）。
- 一个插件多绑定时，整体 `Running` 取最差健康（任一关键绑定 failed → Degraded），但非关键绑定失败不拖垮全部（如 MCP 断连不影响 B0 文案）。
- 所有绑定共用取消/超时/幂等/错误 kind 语义（§6、design §8）。
- 下层四份生命周期文档继续作为各自子状态的字段/时序真源；UEA 只定义主从映射，不复制细节。

## 6. 线契约（按绑定）

- **B0 内容**：贡献即数据；注册表查询返回版本化条目；Host 负责 schema 校验与渲染。
- **B1 Applet**：复用 Applet Bridge/Capability Gateway 契约（独立版本）。
- **B2 OPP-RPC**：NDJSON JSON-RPC 2.0 over stdio；帧 ≤4MiB；`initialize/health/shutdown` + EP 方法；错误 `{code,message,data:{kind,retryable,field?}}`；`protocol_min/max` 求交。
- **B2 Runtime gRPC**：`runtime_plugin.proto`（Describe/Execute/Cancel + Event/Approval/Hook/ReadNativeOutput）。
- **B2 MCP**：标准 MCP；工具经 `agent.tool` EP 投影并纳入审批。
- **B3 SPI**：稳定 SDK/ABI + 版本协商；同进程高信任，单独 ADR。

统一运行语义：`requestId+sequence` 顺序与去重、`$/cancelRequest`/Cancel、幂等键、退避重试（仅 retryable）、有界队列与 Busy、资源分块（现状 512KiB chunk / 32MiB 上限）、配置 `configVersion` 通知、SecretRef/短期凭据。

## 7. 版本与兼容

- EP 契约 semver：major 破坏兼容（删除/改语义），minor 加可选字段/方法。
- 插件声明 `minHostVersion` 与 EP `protocol` 区间；Host 取交集，无交集拒载。
- 兼容窗 N/N-1；active source 不保留 alias/双词汇，身份迁移一次性原子完成。

## 8. 与 Material Atlas 的数据衔接

注册表分片以 `federated` 模式从清单/EP 声明/proto/methods 生成实体；T1 补身份证。实体关系：插件 `partOf` 平面、贡献 `implements` EP 契约、能力 `realizes` requirement、Gate `verifiedBy`。运行时状态（running/health/lease）不进物料图谱，只进运行台账/证据。
