# Agent Web Search 与外部搜索实体登记（SearXNG）

> **Status**: accepted（技术方案 WS-D01 已确认；实现已落地，真实上游结果待部署网络验证）
> **Created**: 2026-12-09
> **Owner**: Peers-Touch Agent Team
> **Decision**: [WS-D01](./decisions.md#ws-d01)
> **External registry**: [External Services Registry](../../platform/runtime/external-services.md)（实体 `EXT-SEARCH-SEARXNG`）
> **Architecture diagram**: [system-context.svg](../../system-context.svg)（Station → SearXNG, `web search`）
> **Operator guide**: [Station Web Search 部署](../../../station/web-search.md)
> **Research**: [Agent 工具能力对标 2026-12-09](../../../research/agent-tool-capability-benchmark-20261209.md)

---

## 1. 本文登记什么

本文是 Agent「外网信息检索」能力的**一级架构声明**，并把新增的外部实体
**SearXNG** 按外部组件（与 OpenMLS 同类治理级别，但形态为独立服务而非编译库）登记在册。

它回答三件事：

1. `web_search` 在 Peers 架构中的位置、所有权与信任边界；
2. SearXNG 作为一个可选外部实体的身份、部署、凭据、数据流与失败语义；
3. 为什么不把搜索做成写死的单一供应商，以及与既有 Search 域的边界。

本文不是部署手册（见 [Station Web Search](../../../station/web-search.md)），也不是研究报告
（见 [对标研究](../../../research/agent-tool-capability-benchmark-20261209.md)）。

## 2. 与既有 Search 域的边界（避免第二个 Search 架构）

仓库已存在 [Search 域](../search/README.md)（`docs/architecture/domains/search/`、
`model/domain/search/search.proto`），它解决的是**联邦社交公开内容的封闭域检索**
（Station 派生索引、Social Post/Comment、Client/Station 信任边界），见
[Station Social Search](../../../station/social-search.md)。

| 维度 | Search 域（既有） | Agent Web Search（本文） |
|---|---|---|
| 检索对象 | 本联邦/本站的 Social 公开内容 | 公网网页与实时信息 |
| 数据来源 | Station 自有账本/派生索引 | 外部搜索供应商/元搜索 |
| 合同 | `search.proto` 强类型 | Agent 工具合同 `web_search` + Provider SPI |
| 典型问题 | “某人发过什么” | “今天新闻/最新价格/知识截止后的事实” |
| 所有权 | Search domain owner | Agent tool/runtime owner |

两者**不共享索引、不互相调用、不合并合同**。Agent 拿到 `web_search` 结果后，
若需要读取某条原始页面证据，走既有的 `web_fetch`（带 SSRF 防护），而不是 Search 域。

## 3. 运行时位置与拓扑

```text
Model Provider (Doubao/Ark, OpenAI, ...)
        │  tool call: web_search
        ▼
Station Agent Turn Loop（单一真源、能力准入/绑定/审批/审计）
        │  ToolRegistry: web_search
        ▼
WebSearchService ── SearchProvider SPI（注册中心）
        └── SearXNGProvider   (keyless, 自托管/受信实例, 外部实体 EXT-SEARCH-SEARXNG；默认且当前唯一随版本交付)
        └── 未来插件：keyed SaaS / 厂商原生联网（独立文件自注册，不改核心）
        │  出站 HTTP(S)，有超时/字节上限
        ▼
SearXNG sidecar / 远程实例 ──► 上游引擎（bing/baidu/google/...）

结果（title/url/snippet/published_at，有界）回到模型；
模型再用 web_fetch 取原始 URL 作为证据。
```

- 编排权威在 **Station**：`web_search` 是 Station-owned builtin，登记在
  `packages/agent-tool-contracts/catalog.json` 与生成投影 `builtin_tool_contracts.gen.go`，
  风险类 `external-read`，默认 `AUTO` 审批（只读检索），仍受能力绑定与 readiness 约束。
- Desktop/Mobile 不实现搜索后端；它们只消费 Station 投影与结果。这与
  [service-coordination](../../platform/runtime/service-coordination.md) 的
  Client↔Station 边界一致。
- `web_search` 是 `run_tool_plan` 只读白名单允许嵌套的工具之一，因此可在一个受控计划内
  “搜索→抓取”，但计划内不允许任何写/审批类工具。

## 4. 外部实体登记：SearXNG

> 登记原则对应“如无必要，勿增实体；既引入，必须登记”。SearXNG 是**可选**实体，
> 不是 Station 启动硬依赖；未配置时 Station 正常启动，仅在调用 `web_search` 时返回
> 明确的“未配置搜索后端”错误。

| 登记项 | 内容 |
|---|---|
| 实体稳定 ID | `EXT-SEARCH-SEARXNG` |
| 名称 | SearXNG（元搜索引擎） |
| 类型 | 外部独立服务 / 可选 sidecar 或远程实例（非 Peers 编译模块） |
| 许可证 | AGPL-3.0（独立进程，通过 HTTP/JSON 集成，不链接进 Peers 二进制） |
| 官方 | https://docs.searxng.org/ |
| 引入动机 | 免费、无 API key、无额度、可自托管、聚合多引擎；契合 Station 自部署拓扑 |
| 集成点 | `service/web_search_searxng.go` 的 `SearXNGProvider`，实现 `SearchProvider` SPI |
| 配置 | `PEERS_WEB_SEARCH_PROVIDER=searxng`、`PEERS_SEARXNG_BASE_URL`（默认 `http://127.0.0.1:8080`） |
| 凭据 | **无**。SearXNG 本身不需要 key；不得向其发送 Station/模型密钥 |
| 部署形态 | Station 操作员自管 Docker 容器（建议与 Station 同机/同 compose），或受信内网实例 |
| 必需配置 | `search.formats` 必须含 `json`，否则 `/search?format=json` 返回 403；provider 对此给出可操作错误 |
| 数据边界 | 查询词（可能含用户/模型内容）发往操作员配置的 SearXNG；SearXNG 再转发给上游引擎 |
| 资源边界 | 单次 15s 超时、响应体上限 256KiB、结果条数钳制 1..10、摘要截断 1000 字 |
| 所有权 | Station 操作员拥有并运维该实例；Peers 只拥有 provider 适配与合同 |
| 失败隔离 | SearXNG 不可用/超时/403/空结果只让 `web_search` 失败或为空，不影响对话、`web_fetch`、浏览器与其他工具 |
| 与 openMLS 的异同 | 同为“外部成熟组件、显式登记、不私有 fork”；openMLS 是编译进 `messaging-core` 的库，SearXNG 是进程外服务，故多一层部署与网络边界登记 |

### 4.1 为什么不是默认公共实例

公共 SearXNG 实例大多关闭 JSON、有限流、且会看到全部查询；把 Station 默认指向不可信公共实例
会同时损害可用性与隐私。因此默认 base URL 仅指向本机 `127.0.0.1:8080`，**不内置任何公共实例**。
是否使用远程/公共实例由操作员显式配置并自担信任。

## 5. Provider SPI 与插件注册（加后端不改核心）

检索后端与 Agent 工具合同通过稳定接口解耦，避免供应商锁定，也避免把某一家的字段泄漏给模型：

```go
type SearchProvider interface {
    Name() string
    Search(ctx context.Context, query string, maxResults int) ([]WebSearchResult, error)
}
```

`search_provider.go` 提供进程内工厂注册中心：`RegisterSearchProvider(name, factory)`、
`NewSearchProvider(SearchProviderConfig{Name, BaseURL, APIKey})`、`RegisteredSearchProviders()`。
**新增一个搜索插件只需**：新建一个文件实现 `SearchProvider`，在其 `init()` 里调用
`RegisterSearchProvider("xxx", factory)`。工具 schema、`WebSearchService` 校验、agent.go 装配、
契约 `web_search` 都不需要改动。未知 provider 会返回错误并列出已注册后端。

| Provider | 状态 | 凭据 | 说明 |
|---|---|---|---|
| `searxng` | **已实现 + hermetic 测试 + 自注册** | 无 | 唯一随版本交付的后端；自托管、免费、可控，默认 `PEERS_WEB_SEARCH_PROVIDER=searxng` |
| 其它 keyed SaaS（Tavily/Exa/Brave 等） | **未随版本交付** | 需要 key | 早期曾加 Tavily，因当前没有 key、不可用，按“用不了的不保留”已删除实现；未来作为独立插件文件按上述 SPI 重新加入即可，无需改核心 |
| 厂商原生联网（如 Ark/豆包 web_search） | 规划中 | 复用模型 key | 同样以独立 `SearchProvider` 插件接入；受厂商免费额度约束 |

选择逻辑（`SearchProviderNameFromEnv` / `NewConfiguredSearchProvider`）：
`PEERS_WEB_SEARCH_PROVIDER` 指定名称，缺省为 `searxng`；provider 工厂自行读取各自环境变量
（SearXNG 读 `PEERS_SEARXNG_BASE_URL`，默认 `http://127.0.0.1:8080`）。
构造失败会延迟到首次调用返回，不阻止 Station 启动。**绝不静默伪造结果或回退到不可信来源。**

## 6. 安全与隐私

- **出站目标由配置决定，不由模型决定**：SearXNG base URL 来自服务端环境，模型只能给查询词，
  不能指定任意 URL 作为搜索后端，因此不存在“模型借搜索打内网”的 SSRF 面。
- 搜索结果中的 URL 仍不可信；读取正文必须经过 `web_fetch` 的 loopback/私网/元数据地址拒绝与
  重校验（SSRF 防护）。
- 发往搜索后端的只有查询与必要的 `User-Agent/Accept`；不附带 Authorization、Station 密钥或用户身份。
- 隐私：自托管 SearXNG 时查询不经过第三方；若未来接入商用 SaaS，查询会离开 Station，需在用户文档告知。
- 所有错误经工具结果返回可恢复业务错误，不吞错、不打印敏感信息。

## 7. 失败语义

| 情形 | 行为 |
|---|---|
| 所选 provider 未注册/构造失败 | `web_search` 返回带已注册后端列表的配置错误；Turn 不失败 |
| SearXNG 连接拒绝/超时 | 返回带上下文的 `searxng request failed`，模型可改用 `web_fetch` 或告知用户 |
| SearXNG 返回 403 | 明确提示“JSON format is disabled”，指向开启 `search.formats` |
| 后端 5xx/非 2xx | 类型化错误（含 HTTP 状态，不含凭据） |
| 响应超 256KiB / 非法 JSON | 有界读取后返回解码错误 |
| 结果为空 | 返回空 `results` 与 provider 名，`ok=true` |
| SearXNG 整体宕机 | Station 与其他工具不受影响（失败隔离） |

## 8. 验证与证据边界

- 单元/hermetic：`web_search_searxng_test.go`（JSON 解析、403 引导、条数钳制、自注册/环境选择、Dispatch）、
  `search_provider_test.go`（插件注册扩展契约、未知 provider）、`web_search_tool_test.go`（校验、钳制、nil provider、Dispatch）全部通过；service 包全量测试通过。
- 真实组件：已用 `searxng/searxng:latest` 容器验证开启 JSON 后 `/search?format=json` 返回 200 与正确信封。
- **UNPROVEN**：在 Agent Shell 沙箱内 Docker 容器无出站路由（`Network is unreachable`），
  未取得真实上游结果；真实引擎命中需在正常部署网络按 [Station Web Search](../../../station/web-search.md) 验证。
- 本能力当前为 Station 后端 + 契约；Desktop 渲染/专用 UI 与 Ark-native provider 为后续项。

## 9. 变更登记

- 2026-12-09：建立本文与决策 WS-D01；新增 `SearXNGProvider`、契约 `web_search*` 与部署文档；
  从“仅 Tavily”扩展为“SearXNG 免 key 默认 + Tavily 可选”。
- 2026-12-09（同日修订）：按“需要 key、当前用不了的不保留”，**删除 Tavily 实现与测试**；
  `SearchProvider` 收敛为带工厂注册中心的稳定插件 SPI（`search_provider.go`，provider 自注册），
  SearXNG 成为唯一随版本交付的后端；未来 keyed/厂商原生后端以独立插件文件加入，不改工具与服务。
