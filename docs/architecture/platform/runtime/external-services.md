# 外部实体与三方服务登记（External Services Registry）

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-12-10
> **Owner**: Architecture Team + Platform Runtime
> **Related**: [service-coordination.md](./service-coordination.md) ·
> [runtime-secrets](./runtime-secrets/README.md) ·
> [system-context 图](../../system-context.svg) ·
> [Agent Web Search / SearXNG](../../domains/agent/web-search.md)

---

## 1. 一句话结论

第三方能力以**两种根本不同的方式**植入 Peers-Touch，必须分开治理：

1. **编译期库（Linked Library）**——以版本化依赖写进 `Cargo.toml` / `go.mod` /
   `package.json`，编译进我们自己的产物，本身没有独立运行进程。代表：**OpenMLS**。
2. **运行期外部实体（External Entity）**——独立进程 / 容器 / SaaS，我们通过网络、
   子进程或协议适配器调用，通常可选、可替换、带独立凭据与失败语义。代表：**SearXNG**、
   PostgreSQL/pgvector、LiveKit、S3、LLM 供应商。

本文件是「**系统在架构上依赖哪些外部实体、各自怎么植入、凭据归谁、文档在哪**」的
**唯一权威登记处**。它不替代部署清单，也不替代完整依赖 BOM（见 §6 三个事实来源的分工）。

> 图里的 `external` 角色表示「在 Station 进程/产品边界之外」，**不等于「第三方公司」**。
> Relay、x-config、OAuth Login Broker 是我们自己实现、但独立部署/独立信任边界的一方组件，
> 也画在外部列；区分见 §5。

---

## 2. 两种植入模式（以 OpenMLS 与 SearXNG 对照）

### 2.1 模式 L：编译期库 —— OpenMLS

| 维度 | 事实 |
|---|---|
| 形态 | Rust crate，静态编译进 `packages/messaging-core`（Desktop/Mobile/共享 Rust 侧复用） |
| 版本钉扎 | `openmls = "0.8.1"`，配套 `openmls_traits` / `openmls_rust_crypto` / `openmls_memory_storage` / `openmls_basic_credential`（见 [packages/messaging-core/Cargo.toml](../../../../packages/messaging-core/Cargo.toml)） |
| 植入代码 | MLS 建群、成员原子变更、入站/出站、key package 库存等在 `packages/messaging-core/src/mls/` |
| 治理文档 | [chat/messaging 集成设计](../../domains/chat/messaging/integration.md)、`design.md`、`decisions.md`、`data-model.md`、`module-layout.md` |
| 凭据/网络 | 无独立网络身份、无服务端、无密钥归属问题；密钥在端侧，库只负责协议运算 |
| 升级方式 | 改 manifest 版本 + lockfile + 回归；**禁止**按 panic 文本捕获绕过库 API，必须直接用 Result API |
| 已知坑 | [openmls-test-utils 阻断原生建群](../../../knowledge/pitfalls/openmls-test-utils-block-native-group-creation.md) |

同类「编译期植入」的还有 `hpke-rs`、`x25519-dalek`、`ed25519-dalek`、`hkdf`、`aes-gcm`
（端到端加密原语）、`libp2p`（联邦传输/DHT）、`livekit/server-sdk-go`、`minio-go`、
`pgx`/`gorm`、Tauri/React 等，完整清单见 §7。

### 2.2 模式 S：运行期外部实体 —— SearXNG

| 维度 | 事实 |
|---|---|
| 形态 | 独立部署的元搜索服务（Docker 容器 / sidecar），Station 通过 HTTP JSON 调用 |
| 代码位置 | SPI 与注册中心 [search_provider.go](../../../../apps/station/app/subserver/agent/service/search_provider.go)、`web_search_searxng.go`、工具 `web_search_tool.go`（均在 `apps/station/app/subserver/agent/service/`） |
| 接入契约 | `GET {PEERS_SEARXNG_BASE_URL}/search?format=json`；默认 `http://127.0.0.1:8080`；无 API key |
| 可替换性 | `SearchProvider` 工厂 + `RegisterSearchProvider` 自注册 SPI；未来新增搜索后端**不需要改核心** |
| 可选/失败语义 | 未配置或不可达时 `web_search` 返回结构化「provider 不可用」，不阻断其它 Agent 工具 |
| 架构登记 | 实体 ID **`EXT-SEARCH-SEARXNG`**，决策 **WS-D01**，见 [Agent Web Search](../../domains/agent/web-search.md) |
| 运维部署 | [Station Web Search 部署指南](../../../station/web-search.md)（SearXNG 容器、`settings.yml`、引擎、排障） |
| 架构图 | 已登记到 [system-context 图](../../system-context.svg)（Station → SearXNG，`web search`，optional） |
| 验证状态 | 契约/HTTP 包络与真实容器 200 已验；Agent 沙箱无出站网，**真实上游引擎结果待联网环境验证（UNPROVEN）** |

