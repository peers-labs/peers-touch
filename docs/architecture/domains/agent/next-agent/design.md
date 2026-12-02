# Agent 模块设计

> **Status**: proposed · NA-20261115 / 0.6  
> 本文是产品候选的可行架构，不表示已通过用户架构确认。生产变更须在产品/原型确认后冻结本设计。

## 设计原则与证据

目标是把 [J01–J10](./product-definition.md) 做成一条由现有 Agent 域负责的执行链。保留 Station 跨端业务权威、Client 本机执行、Model 合同基座，不在 Desktop 增加第二套 Task/Memory/MCP 权威。

Dashboard 是 Provider/Model 管理 Presentation。Desktop M01 包含个人 Agent、扩展、知识/记忆管理与任务使用，读写当前 Actor 自己的对象；仍调用原领域 Owner，不复制配置权威或执行循环。公共能力仅预留；版本、准入与返回见 [surface-boundary.md](./surface-boundary.md)。

本轮按[继承基线](./inheritance-baseline.md)修订：Settings 管个人能力目录，Profile 管身份/规则/绑定，Topic 与账户默认管普通 Chat 模型。各自沿已有 Owner；不另造统一个人管理服务、Profile 默认模型或第二任务库。以下 M 编号是现有职责的观察与增量边界，不是全部重写的目标。

现有 `agent.go` 负责运行装配；`turn_service.go` 承载 8,457 行执行逻辑；默认 `tool_registry_service.go` 存在委派可达性缺口。Provider、压缩、MCP 和设备执行已经分别存在，优先闭合这些边界。事实及精确行号沿[报告索引 P01/P04/P05/P07/P23](../../../../context/implementation-reports/20261115-agent-opencode-lifecycle.sources.md)。

模块拆分按职责与依赖，不能把文件拆小当成成功。旧 Turn 入口保留为唯一应用入口，将内部责任移入同一运行包，逐个有界切片替换原分支；每片迁移完整消费者后删除旧路径。

## 模块与所有权

![Agent 模块责任分层（候选）](../next-agent.svg)

视点：Logical Layer；图中分带表达责任分组，调用和互斥关系由下表及运行关系定义。Shared Proto 是合同基座，不是运行层或中转。

| 模块 | 输入 → 输出 | 真源与生命周期 | 依赖 / 禁止 |
|---|---|---|---|
| M01 Workspace Presentation | 原 AgentWorkbench/Profile/Settings、任务和对象投影 → 原 owner 配置命令/任务输入/对象选择 | Client Page/Runtime 持有视图与草稿；业务持久仍归原 Owner；按用户/任务隔离 | 依赖 gateway/reader/peers-ui；禁止直接 Provider 凭据、shell、DB 或第二业务真源 |
| M02 Session & Task Application | 新输入、控制、回答、队列 → 准入/投影 | Station 沿 Conversation/Topic、ChatTask 与 Turn；每目标一个根 | 依赖 admission/runtime；禁止模型文本决定完成、视图定权 |
| M03 Native Execution | 已准入轮、checkpoint、工具结果 → 执行步骤/输出 | Station 当前 Native Runtime；单轮有唯一执行 claim | 依赖 model port/context/tool gateway；不拥有用户目录、凭据或插件配置 |
| M04 Model Gateway | 类型化请求/内容块 → 流事件、usage、错误 | Station Provider Owner；adapter 只负责协议 | 依赖授权凭据和协议适配；禁止 Agent 规划/执行 tools/权限判定 |
| M05 Context Assembly | 有效历史窗口、资料、规则、记忆 → 本轮上下文及来源 | Station Prompt Assembly/Compression；摘要边界持久 | 依赖消息/Memory/Skill；禁止生成第二历史或把全部文件注入每轮 |
| M06 Tool & Extension Runtime | 工具目录、提案、Hook → 有效调用与类型化结果 | Station 注册/准入/资源绑定；执行 Owner 按工具定义 | 调用 Client 或 Station executor；不能跳过 hard deny 或改变权威 |
| M07 Environment Execution | 冻结动作、设备授权 → 文件/PTY/browser/回执 | Client Rust 或 Station sandbox；资源随任务并显式释放 | 消费共享 proto；禁止持有模型循环或共享目录真源 |
| M08 Delegation | 有界子目标、预算、资源 → 子会话及结果引用 | Station 现有 Delegation/ChatTask；父轮明确等待或后台收取 | 子调用仍经 M03/M06；禁止继承超范围授权和竞争写工作区 |
| M09 Knowledge & Memory | 本轮采用、候选审核/纠错 → 有效资源/记忆版本 | Station Skill/Memory 原 Owner；执行后候选生成不自动采纳 | M05 读有效版本；禁止插件写权威、自动覆盖 SOUL |
| M10 Results & Evidence | 输出字节、检查回执、人工接受 → artifact 版本和有效性 | Station artifact/eval/任务完成 Owner；Client reader 是消费者 | 依赖 M02/M07；不能以工具结束或截图替代完成证据 |
| M11 External Engine Adapter | 明确外部执行配置、会话控制 → 能力描述与归一事件 | 沿 External Runtime；外部引擎自己掌握执行循环 | 不调用 M03 再驱动同一轮；不伪造无能力的 steer/recovery |

