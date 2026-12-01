# 内部执行与持久性语义

> **Status**: proposed · NA-20261115 / 0.6  
> 候选领域语义；落地必须回到共享 proto、当前持久层和资源 Owner，不直接创建本文同名数据库。

## 领域映射与不变量

| 用户对象 | 当前基础 | 目标语义 |
|---|---|---|
| 助手 | Agent/version/dependency bindings | 私有身份、SOUL/AGENTS 与原能力绑定；普通 Chat 模型不归 Profile |
| 模型选择 | Settings 账户默认 / Conversation(Topic) 完整 pair | 沿根 data-model §1：完整覆盖、两个空值恢复继承、字段缺省保持、expected_version；Provider/Model 管理归 Dashboard |
| 持续任务 | Conversation/Topic + 现有 ChatTask 根 | 同一目标、接收条件、资料、连续对话、成果；不新建 Project CRUD |
| 一轮执行 | Turn/TaskRun/Attempt | 冻结角色/模型/能力快照；单一运行 Owner；不是整段任务 |
| 待执行输入 | Turn queue/amend | durable input：revision、intent、consumption position、decision status |
| 工作环境 | workspace/device/sandbox/browser/terminal | location + authority + resource lifecycle；路径字符串不证明授权 |
| 成果 | artifact/version/content reference | immutable bytes、digest、来源、检查与采用关系 |
| 记忆 | Memory candidate/review/version | valid scope + source + epoch；长期资源，不是压缩摘要 |

输入接受、实际准入、模型开始、工具开始、输出提交、结果验证和任务完成是独立事实。客户端乐观 UI 只能表示请求中或已提交，不能提前完成后续事实。

## 对话分支与原型状态

用户指定一条历史提问时，分叉边界严格排除该提问和后续回答。分支是
独立 Topic；复制历史重建 message/turn/tool 等身份，所选提问、附件和
发送时的模型/工作区/能力设置进入子 Topic 草稿。源历史、未发送草稿、
队列和运行中任务不变；子 Topic 没有继承的待执行输入或运行 claim。
未指定边界时复制完整历史，以空草稿继续。分叉不表示旧回答失效，不是
sub-agent parent，也不创建 Git 分支。

祖先引用记录直接来源和根家族；删除某个 Topic 不级联删除子分支，
其已复制的历史仍可阅读和继续。生产 fork 必须沿原 Conversation Owner
原子持久化并重新核验当前 Actor、环境和权限，不能把历史权限快照当成
新的执行授权，也不能自动恢复文件或重放工具。

UI-system 原型以 `useConversations` + `workspace-state` 保存一个
browser-local workspace（Topics、选中 Topic、各自 session），替代
AgentFeature 和分支 Dock 的独立选中状态。刷新暂停队列并将中断的模拟
回答标为取消，保留草稿；这只证明原型的分叉和后续操作，不证明 Station
持久性、模型/工具执行或文件 snapshot 恢复。

## 一轮原生执行

1. M02 用幂等键保存输入，CAS 核对目标、任务 revision 和当前输入箱。
2. 准入按当前 Actor 读取已保存 Profile 规则/绑定，独立解析 Topic 完整 Provider/Model pair 或 Settings 默认，再读取能力、知识/记忆、环境与权限；生成原权威快照。排队项在实际准入冻结，不沿用入队时权限；不增加 Profile 模型回退。
3. 获取唯一执行 claim，读取最后可用 checkpoint 与持久上下文窗口。
4. M05 组装系统规则、角色、有效任务约束、摘要/保留历史、资料、有效记忆和 lazy Skill；保存采用来源。
5. M04 向协议 adapter 发送 normalized request，按原生流解析文本、工具参数、图像、usage 与结束原因。
6. M06 等待完整调用块、校验工具目录与 authority，必要时持久化问答/批准 request；获决定后再次核验。
7. M07 执行，保存 call ID / 参数 digest / 资源版本 / 真实结果与副作用 receipt；M03 消费回执产生下一 step。
8. 在安全边界消费 steer；保持 tool_call/result 配对，不能把已写结果从历史中消掉再执行。
9. 输出保存消息及不可变成果版本，检查结果另行关联。M02 按接收合同决定结果可读、待验证、部分完成或完成。
10. 当前轮正常结束后重新准入下一队列项；Stop/失败/等待/未知结果暂停后续项。

数据库事务只覆盖真源输入、claim、事件/outbox 和 checkpoint 的原子变更，不能把外部模型/本机操作包进 DB 长事务。现有 outbox 保持唯一发出来源；传输至少一次，收端按逻辑 call ID 与版本去重。

## Stream 与结果块

模型请求/响应包含 Text、Image、ToolCall、ToolResult、ResourceRef 等闭合内容块；思考相关块按 provider 的正确续传语义内部处理，不默认向用户公开内部推理。

工具结果包含状态、可读摘要、内容块、分页/截断说明、资源引用、错误类型和 receipt。浏览器 screenshot 返回可消费图像及观察元数据，不能仅字节数。大图保留原始字节与精确来源，缩放图记录其派生关系。

终端结果区分进程创建、stdout/stderr offset、stdin acknowledged、exit/status；命令已接收不等于结束。模型可以 start/read/write/wait/stop 同一 PTY，用户工作面消费同一资源。输出截断必须返回继续读取的 cursor。

Task 投影的事件 sequence 只表达同一权威流的顺序，不要求对整段普通消息另建 hash chain。缺口从 snapshot/cursor 补齐；重复事件不重复 append。订阅断开不驱动业务取消。

