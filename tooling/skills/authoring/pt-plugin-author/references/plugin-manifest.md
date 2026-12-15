# 共享 plugin.json 合同（peers.plugin/v1）

跨类型唯一清单，位于插件根 `plugin.json`。真源是
`$PEERS_PLUGINS_HOME/plugin.schema.json`（兄弟检出 `../peers-plugins`）。
本文件只摘要高频规则；冲突时以 schema 为准。

## 必填与字段

- `schema`：固定 `"peers.plugin/v1"`。
- `id`：点分全局唯一，正则 `^[a-z0-9]+(\.[a-z0-9-]+)+$`，官方用 `peers.<name>`
  （例：`peers.hello`、`peers.changelog-draft`）。
- `type`：`applet | storefront | skill | agent | mcp | provider`。
- `name`：非空展示名。
- `version`：语义化 `MAJOR.MINOR.PATCH`，可带 `-prerelease`。
- 可选：`description`、`license`、`authors[{name,url}]`、`icon`（仓内相对路径）、
  `platforms[]`（`desktop|web|android|ios|harmony`）、`tags[]`、
  `runtime{kind,sourceDir}`、`release{manifest,compatManifest,entry}`、
  `capabilities[]`。
- schema 为 `additionalProperties:false`：**只能写上面这些字段**。

## runtime.kind

- `lynx`：applet/storefront 的 Lynx UI，常用 `sourceDir:"frontend"` 或 `"src"`。
- `agent-package`：skill/agent 这类 Agent 载荷。
- `native`：原生提供者/进程。

## 目录约定（peers-plugins 仓按类型分目录）

```text
peers-plugins/
├── applets/peers.hello/        # type=applet
├── storefront/                 # type=storefront（当前只有官方一个）
├── skills/peers.<name>/        # type=skill
├── agents/peers.<name>/        # type=agent
├── mcp/peers.<name>/           # type=mcp
└── providers/peers.<name>/     # type=provider
```

## 校验脚本（标准库 + 真 schema）

优先 `jsonschema`；无依赖时跑结构快检：

```bash
PLUGINS_HOME="${PEERS_PLUGINS_HOME:-$(cd "$PWD/.." && pwd)/peers-plugins}"
python3 - "$PLUGINS_HOME/plugin.schema.json" "<plugin>/plugin.json" <<'PY'
import json,re,sys
schema,doc=json.load(open(sys.argv[1])),json.load(open(sys.argv[2]))
for k in schema["required"]: assert k in doc,f"missing {k}"
assert doc["schema"]=="peers.plugin/v1"
assert re.fullmatch(r"[a-z0-9]+(\.[a-z0-9-]+)+",doc["id"])
assert re.fullmatch(r"\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?",doc["version"])
assert doc["type"] in schema["properties"]["type"]["enum"]
assert not (set(doc)-set(schema["properties"])), "additionalProperties"
print("plugin.json OK")
PY
```

有 `jsonschema` 时直接 `jsonschema.validate(doc, schema)` 得到完整校验。

## 边界

`category/plane/kind/agent/permissions/install/runtime.transport` 等富字段属于
UEA/OPP 目标合同，**当前 schema 不接受**；需要这些装配时在类型子指南里按目标态
示例理解，不要写进今天的 `plugin.json`。
