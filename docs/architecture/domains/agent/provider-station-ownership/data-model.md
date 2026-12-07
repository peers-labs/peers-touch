# Model Provider 与 CLI Agent — Data Model

Status: accepted. Owner: Agent domain. Updated: 2026-12-02.

本次修订定义已接受合同及当前分支的持久接入。下列既有 Owner 保持不变；
CLI 的完整资源交付、原生绑定、审批和成果已沿原 Model 合同扩展，
Runtime 插件使用完整 Skill 包输入与回执，不新建独立资源或成果状态库。
源码与增量合同检查不代表原生产品 Journey 已完整通过。

## 模型连接与 CLI 执行器

模型连接继续使用 `agent_providers` 的存储 UUID、Owner 内逻辑身份、
`scope`、`actor_ptid`、配置版本和独立 Grant revision。模型目录沿
`agent_models`，模型默认沿 `agent_runtime_defaults` 的 CAS 记录。
密钥由既有 KEK 加密封套保存，管理读取只返回状态。

完整 CLI Agent 是有类型的执行器资源，仍保存于 `agent_providers`，使用原记录的
UUID、Owner、版本、`CLIAdapterID` 和配置引用。`executor record_id` 就是该
记录的 `ID`，不另建执行器表或重新分配身份。安装和运行准入沿现有服务处理。
CLI 原生模型选项属于执行配置，不进入平台 HTTP 模型目录。
完整 CLI 配置不保存 `BackendProviderID`、平台模型 endpoint 或内部模型凭据；
这些内容由提供方的原生配置拥有。

既有 Grant 保留记录身份和 Actor 范围。模型级限制必须无损映射到相应执行目标
或原生模型限制；无法映射时保持拒绝并显示具体限制，不能改成“允许所有目标”。
转换使用既有配置/CAS 版本规则；已有默认和 Conversation 选择解析为同一记录的
有类型引用，不能按显示名称创建新记录。旧 CLI backend 绑定的值不得被复制到
Runtime；原生登录未就绪时显示未就绪，原有 HTTP 连接及凭据由原 Owner 保留。

调用 CLI 提供方所需的访问凭据与其内部模型凭据是不同用途，不靠一个 API key
或一个 provider ID 混淆。平台自身持有的访问秘密仍走现有凭据管理。

原生账号的显式导入沿 `SetCredentialRequest.native_account`，包含原 record ID、adapter、
目标、可选有效期与获准登录/配置文件。该包全量替换原记录的凭据封套，使用
同一 `key_vaults`、KEK、凭据池和配置版本；不另存一份明文账号库。
管理读取只返回是否已配置和状态。文件路径由 adapter 的账号投影规则限定，
不能接收 Station HOME、session 历史或 shell 启动文件。每次执行和独立 Review
只在所属私有状态目录交付这些字节；目录查询使用独立临时目录，并在取消完成
或进程停止后回收。没有凭据或原生配置时，已安装 CLI 仍处于账号未就绪状态。
配置就绪表示有获准输入，不代表厂商登录或实际任务已成功。

内建 CLI 的环境凭据按 adapter 声明的 `credential_environment` 类型映射交付。
API key 与 bearer 使用各自的原生变量；未声明的类型在准入和启动前拒绝，
不能将 JWT 或 bearer 当成 API key。Runtime 插件从 Connection 接收原始
`Credential`，保留 kind、fields 和有效期，环境中不额外生成无类型副本。
插件 `Describe.native_account_paths` 声明私有 state 下的精确登录/配置路径，
`native_account_required` 表示是否必须导入账号。导入、管理路径投影、执行、
目录查询与刷新消费同一声明；未声明路径、session 历史与 shell 启动文件均拒绝。

运行期账号刷新仍保存于原 `key_vaults`，以 Owner、UUID、配置版本和原加密封套
做 CAS，不改变配置、Grant 或凭据池 revision。前台任务、后台 Review 与目录查询
共用该保存规则；确认进程及 daemon 停止后读取当前私有投影，即使任务取消也完成
最多五秒的保存。新的管理替换、删除和并发刷新使旧封套失效，不能被迟到写入覆盖。
管理替换仍按既有完整替换规则推进版本；投影中已被新账号省略的旧登录文件被清除。

## 会话执行选择

Agent 的获准执行目录是模型连接与 CLI 执行器的读取投影。HTTP 条目引用
`kind=model + provider record_id + model_id`；CLI 条目引用
`kind=cli + executor record_id + profile/target_id`。名称仅展示，不能用相同
provider 名、模型名或 executable 合并身份。目录保留 Owner、版本、就绪状态和
实际能力，客户端用一个列表消费。

共享 wire 使用 `ExecutionSelection`，由 `kind`、原 `record_id`、`model_id`
和 CLI 的 `target_id` 表示。记录身份按原存储值精确匹配；历史记录不因 ID
格式不同而重新分配身份。模型选择不带原生目标，CLI 目标不使用 Local Dev
Profile 或工作区执行位置代替。请求、Conversation、默认及 RuntimeSnapshot
引用同一类型；数据库在原 Owner 内保存确定性 protobuf 字节。

个人执行默认沿现有 `agent_runtime_defaults` 的 CAS Owner 扩展为有类型的选择；
既有 `(provider_id, model_id)` 保持模型调用的投影。Conversation 保存本会话覆盖，
不为 CLI 再建默认表。Applet 的单次模型调用只读取模型默认；当前选择是 CLI 时，
必须显式指定或解析独立已保存的模型默认，不能隐式启动 CLI。