**新增一个同类外部搜索/能力后端的标准动作**：实现 `SearchProvider` → `init()` 自注册 →
加 env/配置与失败语义 → 在本文件 §3 登记实体 → 如属系统上下文则更新 `*.diagram.json` 并重渲染 →
补运维文档与测试。

---

## 3. 运行期外部实体总登记表

状态列：**Required**（缺了核心能力不成立）/ **Optional**（可缺省、有降级）/
**User-configured**（由部署者或用户按 profile 配置）/ **Planned**（尚未落地）。

### 3.1 数据与状态

| ID | 实体 | 类型 | 集成方式 | 状态 | 配置 / 凭据 | 权威文档 · 代码 |
|---|---|---|---|---|---|---|
| `EXT-DB-POSTGRES` | PostgreSQL + pgvector（镜像 `pgvector/pgvector:pg16`） | 自托管中间件 | 原生 wire 协议；`pgx/v5` + GORM；向量类型供 Agent/检索 | Required（Profile 部署） | DSN `PEERS_DB_DSN`；分库 `NCP_ACCESS/AGENT/CLUSTER/OSS_POSTGRES_DSN`；密码 `PEERS_DB_PASSWORD` | [storage.md](./storage.md) · `apps/station/app`、`frame` 的 persistence |
| `EXT-DB-SQLITE` | SQLite | 嵌入式库（非服务） | GORM sqlite driver；本地/测试 | Optional / 本地 | 文件路径 | `gorm.io/driver/sqlite`（manifest） |

> **Redis / Valkey / NATS 当前不是 Peers 直接依赖**：`go-redis/v9`、`nats.go` 在
> `apps/station/*/go.mod` 中仅为 `// indirect`（由 LiveKit / libp2p 传递引入），
> 代码中没有直接 import，compose 也不部署。**不要**据传递依赖误以为系统依赖 Redis。

### 3.2 实时通信与媒体

| ID | 实体 | 类型 | 集成方式 | 状态 | 配置 / 凭据 | 权威文档 · 代码 |
|---|---|---|---|---|---|---|
| `EXT-MEDIA-TURN` | Pion TURN/STUN（**内嵌 Station 的 `turn` 子服务，非独立容器**） | 进程内网络基础设施 | pion/turn，RFC-5766 短期凭据（默认 24h）；`/api/v1/turn/ice-servers` 下发 ICE 列表 | 配置开关（`subserver.turn.enabled`，`app/conf/sub_turn.yml` 默认 true） | `port:3478`、`realm`、`public-ip`、`auth-secret`、`stun-urls`、`credential-ttl`；生产需公网 IP + UDP/TCP 可达 | [voice-video.md](../../domains/chat/calling/voice-video.md) · `frame/core/plugin/native/subserver/turn/` |
| `EXT-MEDIA-LIVEKIT` | LiveKit SFU（自托管，定制镜像 `peers-touch/livekit:1.13.0-admission1`） | **独立部署的旁路媒体服务**（compose `livekit` profile，可一台共享多 Station） | LiveKit Server SDK + 受控 webhook；Room control / 签名回调；群通话媒体面 | Optional（仅群语音/视频；缺 key 时群通话不可用，1v1 与聊天不受影响） | `LIVEKIT_API_KEY/SECRET/API_URL/PUBLIC_URL`、`LIVEKIT_WEBHOOK_URL`；LiveKit 自带 TURN 关闭，复用 Station 内置 TURN | [calling/group](../../domains/chat/calling/group/design.md) · [service-coordination.md](./service-coordination.md) · `tooling/docker/compose.yml`（`livekit` profile） |
| `EXT-NET-LIBP2P` | libp2p + Kad-DHT + DCUtR（编译栈，非独立三方服务） | 编译期网络库 + 对端节点 | P2P / Circuit v2 / DCUtR 打洞 / 联邦发现 | Required（联邦传输） | 监听 `4001` 等；bootstrap/relay 地址配置 | [node-connectivity/](./node-connectivity/README.md) · `frame/core/plugin/native/federation/locator` |
| `EXT-NET-RELAY` | Relay Role（Circuit v2） | **一方独立部署进程/容器**（compose `relay` profile + `relay-proxy` nginx） | 签名发现、 enrollment、Circuit 预留/ACL；联邦信令与数据隧道 | Optional/Required（按拓扑；无公网直连时需要） | Relay 独立库 `peers_relay`、`4501` stream 端口、TLS 目录 | [service-coordination.md](./service-coordination.md) · `tooling/docker/compose.yml`（`relay`） |

