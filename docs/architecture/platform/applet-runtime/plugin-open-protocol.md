# 插件开放协议规范（Plugin Open Protocol, OPP）

> **Status**: Draft（待评审）
> **Version**: v0.2（经多轮自检与独立评审，修正实现状态与方向）
> **Created**: 2026-12-12
> **Owner**: Architecture Team × Agent / Station / Desktop
> **Module**: `model/domain/{channel,provider_plugin,runtime_plugin}`、`packages/sdk/go/{pluginrpc,provider,runtime}`、`apps/station/app/subserver/channel`、`applet-runtime`
> **Related**: [plugin-product-landscape.md](./plugin-product-landscape.md)、[agent-plugin-package-capabilities.md](./agent-plugin-package-capabilities.md)、[applet-git-source.md](./applet-git-source.md) §13–15、[material-atlas README](../../engineering/material-atlas/README.md) / [id-contract](../../engineering/material-atlas/id-contract.md)

---

## 0. 目标与范围

定义 Peers 对外的**插件开放协议（OPP）**：第三方按同一套身份、清单、分发、安装、授权、传输、错误与安全规则生产插件；Bot/Lark 等渠道、Provider/运行时适配器、Skill/MCP/知识/Agent 包、Applet 都在协议族内取绑定。

OPP 是**运行与分发协议**；它必须同时接入 Peers 的**物料架构（Material Atlas）**获得稳定身份、身份证、BOM 与验收追溯，但物料化不是 OPP 的全部（见 §14）。

协议分三层，不强行合并运行时：

1. **OPP-Package（包与分发）**：声明式文件包、清单、签名、来源、完整性、安装生命周期。适用 Applet、Agent、Skill、Knowledge、Workspace 预设。
2. **OPP-RPC（进程传输）**：外部可执行插件的双向 stdio NDJSON JSON-RPC 2.0。适用 Channel/Bot 连接器、CLI 运行时适配器。
3. **OPP-Runtime（Agent 执行）**：宿主与原生 Agent 运行时之间的 gRPC/proto 执行、事件、审批、Hook。

MCP 作为外部标准协议被引用（不重定义）；Applet 走 Lynx Bridge/Capability Gateway；A2A 是 Agent 间协议，不属于插件安装面。

### 0.1 实现状态标记约定

- `[已实现]`：peers-applet 当前代码确有，附锚点。
- `[部分实现]`：有骨架/局部，但与目标协议有差距。
- `[提案]`：本规范新增的目标设计，尚未实现。

---

## 1. 设计原则

1. **一个商业身份，多种载荷**：包有全局唯一 `id` 与版本；`plane` 决定治理平面，`kind/transport` 决定执行适配。
2. **统一治理平面，分治执行平面**：源、信任、目录、记录、consent、审计统一；进程模型、沙箱、运行时 owner 分治。
3. **Host 掌握强制权**：清单是能力上限；授权、路径、网络、进程、密钥由 Host 强制执行，插件自律不是安全边界。
4. **默认拒绝、最小授权、逐项 consent、可撤销**。
5. **协议可演进**：`schemaVersion`（清单）与 `protocol`（线协议）双版本协商，保留 N/N-1 兼容窗。
6. **失败可观测、可重试、可回滚**：统一错误模型、幂等键、收据、对称卸载。
7. **复用成熟协议**：工具走 MCP，原生 Agent 事件对齐 Codex/Claude，渠道走 OPP-RPC，UI 走 Applet Bridge。
8. **协议对象即物料**：每个跨层协议、包、方法、能力都能在 Material Atlas 有稳定物料身份与追溯（§14）。

---

## 2. 协议族与版本

| 子协议 | 载体 | 版本 | 状态 |
|---|---|---|---|
| OPP-Package 清单 | `plugin.json`（`peers.plugin/v1`） | schema `1` | D-22 冻结商店两类口径 |
| OPP-RPC 帧/握手 | NDJSON JSON-RPC 2.0 over stdio | host 讲 `protocol 1..4` | `[已实现]` `packages/sdk/go/pluginrpc/wire.go` |
| Channel 方法契约 | OPP-RPC method + `model/domain/channel/channel.proto` | proto schema 随仓库 | `[部分实现]` 方法名 + 106 条内部 message，未对外版本化导出 |
| OPP-Runtime | `runtime_plugin.proto`（peers.runtime_plugin.v1） | `DescribeRequest.protocol` | `[已实现]` 消息契约 |
| Provider 协议 | `provider_plugin.proto` + stdio enroll | `sdk_protocol` | `[已实现]` |
| Channel 包清单 | `channel/pluginpkg` Manifest | `schemaVersion=1` | `[已实现]` |
| MCP | 标准 stdio/http/sse | 上游 | 引用 |
| Applet Bridge | Lynx Bridge + Gateway | applet contract 版本 | 独立契约 |

`[提案]` 所有清单与握手带 `opp: "1"` 主版本；OPP major 允许不兼容，minor 只加可选字段/方法。

---

## 3. 身份模型：商业 ID、运行时 ID、物料 ID 双轨/三轨

历史上存在三套标识，必须显式映射而非混用：

| 标识 | 语法 | 例子 | 用途 | 现状 |
|---|---|---|---|---|
| 商业包 ID（OPP-Package） | 点分 kebab，`^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$`，官方 `peers.` 前缀 | `peers.lark-channel` | 商店、目录、安装记录、跨端 | `[提案]` 统一 |
| 运行时/插件 ID（OPP-RPC/channel） | 2–64 位小写字母/数字/连字符，**禁止点** | `lark` | 进程、`RunningState`、channel 主键 | `[已实现]` `pluginpkg/manifest.go`；官方包 `id:"lark"`，且 `plugin_authentication.go` 硬编码 `RunningState("lark")` |
| Material ID（Atlas） | kind-first 点分 DNS 式 | `external-service.channel.lark` | 图谱/身份证/验收追溯 | `[提案]` 映射，见 §14 |