## 持久上下文窗口

压缩记录至少绑定 covered message range、source revisions/digest、summary content、保留尾部、未解决决定、打开工具调用、活跃子任务、上下文策略版本。摘要与 effective-window boundary 同事务提交，成功后才能切换读窗口。

重启读取最新有效 boundary + summary + tail + pending results；完整历史作为可授权追查资料保留，不再次全部装配。压缩失败继续最后有效窗口，超过预算时给明确恢复选择，不能无限重压缩。摘要替换保留旧记录；来源撤权/变更使相应采用失效。

长时执行时工具结果分片和缓存有有限预算；分页完整正文按需重读。压缩不是 Memory，不自动把任务事实提升为个人偏好。

## 纠偏、队列、决定和取消

steer 是当前轮新的输入记录，绑定 expected turn/revision；状态为 pending/applied/rejected/cancelled，applied 记录消费 step。它改变未来计划和任务约束，不回滚已发生副作用。提交与轮结束竞争时明确拒绝 steer 或经用户选定转下一轮，不能静默转换。

queue-next 保留文本、附件 refs、原任务和 revision，未准入前可 CAS 修改/取消。准入与修改竞争返回真实消费版本。等待问答时新输入默认 queue-next，只有 ResolveDecision 才释放当前 request。

request 绑定 task/turn/action digest/resource scope/expiry/version；批准不可扩大 scope。权限收紧即时影响未来工具消费，旧快照不是撤权豁免。过时 request 返回终态及原因。

Stop 是 durable control：同一事务记录 requested 并关闭本任务后续准入/暂停输入箱，然后取消模型/可取消工具，等待正在发生的动作结算，保存 final 或 unknown。结算与正常完成竞争也不能开启下轮。用户关闭终端面板不发 Stop。

## 恢复与未知副作用

恢复先回读 claim/checkpoint、已消费输入、未结算调用、设备 ledger 与活跃 PTY/browser。只读动作可按新 attempt 重试；有幂等接口的写入复用逻辑调用键；无幂等保证的外部写入先核对。

进程幸存可 reattach；已结束读取真实 exit；已丢失显示 lost，不称已继续。未知副作用只允许 inspect/reconcile 或用户明确的外部处理，不自动重放。恢复要以当前 authority 核验 checkpoint，角色停用/撤权阻止新执行。

原轮 Retry 的准入在锁定源 Turn 后检查该 Turn 所有 attempt 的持久 ToolCall；仍有 `unknown_side_effect` 就拒绝准入，不创建 attempt、不改写原轮或消息。较新的失败 attempt、消息删除或缺少工具投影不能解除此限制。核对与明确的外部处理不通过重跑原输入代替。

不承诺全系统 exactly-once。MCP/server/外部网页副作用能力不同，业务层保证“已确认执行不重复调度、未知执行不盲目重试”。

## 原生 Provider 与外部引擎

原生 adapter 至少闭合 OpenAI-compatible、Anthropic Messages、Ollama 现有目录中的工具、图像、流、usage、stop reason、上下文溢出与错误协议。每种能力是独立 declaration + conformance case，不能以“Provider 已连接”证明工具可用。

429/暂时网络失败遵从 retry-after 和有界退避；用户停止终止重试；验证/鉴权错误不无效重试。流结束但工具参数不完整属于协议失败，不执行部分参数。模型中途切换必须保持合法工具历史和新准入，不偷偷换到不同能力模型。

CLI 仅作为独有模型/授权入口的可选文本通道，明确 tools/image 等限制。完整外部引擎声明 controls、structured decisions、attachments、tools、recovery、artifacts 的支持矩阵；缺失能力降级，不包装为原生 parity。

## 检查、记忆和扩展版本

检查绑定 artifact/version/digest、目标与接收条件 revision、资料 revision、环境/源码/工具版本和实际 exit/result。人工修订、新资料或规则导致结果意义变化后，旧依据显示 stale。人工采用记录独立于机器检查，不互相伪造。

Memory 检索先授权、scope/epoch、有效版本与质量过滤，再做相关性召回；hash fallback 不宣称语义等价。Desktop 用户管理自己的候选、确认、适用范围、纠错与忘记，经原 Memory Owner 校验 Actor 所有权与授权。每轮记录实际注入版本；纠错/删除推进 epoch 并失效索引/缓存/未来上下文。已发送给模型的数据不能宣称可追回。

MCP pool key 绑定 actor/execution owner/server revision/secret generation；initialize、initialized、capability negotiation、tool/resource/prompt、notification 和取消由统一协议会话负责。断开、配置修订、凭据轮换与动态目录通知使相关缓存失效。客户端不存第二配置目录。

Hook/Plugin 在运行快照中记录版本与声明权限；未知/失败/超时有类型化结果。配置文件写入、安装与实例运行是三个不同状态；只有 conformance 和当前 readiness 成立才进入模型工具目录。

个人助手沿 Agent Owner 保存 Actor、配置版本与原依赖引用；可用投影不带 secrets。保存不保证依赖长期健康：M02 每次准入/续工具调用复验相关权限和能力。个人修复后新轮读新版本，当前轮保留快照；停用与撤权不受快照豁免。Provider/Model 修复来自 Dashboard，其余个人配置来自 Desktop；返回原任务只用授权 opener。公共资源引用仅预留，未建立发布状态机。