> **别把四件事混为一谈**（常见记忆偏差）：
> - **OpenMLS**＝群消息的端到端**加密**库（编译期），不管媒体、不打洞；
> - **TURN/ICE**＝一对一 WebRTC 的**打洞失败中继**，TURN 内嵌在 Station 进程里；
> - **LiveKit SFU**＝**群**音视频的独立旁路媒体服务器，需要单独部署；
> - **Relay / libp2p DCUtR**＝联邦 Station 之间的**控制面/数据通道**与打洞，
>   只搬 Station 事件/隧道，**不转发 WebRTC 媒体包**。
> 架构文档明确要求「Do not confuse federation relay with TURN」。

### 3.3 对象存储

| ID | 实体 | 类型 | 集成方式 | 状态 | 配置 / 凭据 | 权威文档 · 代码 |
|---|---|---|---|---|---|---|
| `EXT-STORE-S3` | S3 兼容对象存储（MinIO / 云 OSS / R2 等） | 自托管或 SaaS | `minio-go/v7`，`S3Config{Endpoint,Region,Bucket,AccessKeyID,SecretAccessKey,UseSSL,ForcePathStyle,KeyPrefix}` | Optional（缺省回退本地盘） | Access Key / Secret；Endpoint/Bucket | [station/object-storage.md](../station/object-storage.md) · `frame/core/facility/storage/s3.go`、`factory.go` |

### 3.4 身份与登录

| ID | 实体 | 类型 | 集成方式 | 状态 | 配置 / 凭据 | 权威文档 · 代码 |
|---|---|---|---|---|---|---|
| `EXT-AUTH-OAUTH-BROKER` | OAuth Login Broker（`apps/oauth2-client`，独立部署的 OAuth/OIDC 登录中转） | 一方官方运营服务（图中作 external 边界） | OAuth2/OIDC 浏览器跳转 + 回调 | Optional（登录方式之一） | Provider client id/secret、回调地址 | `apps/oauth2-client/` · `frame/core/auth/oauth2.go` · [access/integration.md](../station/access/integration.md) |

### 3.5 AI 模型与 Agent 外部能力

| ID | 实体 | 类型 | 集成方式 | 状态 | 凭据 | 证据 |
|---|---|---|---|---|---|---|
| `EXT-AI-LLM` | 模型供应商：**火山方舟 Ark/豆包、OpenAI、Anthropic、Google、DeepSeek、OpenRouter、Mistral、Groq、Together、Cohere** | 第三方 SaaS / 兼容 API | 出站 HTTPS，多数 OpenAI-compatible | User-configured | 各 provider API key（用户/运维在 Station 配置，禁硬编码） | [providers.default.yaml](../../../../apps/station/app/subserver/agent/catalog/providers.default.yaml) |
| `EXT-AI-OLLAMA` | Ollama（自托管本地模型，如 `home` profile 的 `win-home-ollama`） | 自托管服务 | HTTP OpenAI 兼容 | Optional / User-configured | 无 key，`base_url` | provider `ollama`；环境仓 `home/services.yml` |
| `EXT-SEARCH-SEARXNG` | SearXNG 元搜索 | 自托管 sidecar | HTTP JSON + `SearchProvider` SPI | Optional（`web_search` 默认 provider，免 key） | 无 key；`PEERS_SEARXNG_BASE_URL` | [web-search.md](../../domains/agent/web-search.md) · [station 指南](../../../station/web-search.md) |
| `EXT-MCP-SERVERS` | 用户/部署配置的 MCP Server（stdio 子进程或 HTTP） | 用户自配外部进程/服务 | MCP JSON-RPC（`callMcpRuntime`）；资源列举/读取工具 | User-configured | 由各 server 自行持有 | `mcp_resources_tool.go`、`McpServerService` |
| `EXT-AGENT-CLI` | 本机/远端 CLI Agent：Codex、Cursor、Claude Code、TRAE、OpenCode | 本地 CLI 运行时 | 子进程/适配 | User-configured | 各自登录态 | catalog provider `codex-cli/cursor-cli/claude-cli/trae-cli/opencode-cli` |