### 3.1 调和 category 与 D-22

D-22 冻结**商店 `category` 仅 `applet | agent`**。协议不得新增商店 category。渠道/Provider 通过正交字段表达：

```jsonc
{
  "schema": "peers.plugin/v1",
  "id": "peers.lark-channel",
  "category": "agent",          // 商店口径：渠道在 C 端不单独成 Tab；其“Bot 能力”归入 Agent 生态
  "plane": "station-adapter",  // consumer-store | agent-component | station-adapter | kernel-config
  "kind": "channel",           // applet-ui | agent-bundle | skill | mcp | knowledge | hook-command | workspace-preset | channel | provider
  "runtime": { "transport": "stdio-jsonrpc", "protocol": { "min": 1, "max": 4 } }
}
```

- `category` 决定商店 Tab 与主动词；`plane/kind` 决定治理平面与执行适配。
- Channel/Provider 即使 `category=agent`，也不在消费者商店默认露出，由 `plane=station-adapter` 与 `visibility: admin|team|public` 控制（见 §4）。
- 对既有 channel manifest（`schemaVersion:1, id:"lark"`）提供**适配层**：导入时映射 `runtime.id=lark`、`opp.id=peers.lark-channel`；active source 不保留 alias，按 Material Atlas「no legacy」原则安排一次性原子迁移（含硬编码 `"lark"` 改为按 `providerKind`/记录解析）。

---

## 4. OPP-Package：清单与内容协议

### 4.1 目录布局

```text
<package-root>/
├── plugin.json                 # 唯一清单
├── plugin.schema.json          # 可选 configSchema
├── README.md / CHANGELOG.md / icon
├── signature/{manifest.sig,integrity.json}
├── applet/                     # category=applet
├── agent.json                  # category=agent
├── skills/<name>/SKILL.md
├── mcp/<name>.json
├── knowledge/<id>/
├── hooks/hooks.json
├── commands/*.md
├── workspace/                  # Workspace 预设（scaffold + AGENTS.md 模板）
└── adapter/                    # channel/provider：可执行入口与协议声明
```

### 4.2 `plugin.json` 字段 `[提案定稿]`

```jsonc
{
  "schema": "peers.plugin/v1",
  "opp": "1",
  "id": "peers.research-agent",
  "name": "研究助手",
  "displayName": { "zh-CN": "研究助手", "en-US": "Research Agent" },
  "version": "0.1.0",
  "description": { "zh-CN": "…", "en-US": "…" },
  "authors": [{ "name": "Peers", "url": "https://…" }],
  "homepage": "https://…",
  "repository": { "type": "git", "url": "ssh://…", "ref": "v0.1.0" },
  "license": "MIT",
  "keywords": ["research"],
  "category": "agent",
  "plane": "consumer-store",
  "kind": "agent-bundle",
  "visibility": "public",          // public | team | admin
  "platforms": ["desktop", "mobile"],
  "minHostVersion": "0.6.0",
  "capabilities": ["read", "network"],
  "permissions": [
    { "id": "network", "scope": "egress", "risk": "medium", "description": { "zh-CN": "访问研究站点" } }
  ],
  "agent": {
    "entry": "agent.json",
    "skills": [{ "id": "web-research", "path": "skills/web-research/SKILL.md" }],
    "mcpServers": [{ "id": "github", "path": "mcp/github.json", "transport": "stdio" }],
    "knowledge": [{ "id": "peers-arch", "path": "knowledge/peers-arch/", "manifest": "knowledge.json" }],
    "hooks": [{ "path": "hooks/hooks.json" }],
    "commands": [{ "path": "commands/research.md" }],
    "workspace": { "kind": "git-repo", "scaffold": "workspace/scaffold/",
      "instructionFile": "AGENTS.md", "defaultBranch": "main", "readOnly": false,
      "skills": ["web-research"], "mcpServers": ["github"],
      "toolsProfile": { "allow": ["shell.exec", "file.read", "file.write", "git.*"], "deny": [] } }
  },
  "runtime": {
    "transport": "stdio-jsonrpc",
    "protocol": { "min": 1, "max": 4 },
    "entry": { "linux/amd64": { "path": "bin/plugin-linux-amd64", "args": [] } }
  },
  "install": {
    "filesystem.copy": [{ "from": "scaffold/", "to": "${workspace}/" }],
    "config.seed": [{ "key": "search.mode", "value": "auto" }],
    "mcp.register": ["github"]
  },
  "configSchema": { },
  "provenance": { "source": "git-tap", "sourceFormat": "peers" },
  "material": { "id": "external-service.agent.research", "card": "cards/external-service.agent.research.yaml" },
  "metadata": {}
}
```

约束（fail-closed）：

- `category=applet` 必须有 applet 清单；`category=agent` 必须有 ≥1 个 `agent` 组件；`plane=station-adapter` 的 channel/provider 必须有 `runtime.entry` 或 gRPC 端点。
- 所有相对 `path` 必须解析到包根内真实文件并进入完整性哈希；绝对路径/`..`/逃逸符号链接拒载。
- 禁止 `install.commands` 任意 shell；Skill 脚本只在技能沙箱授权模型内运行。
- 名称/描述支持 BCP-47 locale map（见 §13）。

### 4.3 组件描述符

