# 内部 Profile 自签名引导（Self-Signed Bootstrap）

> Status: draft（North Star 已获 owner 口头批准，待架构评审与落地）
> Created: 2026-12-12
> Owner: Identity and Access / Node Connectivity
> 归属：[Mobile Scan Login](./design.md) 的引导与安全子域；新增决策 MSL-D08。

## 1. 要解决的已验证问题

内部/自托管 Profile（典型：办公室局域网、纯 HTTP、无公网域名）在
「Desktop 扫码登录手机」时无法生成可扫描的二维码。

corpstable 试点（`http://10.37.195.98:18280`，`STATION_RELAY_ENABLED=false`）
的运行时证据：

| 事实 | 分类 | 证据 |
|---|---|---|
| `/auth/device-link/create` 返回 200，offer 正常落库 | verified_fact | Station 容器日志 `POST .../create 200`、`device_link_offers` 行 |
| 新设备已注册、引擎激活（身份连续性重置后） | verified_fact | `actor_devices` 出现 `01M9N26W… vs=1`；桌面 `account_get_device_id OK`、`messaging:bootstrap` 成功 |
| 最新 offer 的 `locator_template` 为空，`redacted_offer`=1386 字节 | verified_fact | `device_link_offers` 列查询 |
| 桌面 QR 编码失败，错误码 `PAYLOAD_TOO_DENSE`，qrLink=1926 字符，前缀为完整 offer `peers-touch://device/link#CAES…` | verified_fact | 临时 onError 上报（已移除） |
| `Prepare` 仅在 canonical origin 为 `https://` 时设置 `bundle.Retrieval` | verified_fact | `apps/station/.../device_link/infrastructure/network.go:43-51` |
| `Retrieval==nil` 时不生成 locator，只返回完整 Offer | verified_fact | `offer_material.go:56-63` |
| 手机端在 `EndpointTlsTrust` 非空时按 SPKI 固定，为空则回退系统根 | verified_fact | `packages/station-trust`、`apps/mobile/.../device_link`（源码路径，待补行号） |
| 桌面主 REST 客户端为裸 `reqwest + rustls`（webpki 根），不读系统钥匙串，未接 SPKI | verified_fact | `apps/desktop/src-tauri/Cargo.toml:30`、`station_runtime/client.rs:1890` |
| 发现/路由客户端已具备 `endpoint_tls_client_config(tls_trust)` | verified_fact | `station_discovery.rs:269-279`、`securehttp/identity.go:124-140` |
| 既有合同已把「生产自签名引导」列为未闭合能力，且要求带外 SPKI/CA 走 endpoint-scoped trust | verified_fact | `design.md:34,86-88,121-122`、`data-model.md:26-29` |

结论（inference，由上述事实直接支撑）：这不是身份连续性问题（已另行修复），
而是「HTTP 内部站点 → 不发紧凑 locator → 1926 字符整包 offer → QR 超密度」。
协议的短引用路径要求一个**受验证的 TLS retrieval 端点**；内部 Profile 没有公网
CA 证书，因此需要一等公民的**自签名 + endpoint-scoped SPKI/CA 信任流程**。

## 2. 目标与非目标

### 目标
- 内部/离线 Profile 用自签名证书提供 HTTPS retrieval origin，使 Station 下发
  ≤301 字节的紧凑 `DeviceLinkLocator`，桌面显示 v15 量级可扫二维码。
- 信任通过**带外、endpoint-scoped** 的 SPKI/CA 材料建立并固定，复用现有
  route/material 与 `station-trust`，不新增全局「接受所有证书」开关。
- Desktop 主 REST 客户端与 Mobile retrieval 客户端使用同一套 TLS trust 语义。
- 为 corpstable 提供可复现、可回滚的试点（自签证书 + TLS 终止 + Profile 配置）。

### 非目标
- 不削弱任何身份/endpoint 检查，不通过缩小 QR 模块、降低纠错或放大不可扫密度
  来「骗过预算」（合同明令禁止）。