CLI 执行默认的写入只修改同一行的 `execution_selection` 并推进原 revision，
保留独立的模型默认。选择模型时更新两种投影；清除旧模型默认时也清除执行
默认。Turn 的 `admitted_execution_selection` 与已准入 Provider/model 投影一起
保存，队列 payload 保留同一引用，原始请求及其幂等 hash 不被冻结投影改写。
Snapshot hash 包含存在时的完整执行选择；历史快照没有该字段时保留原 hash
表达，不能通过补字段修改历史证据。

每个 Turn 固定实际选择、配置 revision、能力版本与运行 binding epoch。
切换只改变后续 Turn；原生 session handle 由不可替换的 executor 身份、配置
revision、Conversation 和 binding epoch 限定。不同执行器不能共享句柄；
配置失效或恢复失败明确返回，不自动创建新会话冒充恢复。

`binding epoch` 标识一次绑定激活，不是原生 session ID 的别名。
会话选择修改先保存供后续 Turn 使用，不改变当前运行的绑定。新 Turn 准入并
实际激活所选绑定时，由 Conversation Owner 以 CAS 推进 epoch；Turn 固定
当次 epoch。同一原生 session 可以在后续激活中恢复，
旧激活的事件仍保留原归属。恢复查找使用 record ID、目标和配置版本，不能用旧 epoch
作为查找条件而丢失 A → B → A 的原生会话。

## Agent Hook 规则与运行

规则与 Agent 选择归 Agent 领域 Model 和现有配置服务，首次实现沿该 Owner
增加所需类型与存储，不复制 Provider 配置或增加独立 Hook 平台。
`AgentHookRule` 保存 `hook_id`、`owner_kind`、`owner_ptid`、版本、启停、规范事件名、
matcher、动作列表、顺序、timeout 和失败策略。原 Agent 的
`config_json.hook_selection` 保存继承或选择的规则引用，沿 Agent 版本执行 CAS；
全局规则、系统必需规则和个人选择合成 Turn 的有效快照。
快照保存完整规则定义，进入原 attempt 的 `RuntimeSnapshot.hook_snapshot`，
由原完整性 hash 覆盖。规则修改只影响新 Turn；同一 attempt 重放与同一 Turn 重试
读取原已核验快照。删除规则保留撤销身份和已有运行记录，不能让新规则借用旧身份。
删除与移除 Agent 的显式选择引用在同一事务提交，沿原选择服务更新 Agent 与能力版本；
个人规则只更新该 Owner 的 Agent，Station 规则更新所有引用它的 Agent。失败时全部回滚，
已经准入的 Turn 与会话事件继续读取原快照。