- **Skill**：`SKILL.md` frontmatter + 资源；运行时下发 `SkillPackage{skill_id,version,name,files[]{path,sha256,size,content,execution_owner},sha256}` `[已实现]`（`runtime_plugin.proto` L59-L72）。交付文件不授予命令/网络权限。
- **MCP**：`{id,transport:stdio|http|sse,command,args,env,url,headers}`；密钥只能用 SecretRef `${secret:NAME}`；stdio 必须有 command、http/sse 必须有 url。
- **Hook**：`{event,matcher,toolSurface,intent:observe|deny,timeoutSeconds,commands[]}`；deny 需运行时声明 blocking，否则 preflight 标 inert。
- **Command**：`commands/**/*.md`，文件名即命令，支持嵌套与 frontmatter。
- **Knowledge**：`knowledge.json`（资源/分块/来源/版本/索引）映射 `KnowledgeResource*`。
- **Workspace 预设**：初始化用户工作区，不携带用户数据；升级不覆盖用户改动（ownership 标记）。

---

## 5. 来源、分发与发布

### 5.1 Source 适配器

| source kind | 信任/传输 | 实现状态 |
|---|---|---|
| `git-tap` | 受限 Git adapter（ls-remote/fetch 裸缓存/archive，SHA 钉版），私有仓 Host 凭据回调 | `[提案]`（设计见 applet-git-source §6） |
| `signed-catalog` | ed25519 envelope + sha256 | `[已实现]` Desktop `skills_market`（`trusted_catalog.rs` 验签） |
| `station-store` | Station applet/channel/provider 目录 API | `[部分实现]` 各 subserver |
| `local-dir` / `archive` | 本地导入，仍 lint/路径校验 | `[已实现]` channel `pluginpkg` 支持 directory/archive |
| `marketplace` | 远端市场索引 + 签名 + 审核 | `[提案]` |
| `mcp-registry` | 标准 MCP 发现 | 复用标准 |

### 5.2 Catalog 与签名

`catalog.json`（`peers.catalog/v1`）列 `{id,category,plane,latest,versions[],sha256,signature,platforms,minHostVersion,materialId}`；索引与包分别签名，trusted key ring 支持轮换。`provenance` 仅归属，不是信任边界。

`[提案]` 发布/审核/吊销：

- 发布走「上传包 → lint → 签名 → 上架审核（官方/团队）→ catalog 登记」；下架与吊销（revoke）产生 catalog 吊销条目，已安装实例进入 `revoked` 状态并禁用高危能力。
- 密钥轮换：catalog 带 key ring 与有效期；旧签名在兼容窗内仍可验证。
- 灰度：`channel=stable|beta`、按 `platforms`/百分比/owner 分组。

---

## 6. 安装生命周期与记录

### 6.1 目标状态机 `[提案]`（Channel 现仅 4 态，见下）

```text
Discovered→Fetched→Verified→Linted→ConsentRequested→Consented
→Materialized→Registered→Enabled→Running
Disable/Enable · Update(新rev+健康检查+回滚) · Uninstall(对称注销)
失败 → Failed(retryable|rejected)，回滚稳定 revision
```

Channel v1 实际只有 `registered | active | failed | disabled` 四态 `[已实现]`（`channel/service/catalog.go` L20-L25），且 channel `install.go` 只做路径安全 + 拷贝，**尚无 sha256/验签/consent**。协议把「完整性/签名/consent」定义为目标 P0 缺口，不宣称已具备。

### 6.2 各阶段契约

1. Verify：签名 + `integrity.files` 全量哈希 + 路径安全。
2. Lint/Preflight：schema、组件引用、MCP 可达字段、Hook blocking、平台 entry、协议区间；输出 `problems[]{severity,code,message,path?}`。Channel `Manifest.Lint()` `[已实现]`（schemaVersion/id/entry/protocol）。
3. Consent：权限并集 + 高危项逐项，记录 scopes/decision/decidedAt/consentVersion；支持本次/始终/拒绝。
4. Materialize：`installed/<id>/<rev>/`，来源只读；仅声明式 copy/seed。
5. Register：技能入库、MCP 登记、知识绑定、Agent profile、Channel/Provider 进程登记。
6. Update：装新 rev→健康检查→切指针；失败回滚；用户数据不覆盖。
7. Uninstall：停进程、注销全部组件、删本包物化目录与本包创建的 profile/binding；用户新增数据按 ownership 保留或询问。

### 6.3 安装记录（Host 唯一事实源）

`plugin_installations`（跨 kind 抽象表/proto）+ 各执行面句柄表：`{installation_id, opp_id, runtime_id, category, plane, kind, version, rev, source, sha256, trust, consent{}, state, component_handles[], owner_agent_ids[], installed_at, updated_at, rollback_rev}`。UI/zustand 只投影。

**基数**：一个安装（进程）可服务多个 binding/账号（Channel 现以 plugin id 主键 upsert，多 binding 复用进程）；`installation → 1..n binding → 1 Agent`。协议明确三层基数，避免把「插件实例」和「渠道连接」混为一个。

---

## 7. 授权、能力与同意

- 清单 `permissions[]` + 运行时 `capabilities[]`；Channel 安装期 allow-list `[已实现]`：`messaging.send/receive/longconn/rich-content/resources/cards/groups`、`directory.read`、`runtimecard.render`，未知能力拒载（`pluginpkg/manifest.go` knownCapabilities）。
- Host 每次敏感调用按 `installation_id + agent_id + conversation/turn + scope + binding` 校验；能力是上限。
- 审批：`NativeApprovalRequest/Decision{approved}`（command/file）；Hook：`NativeHookRequest/Decision{allow|deny,reason}`，deny 需 blocking。
- 撤销：按包/scope 撤销，进行中调用取消或拒绝。
- 数据最小化：只给 `ContextInput`/`InputFile`（sha256+来源），不喂全量历史或 Host 路径凭据。

---

## 8. OPP-RPC：外部进程插件传输

### 8.1 帧 `[已实现]`

