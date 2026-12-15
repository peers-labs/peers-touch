# UEA 集成与落脚点映射（Integration）

> Status: Draft
> 本文把目标态 UEA 映射到 Peers 今天已经存在的使用点。**现状是背景与迁移落点，不是设计依据**；目标关系以 [design.md](./design.md) 为准。本文不含分期排期（架构接受后由执行方法论产出）。

## 1. 跨运行时集成

| 运行时 | 在 UEA 中的职责 | 已有基础 | 目标接入 |
|---|---|---|---|
| Model / `model/domain` | EP 跨端契约真源（proto）+ 标准 `plugin.schema.json` 真源 | `channel.proto`、`runtime_plugin.proto`、`provider_plugin.proto`、`skill.proto`、`capability.proto`、`agent.proto` | 新增 `extensibility/`；把现仅存于 peers-plugins 的 schema 上收 root，补 channel/plane-kind，导出版本化 JSON Schema |
| `peers-plugins`（独立官方仓，follower） | 官方插件包与样例 | `applets/ skills/ agents/ mcp/ providers/ storefront/`、根 `plugin.schema.json` | 改为 pin 消费 root 发布的 schema/SDK；不在该仓定义标准 |
| Station | 跨端目录、签名源、服务端适配器（Channel/Provider）、凭据、安装记录权威 | `channel/pluginpkg`、`pluginrpc`、`providerplugin`、`pluginruntime`、`applet_store`、`skills_market` | 统一 Plugin Registry/Installation；Channel/Provider 收编为 B2 EP |
| Desktop (Tauri/Rust) | 本地装载、UI EP 注册表、本地 Skill/MCP、Applet 宿主、受管工作区 | `application/{skills,mcp,provider,channels,applets,plugins,skills_market}`、`agent_workspace`、Applet Runtime | 建进程内 EP Registry + Contribution 装载；清理旧 HTTP plugin 残留 |
| Mobile | 轻量接续：B0 内容、B1 Applet、远程 Station 适配器 | Tauri Mobile + Applet 宿主 | 只装允许的绑定/平面，不承载 B3 |
| Prototype (`packages/prototypes`) | 设计/交互验证与契约样板，不是运行时真源 | `ui-system/registry.ts`、plugin-market、RailPins | 用 EP/贡献模型重写硬编码 rail/settings 作为可运行样板 |
| Official Site / Atlas | 公开投影 | material-atlas projections、site explorer | 只读投影已认证插件/EP |

## 2. 现状使用点 → 目标 EP / 绑定 / 处置

| 今天的使用点（背景） | 本质 | 目标 EP | 绑定 | 处置方向 |
|---|---|---|---|---|
| 一级 rail 图标（chat/agent/moments/market/Peer/通知/设置，硬编码数组） | 导航贡献 | `ep.ui.rail.item` | B0 | 宿主项内建为内置贡献；插件可新增；Pin 区成为用户态排序而非协议 |
| 设置页分区 | 设置贡献 | `ep.ui.settings.section` | B0/B1 | 分区注册表化；插件设置由 configSchema 渲染 |
| 插件市场/启动器（prototype + 设计） | 分发/管理 UI | 消费 Plugin Registry | — | 商店仍 applet/agent 两类；plane 决定可见性 |
| Applet（Note/Atelier、Lynx、Bridge/Gateway） | 沙箱 UI 应用 | `ep.ui.surface` / `ep.applet` | B1 | 直接作为 B1 参考实现，纳入统一清单/签名 |
| Skill 市场 + `SKILL.md` + skills_market 验签 | 技能贡献 | `ep.agent.skill` | B0（+受控脚本） | 收编为 signed-catalog 源；正文/资源经 SkillPackage 下发 |
| MCP 客户端/设置 | 外部工具协议 | `ep.agent.tool` | B2（MCP） | 不另造工具协议；MCP server 即工具贡献 |
| Knowledge / RAG | 知识贡献 | `ep.agent.knowledge` | B0+索引 | 清单化资源/来源/版本 |
| Agent Hooks / Commands（proto 已有） | 钩子/命令贡献 | `ep.agent.hook`、`ep.agent.command` | B0/受控回调 | 补装载与 blocking 能力校验 |
| Workspace（受管目录 / OSS 目录型·Git 型 / 沙盒设计） | 环境预设与执行落点 | `ep.agent.workspace-preset` | B0 + 执行平面 | 预设可分发；用户目录/仓库是数据不是插件；AGENTS.md 按信任处理 |
| Channel / Lark（`channel` subserver、pluginlark、lark-channel-plugin） | 消息渠道适配器 | `ep.channel.adapter` | B2 stdio JSON-RPC | 作为 OPP-RPC 官方参考；补签名/consent/环境白名单/沙箱/强类型 schema |
| Bot（飞书机器人） | Channel + Agent + Binding 组合 | Composition（非 EP/插件类型） | B2+Agent | 统一 binding.agent_id 与策略（access/group/thread） |
| Provider 插件（provider_plugin.proto、enroll） | 模型/运行时适配器 | `ep.model.provider`、`ep.agent.runtime` | B2 gRPC/RPC | 与 UEA 内核对齐身份/配置/凭据 |
| `frame/core/plugin`（broker/router/native） | 进程内框架扩展 | `ep.station.frame` | B3 | 明确为高信任内核 SPI，不进开放商店 |
| Desktop `application/plugins`（旧 HTTP tool manifest） | 已否决路线残留 | — | — | 随 Custom HTTP Plugin 退役计划清理；工具统一走 MCP |
| Custom HTTP Plugin（2026-09 reject/remove） | 已废弃 | — | — | 保持永久废弃，不复活、不映射进 Tool/MCP |
| x-config 签名 catalog / 主题皮肤 | 配置/令牌下发 | `ep.config.directive`、`ep.theme.tokens` | B0 | 归配置平面，复用签名底座，不进插件安装生命周期 |
| locales / i18n | 文案 | `ep.i18n.namespace` | B0 | 命名空间贡献 + BCP-47 |
| Material 验收 Gate/Technique/Fixture、material planner | 工程治理扩展 | `ep.qa.gate/technique/fixture` | B0/受控 | 作为工程平面 EP；与 Material Atlas 互为投影 |
| A2A | Agent 间协议 | 非插件 EP | 标准协议 | 保持独立，与 channel/relay 协同 |

