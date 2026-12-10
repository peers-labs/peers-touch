# 定时唤醒会话（Scheduled Session Wake）

> **Status**: accepted（2026-12-08 源码复核通过；功能验收另行记录）
> **Version**: v0.2
> **Created**: 2026-12-07
> **Owner**: Peers-Touch Agent Team

## 定位

本目录是“Agent 自行管理定时任务、到点唤醒原会话继续工作”的正式架构源。

目标场景：用户在与 Agent 的对话中说“十分钟后帮我检查远端分支有没有更新”，Agent 通过原工具确认卡提交定时需求；批准后到点进入原 FIFO，在**同一会话**实际执行新 Turn。运行中的 Desktop 恢复窗口并打开该会话。客户端关闭期间，Station 侧工作继续，本机工作等待原设备；重新打开后查看原结果或继续排队工作。

Station 原 `ScheduledJob` 是唯一调度真源；原工具决定、Turn FIFO、Notification 和设备范围负责人共同完成执行与恢复。本目录合同已按当前源码更正，实际产品证明以验收报告为准。

## 已确认的产品边界（2026-12-07 用户决策）

1. **运行时唤醒，关闭时留痕**：App 运行/后台时做通知 + 窗口前置 + deep-link 直达；App 关闭时不做 OS 级拉起，Station 照常执行，结果等待下次启动呈现。
2. **强制确认卡片**：Agent 创建/修改/取消定时任务必须经用户确认后才写入 Station。
3. **Desktop 先行**：本阶段只交付 Station + Desktop（Linux/macOS/Windows）；Mobile 复用同一 Station 合同，另立阶段。

## 阅读顺序

实现以 [源码复核更正](./implementation-review.md) 为必读前置；它更正了旧稿遗漏的通用工具决定端点、Turn 启动入口和设备等待缺口。

1. [产品定义](./product-definition.md)：目标场景、能力 C1–C6、Journey J1–J5 与验收 ID、平台边界。
2. [产品状态模型](./product-state-model.md)：用户可见状态、确认卡片状态机、唤醒矩阵。
3. [架构设计](./design.md)：所有权、原 FIFO 执行、冻结范围、通知唤醒与失败处理。
4. [数据与状态合同](./data-model.md)：proto、原工具决定、任务/运行状态与恢复身份。
5. [跨运行时集成](./integration.md)：原 Station、Desktop 通知和 UI 接线。
6. [模块归属](./module-layout.md)：proto、Station、Rust、React、验收各层的精确文件归属。
7. [验收矩阵](./acceptance-matrix.md)：J1–J6 断言、证据层与同一运行入口。
8. [关键决策](./decisions.md)：SSW-D01–SSW-D11 当前决定及平台边界。

## 与既有文档的关系

- 上游平台合同：[docs/client/desktop/cron-toolbar-contract.md](../../../../client/desktop/cron-toolbar-contract.md)（人工调度 UI 合同，继续有效）。
- 同域模块：[Agent 总架构](../design.md)、[Task Workbench](../task-workbench/README.md)（持续任务工作台，本能力的任务对象与其复用同一 Conversation/Turn 合同）。
- 原型与 UI 权威：`docs/architecture/engineering/prototypes/README.md` 中 `desktop-cron-toolbar` 等 surface 仍为 UI 呈现权威；本能力新增 surface 须走同一准入流程。