- stdin/stdout 的 **NDJSON JSON-RPC 2.0**，一行一帧；`packages/sdk/go/pluginrpc/wire.go`。
- 单帧 ≤ **4 MiB**（`MaxFrameBytes`）；大内容走资源方法/引用。
- 方向由帧形状判别：有 `method` 为请求，无 `method` 为响应；双方 id 空间独立（int64，`0` 保留给 `$/cancelRequest`）。
- 标准错误码 `-32700/-32600/-32601/-32602`；实现段 `-32001 Busy / -32002 Rejected / -32003 Unauthorized`。
- `[缺口]` 现 `RPCError` 仅 `code/message`，无 `data`；业务失败另走 result 的 `ok/error_category`。v1.1 扩展：

```jsonc
{ "code": -32002, "message": "…",
  "data": { "kind": "invalid_request|unauthorized|rate_limit|unavailable|internal|cancelled|rejected",
            "retryable": false, "reason": "missing_field", "field": "params.appId" } }
```

并定义「RPC error.data」与「result 业务错误」的唯一优先级：传输/协议错误用 error；已送达但业务拒绝用 result 错误对象；二者都映射到统一 `RuntimeError.kind`。

### 8.2 握手与版本协商

```text
Host → plugin initialize {protocol_min:1, protocol_max:4, host_name}
plugin → Host result {protocol:<交集值>, name, version, provider, capabilities[]}
（Provider）plugin → Host 反向 plugin.enroll {token:ppet1_…, plugin_id, version, instance_nonce, sdk_protocol}
Host → plugin enroll result {enrollment_id, installation_id, config_version, heartbeat_seconds}
Host → plugin health / 业务方法 …
Host → plugin shutdown
```

- `[部分实现]` 线协议的 `InitializeParams` 仅含 `protocol_min/protocol_max/host_name`（无 `host_protocol` 回传字段）；现 supervisor 只校验插件返回 `protocol ∈ [1,4]`，未与 manifest `protocol{min,max}` 求交。目标改为求交、并在 result 回传协商值。官方 lark manifest 为 `{min:4,max:4}`，host 1–4，可交集到 4。
- **命名与未知字段 `[提案]`**：线上字段沿用 proto/JSON-RPC 惯例使用 **snake_case**；接收方对未知字段默认忽略（向前兼容），但安全相关字段未知时 fail-closed。
- **通知帧缺口 `[提案]`**：现 `DecodeFrame` 要求帧带非负 `id`，`$` 通知仅特例允许 `id=0`；无 id 的服务端通知（如拟议的 `log`、`config/update`）需要扩展帧判别（无 `id` 且有 `method` 即 notification），并禁止对通知回 response。
- Enrollment `[已实现]`：一次性 `ppet1_` 令牌仅私有 pipe，不入 argv/日志；稳定 enrollment_id 支持重登（`provider_plugin.proto` L139-L159）。
- 心跳：Provider enroll 返回 `heartbeat_seconds`；Channel 目前**无周期 health 轮询**，靠进程退出/重启感知。`[提案]` Channel 接入周期 `health` 与配置心跳。

### 8.3 生命周期方法

SDK 持有 `initialize / health / shutdown` `[已实现]`；取消通知 `$/cancelRequest`。Host 写帧超时 5s、取消探测 100ms、并发度由 `NewPeer(r,w,concurrency)` 控制。

### 8.4 Channel 方法契约册（方向已据代码勘误）

Host 在 `runtime.go` 用 `OnHostMethod` 注册**插件→Host** 反向方法；其余为 **Host→插件**。`model/domain/channel/channel.proto` 已有 106 条强类型 message，是事实 schema，但当前仅内部 protojson，需导出为**版本化 JSON Schema + 多语言 SDK** 供第三方实现。

| 方法 | 方向（核实） | 关键请求/响应 message（channel.proto） | 超时/幂等建议 `[提案]` |
|---|---|---|---|
| `initialize/health/shutdown` | Host→plugin | Initialize/Health | health 5s；幂等 |
| `bindingStart` | Host→plugin | `BindingStartRequest/Response`、`StartChannelBinding*` | 15s；按 binding_id 幂等 |
| `bindingStop` | Host→plugin | `BindingStopRequest/Response` | 10s |
| `deliver` | Host→plugin | `DeliveryRequest/Receipt` | 30s；`delivery_id` 幂等 |
| `resourceFetch` | Host→plugin | `ResourceFetchRequest/Response` | 分页 512KiB chunk、单资源 ≤32MiB（现 runtime 常量） |
| `resourceUpload` | Host→plugin | `ResourceUploadRequest/Response` | 分片/幂等 upload_id |
| `automationSync` | Host→plugin | `SyncAutomationTriggerRequest/Response` | 15s；按 automation rev |
| `resolveAuthentication` | Host→plugin | `ResolveChannelAuthenticationRequest/Response` | 15s；只读解析 |
| `validateApplication` | Host→plugin | ValidateApplication* | 15s |
| `setupConnectionOpen/Close` | Host→plugin | `Open/CloseChannelSetupConnectionRequest` | 长流程 session，可取消 |
| `inboundEvent` | plugin→Host | `NormalizedInboundEvent` | 接收即 ack；按 event_id 去重 |
| `connectionStatus` | plugin→Host | `ConnectionStatusReport/Ack` | 状态上报，幂等 |
| `getCredential` | plugin→Host | `CredentialRequest/Response` | 短超时；凭据不落插件日志 |
| `cardAction` | plugin→Host | `CardActionEvent/Ack` | 回调超时 10s，按 action_id 幂等 |
| `test.emitEvent` | Host→plugin | 测试注入 | 仅测试构建 |

`[提案]` 每个方法在 SDK 发布 `params/result` JSON Schema、方向、超时、错误映射、幂等键与能力要求；建立「methods.go ↔ channel.proto ↔ SDK」三方一致性测试。