## 3. 身份与词汇收敛（落点）

- channel 运行时 `id:"lark"`（禁点、硬编码 `RunningState("lark")`）→ 映射到 `peers.lark-channel` + material id；按 UEA-D5 一次性迁移并去硬编码。
- 三套清单词汇（`plugin.json peers.plugin/v1`、channel `schemaVersion:1`、AgentBox 风格 author/tags）→ 统一到 UEA 清单字段，提供导入适配，不长期并存。
- category 维持 `applet|agent`；channel/provider 通过 `plane/kind` 表达。

## 4. 跨端数据流（主路径，Dynamic Flow  viewpoint）

```text
开发者包 → 源(Git Tap/签名目录/Station Store/本地)
 → Station 拉取/验签/目录（跨端权威）
 → Client 安装记录 + consent
 → EP Registry 按 point 挂载 Contribution
 → 绑定装载器(B0索引/B1运行时/B2进程/B3 SPI)
 → 宿主模块经 Policy/Gateway 调用
 → 事件/凭据/审计回流
 → Material Atlas 投影身份与证据
```

## 5. 已裁定与仍待评审的集成边界

已在设计中裁定：

- **权威分层**：目录/签名归源与 Station；安装状态归各 Host（Desktop `records.json`/`plugin_sources` M1、Station 服务端记录），Station 聚合不覆盖。
- **Bot 不是 EP/插件类型**：是 `channel.adapter` + `agent.runtime` + binding 的 Composition（见 design §2.3/§4）。
- **三类生命周期平面**：user-installed / managed-distribution / engineering-governance（design §2.4）；x-config 与 qa.* 不进用户安装生命周期。
- **rail 稀缺铬策展**：第三方 `ui.rail.item` 默认 partner + 配额 + 进入扩展区/Pin，不直接占一级 IA。

仍待架构评审：

- EP Registry 在 Desktop 端的具体模块归属与离线策略（本地 PEP/consent 缓存）。
- B1 Applet 与通用 `ui.surface` EP 是否同一运行时。
- 工程平面 EP（qa.*）是否复用同一清单/签名，还是仅注册治理。
- 旧 `application/plugins` 残留的删除批次与引用闭包确认 —— **已完成（PR #56 C7）**：`application/plugins/{mod,capability,runtime}.rs` 原子删除（净 −1001 行），cutover 收敛为 kernel-only，旧清单/连接器规则迁入 `application/extensibility/migration/legacy_manifest.rs`，无旧 HTTP 孤儿。
- 签约级线规约（签名规范化/日志通道/吊销）以 PR #53 OPP 为基础重构并入本模块。

## 6. 信任根运维（UEA-B/B-2：生成、签名、分发与轮换）

验签内核见 `apps/desktop/src-tauri/src/application/extensibility/install/signing.rs`；运维工具是同 crate 的 example `apps/desktop/src-tauri/examples/trust_anchor.rs`，产出与内核逐字节一致的线格式（域分隔前缀 `peers.plugin/v1/manifest-signature\n` + 精确 `plugin.json` 字节，Ed25519，标准 base64）。该工具**不联网、不内置任何官方密钥**；信任根由发布/运维通道持有。

生成新根（私钥种子离线保存，权限 600，禁止入库）：

```bash
cd apps/desktop/src-tauri
cargo run --example trust_anchor -- gen-anchor \
  --key-id peers-official-2026-1 \
  --tier 0 \
  --out /path/to/dist/trust-anchors.json \
  --seed-out /offline/peers-official-2026-1.seed.b64
```

为待发布插件签名（在插件版本目录内生成 `plugin.sig.json`，签名对象是未改写的精确 `plugin.json`）：

```bash
cargo run --example trust_anchor -- sign \
  --seed-b64 "$(cat /offline/peers-official-2026-1.seed.b64)" \
  --key-id peers-official-2026-1 \
  --plugin-dir /path/to/plugin-revision
```

Host 侧锚点文档固定从 `<desktop-data>/plugins/trust-anchors.json` 加载（缺失=空锚集，保持本地/迁移可装；损坏=报错）。`trustTier`：0=L0 官方、1=L1 已验证、2=L2 社区、3=L3 不可信。

轮换（先加后删，避免窗口期拒绝旧包）：

1. 生成新根 `peers-official-2027-1`（tier 0），把新锚点**追加**进同一份 `trust-anchors.json` 的 `anchors[]` 并随 x-config/官网/安装包分发；
2. 用新根对新版本清单签名发布；旧版本仍由旧锚点验签；
3. 确认所有在途版本均已迁移后，再从文档移除旧 `keyId`；被移除根签发的旧包在策略要求时拒绝。

安全边界：一次性授权码/签名交换材料属于 D17 运行时授信流，**绝不写入 `plugin.json`**（schema `trust.additionalProperties:false` 会拒绝 `code`/`signature` 字段，Conformance 有反向用例）。种子/私钥文件不得提交（`.gitignore` 已覆盖 `*.key`/`*.pem`；`*.seed.b64` 等离线种子按机密处理）。工具与内核的格式一致性由 `signing::tests::trust_anchor_example_tool_output_verifies_in_kernel` 固定向量守护。
