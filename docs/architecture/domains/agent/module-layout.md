# Agent 模块目录结构

> **Status**: active
> **Version**: v1.1
> **Created**: 2026-10-02 | **Updated**: 2026-10-03
> **Owner**: Peers-Touch Agent Team

---

## 1. 目录树

`packages/agent-tool-contracts/` 保存内建工具的唯一静态定义，Station 的生成
投影和 Desktop 的编译期读取都来自该目录。签名安装目录继续归
`packages/agent-catalog/`。具体边界见
[统一工具合同](modern-chat-agent/unified-tool-contracts.md)。

```text
docs/architecture/domains/agent/
├── README.md
├── design.md
├── decisions.md
├── data-model.md
├── module-layout.md
├── integration.md
├── modern-chat-agent/
├── provider-station-ownership/
└── execution-plans/

model/domain/agent/
apps/station/app/subserver/agent/
├── service/mcp/                # MCP config, discovery, runtime execution
└── infrastructure/persistence/ # MCP Server/Tool authoritative records
apps/desktop/src-tauri/src/application/
├── agent_turn/
└── mcp/                        # Desktop-local secret/process executor only
packages/agent-catalog/
packages/client-capability-core/ # Original native Agent projection, fence, receipts and resources
tooling/acceptance/gates/agent/
```

## 2. 文件职责

| 路径 | 职责 |
|---|---|
| `docs/architecture/domains/agent/` | Agent 架构入口、当前边界、决策和执行计划 |
| `docs/architecture/domains/agent/modern-chat-agent/` | 单 Agent Chat 的详细产品与架构合同 |
| `docs/architecture/domains/agent/provider-station-ownership/` | 模型与 CLI 执行合同、资源交付、Artifacts 接入和共享管理 |
| `docs/architecture/domains/agent/provider-*.diagram.json` / `provider-*.svg` | 本模块的执行拓扑、职责矩阵与资源/成果时序；官网 HTML 消费同一视图 |
| `model/domain/agent/` | 跨层 proto 与生成代码输入 |
| `apps/station/app/subserver/agent/` | Agent 业务权威、MCP 配置目录、Station-local MCP 执行与 Turn 编排 |
| `apps/desktop/src-tauri/src/application/agent_turn/` | Desktop Turn gateway 与流式桥接 |
| `apps/desktop/src-tauri/src/application/mcp/` | Desktop-local MCP secret、进程与执行能力 |
| `packages/agent-catalog/` | 受信 catalog 与 manifest 合同 |
| `packages/client-capability-core/` | 原 native Agent 协议投影、dispatch 控制、fence、receipt/resource 算法和恢复签名；宿主提供原加密连接与执行器 |
| `tooling/acceptance/gates/agent/` | 真实 Agent Journey 驱动与证据采集 |

## 3. 依赖关系

```text
Desktop UI/runtime
       |
       v
Desktop Tauri Agent/MCP application
       | client-owned request/receipt
       v
Station Agent subserver ----> Station-local MCP executor
       |
       +----> model/domain/agent
       +----> provider adapters
       +----> persistence

Acceptance Gate ---> production UI/Tauri/Station path
```

依赖规则：

- Model 不依赖 Station、Desktop 或 Acceptance。
- Station 可以依赖 Model，不依赖 Desktop。
- Desktop 通过共享合同和 Station gateway 消费业务能力。
- Acceptance 可驱动生产入口，但生产模块不得依赖 Acceptance。
- MCP Server 目录、脱敏配置、tool manifest、binding、readiness 与审计只在
  Station。
- MCP secret 与子进程保留在声明的 execution owner：
  `CLIENT_CAPABILITY` 位于 Desktop Tauri，`STATION` 位于 Station runtime。
- Desktop MCP 存储不得保留可独立枚举的配置目录或 readiness 真源。