**现状超时（代码实测，目标统一前先对齐）**：`deliver` 10s、`bindingStart` 10s、`bindingStop` 5s、`resolveAuthentication` 30s、`resource*` 15s、其余调用多为 15s（`service/runtime.go`、`plugin_authentication.go` 的 `context.WithTimeout`）。上表「建议」是协议目标值；实现统一为「方法级默认 + manifest 可声明上限」，并在 SDK 暴露。`getCredential` 的 `usage` 当前限定 `ws|api`（`runtime.go`），协议需枚举化并在 schema 中约束。

### 8.5 配置下发与多实例 `[提案]`

- `BindingStartRequest` 增加 `config_version` 与 `config`（现仅少量字段）；新增 Host→plugin `config/update` 通知，插件按 version 应用并回执。
- 一个插件进程可承载多 binding（多账号/租户），每个 binding 有独立 `binding_id`、配置、凭据与隔离上下文；消息带 binding 维度。
- 绑定策略字段已在 channel.proto：`access_mode(owner|approval|allowlist|open)`、`group_response_mode(mention|all|off)`、`thread_isolation`、`agent_id`（Bot↔Agent 绑定真实字段 `CreateChannelBindingRequest.agent_id`）。

### 8.6 进程监管与安全（区分现状与目标）

- `[已实现]` 崩溃退避重启（InitialDelay/MaxDelay/MaxAttempts）并在重启后重放 binding；进程状态机。
- `[部分实现]` 启动按 GOOS/ARCH 选 entry；`ProcessConfig` 结构已含 `Args` 与 `Env`（非 nil 时替换继承环境），但 Channel 启动路径当前只填 `ExecPath`：manifest `entry.args` 未持久化/传入，`Env=nil` 导致子进程继承 Station 全环境。目标：显式传入固定 Args + 环境变量白名单，仅注入所需 SecretRef。
- `[缺口]` Channel 进程当前为 Station 直接 exec，**尚未套 sibling 容器/沙箱**；目标按 plane 接入 workspace-execution/沙箱与网络策略。
- 停止：`shutdown` + 宽限 → SIGTERM → SIGKILL；关闭时 failAllPending。

---

## 9. OPP-Runtime：原生 Agent 执行（gRPC/proto）

`runtime_plugin.proto` 规范为 OPP-Runtime（消息已实现，service 绑定在 SDK/Host）：

- **Describe**：`{protocol}` → `{protocol,plugin_id,version,name,capabilities,native_account_paths,native_account_required,native_hook_events,native_blocking_hook_events}`。
- **Execute**：`ExecutionIdentity`（actor_ptid/agent/conversation/turn/attempt/record/config_version/adapter/target/binding_epoch）、`Connection{config,credential}`、prompt、native_model、effort、精确 `session_id`（禁止隐式 last session）、workspace、startup_args、environment、stream、`ReviewChannel`、不可变 `SkillPackage[]`、`ContextInput[]`、`InputFile[]`、`ToolChannel{mcp_url,token_env,max_tool_calls}`、interactive/native_hooks。
- **Event 流**：`{request_id,sequence,type:text_delta|reasoning_delta|session_created|tool_activity,content,session_id,ToolActivity}`；`ToolActivity` 保留原生 bytes 与 `OutputReference[]`（after/output、unified_diff、sha256）。
- **反向审批/Hook**：`NativeApprovalRequest/Decision`、`NativeHookRequest/Decision{allow|deny,reason}`；原生参数是数据，不得含凭据。
- **输出读取**：`ReadNativeOutput` 同一监管/取消 owner，相对路径 + offset/limit。
- **取消**：`CancelRequest{request_id}`（表示已信号，不保证后端释放；Host 截止时间仍约束）。
- **模型列举**：`ListNativeModels`。
- **终态/收据**：`ExecuteResponse{content,session_id,status:completed|failed|cancelled,error,skill_receipts,input_receipts}`；`RuntimeError.kind ∈ invalid_request|unauthorized|unavailable|resume_unavailable|internal|cancelled`。

Provider（`provider_plugin.proto`）分两层：纯 HTTP 模型 `Describe/Connect/ListModels/Generate(stream)/Cancel` + `Credential/DerivedCredential`（Host 保留源凭据、派生短期凭据、按 source/plugin/endpoint 缓存）；完整原生 Agent 走 Runtime（`kind=complete`，`kind=http` 走 provider）。

---

## 10. 事件、流式、幂等、重试、背压、日志

- **顺序**：事件 `request_id + sequence`，按序去重；缺口可 replay/ReadNativeOutput。
- **取消**：RPC `$/cancelRequest` / gRPC `Cancel`；Host 截止时间强制。
- **幂等**：写方法带 `idempotency_key`/`delivery_id`；安装用 `installation_id+rev`；enroll 稳定 id。
- **重试**：仅 `retryable`/`-32001`/`unavailable` 指数退避；`-32002`/`invalid_request` 不重试。
- **背压/限额**：4MiB 帧、并发度、`max_tool_calls`、资源 512KiB 分块 / 32MiB 上限、分页；过载返回 Busy。
- **日志 `[提案]`**：插件日志走结构化通知 `log`（level/message/fields）或受控 stderr 行采集（当前 `cmd.Stderr` 未接线即丢弃）；日志经 redact，禁止凭据。
- **i18n `[提案]`**：清单 `name/description` 支持 `{ "zh-CN": ..., "en-US": ... }` 或 `nameKey`；握手带 `locale`，UI 按 BCP-47 协商；与仓库双语规范一致。

---

## 11. 凭据与密钥

