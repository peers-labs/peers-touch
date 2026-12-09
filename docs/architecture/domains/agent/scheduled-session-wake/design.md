# 定时唤醒会话架构

> Status: accepted；实现与产品证据分开记录
> Version: v0.2 · 2026-12-08 · Owner: Peers-Touch Agent Team

定时唤醒让已批准的工作在指定时刻进入原会话。Station 的
`ScheduledJobService` 负责时间和运行记录；原 Turn FIFO 负责排队、准入和实际执行。
Desktop 消费原 Notification 通道，恢复运行中的窗口并打开对应会话。调度准入成功
只表示工作已入队，只有原 Turn 终结才能确定结果。

## 所有权

| 对象或动作 | 唯一负责人 | 实现入口 |
| --- | --- | --- |
| 任务、到点计算、occurrence claim、运行恢复 | Station ScheduledJob | `scheduled_job_service.go` |
| Agent 工具发现与处理 | 原 Tool Registry | `scheduled_job_management_tool.go`、工具目录 |
| 每次调度写入批准或拒绝 | 原 ToolDispatch | `ToolDecisionCommand`、`/agent/tool/decision` |
| 队列顺序、预算、模型和权限、实际 Turn | 原 TurnAdmission / Turn kernel | `turn_admission_queue.go`、`turn_service.go` |
| 设备身份与目录授权、沙箱生命周期 | 原能力租约与 workspace owner | `tool_dispatch_queue_authority.go`、`scheduled_job_scope.go` |
| 到点与结束通知 | 原 Notification 服务 | `scheduled_notifications.go`、Notification bridge |
| 窗口恢复、系统通知、原会话导航 | Desktop 原 native surface 与通知 gate | `native_surface.rs`、`serviceNotificationGate.ts` |
| 确认、任务详情和历史呈现 | 共享 ScheduledWakeSurface 与原 Cron 管理面 | `packages/ui/composite/src/scheduled-wake/` |

不新增审批类型、审批表、调度 worker、Turn 执行 worker、事件连接或未读计数真源。
Desktop 的 `agent_scheduler` 仍是 Station 代理，不保存本地任务。

## 创建和批准

Agent 调用 `scheduled_job_create/list/get/runs/update/pause/resume/cancel/trigger`
这一组工具目录中的规范名称，例如 `scheduled_job_create`、`scheduled_job_cancel`。写工具在原
ToolDispatch 中强制逐次 MANUAL，AUTO 绑定不能跳过确认，DENY 继续拒绝。
ToolCall 的规范化参数供原确认卡显示名称、时刻、时区、指令和会话。
用户的原决定经 revision、幂等与参数校验提交；只有原 Station worker 消费
已批准的同一调用，才委托 ScheduledJobService 写任务。

Agent 创建默认附着当前 actor、同一 Agent 的原会话；显式 dedicated 和原人工
创建保留专属会话。批准创建不批准以后执行时的工具副作用，每个后续调用仍遵守
原权限与工具决定合同。拒绝和超期沿原 ToolCall / Turn 回执恢复。

## 到点和执行

推进 `next_due_at` 与保存本次 Run 在一个事务中完成。Run 保存不可变的执行请求
与 occurrence 幂等键，然后经 `EnqueueScheduled` 进入原 FIFO。忙碌时记录
`conversation_busy`；队列 worker 在原准入通过后调用实际 Turn kernel。
Run 的 PENDING、RUNNING 与终态通过同一个 Turn 对账，不能创建替代 Turn 修补恢复。

队列运行时准备在事务外进行，锁内复核队列 ID、revision、模型、能力和签名授权，
避免持锁时再取数据库连接。定时 Turn 的事件沿原 `agent.turn.*` 通道发送，
任务簿记通过原读取接口取得。

## 保持原执行范围

创建时捕获启用的原 Agent 能力绑定、签名设备身份和目录完整性范围，或原沙箱
`SandboxRef / WorkspaceRoot / VolumeRef`。到点、重新准入和后续工具提案均复核
该范围。原设备暂时离线时保持 PENDING，记录 `device_offline`，上线后续跑；
不换设备、目录或沙箱，不重放已撤销或改变的授权。

原沙箱容器可以 dormant，但沙箱和持久卷身份必须仍相同。缺失、released、
替换或改变的绑定终止本次运行。`ExecuteTurnRequest.execution_selection` 使用
原合同，不允许模型提供第二套 executor override。

## 唤醒与恢复

Run 保存后向原 Notification owner 发布到点通知，终结后发布结果通知。两种 ACK
分别记录在 Run；通知失败只重试通知，不再次执行 Turn，也不改写成功结果。
Notification 的 producer 幂等键防止 ACK 回写前崩溃产生重复通知。

运行中的 Desktop 在收到当前、未静音的到点通知时恢复窗口并打开已校验的原
Agent / Conversation。原 native notification 负责各平台系统通知；操作系统拒绝
通知权限时，窗口与应用内导航仍完成。结果通知继续遵守原焦点和偏好规则。
重连通过原通知读取补齐当前运行期的遗漏；冷启动的旧到点记录只作为历史，
不强行跳转或补发窗口唤醒。

| 执行范围 | Desktop 运行或后台 | Desktop 已关闭 |
| --- | --- | --- |
| Station 私有 / 原沙箱 | 到点入原 FIFO，通知与会话导航 | Station 继续执行；重新打开查看历史与通知 |
| 原 Desktop 设备 | 原设备在线时执行并唤醒 | 等待原设备，上线后按 FIFO 继续 |

不注册 OS 定时器，不启动已关闭的客户端。Mobile 接线另行交付；Linux 原生
Journey 与其他平台源码编译的证明范围分别记录，不能互相代替。

## 失败与管理

修改用 expected_revision 检查竞争；Agent 修改、取消和手动触发都逐次批准。
删除任务停止未来触发并保留原会话、Turn 和 Run 历史；已开始的 Turn 由原停止
合同处理。一次性任务到点后不再触发，delete_after_run 为 true 时在原 Turn
终结后退下任务。重复任务每次保留独立 Run。

实际测试入口及证据要求见 [验收矩阵](acceptance-matrix.md)。
实现前发现的旧合同错误保留在 [源码复核](implementation-review.md) 中。
