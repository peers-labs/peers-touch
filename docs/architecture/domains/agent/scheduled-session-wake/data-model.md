# 定时唤醒数据合同

> Status: accepted · Version: v0.2 · 2026-12-08

## 共享协议

`CreateScheduledJobRequest` 在原字段后增加 optional conversation_mode（14）、
target_conversation_id（15）和 client_capability_session_id（16）。
UNSPECIFIED / 未传模式保留人工创建的 DEDICATED；Agent handler 默认
ATTACH_EXISTING 并填原会话。Station 校验 actor 与 Agent 归属。
客户端租约字段只提供原签名 session 引用，不授予执行位置选择权。

`ScheduledJob` 投影来源和原执行位置；`ScheduledJobRun` 投影 pending_reason、
scheduled_for 及原运行身份。实际字段以 proto 为准，生成模型不能手写。
`ExecuteTurnRequest.execution_selection` 使用原执行选择合同。

## 原任务与运行存储

唯一真源是 `agent_scheduled_jobs` 和 `agent_scheduled_job_runs`。

| 数据 | 持久化含义 |
| --- | --- |
| Job conversation_id、origin | 原会话与 agent/manual 来源 |
| Job CapabilitySessionID / CapabilityAuthority | 已校验的原设备签名和授权范围 |
| Job BindingAuthority | 创建时启用能力的 ID、revision、kind、version；沙箱另含原沙箱、根目录与持久卷身份 |
| Job ExecutionLocation | 原位置的 deterministic proto 快照 |
| Run OccurrenceKey | 每次触发的稳定唯一键 |
| Run RequestPayload | 该 occurrence 的不可变 ExecuteTurnRequest |
| Run TurnID | 原 FIFO 对应的实际 Turn，恢复不得替换 |
| Run PendingReason | `device_offline` 或 `conversation_busy`，并非失败 |
| Run WakeNotifiedAt / NotificationSettledAt | 原 Notification owner 的到点 / 终态 ACK，独立于执行状态 |

到点 claim、Run 和下次时间在同事务保存。原 TurnQueueEntry 同样保存原始请求和
冻结绑定，在事务外 preflight 后、FIFO 锁内校验身份与 revision。到点、重准入和
后续工具提案都复核冻结范围；只有同一设备的临时离线可以等待。

## 原工具决定

不新增 admission 枚举、表或端点。原 ToolCall.BoundedArguments 是待批准参数，
原 ToolDecisionCommand 与 `/agent/tool/decision` 保存逐次批准、拒绝、CAS、
幂等和回执。写工具强制 MANUAL；DENY 不变。待确认期用原 ExecutionDeadline
设为 24 小时，批准后使用原执行期限。超期、拒绝与失败沿原 ToolCall 终态呈现，
不另造消息或允许就地修改已批准参数。

工具创建默认幂等键由 actor 与原 ToolCall ID 的 hash 派生；模型传入的幂等键
也被 actor 范围限定。原任务唯一约束防止重复创建。修改、取消检查 expected_revision。

## 状态与恢复

ToolCall 沿原等待批准、决定、执行、成功或失败状态。Job 用 enabled 和 next_due_at
表达未来排期。Run 为 PENDING → RUNNING → SUCCESS / FAILED；
原 Turn 的取消或其他终态由原结果映射，不通过新 Run 掩盖。

PENDING 是尚未执行，不能投影成 RUNNING。恢复扫描原 pending 与 running 记录，
以原请求与幂等键找回同一 Turn。缺失模型、绑定变化、撤权和沙箱替换显式失败。
一次性任务到点后停止后续触发；delete_after_run 在 Turn 终结后退下任务。
删除保留 Run、Conversation 与 Turn 历史。

通知每个 phase 使用原 producer key 幂等写入；ACK 丢失时重试同一通知。
通知写入失败不会再次执行原请求或把成功 Turn 改为失败。

## 客户端只读呈现

Desktop 不保存调度定义或另建未读真源。位置、来源和运行状态从 Station 原投影
读取；等待原设备超过 24 小时的提示从原 created_at 推导，不新增状态机。
时间计算在 Station；一次性输入转换为 UTC，cron 保留所选 IANA 时区。
