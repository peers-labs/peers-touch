---
name: pt-plugin-author
description: 教 Agent 把任意能力包装成 Peers-Touch 支持的插件（applet/storefront/skill/agent/mcp/provider 全类型）。当用户要开发、新建、示例化或评审 peers 插件、在 peers-plugins 增加插件、或把一个脚本/服务/界面/Agent 配置做成 Peers 插件时使用。
---

# PT Plugin Author

把一个目标（一段指令、一个服务、一个界面、一个模型提供者或一套 Agent 配置）
包装成**Peers-Touch 支持的插件**。唯一目标是：产物能通过 `peers.plugin/v1`
清单被 Peers 识别、加载与分发。类型不同，载荷与验证不同，但清单、归属和流程一致。

写作方法用 [pt-text-authoring](../pt-text-authoring/SKILL.md)；本技能自身治理用
[pt-skill-author](../pt-skill-author/SKILL.md)；Applet 的平台构建细节另见
[pt-official-applet-development](../../modules/pt-official-applet-development/SKILL.md)。

## Invoke When

- “做一个 Peers 插件 / peers plugin”“把这个做成插件”“给 peers-plugins 加一个 X”。
- 需要为任一支持类型（applet、storefront、skill、agent、mcp、provider）产出
  可照抄的最小示例或完整插件包。
- 评审一个插件的 `plugin.json`、目录、载荷或能否被当前宿主加载。

## Core Rule

1. **产物是 Peers 插件，不是泛化的 Skill/MCP**。`skill` 类型只是六种里最简单的
   一种；先判断目标属于哪类，再读对应子指南，不要一律写成 SKILL.md。
2. **产品插件只在 `peers-plugins` 仓**。本仓 `tooling/skills/` 只放教 Agent 的
   `pt-*` 技能（含本包），不放置具体插件实体。
3. **契约只引用不复制**。用兄弟检出 `../peers-plugins` 或 `PEERS_PLUGINS_HOME`
   定位，先读 `plugin.schema.json` 与真实样例。不要把 schema 抄进本仓。
4. **一个插件 = 合法 `plugin.json` + 该类型载荷**。`plugin.json` 是跨类型身份；
   类型专属合同在各自子指南。
5. **区分“源仓插件包”与“今天可运行的导入链路”**：多数类型今天可经桌面/Station
   直接导入验证；peers-plugins 源仓与签名目录是分发目标。逐类型标注现状，不把
   目标态字段写成已支持。

## 类型决策（先选类型，再读子指南）

| 目标 | type | 载荷 | 子指南 |
| --- | --- | --- | --- |
| 给 Agent 的一套指令/流程/知识（Markdown） | `skill` | `skills/<name>/SKILL.md` + resources | [type-skill.md](references/type-skill.md) |
| 一个 Agent 的完整配置（技能+MCP+命令+知识+绑定） | `agent` | `agent.json`/可移植 Agent 包 | [type-agent.md](references/type-agent.md) |
| 一个工具/数据服务（stdio/HTTP/SSE） | `mcp` | MCP server 描述 + 可执行服务 | [type-mcp.md](references/type-mcp.md) |
| 一个 Lynx 可视化界面 | `applet` | `applet.manifest.json` + Lynx bundle | [type-applet.md](references/type-applet.md) |
| 自带渲染的商店/管理 UI（特权 store.* 能力） | `storefront` | Lynx UI + `store.*` capabilities | [type-storefront.md](references/type-storefront.md) |
| 模型/运行时提供者（Describe/Connect 进程或 gRPC） | `provider` | `provider-plugin.json` + 可执行入口 | [type-provider.md](references/type-provider.md) |
| 表情包/主题/素材等六类装不下的内容 | 先注册 EP，再定内容包类型 | EP 契约 + 声明式内容包 | [new-extension-point.md](references/new-extension-point.md) |

共享清单字段、目录约定与 schema 校验见 [plugin-manifest.md](references/plugin-manifest.md)。

## Workflow（所有类型共用）

1. **定位 peers-plugins**：`PLUGINS_HOME="${PEERS_PLUGINS_HOME:-$(cd "$PWD/.." && pwd)/peers-plugins}"`，
   确认 `$PLUGINS_HOME/plugin.schema.json` 存在；不存在就停下确认克隆位置，不臆造路径。
2. **读契约与样例**：读 `plugin.schema.json`；applet/storefront 有真实样例
   （`applets/peers.hello`、`storefront`），其余类型以 schema + 对应子指南 +
   本仓 UEA/运行时合同为准。
3. **选类型**：用上表。拿不准时按“最弱绑定”选——能用 Markdown 指令就不做进程，
   能做 MCP 就不做私有 HTTP 插件，需要界面才做 applet。
4. **建包**：在 `$PLUGINS_HOME/<type-plural>/peers.<name>/` 下建 `plugin.json`
   与类型载荷（目录见各子指南）。
5. **校验**：`plugin.json` 过 `plugin.schema.json`（见 plugin-manifest.md 的脚本）；
   类型载荷过各自合同；相对链接/路径全部在包内。
6. **本地验证**：按子指南的“今天怎么跑”在桌面/Station 验证真实行为，不只看 JSON。
7. **提交分发**：在 `peers-plugins` 仓提交并走评审；需要签名目录的类型走 ed25519
   目录。本仓只更新本技能或 UEA 文档。

## Verification

- 本技能改动后运行
  `python3 tooling/scripts/agent-integration-control.py catalog --root "$PWD"`，
  确认 `pt-plugin-author` 元数据合法、无重名。
- `git diff --check`；所有 `references/*.md` 相对链接可达；无机器主目录绝对路径。
- 给用户的每个类型示例都必须能对应当前 schema/运行时；目标态字段显式标注。

## Anti-Patterns

- 把所有需求都做成 `skill` 或泛化 SKILL.md；skill 只是六类之一。
- 在主库 `tooling/skills/` 里放具体插件；或把 peers-plugins 的 schema/样例复制进主库。
- 往现行 `plugin.json` 写 schema 未定义字段（`additionalProperties:false` 会拒）。
- 把 UEA/OPP 目标态的 `agent`/富清单当成今天可加载的事实。
- 用已废弃的自定义 HTTP plugin 路线承载新集成。
- 只给 `skill` 示例而缺其他类型；用户明确要求全部类型都有示例。