事件名、触发时机和可返回判定遵守 [Design 的事件表](design.md#事件与触发时机)。
公共载荷保留协议版本、事件名、会话身份、执行身份、事件 ID 和工作区引用；
按事件附输入、工具调用及结果/错误、子会话身份或关闭原因。
`SessionStart`、`SessionEnd` 保存事件发生时的有效规则版本；存在 Turn 时使用
该轮已固定的规则。会话级事件允许没有 Turn，不能生成虚构的 Turn/attempt。
原 Runtime 确认 CLI 会话创建或实际恢复后，先保存并核验原会话绑定，再由该轮
Turn Owner 观察 `SessionStart`。事件 ID 绑定原执行尝试和实际会话，同次执行中的
重复会话信息只观察一次。恢复沿用原会话 ID，不创建新的 Conversation，
也不把这次观察伪装成提供方的原生 Hook 回调。规则及结果进入同一运行记录。
原会话确认与输入发送之间必须等待该轮 `SessionStart` 完成，再判断原提交的
`UserPromptSubmit`。新增上下文按原运行记录核验并加入该 attempt 的
ContextLedger，只交付尚未准备过的来源；拒绝输入时不得发送原生 `turn/start`。
内置 CLI 使用已安装程序实际声明的 `additionalContext` 应用指令层，
完整来源片段超过不会被截断的边界时直接拒绝。Runtime 插件声明
`session_input` 后，沿原会话事件的同步回复取得新增来源，在准备当前输入前
加入原 Execute 请求；交付回执同时覆盖初始来源和本次新增来源。此交接不创建
新的 Hook 事件、执行器或上下文存储。未声明该能力的原执行器在原支持判断中
拒绝必需动作、记录可选动作未执行。
Conversation 创建、归档恢复和真正删除在各自原事务中保存匹配动作的唯一认领，
事务提交后才执行观察。普通归档保留会话，不触发关闭。Home 首次聊天沿同一
Conversation 规则解析与认领入口，删除 Agent 沿同一批量删除入口记录关闭原因。
会话事件的完整规则定义保存于原 `agent_hook_runs.rule_snapshot`，与事件原载荷
一同受 `payload_hash` 覆盖；修改或删除当前规则不能重新认领该事件。
尚未结算的 `SessionStart` 阻止用户输入越过会话初始化。
会话观察加入 Station 原执行生命周期，停机取消并等待原调用方结算。
启动恢复只读取启动前已认领的会话记录；未派发的动作记为未执行，
已派发但失去结果的动作记为结果未知，不重新执行或读取当前规则替代原规则。
原工具续跑 worker 只补结算超过 120 秒事件期限和 5 秒结算期限的记录，
跳过已结算历史。事件期限从原认领时刻开始，不因轮到下一条规则而延长。
已完成的会话开始上下文按原事件及规则读取，供该 Conversation 的后续 Turn
使用；当前规则被修订或删除不改变该来源。关闭的 Conversation 不能提供上下文，
`SessionEnd` 的观察输出不能恢复已关闭会话。

CLI 原生规则只是带版本的投影，记录来源 Hook 和实际执行位置，不成为另一真源。
每个动作的唯一身份为 `hook_id + version + session + event_id + action_index`，
以 Actor、Agent、Conversation 作为归属边界。Turn/attempt 不参与重新认领，
相同会话事件更换 attempt 不能产生第二次动作执行。
关联存在时的 Turn/attempt；记录开始、完成、拒绝、失败、超时、取消、未执行或结果未知。
规则执行位置、原生 invocation ID 和有效授权关联同一记录。

Actor 的规则、选择和运行读取通过 `/agent/hooks/` 进入现有 AgentService。
Dashboard 的 `/dashboard/api/agent/hooks/` 只管理 Station 规则及其运行，
使用实时管理员会话鉴权，再委托同一 Agent Owner；不另建配置或运行存储。
内部原载荷与摘要保存在 `agent_hook_runs`，公开读取仅返回受限判定和运行状态。
原 attempt 的快照在首个生命周期事件前读取并校验，不能等到模型调用时才读取。
可选规则因执行器不支持而跳过时记录 `not_executed` 和
`hook_event_unsupported`；该记录不伪造工具名、调用 ID 或实际发生的工具动作。
必需规则不支持时在任何判断或前台执行前拒绝，并指出规则与所需事件。

命令及 HTTP 动作在原 `agent_tool_batches` 上记录 `result_consumer=hook`
及 `hook_run_id`，按原 Capability 授权、审批、worker 与回执链执行。
该结果只交回原 Hook 调用方；普通模型续跑 worker 不能认领。
命令及 HTTP 的原回执保存在工具记录中，不投影为聊天的工具输出或助手消息。
`ToolCall.hook_input` 保存由原动作生成的 `AgentHookToolInput`，包括原运行 ID、
动作种类和公共事件 JSON。静态 `arguments_json` 保留工具自己的 schema；
事件载荷不拼入命令字符串或 argv，不为 shell schema 新增事件字段。
重放校验原输入字节，Station 执行 hash 和设备请求 hash 覆盖它；
设备请求大小限制同时计算静态参数和该输入，不能借私有字段绕过限制。
原 shell 命令通过 stdin 接收事件 JSON，写入线程与原进程一同取消和回收。
HTTP 动作沿原 MCP HTTP/SSE 通道，在 `params._meta.peersTouchHook` 中携带
原运行 ID 和公共事件；只有实际 `tools/call` 请求携带同一原运行 ID 的
`Idempotency-Key`，初始化与协议通知不能共用该副作用键。
Station 与设备回执各沿自己的原结果形状提取一个成功文本判定；
资源、多个文本块、失败或未确认输入/回收的命令不能提供成功判定。
Station 工具 worker 只执行仍由原 Hook 调用方持有的动作。
该调用方的取消和期限到达时取消原网络请求，并等待原 worker 的回执结算。
设备执行从原签名 pull 的 `execution_controls` 取得同一 Hook 调用方的停止判定；
PREPARED 回执获准后、持久副作用开始前，再读取这份原控制。
准备锁在原线程中保留，不能为该读取重复加锁。正在运行的命令或 HTTP 请求
继续由同一执行控制取消，不撤销整台设备的租约或其他调用。
原结果回执先于资源清理和执行线程退出；设备只在这些工作完成后，经同一签名
pull 上报 `execution_joined`。Station 核对原请求、设备、租约、fence、sequence、
payload hash 及已接受的原终态回执，才在原 ToolCall 保存
`client_execution_joined_at`。新的派发清除旧退出事实。
Hook 调用方等待该事实后才确认设备回收，最多等待五秒；未确认时保留原取消
句柄并报告失败。结果回执、未运行状态或调用方结束均不能代替设备退出证明。
已结束调用方不能批准新的设备派发，已派发任务仍由原停止控制和回执路径收尾。
外部 HTTP 未取得成功结果时沿原工具记录保存结果未知，不能生成 APPLIED 结果或自动重试。
模型判断直接使用获准模型配置，通过 ProviderService 发出一次无工具请求，
在网络派发前计入原 Turn 的辅助调用预算；事件重放复用已提交判定。
没有 Turn 的会话观察沿同一模型调用入口，在原动作记录上原子登记
`dispatch_started_at`。一次会话观察总期限为 120 秒，最多派发 8 次模型判断，
同时遵守每个动作的期限；预算不足记录未执行，不生成 Turn 代扣预算。
无 Turn 的命令及 HTTP 动作在原 Conversation 事务中，通过原 Capability
Authority 固定所选运行时与该 Actor、Agent 的真实 readiness，
在原 `agent_hook_runs.readiness_snapshot_id` 中保存关联。原 ToolDispatch
提交和 worker 执行都核对该关联、原规则及静态参数；运行时变更、绑定撤销或
readiness 过期后不能执行。会话入口未选定设备时，设备能力记为
`hook_session_capability_unavailable`，不能借用其他 Turn 或在线设备的授权。
Station 能力仍沿原审批、worker、stdin/HTTP 与回执链执行，取消等待原请求和
回执结算。原 worker 认领与动作的 `dispatch_started_at` 同事务提交，恢复不能
把已认领的执行误记为尚未派发。会话级动作使用原事件与动作期限，不生成 Turn
或代扣其他 Turn 的预算。会话关闭不能绕过 Agent 或能力撤销。
Hook 的 ToolResult 不关联聊天消息，不分配聊天消息序号；实际聊天消息关联
继续保持唯一。该私有回执仍供原 Hook 调用方读取，不生成替代消息身份。
补充上下文保留原规则版本和运行 ID，作为既有 ContextLedger 的来源项。
读取时核验完整 attempt 快照、原事件身份、规则版本、动作序号及载荷 hash；
已结束或被新 attempt 替代的来源不能供当前执行读取。Peers 在每个新模型请求
中投影一次当前补充上下文，并按原运行来源更新 Ledger；已提交续跑的重试保持
原请求输入。CLI 的初始上下文使用同一来源段。压缩后重新组装替换已有 Hook
来源段，不重复追加。正常结束被拒绝时，原循环在同一 Turn 和
同一 attempt 内继续，并使用剩余预算，不再次触发输入提交事件。

Peers 的 `PreToolUse` 在实际授权前判断本次原工具请求。通过后由原 ToolDispatch
读取实时权限；需要人工审批时才执行 `PermissionRequest`。判断期间不持有数据库
事务或 Turn 执行锁，提交时再次核对原规则判定、完整授权和共享工具预算。
授权在判断期间改变时拒绝本次提交，不能跳过新增的人工审批。
Hook 拒绝保留原 ToolCall ID，并在原 ToolResult 中保存 `denied`、未执行状态和原因；
不创建人工审批或执行请求，不计入已成功执行数量。同批获准工具仍沿原执行器
取得回执，原批次收齐真实结果与 Hook 拒绝后，通过同一续跑队列交回原循环。
普通权限拒绝继续保留原有阻断与显式恢复合同。
成功结果及已执行失败沿原结果队列交回模型；失败不增加 `applied_call_count`，
同批其他获准工具仍可执行。客户端在原签名回执的 `execution_started` 中保存
本地持久执行开始记录，结果重放不能更改该值。Station 使用原
`station_effect_started_at`。执行前资源解析失败、取消及结果未知保持原阻断合同。
原 ToolResult 保存该执行事实；`PostToolUse` 与 `PostToolUseFailure` 在模型续跑前
读取原调用、参数、结果和错误，并关联原结果 ID。观察不持有回执事务，
不创建第二份工具结果或队列，也不递归观察 Hook 自己的工具调用。
后续 ContextLedger 读取同时核验原回执来源；结果被改写时不能沿用旧观察上下文。
批次迭代的唯一键为原 Turn、attempt、`result_consumer`、`hook_run_id` 与迭代编号；
同一归属的重放仍只能命中原批次。命令 Hook 可在前台步骤之前写入自己的批次，
不会占用前台步骤的编号；没有 Turn 的不同会话动作也不会互相占用。
关联真实 Turn 的所有归属仍共同计入该 Turn 的工具预算。

Permission Hook 的补充信息保存在原 ToolCall 的 `approval_context`，由实际审批事件、
原批次重放和 Actor 范围的诊断读取使用同一字段。CLI 原生审批在提交前核对原
Permission Hook 判定，审批决定仍由原权限 Owner 返回给原生等待请求。
该字段是本次审批的上下文，不成为公开 Hook 运行输出或新的权限来源。

Runtime Adapter 用 `native_hook_events` 声明实际回调事件，用
`native_blocking_hook_events` 声明其中可同步阻断的事件。阻断事件缺少后者时，
仍按不支持处理。会话事件和用户提交由原会话与 Turn Owner 触发；
原生审批沿原 `native_approval` 决定链，不重复注册为通用回调。
其余原生回调通过同一 Execute 的 `native_hooks` 通道交回判定，
保留原请求 ID、native Turn、item、参数、结果及错误。回调等待与审批共享
原执行的取消、并发限制和结束等待；非法回调或被忽略的回调错误不能成为完成。
公共载荷的 Actor、Agent、Conversation、Turn 与 attempt 从当前执行取得，
原始回调只放在 `native_extension_json` 中，不能覆盖公共身份。
同一 `agent_hook_runs` 用 `native_invocation_id` 绑定该来源，
重放核对完整载荷后读取原结果。原生工具不会因此生成 Runner ToolCall 或续跑队列；
补充上下文返回正在等待的 CLI，并在原账本保留来源供诊断与完整性校验。

内建 `PreToolUse`、`PostToolUse`、`PostToolUseFailure` 和 `Stop` 回调复用当前任务的
`NativeTools` MCP，不另建传输或配置存储。
MCP 的原会话元数据必须与回调会话一致；原始 wire、ID 与参数使用同一投影核验，
原 invocation 必须为当前 attempt，并沿原会话及执行位置校验。配置及其精确哈希
经原生信任接口回读确认后才创建线程。只含 Hook 的任务仍使用同一 MCP；
回调失败结束当前执行并等待原进程回收。允许继续不代替原生审批授权。
后置回调保留原生结果或错误的完整字节，不允许拒绝已经执行的动作。
`Stop` 拒绝和补充上下文共同进入原生继续执行的原因；允许正常结束不携带
下一步上下文。辅助调用预算耗尽时记录未执行及原预算错误，结束原 Execute，
不能让失败策略反复阻止停止。Turn/attempt 在判断期间结束时仍保存真实结果，
但不发布迟到进度，也不将该判定返回为可继续执行。

内建 CLI 的完成 item 使用原 `agent_turn_events` 保存自动获准工具的真实结果，
与已有捕获及 Artifact 记录共用同一事件。成功与实际执行失败分别触发后置观察，
拒绝不触发；原权限回执中无法确认的子命令结果仍保持未知。
观察载荷的 `native_extension_json` 保存原事件 sequence 与参数摘要，
`native_invocation_id` 固定原 attempt、native session、native Turn 和 item 身份。
参数和结果读取原事件字节，不创建 ToolCall、ToolResult 或续跑队列。
重放和上下文读取核对原事件、会话及执行位置；变更完成结果不能新增另一结果。
超过公共载荷大小的结果完整保留在原事件，动作账本记为未执行，不截断后交给模型。
插件声明的等待回调使用其原通道；支持后置 MCP 回调的内建执行器同样由回调
承担该动作，同一 item 不再进入后置观察调度。原捕获事件仍按既有合同保留。
通知观察本身不能证明 CLI 等待或已消费补充上下文；这些行为须由原生回调接入证明。

执行前使用持久唯一身份认领动作，重复事件读取已有记录。已记录副作用不能自动
重试；认领后进程丢失且结果不明时记录未知，由显式恢复处理。外部通知使用相同
幂等键，不能仅凭本地去重承诺远端执行绝对一次。私有记录保存限长判定与上下文；
公开读取和事件只提供状态、判定与安全错误类别，命令输出和秘密不进入公开 Agent 事件。

统一事件投影保留来源会话/执行、事件 ID、sequence、Hook run ID 与结果类型。
UI 事件重放不调用调度器；原生与 Station 两处不能同时拥有同一 Hook 动作。
配置修改影响后续 Turn，当前授权撤销立即禁止后续 Hook 访问。

## 模型后端合同

公共 `Backend` 保留 `Describe`、`Generate`；wire cancellation 和事件关联
由 SDK 提供。连接检查与模型发现分别可选，已知模型不依赖发现接口。
单次调用传递消息、tools 和附件不产生原生会话或资源库。

模型 SDK 和 wire 保留 `Describe`、`Generate`、可选检查/发现及 stdio wire
cancellation；完整 Agent 的 CLI kind、资源上下文和 `PrepareBackend` 已退出。
只包装一次模型调用的子进程使用该模型合同，不依赖原生会话或 CLI 资源上下文。

Runtime SDK 的可选 `ListNativeModels` 只观察提供方原生选项。查询携带原配置
Owner、record/target、配置版本与安装版本，使用原记录的私有账号资源。
`RuntimeModelCatalog` 按相同身份缓存观察结果，不将它们写入 HTTP 模型表。
空目录是有效观察；原生模型可空，已知 ID 不依赖目录。原 CLI 模型的禁用、
隐藏和受限 Grant 继续约束明确模型选择，HTTP context window 不成为 CLI
配置或执行的必要条件。

## 本轮资源快照

前台 Peers 工具继续存入原 `agent_tool_batches`、`agent_tool_calls`、
`agent_tool_results` 与 `agent_tool_continuations`。ToolBatch 的
`result_consumer` 为空时沿原模型续执行；为 `native` 时结果归本轮运行中的 CLI，
原执行 Owner、审批、设备租约及副作用回执保持不变。批次重放校验该字段，
模型 worker 排除 native 批次，结果读取使用原 Turn/attempt 和领取 fence。
Runtime SDK 的 `tool_channel` 为显式能力；`ExecuteRequest.tools` 仅保存本轮
通道地址、token 环境引用及调用上限，不成为工具或权限目录。

CLI 自带工具的原生审批同样使用 `agent_tool_calls` 和原决定命令，
`execution_owner=native_agent` 表示动作仍由 CLI 执行。ToolCall 的原有参数字段
保留原生请求 ID、方法、thread、turn、item 及完整参数字节，并纳入原参数摘要。
配置 record/version、原 attempt 和会话绑定必须与本次审批相符；决定返回前
重新核对当前授权。Station 与设备工具 worker 不领取这些记录，原生审批
不会创建模型调用。允许只表示批准本次原生请求，不能据此保存工具成功回执。
原生 item 观察保留原方法及参数字节，包括原执行身份、输出、退出码和文件
变化。结果 Owner 对匹配的已批准 ToolCall 写入原 `agent_tool_results`，
并在同一事务保存 Turn 事件。回执包含原请求 ID、整体 item 证据及结果范围，
原字节重放只返回已记录事实，变化的回报明确拒绝。

Runtime SDK 用 `ToolActivity` 保存同一观察，`OutputReference` 保存明确的文件引用；
原厂商方法和参数字节仍保留在观察内。声明 `output_reader` 时，原安装进程提供
`ReadNativeOutput`，请求携带原执行、配置、工作区、观察和引用，每块最多 1 MiB。
读取后核对完整大小和摘要，再进入既有 TurnArtifact 与 OSS Owner；正文不另存
在事件中。结束后回收沿原 producing event 与当前授权读取，不启动或恢复 CLI。
SDK 审批仍归原 ToolCall，使用 `runtime-v1` 来源格式保留厂商 ID、方法、参数及
动作类型。通用父 item 没有逐回调结果依据时，只保存未知范围的回执。

单次直接审批可以按 item 终态记录成功或失败；多次审批或独立 callback ID
只能记录整体证据，回调结果使用 `reconciled_unknown`，对应 ToolCall 为
`unknown_side_effect`，不能由父 item 生成各子命令成功。无审批的活动不创建
ToolCall。原生进程仍运行时，Turn 保持运行态，嵌套 ToolCall 表达审批等待；
已记录观察结果的批次为 `blocked`，表示不进入 Runner 续接，不表示原生动作
必然失败。执行结果仍由 ToolCall 和真实回执状态判断。

复用 Turn 的上下文 manifest、Skill 版本绑定及 Workspace/Capability 资源引用。
快照至少关联以下信息，字段定义仍归既有 Task/Turn/Skill/Workspace Model：

| 信息 | 含义 |
| --- | --- |
| 执行身份 | actor、task、conversation、turn、attempt 与 runtime binding epoch |
| 来源身份 | Profile、Skill、项目文件、附件或既有成果的真实引用 |
| 来源版本 | 版本 ID，或工作区文件的内容摘要与观察版本 |
| 路径和内容定位 | 原生相对路径、包内路径、受控字节或对象引用 |
| 访问范围 | 资源 Owner、实际执行位置、读写根和有效授权/租约 |
| 交付回执 | 已支持、已交付、失败原因及原生协议实际可回读的载入依据 |

资源快照不是资源正文的第二真源。更新 Skill/Profile 默认影响后续 Turn，
不改写本轮已冻结版本。工作区是可变执行资源，其实际规则和读写依据需在使用时
核对，不能把启动时摘要当作永久冻结证明。

项目 `AGENTS.md` 仍是项目文件。Profile 规则、已确认 Memory 与 Knowledge
继续由各自服务持版本，不回写为项目的唯一规则文件。
Skill 的 references、scripts 和 assets 与 `SKILL.md` 属于同一选定版本，
保留包内路径、摘要与 execution owner。设备拥有的字节按已有资源通道交付，
不能因 Station 保存元数据就宣称在 Station 可读。

已有成果再次作为输入时，原附件 `source.logical_artifact_version_id` 固定实际
选择的不可变版本；与工作区路径、Git/工具来源及行范围互斥。原成果 Owner
验证源和目标账号权限及原始正文，原附件 Owner 验证上传字节。两者都通过后
才进入本轮输入及既有 ledger；当前版本前移不会更换该历史版本。

提供方自带资源与 Peers 资源分别记录来源。名字和路径不建立全局身份，
复制目录不是导入或覆盖原始资源的授权。

## 原生执行关联

Conversation Owner 扩展现有 runtime binding，保存一个当前执行选择和一组原生
绑定。持久位置仍是 Conversation 的绑定合同，不另建 CLI session 数据库。
每个执行器 record ID、执行目标 ID 与配置版本对应一个绑定槽；只有单一目标时
使用该配置的明确默认目标。原生模型显示名称不代替目标身份。槽内保存：

| 内容 | 作用 |
| --- | --- |
| executor record ID、目标 ID、adapter ID、配置版本 | 确定该原生会话属于哪个执行器配置与目标 |
| 原生 session ID（可空）、恢复能力与状态 | 区分未建立、已建立、恢复不可用和失效 |
| 最近激活的 binding epoch | 与本轮冻结身份对应，拒绝旧运行事件 |
| runtime HOME、工作区及保留的资源引用 | 定位恢复所需资源，限定清理范围 |
| 最近激活时间 | 记录使用情况，不据此自动删除非活动绑定 |

绑定合同的 `native_bindings` 保存这些槽，`active_native_binding_key` 指向已激活的
原生槽，`activation_epoch` 保存 Conversation 已分配的最大激活序号。
槽键只包含 record ID、目标 ID 和配置版本；原生模型选项变化仍使用同一槽。
每个槽保存其最新 `runtime_snapshot` 和 `source_attempt_id`。恢复前读取同一
Conversation 的原始 attempt，校验其摘要与槽身份；reset 后尚无新 attempt 时，
只允许通过既有已提交 reset 命令核对原 session、HOME、执行选择和返回的槽状态。
单独修改槽键、快照或 epoch 不能建立恢复权限。
HOME 还需匹配同一 Actor、Agent、Conversation 与槽配置的原始 attempt
所计算出的路径；后续模型选项或激活序号变化不重新分配 HOME。

槽内的 `execution_location` 单独固定实际文件系统归属，与配置中的目标名称分开。
设备位置使用原设备 ID 和工作区完整性摘要；沙箱位置使用原分配的 sandbox ref；
没有项目工作区的执行使用 Station 私有位置。实际位置解析后、执行分派前，
原 Turn Owner 在同一事务中写入槽的 `location_source_attempt_id` 和原 attempt 的
`native_execution_location`、摘要，不改写原 RuntimeSnapshot。
后续激活读取同一 Actor、Agent、Conversation 和执行器配置的原 attempt 核对位置。
同设备、同工作区的租约续期不改变位置；另一设备、根或沙箱不能接管原会话和文件。
有原生 session 但没有可核查位置来源时拒绝恢复，并保留原资源。
启动与会话回执还需匹配本次 attempt 的位置记录；配置标签或 prompt 路径不能补造来源。

原有单份运行字段是当前激活槽的投影；Session 回执、失败和 reset 都在同一
Conversation 事务中更新槽与投影。HTTP 激活清空原生投影并保留全部原生槽。
HTTP 的显式重新绑定同样只清空当前运行字段；保留槽和已分配序号，下一 Turn
仍通过原 Admission Owner 激活。

启动前认领当前选择、epoch 和待建立绑定，关联本轮 manifest；此时原生 ID
允许为空。支持预建会话时保存真实回执，否则在启动后的会话事件到达时补入。
回执必须匹配冻结的执行器、目标、配置、Turn/attempt 和 epoch；同一运行重复回执读取
已有绑定，冲突 ID 明确失败，不能覆盖另一执行器或更新已经切走的当前选择。
没有原生会话能力时不生成假的 session ID，不提供 resume。

下一 Turn 激活 B 或 HTTP 时，保留 A 的可恢复槽。切回 A 并启动下一 Turn 时核对同一
record ID、目标、配置版本、授权、资源和恢复能力，分配新 epoch 后恢复其原生 ID。
配置变化使旧槽失效，撤权阻止后续访问；恢复失败标记对应槽，不影响其他槽。
显式 reset 或新会话只替换所选槽的原生身份，历史 Turn 和成果继续保留。
`ResetConversationRuntimeRequest.native_binding_key` 可以指定当前 Conversation 中
已读到的槽；为空时重置当前激活的运行。重置非活动槽不改变当前选择或当前
运行投影。该槽键参与命令的幂等摘要，同一 key 不能改为清理另一槽。

既有 reset 命令保存原执行选择的确定性字节，清理和提交共同核对原记录、
目标、session、HOME 和 epoch。恢复命令使用该冻结引用，不从当前显示名称
猜测清理对象。原生 reset 清理所属账户状态并保留任务文件；Conversation
删除及独立 Review 结束才释放其所属执行 HOME。
原命令同时固定 Agent ID、实际位置的完整字节与摘要；清理和提交核对同一槽的位置，
缺失、被替换或摘要损坏时不能回退 Station。配置失效后仍按原位置清理。
`TurnAttempt.native_recoveries` 是原 attempt 的私有恢复记录，其摘要绑定持久字节，
恢复密钥沿既有 Agent Runtime KEK 信封加密，不进入公开快照或 Conversation 投影。
每次原生启动使用独立能力，绑定 Actor、Agent、Conversation、attempt、HOME 和位置；
Review 的独立 HOME 也关联同一个原前台槽。位置端在 `RunProcess.Start` 后保存加密
启动记录，包含实际进程身份、原始程序、环境及 Review 临时目录。恢复使用原记录，
不读取当前配置来重建这些事实。
reset 的 `native_recoveries` 固定原待回收集合。每次停止回执先写入该 fence 和
原 attempt，ACK 后才删除目录；“进程已停止”与“全部资源已释放”分别记录，
清理失败重试不会重启 CLI，也不会重复猜测已停止的进程。最终回执缺失仍保持失败。
原生账号、session 和缓存与不可变的 Skill/输入依赖分开回收：
reset 清除前者，后者在同一 HOME 保留到 Conversation 删除。
原生 reset 保留原 HOME 路径，在同一槽推进激活序号；因此下一 Turn 可继续
使用已有任务文件。删除时每个槽有自己的原始 reset fence 与清理完成标记，
全部清理完成后才提交可见删除。HTTP 被选中时也清理非活动 CLI 槽；
部分失败保持整次删除的 fence，重试跳过已经完成的清理。

既有单份 `ConversationRuntimeBinding` 可无损导入时，成为对应执行器的一个槽。
无法证明原记录身份或配置归属时保留记录并标为恢复不可用，禁止按同名猜测。
启动迁移沿既有 Agent 初始化执行，保持 Conversation 版本和历史 attempt
字节不变。可证明的单份绑定导入原槽；无法证明来源、Agent 或 HOME 时保存
`NATIVE_LEGACY_SOURCE_UNAVAILABLE`，不改原句柄、选择或文件路径。
该状态不授权 reset 或删除去猜测资源位置；清理前必须有可核对的原始归属。
2026-12-04 已确认：原生绑定和恢复所需资源按 Conversation 生命周期保留，
不设置非活动槽的 TTL 或数量淘汰。切换复用原 record/目标/配置版本的槽，
不因每次激活创建另一个会话。配置失效或撤权禁止恢复，不能因此猜测清理路径；
显式 reset 仍只处理所选槽。删除 Conversation 才沿原 Owner 回收全部绑定资源，
包括非活动和已失效的槽，仍须核对每个原始资源归属并跳过已完成的清理。

输入由执行身份、用户输入、工作区引用及选定资源组成；输出由执行事件、
终态和具体成果引用组成。原生文件格式、Skill loader、模型配置和执行循环属于
提供方。不能把原生结果压为一个模型 `GenerateResponse`。

Skill 包输入使用 Runtime wire 的 `SkillPackage` 与 `SkillFile`，沿原
Skill/SkillVersion/SkillResource Owner 取得完整字节。每个文件保留原路径、
大小、摘要和 execution owner，包摘要包含原 Skill ID、版本及完整文件序列。
原 ContextLedger 的 Skill 段固定包及文件引用，内容仍在原资源 Owner；
不新增 Runtime 专属资源表。启动前校验原 attempt ledger 与当前能力权限。
Runtime 插件的 `SkillReceipt` 只可引用本次完整包；`delivered` 表示交付，
`loaded` 须有明确的原生回读能力。回执进入原 Turn 进度记录，
不会替代 Skill 版本，也不会证明模型采用或授予额外执行权限。

`ContextInput` 交付原 PromptAssembly 已选取的 Profile、策略、Memory、Knowledge
和工作区引用，保留原 source refs 顺序及内容摘要。它不承接历史重放或 Runner
工具定义。`InputFile` 交付原 AttachmentAdmission/OSS Owner 的完整字节及来源
元数据，整份输入摘要使用原 ContextLedger 的附件段保存。两者每轮重新固定；
原生会话恢复不跳过当轮交付。内建只读文件、manifest 和旧版依赖保留在原
binding 的私有状态内，删除仍沿 Conversation Owner。

`InputReceipt` 关联完整输入摘要，使用原请求身份及 Turn 进度。交付和原生回读
仍是分别记录的事实；未声明回读不得返回 `loaded`。对象有效期及当前权限在
实际启动前重新检查，不以历史 metadata 或此前回执代替。

## 成果与版本

`TurnArtifact` 已有文件变化、大小、SHA-256、Diff 及设备/Station locator；
`LogicalArtifactService` 已有逻辑成果、版本、正文、反馈、检查和接受路径。
CLI 输出接入这些 Owner，不为 CLI 创建平行表或成果注册流程。

原生文件使用 `TurnArtifact.native_source`，保存原 Attempt、执行位置、
原生 thread/turn/item、原始事件序号、参数摘要与候选输出引用。
它与设备工具来源互斥，不要求或制造 ToolCall、dispatch 或审批成功回执。
原执行位置读取的字节经原 helper 管道交付，Station 私有 OSS 保存原件；
事件与成果引用在同一事务提交，事件只保存捕获元数据，不另存文件正文。
已保存的原件可在进程结束或执行权限撤销后继续读取，但仍须核对原
Topic/Agent 归属、Attempt、执行位置和事件。成功文件的 After 原件可通过
既有逻辑成果服务保存版本；失败或部分失败的文件不能成为已完成文档。
读取或存储失败保留待回收事件，不创建无字节的成果；成功回收后保持原件
不可变，重复接入不能换用新字节。

HTML 的 `TurnArtifact.resource_bundle` 和 `ArtifactVersion.resource_bundle`
保留同一入口路径及依赖清单。依赖只保存原 OSS 对象引用与真实类型、大小、
摘要，不另建文件正文库。bundle 摘要包含入口字节摘要与有序依赖身份，
因此正文相同而依赖不同仍是新版本；对象上传位置变化不改变内容身份。
版本读取在原 Topic/Agent 归属锁下校验入口及所有依赖字节，返回原版本资源。
人工修改继承其明确 base 的依赖，不读取当前工作区补齐新资源。

| 关联 | 保存内容 |
| --- | --- |
| 来源执行 | task、conversation、turn、attempt、提供方事件身份 |
| 候选内容 | 输出名称、实际工作区/对象引用、类型和受控读取权限 |
| 已回收版本 | 真实字节摘要、大小、不可变版本 ID 与正文/对象位置 |
| 资源依赖 | HTML 等入口对应的同版本依赖引用，输入资料和前一成果版本 |
| 变化与接受 | 原文件/版本、Diff、反馈锚点、检查及显式接受记录 |

提供方的文件路径和“artifact created”事件只建立候选输出。实际资源 Owner
读取获准内容，Artifact Owner 完成版本写入后，才产生可查看的成果引用。
读取失败、路径越界、摘要不一致或未完成回收不能写成成功版本。

相同事件重放按来源执行与事件身份去重；重试接入不能创建重复版本。
延迟补取追加新捕获事件；NativeArtifactSource 的 `original_event_seq` 引用
该次捕获，`producing_event_seq` 引用此前的原候选事件。立即捕获的后者为零。
两条事件均保留同一原生 item 参数、Turn、attempt 与位置；已观察字节不得变化。
内容修订产生新版本，查看和下载必须命中同一版本。
普通工作区文件与正式成果有不同生命周期；成果复制与工作区 cleanup 不混用。

现有逻辑成果枚举主要覆盖文档，通用文件已有 locator 通道。
HTML 依赖版本绑定已有源码与独立 helper 检查，客户端隔离预览、完整导出及
真实厂商链路仍需验证。多类型 CLI 成果继续按实际支持范围检查，不能据此
宣称所有文件类型已支持同等预览、编辑或接受。

## 生命周期与投影

客户端消费授权资源目录、执行状态及成果版本，不持内部模型秘密或原生 HOME。
真实工作区文件、临时资源投影和已回收成果分别由原 Owner 管理。
取消运行只清理所属临时状态，保留任务文件与已回收版本。
Turn 完成不等于会话关闭；会话恢复仍依赖的状态与资源投影由 binding/session
生命周期保留，真正关闭时才按 Owner 的保留规则释放。
角色或资源撤权阻止后续访问，已经交付的字节不能被宣称已追回。

模型调用默认仍投影为 `(provider_id, model_id)`；会话使用同一有类型的执行选择。
资源引用、原生会话与成果版本的生命周期分别约束，不用一个“已连接”状态代替。
