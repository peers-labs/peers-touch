# 模块落点与消费者

> **Status**: proposed · NA-20261115 / 0.6

不新增 Agent 产品数据库或独立顶层 service。M 编号代表职责，具体文件名在有界切片评审时确定。

M01 继承现有 AgentWorkbench、AgentProfilePage、modules registry 与 Settings。Models 消费账户默认，Topic 保存覆盖，Profile 只保存规则与绑定；不新建平行 Library/个人能力生产模块。逐项基线见 [inheritance-baseline.md](./inheritance-baseline.md)。

| 当前根 | 目标职责与消费者 |
|---|---|
| `model/domain/agent/` | 跨端输入/控制/stream/结果/环境/恢复闭合合同；Station 与 Client 生成模型共同消费 |
| `apps/station/app/subserver/agent/service/` | M02/M03/M04/M05/M06/M08/M09/M10/M11，沿原 Owner 内聚；turn 应用入口与 task 真源不复制 |
| `apps/station/app/subserver/agent/infrastructure/persistence/` | 沿既有持久表/outbox/checkpoint 扩展输入消费位置、context window 和资源版本 |
| `apps/station/app/subserver/dashboard/` 与其 `web/src/` | 本轮仅 Provider/Model 接入、凭据、目录、能力与限额；公共能力仅预留，不新增个人 Agent 发布 |
| `apps/desktop/src-tauri/src/application/agent_turn/` | typed gateway、流与当前执行投影 |
| `apps/desktop/src-tauri/src/application/tools/`、`browser/`、`mcp/`、`desktop_executor_worker/` | M07 的本机工具、观察/PTY/MCP 协议资源和回执；不得持模型循环 |
| `apps/desktop/src/{kernel,runtimes,services,store,pages,components}/` | M01 沿 Workbench/Portal/reader；个人 Agent/扩展/Hooks/知识/记忆管理与任务使用；配置经原 Owner 权限化读写，遵循 runtime-projections |
| `packages/ui/` 与共享 client 能力 | 原语/交互语义只在已有 Owner；页面布局与业务组合可专用 |
| `apps/mobile/` | 相同任务/决定/结果语义的 Companion Presentation，平台本机能力独立证明 |
| `tooling/acceptance/` | 扩展原 Agent module injection/gate；生产模块不得依赖验收实现 |

完整消费者清单在每个替换包开始前从源码引用生成：公开入口、gateway、投影、事件、工具 schema/执行器、测试/fixture、目录、文档。没有完成全清单迁移不能宣称职责替换落地。

原型位于 `packages/prototypes/desktop/features/next-agent/`，当前 frame 引用它；它不进入生产依赖树。图和合同位于本设计包，模块说明的唯一详细来源是 [design.md](./design.md)。