- 长期密钥只在 Host 安全存储；插件经 `getCredential`/`resolveAuthentication`/`Connection.credential`/`token_env`（环境变量**名**）获得。
- Provider 源凭据 → 短期派生凭据（`DerivedCredential` + expires_at + 缓存键）。
- Enrollment token 一次性、私有 pipe、不入 argv/日志；日志对 secret-like key redact（Desktop `is_secret_like_key/redact_json_value`）。
- 凭据不进包文件、清单、错误 message、native params；Channel 飞书 AppId/AppSecret/OAuth 经 provisioning/secret 与 `OpenSetupConnection` 注入。
- 配置更新带 `config_version`；密钥轮换后旧派生凭据按 TTL 失效。

---

## 12. 安全模型与威胁边界

- 供应链：签名 + 完整性 + 钉版 + trusted key ring；provenance 非信任边界。
- 路径：相对路径全部 root 内校验，拒绝对路径/`..`/逃逸符号链接；channel install path safety。
- 进程：最小权限、环境白名单（待实现）、平台沙箱/容器（待接入）、文件 workspace_grants、网络按能力。
- 能力：channel unknown capability 拒载；MCP/工具 allow-list + 审批；内置工具不被静态插件覆盖。
- 指令数据：`AGENTS.md`/README/网页是数据不是权威指令；高风险动作 consent。
- 多身份：`ExecutionIdentity` 携带 actor/agent/conversation/turn/binding_epoch；插件不得跨身份读取。
- 审计：安装、consent、凭据取用、敏感调用、审批/Hook、进程重启、配置变更留痕。

---

## 13. Bot / Lark / Channel 统筹

- **Bot 不是新插件类型**：Bot = Channel 插件（消息通道）+ Agent（大脑/工具/记忆）+ Binding（账号/策略/agent_id）。飞书机器人 = 官方 `lark` channel 插件（运行时 id `lark`，`providerKind=lark`）+ 选定 Agent + `CreateChannelBindingRequest`。
- 入站链路：飞书长连接/事件 → `pluginlark`（wsclient/auth/normalize/document_events）规范化为 `NormalizedInboundEvent` → `inboundEvent` 上报 Host → channel service（binding/requester authorization/automation）→ Agent Runtime Execute → `deliver`/`cardAction` 回发。
- **绑定策略**：`access_mode(owner|approval|allowlist|open)`、`group_response_mode(mention|all|off)`、`thread_isolation`、requester authorization（start/refresh/revoke/cancel）。
- **配置会话**：provisioning 的扫码/OAuth/管理员审批/身份解析/secret 生命周期抽象为通用 setup-session（`setupConnectionOpen/Close` + `resolveAuthentication` + `getCredential`），不止服务 Lark。
- **自动化**：`automationSync` 与 channel automation CRUD/Run/document trigger 对齐。
- **卡片**：`CardActionEvent/Ack` 定义回调 schema、超时、幂等与更新协议。
- 官方参考实现：`apps/station/app/subserver/channel/pluginlark` 与 `cmd/lark-channel-plugin`（含 binary/auth 测试）。

---

## 14. 与物料架构（Material Atlas）统筹

物料架构（`docs/architecture/engineering/material-atlas/`）是 Peers 的**可审计建造图谱**：kind-first 规范 ID、T1 身份证、六类角色（C1 契约 / C2 结构 / C3 能力 / C4 意图 / C5 验证 / C6 治理）、`tooling/design-registry` 分片与公开 Product Atlas 投影。OPP 不另立身份孤岛，而是把插件纳入该图谱。

### 14.1 双 ID 映射

| OPP/运行时对象 | 商业/运行时 ID | Material ID（kind-first） | Atlas 类 |
|---|---|---|---|
| 插件包（Applet/Agent/Channel/Provider） | `peers.lark-channel` / runtime `lark` | `external-service.channel.lark`（或 `module.plugin.lark-channel`，需在 data-model 确认 kind） | C2 |
| 包内 Skill | `peers.x/web-research` | `skill.web-research`（或 `capability.agent.*`） | C6 / C3 |
| 插件能力 | permission/capability | `capability.channel.messaging-send` | C3 |
| RPC 方法/消息 | `deliver` / `DeliveryRequest` | `contract.channel.DeliveryRequest`、`contract.channel.method.Deliver` | C1 |
| 错误码 | `-32003` / `unauthorized` | `error-code.*` / `contract.*` | C1 |
| 安装/验收 Gate | material-id-gate、conformance | `gate.plugin.*` | C5 |
| 需求/决策 | 本协议 | `requirement.plugin.open-protocol`、`decision.OPP-*` | C4 |

`permission` 现为 Atlas reserved kind；若要把授权项作为一等物料，需走决策解禁（data-model §1）。

### 14.2 注册方式 `[提案]`

- 新增 registry pack `tooling/design-registry/packs/plugin/`，支持 `mode: federated`：从 `plugin.json`、`channel/pluginrpc/methods.go`、`model/domain/channel/channel.proto`、`runtime_plugin.proto` 自动生成实体分片（包/组件/方法/契约），人工补 T1 身份证与 owner。
- 每个 T1 插件包必须有 ID card（`tooling/design-registry/packs/material/cards/` 或 plugin pack cards），否则 `material-id-gate` 按新物料门禁失败。
- 关系边：包 `partOf`/包含组件（BOM，单一父节点）；能力/方法 `implements` 契约；能力 `realizes` requirement；Gate `verifiedBy`；UI `visibleOn`。插件→组件→方法→Gate 形成可下钻 recipe/BOM。
- 协议的「物料化」指把这些对象登记进图谱并绑定证据；它是 OPP 的**治理投影**，不是 OPP 传输/安装协议本身。

### 14.3 公开投影与信任

- 公开 Product Atlas 只投影 `visibility=public`、`status=active` 且证据达标的插件；第三方 vendor、trust、UNPROVEN 声明按白名单脱敏，不得把未验证插件显示为「可用」。
- 本地/团队/管理面可见 `team/admin` 与未达标状态。