### 3.6 配置、推送与官方运营面

| ID | 实体 | 归属 | 状态 | 说明 / 证据 |
|---|---|---|---|---|
| `EXT-CONFIG-XCONFIG` | x-config（签名配置/目录/发布） | **一方官方服务** `apps/x-config` | Active | 客户端启动配置与 endpoint 种子；不阻断本地启动；[x-config 文档](../client/control-plane/README.md) · `docs/knowledge/invariants/x-config-*.md` |
| `EXT-PUSH-GATEWAY` | Push Gateway（持 APNs `.p8`/FCM 密钥的官方中转） | 规划中的一方官方服务 | **Planned / 未落地** | 当前无网关代码、无 `.p8`；现仅应用内消息中心 + 本地通知。设计上 Station 只做出站调用、Gateway 无状态、不解明文。**不得**在任何 Station secret 中放入 `.p8` |

### 3.7 边缘与宿主运维组件（部署环境仓，非产品运行时强依赖）

这些出现在环境仓 compose / 模板里，属于主机边缘与运维自动化，不是 Station/Client
进程内的架构依赖：

| 组件 | 角色 | 来源 |
|---|---|---|
| `nginx:stable-alpine` | 边缘反向代理 / TLS 终止 | env 仓 `0-tpl/services.yml`、`home/services.yml` |
| `certbot/certbot` | Let's Encrypt 证书签发/续期 | 同上 |
| `jeessy/ddns-go` | 动态 DNS | 同上 |
| `containrrr/watchtower` | 镜像自动更新 | 同上 |
| `almir/webhook` | **开发运维**：GitHub push 触发 `deploy-branch.sh`（不是 LiveKit webhook） | `tooling/docker/compose.yml` `webhook` profile |
| `workspace-sandbox-provisioner` | 一方 sidecar：唯一挂载 Docker socket，分配隔离沙箱容器 | `tooling/docker/compose.yml` `sandbox` profile |

---

## 4. 架构图在哪里、怎么改

- **系统上下文（外部实体总览，最该看的一张）**：
  [system-context.svg](../../system-context.svg) ／ 规格
  [`docs/architecture/system-context.diagram.json`](../../system-context.diagram.json)。
  现含外部列：OAuth Login Broker、LiveKit、**SearXNG**、S3-compatible Storage。
- **运行时拓扑（进程/分区/部署实例）**：
  [runtime-topology.svg](../../runtime-topology.svg) ／
  `docs/architecture/runtime-topology.diagram.json`。PostgreSQL 在这里以
  `home-relational` / `remote-state` 实例表达；SearXNG 这类可选 sidecar 的权威上下文图是 system-context。
- **总入口与全部图索引**：[docs/architecture/architecture.md](../../architecture.md)、
  [docs/architecture/README.md](../../README.md)。全仓约 60+ 张图，每张 `.svg` 旁都有同名
  `.diagram.json` 规格（kind `peers-touch-architecture-diagram`，schemaVersion 3）。
- **渲染规则（禁止手改 SVG）**：

```bash
node tooling/scripts/architecture/diagram-render.mjs          # 由规格重新生成全部 SVG
node tooling/scripts/architecture/diagram-render.mjs --check   # CI：SVG 必须与规格一致
```

  渲染器会强校验：节点不重叠、关系必须正交、连线不得穿过其它节点、标签不得压节点/彼此重叠、
  元素不得越界。新增外部实体时必须同时给关系与不冲突的走线坐标。

---

## 5. 「三方」与「一方但独立部署」的边界

