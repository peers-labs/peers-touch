# type: agent —— 完整 Agent 配置包

把一个 Agent 的人设/模型配置、技能、MCP、命令、知识和能力绑定打成一个可迁移包。
它是 `skill/mcp/...` 的组合层，不是单一指令。

## 何时选

需要一次性交付“某个角色 + 它能用的技能/工具/知识/工作区”，例如“研究助手”
“客服 Agent”。只交付一段指令用 `skill`，只交付工具服务用 `mcp`。

## 包结构（目标源仓形态）

```text
agents/peers.research-agent/
├── plugin.json
├── agent.json                 # 组合清单（目标 OPP 形态）
├── skills/web-research/SKILL.md
├── mcp/github.json
├── commands/research.md
└── knowledge/peers-arch/
```

## plugin.json（今天 schema 合法部分）

```json
{
  "schema": "peers.plugin/v1",
  "id": "peers.research-agent",
  "type": "agent",
  "name": "Research Agent",
  "version": "0.1.0",
  "description": "带检索、GitHub 工具与架构知识的研究助手。",
  "platforms": ["desktop", "web"],
  "runtime": { "kind": "agent-package" }
}
```

## agent.json（UEA/OPP 目标组合字段）

```json
{
  "entry": "agent.json",
  "skills": [{ "id": "web-research", "path": "skills/web-research/SKILL.md" }],
  "mcpServers": [{ "id": "github", "path": "mcp/github.json", "transport": "stdio" }],
  "commands": [{ "path": "commands/research.md" }],
  "knowledge": [{ "id": "peers-arch", "path": "knowledge/peers-arch/" }]
}
```

这些 `agent/skills/mcpServers` 富字段**尚未进入当前 `plugin.schema.json`**
（`additionalProperties:false`），所以不要把它们塞进 `plugin.json`；放在独立
`agent.json` 中作为目标包合同。

## 今天实际可导入的形态

Station 的 Agent 包是 protobuf 文档 `AgentPackageDocument`
（`schema_version = "peers.agent.package.v1"`），由 Station
Export/Import Agent Package 产出与校验，包含：

- `agent`（含 `config_json`：模型、temperature、chatConfig、tools/toolsAllow/
  toolsDeny/toolsProfile 等可移植配置）；
- `bindings[]`（绑定的 capability/skill/mcp 及审批策略）；
- `knowledge_resources[]`。

可移植 `config_json` 是 JSON 对象，常见键：`model`、`temperature`、
`tools`、`toolsAllow`、`toolsDeny`、`toolsProfile`、`chatConfig`，以及
`skills`/`mcpServers` 等组合引用；具体以
`apps/station/app/subserver/agent/service/agent_package_service.go` 的
`normalizePortableAgentConfig` 为准。

## 今天怎么验证

在桌面/Station 配好 Agent（模型、技能、MCP、知识、绑定），用 Export Agent
Package 导出 `peers.agent.package.v1`，再 Import 到另一个 Agent/环境验证可迁移；
未解析依赖会以 `unresolved_dependencies` 返回，需要补齐对应能力。
源仓 `agents/peers.*` 布局与 `agent.json` 是统一内核落地后的分发形态。

## 注意

- 密钥不进包：MCP/Provider 凭据走 Station secrets（env/headers），包内只引用。
- 跨身份/跨所有者的绑定在导入时可能成为未解析依赖，不要假设自动授权。