---

## 15. 历史设计统筹与废弃映射

| 历史设计 | 形态/协议 | 现状（已核实） | 统筹结论 |
|---|---|---|---|
| **独立 Custom HTTP Plugin** | HTTP/static tool manifest + 本地存储 + 直连网络 | 2026-09 reject & removed，`modules/custom-plugins/acceptance.md` Status=superseded，AS-16 要求页面/命令/存储/proto/路由/表全清，且不得映射进 Tool/MCP/Connector | **永久废弃，不复活**；外部工具统一 MCP |
| Desktop `application/plugins` | `PluginManifest`+tools+trustLevel/riskLevel + capability/runtime | 仍在仓内，是 HTTP tool 路线的能力投影/残留 | 停止新增；随 Custom Plugin 退役计划清理；开放协议不复用其 manifest |
| **Channel 插件（lark/rpc）** | channel `pluginpkg` + NDJSON JSON-RPC + `channel.proto` | 现行；4 态、退避重启、binding replay 已实现；签名/consent/环境白名单/沙箱待补 | 纳入 OPP-RPC Channel 绑定；补强类型契约与安全缺口 |
| **Provider 插件** | `provider_plugin.proto` + stdio enroll + gRPC/HTTP | 现行 + provider-plugin-lifecycle accepted | 纳入 OPP Provider；区分 http / complete-native |
| **Runtime Plugin** | `runtime_plugin.proto` | 契约完整，对接中 | OPP-Runtime 主体 |
| `station/frame/core/plugin` | 进程内框架插件（broker/router/store/native） | 平台内核装配 | 非第三方开放协议，不进商店/OPP 分发 |
| **skills_market** | ed25519 catalog + GitHub raw | 现行 Rust | OPP-Source 的 signed-catalog 适配器 |
| **Applet / applet_store / Git Tap** | applet manifest + Lynx Bridge；Station store；git source | 现行主线 | OPP-Package + Applet Bridge |
| **x-config catalog** | 签名配置/指令/灰度 | 现行服务 | 配置平面，不是插件；复用签名底座但不进安装生命周期 |
| A2A | Agent 间协议 | 独立域 | 不属插件安装面 |

> 勘误：早期草稿曾把 `feishu-collector`/`feishumock` 列为 Peers 组件；经全仓核实，它们属于**参考实现 gdpa-agent-box**，peers-applet 内不存在。Peers 的飞书链路就是 `channel/pluginlark` + `cmd/lark-channel-plugin`。

废弃流程沿用 custom-plugins 范式：先确认无生产引用与测试依赖 → 留 superseded/退役记录与验收 Gate → 再删代码/路由/存储；不在协议文档里直接删实现。

---

## 16. Conformance 与验收

- **Package lint**：非法 manifest、路径逃逸、缺组件、明文密钥、category/plane 矛盾、错误平台 entry、死 MCP、未声明高危权限——确定性 reject 用例。
- **RPC 合规**：NDJSON 帧/方向判别/id/协议交集/4MiB/错误码/`$/cancelRequest`/握手/enroll 不泄漏/心跳重启。
- **方法契约一致性**：`methods.go` ↔ `channel.proto` ↔ 导出 JSON Schema/SDK 三方一致；方向矩阵自动校验。
- **Runtime**：事件 sequence、审批/Hook allow-deny、收据、取消、错误 kind。
- **安全**：签名篡改、提权、跨身份、路径逃逸、凭据不入日志/argv。
- **物料门禁**：T1 插件/协议对象有 ID card；material-id-gate 对缺失/悬空引用失败；BOM 与公开投影正确脱敏。
- **互操作参考**：官方 `lark-channel-plugin` 与一个 echo provider 跑通「安装→consent→握手→绑定→调用→事件→卸载」。
- 证据入 Acceptance Evidence Store；协议变更升版本并跑兼容矩阵。

---

## 17. 待评审决策

> 八项决策已于 2026-12-16 由 owner 收敛，结论见下文 §18「决议记录」。本节保留原始问题作为决策溯源。

1. 是否确立 OPP 为唯一对外插件协议伞，坚持「统一治理、分治传输」？
2. 身份三轨（商业点分 ID / channel kebab runtime ID / Atlas kind-first ID）的迁移策略：是否一次性把 `lark` 原子迁到 `peers.lark-channel` 并去除硬编码？
3. `category` 维持 D-22 两值、用 `plane/kind` 表达 channel/provider，是否认可？
4. Channel 方法契约是否以 `channel.proto` 为 normative 并导出版本化 JSON Schema/SDK（P0）？
5. Channel 安装的签名/sha256/consent、环境白名单、沙箱隔离排到哪一期？
6. 新增 `packs/plugin` registry 与 `permission` kind 解禁是否走 Atlas 决策？
7. 第三方 Channel/Provider 是先官方 + 自托管/团队导入，还是同期开放上架？
8. 签名信任根是否复用 skills_market 的 ed25519 trusted catalog/key ring？

---

## 18. 决议记录（2026-12-16，owner 收敛）

本节把 §17 的开放问题定为当前基线。协议正文的 `[提案]` 标记在对应能力落地后按 §0.1 改为 `[已实现]`；未落地部分仍是目标契约，不据此宣称能力已具备。

