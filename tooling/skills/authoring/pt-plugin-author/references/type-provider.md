# type: provider —— 模型/运行时提供者

把一个模型供应商或运行时（OpenAI 兼容、Anthropic、Ollama、独立 HTTP provider、
完整 native Agent）接入 Station。它是 **Station 管理的可执行插件**，包格式与
前几类不同：包根用 `provider-plugin.json`，进程实现
`provider_plugin.proto` 的 Describe/Connect（stdio JSON-RPC 或 gRPC）。
完整合同见
[provider-plugin-lifecycle](../../../../../docs/architecture/domains/agent/provider-plugin-lifecycle/design.md)。

## 何时选

需要新增一个模型来源/推理后端，或一个 native runtime；不是给 Agent 的指令
（skill）也不是普通工具（mcp）。

## 包结构（zip）

```text
providers/peers.llmbox/
├── plugin.json                 # 跨类型身份（peers.plugin/v1, type=provider）
└── package/  (zip 内容)
    ├── provider-plugin.json    # Provider 包合同 v1（必需）
    └── bin/peers-provider-llmbox
```

## plugin.json（跨类型描述符）

```json
{
  "schema": "peers.plugin/v1",
  "id": "peers.llmbox",
  "type": "provider",
  "name": "LLMBox Provider",
  "version": "0.1.0",
  "description": "Independent LLMBox HTTP model provider.",
  "platforms": ["desktop"],
  "runtime": { "kind": "native" }
}
```

## provider-plugin.json（运行时包合同，摘自生命周期合同）

```json
{
  "schemaVersion": 1,
  "kind": "model",
  "id": "llmbox",
  "version": "0.1.0",
  "name": "LLMBox",
  "description": "Independent LLMBox HTTP provider",
  "entry": { "linux/amd64": { "path": "bin/peers-provider-llmbox", "args": [] } },
  "protocol": { "min": 1, "max": 1 },
  "capabilities": ["connect", "list_models", "generate", "stream", "cancel"],
  "models": []
}
```

规则（安装期 Lint + 探测期 Describe 双重校验）：

- `kind`: `model` 或 `runtime`；`schemaVersion` 必须为 `1`。
- `id` 正则 `^[a-z][a-z0-9._-]{0,127}$`，且必须等于 Describe 的 `plugin_id`；
  `version` 必须等于 Describe 的 `version`。
- `entry.<GOOS>/<GOARCH>` 必须包含 Station 宿主平台键；`path` 为包内相对路径，
  禁绝对路径/`..`；`args` 固定，不接受安装时追加 argv。
- model 能力白名单：`connect/list_models/generate/stream/cancel`，必含
  `generate/cancel`；`protocol` 与 SDK 区间（当前 1..4，Provider 业务协议=1）求交。
- manifest 不承载密钥/用户配置；凭据经 enrollment/连接配置与 SecretRef 管理。

## 今天怎么验证

构建可执行入口实现 `Describe`（自报 id/version/models/capabilities）与
`Connect`/生成；通过 Dashboard 上传 zip（raw multipart）或 Station Provider
安装器进入 STAGED → PROBING（握手+身份一致）→ ACTIVE。错误在探测期失败，
不触碰当前活跃版本；崩溃按退避重启，预算耗尽转 FAILED/DEGRADED。

## 注意

- Provider 是高信任、Station 单副本拓扑管理的原生插件；不要用它承载任意 shell。
- 真实样例与配额/归档校验以 provider-plugin-lifecycle 文档和
  `subserver/providerplugin` 实现为准。
