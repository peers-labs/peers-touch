# type: mcp —— MCP 工具/数据服务

把一个工具或数据源暴露给 Agent。支持三种传输：`stdio`（本地子进程）、
`http`、`sse`。MCP 是“实时能力”，区别于纯指令的 skill。

## 何时选

需要 Agent 调用实时工具或访问外部数据/系统（GitHub、数据库、内部 API、搜索）。
纯流程知识用 skill；要图形界面用 applet。

## 包结构

```text
mcp/peers.github-mcp/
├── plugin.json
├── mcp/github.json          # MCP server 描述符
└── server/                  # stdio 服务实现（若自带）
```

## plugin.json

```json
{
  "schema": "peers.plugin/v1",
  "id": "peers.github-mcp",
  "type": "mcp",
  "name": "GitHub MCP",
  "version": "0.1.0",
  "description": "通过 MCP 暴露 GitHub issue/PR 工具。",
  "platforms": ["desktop", "web"],
  "runtime": { "kind": "native" }
}
```

## mcp/github.json（描述符）

字段对齐运行时 `McpServer` 与桌面 MCP 配置归一化
（`apps/desktop/src-tauri/src/application/mcp/mod.rs`）：

```json
{
  "id": "github",
  "name": "GitHub",
  "transport": "stdio",
  "command": "npx",
  "args": ["-y", "@modelcontextprotocol/server-github"],
  "env": { "GITHUB_TOKEN": "${secret:GITHUB_TOKEN}" }
}
```

HTTP/SSE 形态：

```json
{
  "id": "internal-api",
  "name": "Internal API",
  "transport": "http",
  "url": "https://mcp.example.com/mcp",
  "headers": { "Authorization": "${secret:API_TOKEN}" }
}
```

规则：

- `transport` 仅 `stdio|http|sse`；stdio 必须有非空 `command`，http/sse 必须有 `url`。
- 密钥只能用 SecretRef（`${secret:NAME}`）或由 Station `McpServerSecrets`
  注入 `env`/`headers`；**禁止明文 token**。
- `args` 为固定参数；不要让安装方追加任意 argv。
- 桌面归一化会把 `type` 视作 `transport` 的别名，缺省补 `args:[]/env:{}/headers:{}`。

## 今天怎么验证

在桌面/Station 的 MCP 配置里新增该 server（stdio 需本机有 command），
做连接测试并 `tools/list` 看到工具；把它绑定到 Agent 后调用一次真实工具。
Station 侧经 UpsertMcpServer + secrets 管理，状态有 connected/error 与 last_error。

## 注意

- stdio 服务是子进程，受资源/超时与审批约束；不要把任意 shell 包成 MCP 绕过策略。
- 外部 HTTP/SSE 的出网与凭据作用域要在能力/审批中说明。