M02 管业务意图和准入，M03 管本轮推进，M07 管副作用。M06 的有效目录不能直接复制 UI 绑定列表。Desktop 通过原 Owner 保存个人定义和绑定，Dashboard 保存 Provider/Model 基础配置；M02 读取当前 Actor 的 Agent 配置版本、模型授权与真实 readiness。配置写入和能力验证分开，任一 Presentation 都不直接造 readiness。

## 运行关系

视点：Runtime Topology。用户请求从 Client gateway 到 Station Task/Turn 应用入口；原生轮交给 Native Execution，外部轮交给 External Engine Adapter，二者互斥。原生模型流产生工具提案，统一 Tool Runtime 路由至 Station 或已授权 Client；回执返回原轮，结果以 artifact/消息/事件投影回 Client。

共享 `model/domain/agent/` 是双方消费的合同基座，不是请求中转节点。大文件、图像、终端完整输出存内容资源，控制面使用引用与摘要；工具结果的可读内容块仍真实进入模型上下文。

## 契约边界

跨端定义先在现有 Agent proto owner 中扩展，不把本文的候选字段直接作为手写 TS/Go 第二模型。公开 API 仍归现有 `/agent` 资源入口；本包只定义命令语义，不捏造已上线 endpoint。

以下是现有端口的能力描述，不授权新增总括 API。Agent、Skill、MCP、Knowledge、Memory、Model 默认分别沿当前命令，缺口仅在对应 owner 补齐：

| 端口 | 契约 |
|---|---|
| ListMyAgents / ReadReadiness | 当前 Actor → 自己的助手、用途、配置版本、支持动作与具体原因；无底层凭据 |
| 原 Agent/Skill/MCP/Knowledge/Memory mutations | 当前 Actor + 对象/expected revision → 各原 owner 的个人配置；不新增统一管理真源或全局 Provider 权限 |
| ListAvailableModels | 当前 Actor → Dashboard 提供的模型引用、能力、费用/限额与可用事实；不包含 Provider secret |
| SubmitInput | task、input revision、attachments、intent（new/queue/steer）、idempotency key → 接受/拒绝/已消费回执 |
| ControlExecution | task/turn、control kind、expected revision → 控制请求及最终执行确认 |
| ResolveDecision | request/version、answer 或 approval scope → 决定回执；消费时重新授权 |
| ReadProjection / Subscribe | task、cursor → snapshot + 有序增量；缺口从真源补齐 |
| ExecuteModel | normalized request、cancel token → typed model stream + final usage |
| ExecuteTool | call ID、authority、arguments digest → result blocks + resource refs + receipt |
| RecoverExecution | execution/last checkpoint → 真实状态及可允许的续接方式 |
| AdoptArtifact | artifact/version/digest、当前接收条件 → 采用关系与有效性 |

错误至少区分不支持、未配置、权限不足、版本冲突、资源离线、暂时失败、未知副作用、预算耗尽。UI 恢复动作由类型化错误提供原任务 return target；不可只传播一个 error string。

个人管理写入沿原领域 Owner，以 Actor + 对象所有权 + 资源授权校验；合法 Actor JWT 不允许跨用户写入。Provider/Model 管理沿既有控制面权限。配置引用不复制 secret；轮间读新版本，撤权即时生效。个人配置错误回 Desktop 对应项，底层模型错误回 Dashboard，任务草稿保持。

## 资源和并发