- 不把自签名证书本身当作操作者身份证明；操作者身份仍由 Actor 连续性、设备证书
  与扫码带外源证明（QR/已验证 route）建立。
- 不替代公网 HTTPS/Relay 的安全引导；它们仍是默认优先路径。
- 不在本期做通用证书管理 UI/CA 签发服务。

## 3. 信任模型与边界

- **信任根来源**：Station 节点 Ed25519 身份（`StationPeerID`/root key）是跨端
  不变根；TLS 证书由该身份或 Profile 显式配置的长期自签 CA 签发。SPKI 指纹随
  已验证的 route / connection material / locator 带外到达客户端。
- **Desktop**：首次添加/刷新 Station 时，经已签名 route 或带外导入获得
  `EndpointTlsTrust`（SPKI 或 CA PEM），持久化为该 origin 的 pin（TOFU + 后续强制）。
  主 `StationClient` 构建 rustls 时注入该 pin；无 pin 时维持系统根校验。
- **Mobile**：从 locator 的 `EndpointTlsTrust` 取得 SPKI，用于 retrieval HTTPS；
  该能力已存在，本特性负责让服务端真正填充它。
- **禁线**：禁止 `danger_accept_invalid_certs` 式全局放行；禁止把 pin 做成可被
  任意网页/远程响应改写；pin 变更必须走新的带外验证或显式用户确认。

## 4. 目标契约（proto-first 增量）

- `PublicEndpointConnectionMaterial` 对 `DIRECT_STATION` + HTTPS origin 填充
  `EndpointTlsTrust`：
  - 首选 leaf SPKI SHA-256（与实际 TLS 服务证书一致）；
  - 自签 CA 场景可给 CA SPKI/证书，由 `station-trust` 定义匹配规则。
- 该材料仍由 Node Authorization 签名并设有效期；`VerifyPublicEndpointConnectionMaterial`
  的既有约束（schema 版本、canonical origin、身份/root、lifetime）保持不变。
- `DeviceLinkLocator` 已含 `EndpointTlsTrust`，无需改 wire 结构；仅补齐服务端填充。
- 失败语义：无法获得合格 TLS material 时，保持现状——不发 locator；内联仍超预算则
  返回明确的「需要可引导端点/连接文件」能力错误，而不是渲染必然失败的二维码。

## 5. 实现切片（顺序，不含排期）

1. **Station TLS 终止**：为外层 Hertz 增加可选 TLS（env/profile 配置 cert/key 或
   复用节点 TLS 身份），默认关闭；内部 Profile 显式开启。确保实际证书 SPKI 可被
   读取用于材料。
2. **材料填充**：`PublicConnectionMaterial` 在 HTTPS direct 时写入 `EndpointTlsTrust`，
   并让 `network.go` 的 https 门槛与新材料一致。
3. **Desktop 主客户端 pin**：把 `endpoint_tls_client_config` 接入主 `StationClient`
   构建路径，pin 来自 active route/material；补充 pin 持久化与 TOFU 语义。
4. **Profile/部署**：env 仓库为内部 Profile 提供自签 CA/leaf 生成与挂载、
   `PEERS_NODE_SERVER_BASEURL=https://…`、端口与回滚说明。
5. **验证**：Go/Rust 单测（材料 SPKI、pin 匹配/不匹配、无 pin 回退）、
   打包桌面真机出码、Mobile 扫码 SPKI 通过并完成配对。

## 6. corpstable 试点（A）

- 在 `10.37.195.98` 为 `10.37.195.98` 生成长期自签 CA 与 leaf（SAN 含该 IP；
  如经域名访问再补 DNS SAN）。
- 以可回滚方式提供 HTTPS 终止（优先复用 compose 内 TLS 边车或 Hertz TLS），
  反代到现有 loopback/容器内 18280；不改变业务端口与数据。