| 类别 | 例子 | 谁部署/持密钥 |
|---|---|---|
| 真正的第三方 SaaS / 开源组件 | OpenAI/Anthropic/Ark、LiveKit(开源)、PostgreSQL、SearXNG、MinIO | 部署者自建或向厂商购买；密钥归部署者/用户 |
| 一方实现、独立进程/信任边界 | Relay Role、x-config、OAuth Login Broker、Sandbox Provisioner | Peers 官方或部署者按 Profile 部署 |
| 纯编译期库 | OpenMLS、libp2p、hpke-rs、pgx、GORM、Hertz、Tauri、React | 随我们的产物分发，无独立运维实体 |
| 用户自配扩展点 | MCP Server、CLI Agent、自带 API key 的模型 | 最终用户/部署者 |

信任原则：厂商密钥（如未来 APNs `.p8`）只归官方发行方运营的网关；Station 是用户自部署，
物理上不持有发行方凭据。详见 [runtime-secrets](./runtime-secrets/README.md)。

---

## 6. 「全量清单」到底以哪里为准（三个层次，不要混用）

1. **架构登记（本文件）**：系统级外部实体、集成模式、必要性、信任/凭据边界、文档链接。
   新增/下线外部实体必须改这里。
2. **实际部署实例（环境仓 `env`，独立 Git 仓库）**：`peers-touch/0-tpl/services.yml`
   （服务模板）、`peers-touch/0-tpl/dependencies.yml`（主机/镜像/工具链依赖）、
   `peers-touch/<profile>/topology.yml|services.yml|inventory.yml`（每台机器/每个 Profile
   的真实主机、端口、域名、镜像）。例如 `home` profile 里的 Ollama。
3. **完整依赖 BOM（各 manifest + lockfile）**：
   - Go：`apps/station/app/go.mod`、`apps/station/frame/go.mod`（及各自 `go.sum`）
   - Rust：`packages/*/Cargo.toml`、`apps/*/src-tauri/Cargo.toml` 与 `Cargo.lock`
   - 前端：各 `package.json` / `pnpm-lock.yaml`

   本文件 §7 只列**有架构意义的直接依赖**；几百个传递依赖以 lockfile 为准。

---

## 7. 有架构意义的编译期直接依赖（非穷尽 BOM）

| 领域 | 依赖 | 用途 | 位置 |
|---|---|---|---|
| 群端到端加密 | `openmls` 0.8.x + `openmls_traits/rust_crypto/memory_storage/basic_credential` | MLS 群组消息 | `packages/messaging-core` |
| 直连加密原语 | `hpke-rs`、`x25519-dalek`、`ed25519-dalek`、`hkdf`、`aes-gcm`、`sha2` | HPKE 封装、X3DH/双棘轮、签名 | `packages/messaging-core`、`packages/secure-content-core`、`packages/device-link-core` |
| 联邦网络 | `libp2p` + `libp2p-kad-dht` | P2P 传输与发现 | `apps/station/frame` |
| 媒体控制 | `livekit/server-sdk-go/v2`、`livekit/protocol` | LiveKit 房间/控制 | `apps/station/app` |
| 对象存储 | `minio/minio-go/v7` | S3 客户端 | `apps/station/frame` |
| 持久化 | `jackc/pgx/v5`、`gorm.io/gorm` + postgres/sqlite driver | 数据访问 | `apps/station/app`、`frame` |
| HTTP 框架 | CloudWeGo Hertz | Station 子服务器 HTTP | `apps/station` |
| 客户端外壳 | Tauri v2、React/TS | Desktop / Mobile | `apps/desktop`、`apps/mobile` |
| 合同 | `prost` / `protobuf` 生成 | Proto-first 协议 | `model/domain`、各 Rust/Go 包 |

---

## 8. 变更维护规则

- 新增任何**运行期外部实体**（新中间件、新 SaaS、新 sidecar、新供应商）：
  1. 在 §3 对应分组登记稳定 ID（`EXT-*`）与集成方式/配置/凭据/降级；
  2. 若属于系统上下文，改 `system-context.diagram.json` 并重渲染、过 `--check`；
  3. 写/链权威架构文档与（如需要）运维部署文档；密钥走环境变量/secret 管理，禁止入库；
  4. 在环境仓对应 Profile 补部署定义（部署实例真相在 env 仓）。
- 下线实体：标记弃用与替代项，遵循 append-only / 不保留兼容层的项目约定。
- 本文件与代码/manifest 冲突时，以上层架构源与当前源码为准，并立即修正本登记。
