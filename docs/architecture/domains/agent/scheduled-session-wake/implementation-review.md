# 定时唤醒会话实现前源码复核

2026-12-08，以 peers-lark 的 `0a2057e5` 为源码基线。用户已授权完成实现；本复核只裁决实现边界，不声称功能或原生验收通过。

源码复核发现并修正以下问题：

1. 原设计漏查 `/agent/tool/decision`。`ToolDispatchService.SubmitDecision` 已持久化逐次批准、拒绝、CAS、幂等与回执。调度写工具复用这个 owner，禁止另建 admission 类型、表或端点。
2. 旧 `ScheduledJobService.startJobRun` 只调用 `Admit`，没有启动执行。修订实现通过原有 FIFO 持久化 QUEUED Turn，原 `RunTurnQueueWorker` 在准入通过后调用原 Turn kernel。调度器不另启执行 worker；准入不等于执行。
3. QUEUED 被写成 RUNNING，恢复只扫描 RUNNING。补齐 pending 运行与原始 Turn 对账；不能用新 Turn 掩盖恢复丢失。
4. `ExecuteTurnRequest` 已含 `execution_selection`。任务继承当前会话／Agent 的解析结果；不得把旧文档“无 executor 字段”推导为没有执行选择或设备权限检查。
5. 定时 Turn 的生命周期信号复用 `agent.turn.*`。调度簿记通过读取对账；不新增 scheduled 事件或连接。
6. Device 离线并非已实现能力：当前队列因忙碌排队，设备再授权失败会取消。实现必须在原有准入与队列 owner 内补齐可恢复设备等待，保持原位置和权限，不能只改 UI 文案。
7. 推进 `next_due_at` 与保存本次 occurrence 必须同事务。Run 保存不可变的执行请求；崩溃在准入与 Run 回写之间时，以原幂等键恢复同一个 Turn。一次性任务到点先停止未来触发，原 Turn 终结后才退下任务，运行及会话历史保留。
8. 调度写入捕获原 Agent 能力绑定及签名设备／目录范围。队列只把原范围的离线租约视为暂时不可用；目录、设备密钥、声明或绑定改变以及明确撤销均拒绝，不能使用较旧的仍存活声明。
9. 原队列在事务内调用运行时 preflight 会再次取数据库连接。修订由原 owner 在事务外准备并验证运行时，在 FIFO 锁内复核原队列 ID／revision、模型记录及权限、能力绑定和签名租约。单连接数据库的真实 HTTP 执行检查覆盖此边界。

以上修正来自针对源码的缺陷复核，不构成独立审查或产品验收证据。SSW-D01–D11 的用户目标保留；D02、D06、D09、D10、D11 的具体合同以本复核与修订数据合同为准。其余文档的历史源码断言不能覆盖本次复核结论。

完成义务为：批准前零任务写入；批准只执行一次；同会话真实续跑；Station 离线执行与设备等待分流；原有通知／未读／导航恢复；当前源码原生 Journey。源测试只证明源测试覆盖的行为。