一个任务同一时间一个执行轮；queue-next 串行，steer 进入当前轮输入箱。多个任务可以并行，但同一写目录必须互斥或分配独立 worktree。只读子执行可并行；写子执行需明确独立环境/所有权，不默认共享父目录。

模型工具调用只在参数块完整、目录/权限可验证后开始。声明相互独立的只读动作可并发；写、目录变更、审批和有依赖动作有序。工具超时和取消按执行器语义结算，不能把取消网络等待当成副作用已撤回。

预算是可见、可退出的产品策略：时间、模型 token/cost、工具次数、子深度/并发、输出大小、长期目标唤醒次数均有有限上限。具体默认值是待实验调参，不由 Hook 任意扩大。

PTY/browser/MCP 连接有 Owner、任务关联、引用计数和空闲回收；用户手动接管资源只按用户明确动作释放。页面切换不停止进程；任务结束区分保留工作环境与清理独占临时资源。

## 扩展和权限

工具来源（内建/Skill 包/MCP/plugin）统一产出同一目录项和结果合同。Skill 主要提供指令与资源；MCP 提供协议工具/资源/提示；plugin 提供可编程扩展。三者不因为“都叫扩展”混成同一个任意 JS 回调。

Hook 分为 session/input/model request/tool before-after/compaction/terminal/idle/result 这些生命周期点。显式 deny 和准入先于扩展。允许转换的 Hook 在指定纯转换窗口生效并复验 schema；观察 Hook 失败只记录降级，不偷偷控制业务完成。Hook 涉及副作用必须提交到统一工具通路。

插件目录、版本与权限沿 Station 原 Owner 持久，以当前 Actor 隔离；Desktop 用户管理自己的配置，声明的执行位置承载实例。新 SDK 使用受限端口、超时和输出限制，不能直接 import Station service。当前 Static/HTTP plugin 需闭合绑定后才广告；本版不承诺任意 npm 生态或 OS 沙箱。

Code Mode 可作为高级工具组合方式，但不能先于基础工具闭环。程序通过受限 VM 调用目录中的工具，每个嵌套动作仍经过准入/回执，限制执行时长、内存、工具深度与返回内容。它不是直接 shell 的替代权限路径。

## 现有代码处置

| 原 Owner | 处置 | 当前证据 / 完整切片责任 |
|---|---|---|
| `service/turn_service.go` | 拆职责，保持唯一入口，删迁移分支 | P04/P07；消费者、事件、恢复与测试同片移入 |
| `provider_service.go` | 协议职责内聚；CLI 文本通道降为按需 | P39/P40；Anthropic tools/image 等相同 conformance |
| `tool_registry_service.go` | 统一目录和可达性，不新增客户端目录 | P05/P20；默认装配、schema、executor 同片闭合 |
| `runtime_admission_service.go` | 保留并扩展，不另建 permissive runner | P03/P51；FullAccess 提示与真实权限来自同一策略 |
| `compression_service.go` / Prompt Assembly | 保留摘要算法，新增持久有效窗口 | P06/P07/P29；恢复加载只读有效窗口 |
| MCP Server Service / Client MCP | 保留 Station 目录权威与本机凭据 | P23–P25；连接会话池和动态目录失效 |
| Delegation/ChatTask | 复用并打通模型入口与结果回流 | P08/P12/P13；子会话/深度/预算/停止一起接线 |
| 本机 tools/browser/receipt ledger | 保留设备边界，补观察与资源 API | P14–P22；原生图像/PTY 输出不再只有 metadata |
| Memory/Skill/artifact/eval | 保留业务 Owner，完善消费及失效 | P27–P32/P43–P45；不增加第二记忆/成果库 |
| AgentWorkbench/Portal/reader | 演进现有生产树 | task-workbench 合同；原型不搬成生产运行时 |

## 架构证明

真正交付必须同时证明：模型收到可用工具；工具确实执行；原始结果进入下一模型 step；用户决定被正确消费；副作用有可核对回执；成果版本可读且当前检查有效。观测关联 task/turn/model step/tool call/decision/receipt/artifact revision，但首屏不铺这些 ID。

故障场景：流中断、429、工具部分失败、重复队列提交、steer/Stop 竞争、设备失联、browser 接管、MCP 重启、压缩后 Station 重启、撤权后的迟到结果、子执行超预算。对应断言见验收矩阵。
