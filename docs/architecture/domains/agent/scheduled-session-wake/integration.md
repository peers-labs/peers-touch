# 定时唤醒集成

> Status: accepted · Version: v0.2 · 2026-12-08

集成沿原 Agent 和 Notification 负责人完成，模块边界见 [架构](design.md)。

## Station

初始化时原 Tool Registry 注册五个 `scheduled_job.*` 定义并绑定原
ScheduledJobService；工具目录和能力 manifest backfill 同步，使现有能力发现
能够看到这些工具。仅发现时允许无服务的 schema 注册，实际执行缺少服务必须拒绝。

写工具经原 `/agent/tool/decision` 与 Station worker 执行，handler 校验原 ToolCall、
actor、Agent、Conversation、Turn、批准决定和规范化参数。随后调用原任务服务，
不能直接写任务表。模型不能伪造 ToolCall ID 或替换 client capability session。

ScheduledJobService 到点以同一事务保存 Run 和下次时间，经原 TurnAdmission FIFO
排队，由原 worker 实际执行。原队列复核冻结绑定与签名设备范围；设备离线保留
pending，范围改变或明确撤权失败。后续 ToolDispatch 提案再次复核定时范围。

Agent 原初始化连接 ScheduledJob 通知发布器与 Notification bridge。到点和终态
以独立 ACK、稳定 producer key 恢复；Notification 失败不再次调用执行入口。
通知目标是 `agent-conversation`，metadata 包含原 Agent、Run、Turn 与阶段。

## Desktop

`agent_scheduler` 的 `cron_*` 命令只代理 Station。JSON 投影包含来源、原会话、
执行位置、pendingReason、scheduledFor 与运行时刻。人工创建仍走原 Cron 表单，
Agent 确认卡复用原工具决定动作。

原 `serviceNotificationGate` 消费现有 realtime 通知与重连信号，读取 Notification
详情和偏好后调用原 native surface；当前到点唤醒使用 activateWindow。
系统通知失败不会拦住原会话导航。`openExistingAgentConversation` 先读取校验
Agent / Conversation，再委托原会话打开与 runtime 恢复流程。

NotificationBell 的历史点击使用同一导航入口。Cron 设置列表和 Drawer 从原
job/run 读取，Shared ScheduledWakeSurface 同时用于确认详情和记录展示。
原型显式 fixture 只证明呈现；原生 Journey 通过原 Rust BFF 和远端 Station
证明动作结果。

## 生成与验证

共享协议修改先在 `model/domain/agent/agent.proto` 定义，再由现有生成入口更新
Station 和客户端消费文件。不得手写生成模型。先运行 focused Station /
Desktop 检查，再按 [验收矩阵](acceptance-matrix.md) 的同一 Journey 运行
development，成功后运行 formal acceptance。

入口必须使用已核对的远程 Profile。每次源码 checkpoint 后重建原生客户端并
通过 `make station` 部署相同 Station 来源，禁止用本机 Station 或原型代替。