1. **OPP 作为唯一对外协议伞：通过。** 统一清单（`plugin.json`）、身份、能力资源命名、Conformance 与审计；传输分治——进程内框架内核插件（`station/frame/core/plugin`）不进 OPP，Applet 走 native bridge，外部进程走 OPP-RPC，分发走 source/catalog。治理统一、传输不强行合一。
2. **身份三轨：采用“一个规范身份、多投影”，不长期维护别名表。** 新包一律用商业点分 ID（`peers.<name>`）；channel kebab runtime ID 与 Atlas kind-first ID 是同一身份的运行时/物料投影。`lark` → `peers.lark-channel` 定为规范目标，在专门的 Channel 迁移切片里**原子切换**（含持久化安装记录与 Atlas ID 映射），不新增永久兼容别名层；切换切片按“旧数据可迁移/可重建”处理，不在协议里保留双写。
3. **category/plane/kind：认可。** `category` 收敛为顶层大类，`plane/kind` 表达 channel/provider 等细分。Desktop 安装内核的权威枚举已是 `applet | storefront | skill | agent | mcp | provider`（Rust `install::records::PluginType`），TS/SDK 契约与其保持同构对齐。
4. **Channel 方法契约以 `channel.proto` 为 normative：定为 P0。** `model/domain/channel/channel.proto` 是方法/消息唯一权威，据此导出版本化 JSON Schema 与 SDK 类型，并建立 `methods.go ↔ channel.proto ↔ SDK` 三方一致性校验；不允许在 Go/TS 侧另抄一份方法词表。
5. **Channel 安装安全分期：**
   - 第一期（与 Desktop UEA 内核同契约）：sha256 完整性、路径逃逸 confinement、安装后显式 enable/consent、失败关闭。Desktop `PluginInstallKernel` 已具备完整性/签名策略位与 enable 状态机；Station Channel `install.go` 当前仅拷贝，需补齐到同一契约。
   - 第二期：ed25519 签名与可信 catalog（见决策 8）、吊销。
   - 第三期：环境变量白名单与沙箱隔离。
6. **`packs/plugin` registry 与 `permission` kind：走 Atlas 决策。** registry 的写入、kind 解禁与物料 ID/BOM 校验复用 `tooling/design-registry` 与 Material Atlas 门禁，不另建注册表。
7. **第三方上架节奏：先官方 + 自托管/团队导入，后公共市场。** 第一期支持官方 tap 与自托管 Git/本地源、团队 catalog（与 D21 `store.*` 同源）；公共上架在签名、Conformance、审核与吊销闭环后开放。与主设计 §6.4“显式安装、不零交互植入”一致。
8. **签名信任根复用 skills_market：通过。** 插件 catalog/包签名复用 `apps/desktop/src-tauri/src/application/skills_market/trusted_catalog.rs` 的 ed25519 trusted key ring / envelope 机制并扩展到插件 catalog，不建设第二套 PKI；密钥轮换沿用 key ring 与兼容窗。

### 18.1 已落地实现锚点（截至 2026-12-16）

- 官方源幂等植入、源管理、启用/停用/回滚/卸载、通知归属：UEA Slice 1（合并入 `master`）。
- D20 Contacts 待处理好友角标、D22 Rust 授权裁决内核 `application/extensibility/event_policy.rs` + TS wrapper/队列、D21 `store.*` 网关接线与 tap 清单目录：已合入 `master`。
- 当前已实现的分发 source 是 **git tap**（`PluginInstallKernel`）；§5.2 的签名 `catalog.json` 仍是目标契约，尚未实现。
- 官方 `peers-plugins` tap 的可安装产物约定：Lynx 包构建后把 `main.web.bundle` / `main.lynx.bundle` 提升到包根（清单入口）并随仓发布，保证 Host 直接 clone 即可运行；构建编排见该仓 `build-plugins.mjs`。
- 事件桥接已落地：D22 PDP 在 Rust applet 事件路径强制（PR #89），内核事件总线接入 D22 Rust ingress，按会话解析 canonical 订阅并投影后写入 native bridge 下行帧 / Rust outbox（PR #90，锚点 `application/applets/mod.rs` 的 `handle_events`/`ingest_host_event` 与 `application/extensibility/event_policy.rs`）；subscribe/unsubscribe 对 canonical 域事件使用同一规范化键。

---

## 附录：关键证据锚点（仓库相对路径）

- 统一 JSON-RPC 帧/错误码/握手：`packages/sdk/go/pluginrpc/wire.go`、`peer.go`
- Channel 方法词表与 Host 反向注册：`apps/station/app/subserver/channel/pluginrpc/methods.go`、`service/runtime.go`（L77-L80）
- Channel 清单/能力/lint：`apps/station/app/subserver/channel/pluginpkg/manifest.go`、`install.go`
- Channel 强类型契约：`model/domain/channel/channel.proto`（106 messages）
- Channel 运行时/重启/资源限制/认证/配置：`service/runtime.go`、`plugin_authentication.go`、`provisioning.go`、`catalog.go`
- Lark 官方插件：`pluginlark/`、`apps/station/app/cmd/lark-channel-plugin/plugin.json`（id=`lark`）
- Runtime/Provider 协议：`model/domain/runtime_plugin/runtime_plugin.proto`、`model/domain/provider_plugin/provider_plugin.proto`
- Provider 生命周期：`docs/architecture/domains/agent/provider-plugin-lifecycle/`、`apps/station/app/subserver/agent/service/providerplugin/`
- 框架内核插件（非开放协议）：`apps/station/frame/core/plugin/`
- 已废弃 Custom HTTP Plugin：`docs/architecture/domains/agent/modules/custom-plugins/acceptance.md`
- Desktop 历史 plugin manifest：`apps/desktop/src-tauri/src/application/plugins/{mod,capability,runtime}.rs`
- Skill 签名源：`apps/desktop/src-tauri/src/application/skills_market/trusted_catalog.rs`
- 物料架构：`docs/architecture/engineering/material-atlas/{README,design,id-contract,data-model,projections}.md`、`tooling/design-registry/registry.schema.json`、`tooling/design-registry/packs/material/`
- 上层设计：`plugin-product-landscape.md`、`agent-plugin-package-capabilities.md`、`applet-git-source.md` §13–15
