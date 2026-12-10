# 定时唤醒代码位置

> Status: accepted · Version: v0.2 · 2026-12-08

| 责任 | 位置 |
| --- | --- |
| 跨端任务、会话模式、位置和 pending 原因 | `model/domain/agent/agent.proto` |
| 工具目录和生成 schema | `packages/agent-tool-contracts/catalog.json`；Station `service/builtin_tool_contracts.gen.go` |
| Agent 工具 handler | Station Agent `service/scheduled_job_management_tool.go` |
| 任务生命周期与事务写入 | Station Agent `service/scheduled_job_service.go` |
| occurrence claim 与原 Turn 准入 | Station Agent `service/scheduled_job_worker.go` |
| 运行与通知恢复 | Station Agent `service/scheduled_job_notifications.go` |
| 冻结能力绑定、原沙箱、设备执行范围 | Station Agent `service/scheduled_job_scope.go` |
| 原 Turn FIFO 与签名租约复核 | Station Agent `service/turn_admission_queue.go`、`tool_dispatch_queue_authority.go` |
| 调度通知接入 | Station Agent `scheduled_notifications.go` |
| 原通知 producer 幂等写入 | Station Notification `infrastructure/service_producer.go`、`bridge.go` |
| Desktop Station 代理 | `apps/desktop/src-tauri/src/application/agent_scheduler/mod.rs` |
| 原 native 系统通知与窗口动作 | `apps/desktop/src-tauri/src/application/native_surface.rs` |
| 原通知 gate 与会话导航 | `apps/desktop/src/services/serviceNotificationGate.ts`、`openAgentChatSession.ts` |
| 公共呈现 | `packages/ui/composite/src/scheduled-wake/` |
| Desktop 呈现适配 | `ScheduledWakeDetails.tsx`、`scheduledWakePresentation.ts`、原 Cron 管理面与 ToolCallCard |
| 原型样例 | `packages/prototypes/shared/ui-system/agent/settings/sections/ScheduledWakePrototype.tsx` |
| 原生业务 Journey | `tooling/acceptance/gates/agent/scheduled_wake_journey.py` |

Station Agent 路径统一相对于 `apps/station/app/subserver/agent/`。
这里只标出本能力入口，原 Turn kernel、Notification、设备和沙箱仍由原模块维护。
不存在 `ScheduledRunProjection`、调度专用 approval 表或 Desktop 本地 scheduler。
