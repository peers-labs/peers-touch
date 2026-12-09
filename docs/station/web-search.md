# Station Web Search 部署与配置

> **Status**: active
> **Updated**: 2026-12-09
> **Audience**: Station 操作员 / 自部署用户
> **架构与登记**: [Agent Web Search 与 SearXNG 实体登记](../architecture/domains/agent/web-search.md)（决策 [WS-D01](../architecture/domains/agent/decisions.md#ws-d01)）

本文说明如何让 Agent 的 `web_search` 工具能查到实时公网信息（例如“今天的新闻”）。
它**不是**社交内容搜索（那是 [social-search.md](./social-search.md) 的封闭域检索）。

当前唯一随版本交付、且**无需任何 API key** 的后端是自托管的 **SearXNG**。
需要 key 的商用搜索后端不在版本内；未来可通过 `SearchProvider` 插件接口按需加入，无需改动工具本身。

## 1. 为什么需要一个 SearXNG 实例

`web_search` 要发现来源 URL，而 `web_fetch` 只能抓取已知 URL。SearXNG 是开源（AGPL-3.0）
元搜索引擎，聚合 Bing/百度/Google 等上游，免费、无额度、无需 key，最契合 Station 自部署拓扑。

> 搜索本身总有成本：要么自托管（你出一点算力），要么用带免费额度的商用 API（要注册 key）。
> Peers 选择把“免费自主”的 SearXNG 作为默认，且不内置任何不可信的公共实例。

## 2. 开启 JSON 格式（最容易踩的坑）

SearXNG 默认关闭 JSON，直接请求会得到 `403 Forbidden`。准备一个 `settings.yml`：

```yaml
# /opt/searxng/settings.yml
use_default_settings: true

server:
  secret_key: "改成一串随机长字符串"
  limiter: false          # 本机/内网使用可关闭限流；公网暴露请保持 true 并配反代

search:
  formats:
    - html
    - json
```

国内网络建议启用可达引擎（追加到同一文件）：

```yaml
engines:
  - name: bing
    engine: bing
    disabled: false
  - name: baidu
    engine: baidu
    disabled: false
```

> 上游引擎可达性因部署网络而异。若全部 timeout，请检查 SearXNG 容器的出站网络/DNS，
> 或在配置里换用当前网络可达的引擎。

## 3. 用 Docker 启动

```bash
docker run -d --name searxng --restart unless-stopped \
  -p 127.0.0.1:8888:8080 \
  -v /opt/searxng/settings.yml:/etc/searxng/settings.yml:ro \
  searxng/searxng:latest
```

只绑定 `127.0.0.1`：Station 与 SearXNG 同机时最安全。若 Station 在别的容器/主机，
改为内网地址并做好访问控制，不要把未鉴权的 SearXNG 直接暴露公网。

docker-compose 片段：

```yaml
services:
  searxng:
    image: searxng/searxng:latest
    container_name: searxng
    restart: unless-stopped
    ports:
      - "127.0.0.1:8888:8080"
    volumes:
      - /opt/searxng/settings.yml:/etc/searxng/settings.yml:ro
```

## 4. 验证 SearXNG JSON

```bash
curl -G 'http://127.0.0.1:8888/search' \
  --data-urlencode 'q=today news' \
  --data-urlencode 'format=json' | head -c 400
```

能看到 `"results":[...]` 即成功；返回 403 说明第 2 节的 `json` 没生效。

## 5. 让 Station 使用它

在当前 Profile 的 Station 环境变量（`make profile <name>` 对应的 station env / compose 环境）中设置：

```bash
PEERS_WEB_SEARCH_PROVIDER=searxng
PEERS_SEARXNG_BASE_URL=http://127.0.0.1:8888
```

地址写法取决于部署形态：

- Station 直接跑在宿主机：`http://127.0.0.1:8888`。
- Station 在容器、SearXNG 在宿主机：`http://host.docker.internal:8888`（或宿主网桥 IP）。
- 两者在同一 docker 网络/compose：用服务名，如 `http://searxng:8080`。

重启 Station 后，让 Agent “查一下今天的新闻”即可。搜索结果只是摘要，Agent 会用 `web_fetch`
抓取最相关的原始链接取证。

## 6. 环境变量

| 环境变量 | 作用 | 默认 |
|---|---|---|
| `PEERS_WEB_SEARCH_PROVIDER` | 选择已注册的搜索后端名 | `searxng` |
| `PEERS_SEARXNG_BASE_URL` | SearXNG 实例地址 | `http://127.0.0.1:8080` |

> 未来若加入其它后端（商用搜索或厂商原生联网），它们会以独立插件注册，
> 届时会在此表追加各自的配置；`web_search` 工具与模型合同不变。

## 7. 故障排查

| 现象 | 原因 / 处理 |
|---|---|
| `searxng JSON format is disabled`（403） | `settings.yml` 没开 `search.formats` 含 `json`，重启容器 |
| `searxng request failed: connection refused` | SearXNG 未启动或 base URL 不通；容器间用服务名而非 127.0.0.1 |
| `results` 为空、`unresponsive_engines` 超时 | 上游引擎在该网络不可达；启用 bing/baidu，检查容器出站 |
| `unknown web search provider` | `PEERS_WEB_SEARCH_PROVIDER` 名字未注册；错误会列出当前已注册后端 |
| 能出结果但抓链接失败 | 目标是内网/环回地址，被 `web_fetch` 的 SSRF 防护拒绝（预期） |

## 8. 隐私与安全

- 自托管 SearXNG 时查询不经过 Peers 或任何搜索 SaaS；但 SearXNG 会把查询转发给它配置的上游引擎。
- 搜索后端地址只能由服务端环境配置，模型无法指定，避免借搜索发起 SSRF。
- `web_search` 是只读 `external-read` 能力，受能力绑定与审批策略约束。