- 切换 `PEERS_NODE_SERVER_BASEURL` 到 HTTPS origin 并滚动重建 station。
- Desktop 用步骤 3 的 pin 信任；验证紧凑码与手机扫码。
- 已完成的身份连续性重置（删除旧 `actor_devices`/`actor_identity_keys` 并重新锚定
  `01M9N26W`）保持有效；回滚锚点见远端
  `/tmp/corpstable-identity-backup-20261212-203103.sql` 与本地
  `corpstable-app/data.quarantine-20261212-200333`。

### 6.1 独立 bootstrap origin 与内层 Direct identity 对齐（已落地）

- 不能把 `PEERS_NODE_SERVER_BASEURL` 直接改成 edge 的 HTTPS origin：访问门 origin
  严格校验与 Desktop OAuth 仍走 HTTP 控制面（`http://10.37.195.98:18280`），改 baseurl
  会打坏既有 HTTP 客户端。因此新增**独立**的
  `PEERS_NODE_PUBLIC_BOOTSTRAP_ORIGIN=https://10.37.195.98:18443`
  （`peers.node.public.bootstrap.origin`），只用于 offer/locator 的发现材料与 edge。
- 关键陷阱：手机 Direct 路由在 discovery（edge HTTPS，`access` 语句回显 edge origin）
  之后，会经 **libp2p secure-HTTP 内层通道**（`/ip4/<host>/tcp/4201` + 节点内层
  SPKI pin + h2）请求 `station-identity`。该内层流经 `securehttp` loopback 反代，
  反代会剥离所有 `X-Forwarded-*` 且 h2 请求无 authority，origin 解析回退到 baseurl
  的 HTTP origin。移动端 `verify_station_identity_response` 对 Direct 强制
  `canonical_origin == route.endpoint_origin`，不一致即 `canonicalOriginMismatch`
  并被候选循环 `continue` 吞掉，表现为服务端只见 access/bootstrap、永无 claim。
- 修复（`e6642bebc`）：`securehttp.Ingress` 新增服务端配置的 `PublicOrigin`，在
  **剥离客户端转发头之后**注入受信 `X-Forwarded-Proto/Host`，使内层 identity 与
  edge discovery 绑定同一公开 origin；未配置时维持 baseurl 回退（行为不变）。
  接线见 `native_init_top_comp.go` 传 `bootstrap.PublicBootstrapOrigin()`。
- 验证：用 `station-libp2p-http` 同款 Route/pin 的主机探针，修复前内层
  `canonical_origin=http://10.37.195.98:18280`（650B），修复后为
  `https://10.37.195.98:18443`（651B，与 edge access 一致）；真机扫码随后产生
  claim（state `CLAIMS_PENDING`）→ Desktop 批准 → `/auth/device-link/material`
  200，端到端打通。

## 7. 备选与拒绝

- **自适应放大整包 QR / 降纠错硬塞**：拒绝。1926 字节在 Q 级需 v33+，340px 下
  模块低于可扫下限，且违反 `design.md:121-122`「不能缩小模块骗过预算」。
- **把自签 CA 装进 macOS 钥匙串**：不足以解决，桌面是 rustls/webpki，不读系统根；
  且手机仍需 locator SPKI。
- **放宽 `network.go:48` 允许明文 HTTP 当 Retrieval**：拒绝作为默认；bootstrap
  secret 走明文会扩大同网嗅探风险。如未来要支持，需独立安全评审与显式策略开关。

## 8. 质量证据门槛

- 单测：自签材料 SPKI 正确填充；pin 匹配放行、不匹配 fail-closed；无 pin 时维持
  系统根；HTTP origin 不产生 locator。
- 真机：corpstable 桌面显示紧凑 QR（诊断 `version <= 15` 量级、`bytes` 显著下降）；
  Android/iOS 扫码完成 SPKI 校验、offer 解封与设备授权。
- 回滚：关闭 TLS profile 开关即回到 HTTP；身份锚点备份可恢复。
