# Model Provider 与 CLI Agent — Integration

Status: accepted. Owner: Agent domain. Updated: 2026-12-02.

本文件记录已核对的接入点与已确认合同。当前分支已沿统一管理和选择入口
接入内建及插件 CLI Runtime、Hook、资源与成果；旧 Generate/backend 链已退出。
Gemini 调用适配已在先前修订补齐。增量合同与平台编译检查分别保留，
本机 Linux 原生产品 Journey 尚未完整通过。CLI 内部模型连接属于提供方。

## 源码依据与接入

| 当前接入点 | 已有事实 | 目标职责 |
| --- | --- | --- |
| `service/provider_service.go`、`service/provider_plugin.go` | HTTP 调用；完整 CLI Generate 与 backend 分支已退出 | Model Provider 只接一次模型调用 |
| `catalog/providers.default.yaml`、`service/provider_adapter_registry.go` | 常见厂商目录及协议注册；Gemini 本轮补齐 HTTP 调用 | 厂商适配走现有调用、凭据与授权链 |
| `apps/desktop/src/components/ChatInput.tsx`、`service/runtime_admission_service.go`、`service/turn_model_selection.go` | 原默认 CAS、Topic 覆盖和 Turn/attempt 固定实际选择；内建及插件 CLI 准入进入 EXTERNAL_AGENT | 保留原选择 Owner，验证真实切换与生命周期 |
| `service/external_runtime_service.go`、`service/runtime_native_bindings.go` | 原 Conversation 内的原生槽、当前投影、恢复来源与激活 epoch | 沿原 Owner 管理资源交付和输出接入 |
| `service/external_runtime_turn.go` | 传递输入、执行身份与原资源 Owner 提供的完整选定版本；启动再校验能力 | 验证内建及插件 CLI 的实际资源交付 |
| `service/review_service.go` | 复盘触发、辅助预算、受限原生模型工具调用及结果持久化 | CLI 复盘沿所选执行器的原生通道调用同一 Memory/Skill Owner |
| `service/externalruntime/protocol.go`、`service/native_artifact.go` | 文本、typed activity、终态及原生输出回收 | 保留可验证文件/成果引用，不能只报告“completed” |
| `service/skill_resource_service.go` | Skill 资源路径、版本、摘要、大小、execution owner | 交付完整获准 Skill 包，不只传正文 |
| `service/workspace_service.go`、`client_resource_grant_service.go` | 工作区资源与实际执行授权 | 提供受控字节、根路径和有效租约 |
| `service/turn_artifact_service.go` | 文件 locator、SHA-256、变化和 Diff | 保留原生输出的真实文件变化依据 |
| `service/logical_artifact_service.go` | 文档成果不可变版本、正文、反馈、检查、接受 | 接入 CLI 成果与引用，扩展必要文件类型 |
| 既有 TaskEventWriter 与事件持久化 | task/turn 关联、事件顺序与重放 | 成果版本写入成功后再发布同一业务事件 |
| `service/cli/managed`、`cli/environment`、进程监督 | 安装、结构化 argv、私有环境、回收 | 继续复用，不复制生命周期 |

内建 sandbox 执行已接入原 ToolRunner/Allocator 和 HTTP 非 TTY 双向通道。
基础镜像内的 `cmd/native-cli-runtime` 直接复用原 CLI 准备器、安装器与 RunProcess，
在实际 `/workspace` 运行；私有 HOME 保存在同一位置，Station 路径不进入请求。
准备完成后由原 Turn 再校验授权，完整输入/Skill 回执先于进程启动。
取消先经管道停止原进程及 daemon，清理回执缺失时保留状态；确认停止后才回写账号。
reset 的原持久命令固定 Agent 与位置摘要，清理非活动槽仍使用原分配。
账号/session 状态可 reset，不可变输入与 Skill 依赖保留到 Conversation 删除。
同一位置的多个 helper 通过原安装器的 OS 锁串行安装，容器用 init 回收孤儿进程。

已有独立 helper、原槽 reset 及真实 Docker 执行/清理的增量证据。
Docker 检查中的 CLI 是协议夹具；尚不证明厂商登录、原生规则层级/冲突、
设备执行、原生审批或实际客户端 Journey。
workspace 的 Peers 工具/Review 现通过同一位置管道转发有界 MCP 请求与响应。
helper 提供仅本次执行有效的本地代理，原 Station MCP 服务仍拥有定义、原始
请求 ID、取消、授权、调用上限和实际 dispatch。代理不复制工具实现或权限，
不允许调用任意 HTTP 地址。独立 helper/真实子进程检查已覆盖原 ID、真实结果、
前台拒绝、取消通知和边界；厂商及客户端的真实证明仍未完成。
Review 使用原完成 Turn 的已校验快照与位置，并重查原工作区能力，
不分配替代位置。远端 Review 的 cwd/HOME 独立，不继承前台项目规则或输入。
清理未确认时，原绑定保存 `NATIVE_CLEANUP_UNCONFIRMED`，禁止恢复。
原 reset 入口现固定原 attempt 的加密恢复能力，由原位置读取认证的启动记录，
回收原进程、daemon 与 Review 临时目录；停止回执先持久化并 ACK，再删除状态。
Linux 实现使用实际 Start 的启动时刻/boot 与执行标记核对后取得 pidfd；
不按进程名清理，PID 被复用时不向无关进程发送信号。直接子进程与原 fence
重试检查已通过；真实 Docker 检查也覆盖原子进程和 daemon 停止、原 Owner
确认、状态删除及最终结束回执。原进程入口使用 `setsid --wait`，避免其 fork
后的父进程退出使 Docker 提前关闭双向流。Windows 的原 `RunProcess` 已使用
非继承的内核 Job：暂停启动、纳入 Job、记录 Start 后才恢复执行；主进程退出时
先停止该 Job，再等待输出管道关闭，清理时核对所属进程数归零。
TRAE daemon stop 也沿同一进程 Owner 执行。Windows 恢复记录现由原进程 Owner
在恢复用户代码前固定随机 Job 名、实际 Start 时刻、boot 身份及 OS session，
沿原加密记录保存；没有持久停机确认时，恢复只打开该 Job，并核对所属进程数
归零。原锁通过
LockFileEx 与实际 volume/file identity 校验，缺失锁不能由恢复调用重建。
同一 boot 下缺失 Job 且无持久停机确认时，保留清理未确认；不能把“已请求终止”
当作“全部停止”。
原环境 Owner 同时负责 Windows 的独占 DACL 与只读输入权限，账号、输入和
恢复记录共用这套检查，不能用模拟的 Unix mode 位判断 Windows 私密性。
Windows 实现与专用回归用例已编译；实机运行仍待完成。
Desktop 原 ActiveWorker 现通过签名轮询传输完整任务字节，
在原租约门内解析资源并持有实际目录，复用原 ProcessTree 与 PipeBudget。
输入写入后确认；输出按原消费确认释放。停止先关闭 helper 输入，等待 Go
原进程 Owner 的取消与回收，再停止外层 helper 并汇合读写线程。开发和安装
入口及发行包准备同一源码的 Go helper，不另建 CLI 安装器。
Windows 的原 ProcessTree 现检查所属 Job 的活动进程数归零；OwnedPipe
使用实际读写线程的句柄取消阻塞操作，取消监视器在管道结束时汇合。取消与
本次操作结束共用同一把锁，防止取消同线程随后进行的 Artifact 文件写入。
Go 的原恢复 Owner 现先保存加密 Start 记录，再通过 helper 私有诊断管道发送
有界交接记录。Desktop 核对原进程创建时刻和两个 Job 的成员关系，在原租约门内
持有原生 Job 后确认；Go 在原执行 deadline 内等待确认，才恢复暂停的进程。
停止关闭交接入口，原 ProcessTree 持有两个 Job 至活动进程数归零和读写线程汇合。
交接拒绝后的进程确已归零时记录启动失败；实际回收未确认仍保留清理失败。
新增 Windows 管道、交接和 Go 子进程回归用例已编译，尚无实机执行证明。
原 Go 恢复记录还固定 `.process-stop` 文件的实际身份，并生成与当前加密启动
记录摘要绑定的停机确认内容。私有交接同时携带该文件句柄和加密内容，帧上限
为 4 KiB，确认内容不超过 1 KiB。Desktop 从原 helper 的实际进程句柄复制文件
句柄，核对卷、文件身份和空文件状态，连同两个 Job 一起保留。两个 Job 成员归零、
原管道线程全部退出后，Desktop 才写入并刷盘，然后释放原 custody。
恢复在同一启动记录下核对原文件身份和加密确认，可以据此跳过已完成的进程回收；
daemon Stop、Review 临时目录及 reset 的最终持久 ACK 仍分别执行。准备时的
空文件、篡改、替换和未完成写入均不能授权回收或删除目录。这是原位置恢复记录
的一部分，没有另一套恢复索引或执行入口。
原 custodian 在刷盘前意外丢失时，没有确认的 Job 仍不可按“名字已消失”判为停机。
Darwin 的原恢复 Owner 已沿同一加密记录保存内核 process unique ID 和 boot
session；原组与携带本次执行标记的脱离组进程共同参与回收。退出监视使用
kqueue，信号使用 libproc 的 `proc_signal_with_audittoken`，由内核在持有原
进程引用时校验 PID version，不调用数字 PID 的 kill。观察期间的身份变化会在
原期限内重查，不能作为停机确认。Go 使用 purego 调用系统库，保留现有
`CGO_ENABLED=0` 的 helper 构建方式；缺失系统接口或拒绝访问时明确失败。
Linux 与 Darwin 复用原目录锁实现，恢复不会创建缺失的原锁。Linux 增量 race
检查已通过；Darwin arm64/amd64 回归程序已编译，但实机恢复、厂商执行与
universal 发行包仍无运行证明。其他 OS 继续拒绝没有真实身份合同的恢复。
设备链路的源码检查与真实客户端证明分别记录，不能把拒绝或编译通过当作
完整交付。

Darwin 接口依据为 Apple XNU 的
[`proc_uniqidentifierinfo`](https://github.com/apple-oss-distributions/xnu/blob/f6217f891ac0bb64f3d375211650a4c1ff8ca1ea/bsd/sys/proc_info_private.h)、
[`proc_find_audit_token` 与 `proc_find_ident_validated`](https://github.com/apple-oss-distributions/xnu/blob/f6217f891ac0bb64f3d375211650a4c1ff8ca1ea/bsd/kern/kern_proc.c)
及 [libproc 原始信号包装](https://github.com/apple-oss-distributions/xnu/blob/f6217f891ac0bb64f3d375211650a4c1ff8ca1ea/libsyscall/wrappers/libproc/libproc.c)。
这些接口属于系统私有 libproc 合同；源码依据不代替目标 OS 的兼容性检查。

原 Windows 安装器已接入官方 Node ZIP、原始 npm `bin` 元数据和直接
Node/script 参数。单份结构化激活文件引用不可变包版本；失败升级原子恢复
同一文件，不创建第二个 current 指针。npm、Cursor 的既有 Unix 安装脚本和
版本探测均沿原 `RunProcess`，进度读取失败或取消先回收进程并汇合管道，再释放
staging。旧辅助命令包装与 Windows 的仅终止主进程、空清理实现已退出。
Codex/TRAE Skill 链接也改用 Go `os.Root.Symlink`/`Readlink` 的原目录句柄 API，
Windows 保留原只读 DACL，并明确要求系统符号链接权限。Linux 增量与 race
检查已通过；Windows helper、安装回滚/取消及 Skill/DACL 常驻用例已编译。
安装用例的独立可执行夹具只验证 OS 机制，Windows 实机、官方 Node 与厂商载入
仍无运行证明。

SkillService 已区分 Station 和设备拥有的字节；仅持元数据不能证明资源在执行
位置可读。当前分支的 external runtime 已接入完整 Skill 包、上下文与输入文件、
typed activity 及原生 Artifacts 回收；实际厂商载入和客户端成果闭环分别验证。

## 接入与旧路径退出

既有 `agent_providers` 记录就是执行器配置的身份。保留 UUID、Owner、配置版本、
Grant 的资源和 Actor 范围，客户端继续消费同一个获准目录。CLI 条目转换成
`kind=cli + 原 record_id + 获准目标`；旧默认和会话选择沿原 CAS Owner 转换，
不能新建同名执行器或扩大旧 Grant 的允许范围。

运行准入按明确执行语义分派：完整 CLI 进入 `ExternalRuntimeService`，并将
所选 record ID、配置版本、`CLIAdapterID`、目标及 epoch 传到原生执行入口。
该服务按所选适配器配置运行；单份环境配置不再代替所有执行器的实际选择。
内置和插件 CLI 的注册、能力及原生事件映射都属于这一 Runtime Owner。

内建 CLI 的准入与前台分派现使用原记录、目标和配置版本；模型可空，不要求
平台模型目录或 context window。空模型只允许原本覆盖全部模型的 Grant，
不能扩大受限授权。旧 backend 绑定拒绝执行，要求修复原生配置。
CLI 的 token 限制归提供方，Station 保留调度、工具、附件和期限预算；
原生快照的 context/token 限制为空时，重启读取不会补造 HTTP 模型窗口。

`externalruntime.Manager` 经 `cli.PrepareNativeTask` 使用现有安装、私有环境
和 `RunProcess`。原生 argv 固定模型、精确 resume ID 与事件协议，配置不能
用最近会话、临时会话或输出格式覆盖它们。会话 ID 可在正文之后建立，也可不
建立；成功仍需原生完成事件、非空有界正文和成功退出。所选执行 HOME 按
Conversation、record/target、配置 hash 和 epoch 限定。启动重新检查原权限，
会话回执核对当前绑定、原 attempt 与完整性 hash，不按显示名称替换记录。
内建分派与独立插件 Runtime SDK 现均有合同测试。插件采用
`packages/sdk/go/runtime/v1` 与 `model/domain/runtime_plugin/runtime_plugin.proto`，
由既有插件安装/进程 Owner 注册，完整任务不登记为模型 Generate 回调。
模型 SDK 的 CLI context、PrepareBackend、旧 NativeReview 已删除；ProviderService
的 CLI wrapper、backend 转发及专属装配也已删除。摘要、模型重试及后续建议
不会再启动完整 CLI。原生目录、多槽切换、完整资源、审批与成果已有实现及
增量合同检查；真实 Profile Journey 尚未完整通过。

原生目录查询由 `ExternalRuntimeService` 与其 Manager 使用原记录的私有账号
资源执行，内建查询复用 `RunProcess`，插件可实现并声明 `NativeModelLister` /
`native_models`。配置 Owner、record/target、配置及安装版本进入查询；观察结果
继续使用 `RuntimeModelCatalog`，不创建另一份模型配置。查询返回后再次核对原
记录版本，失败保留旧快照，版本变化不会复用缓存。
CLI 的已授权配置在无目录、无 HTTP context window 时仍显示；已知原生模型
不依赖发现接口。空模型仍需原有全模型授权，受限 Grant 的模型 ID 保留为明确
选项，隐藏和禁用状态继续约束执行。Dashboard 使用原配置的模型选项，可直接
输入已知 ID；不再提供虚构 `default` 目录或 HTTP 窗口。显式 `default` 字符串
按真实模型 ID 传给 CLI，只有空值表示不指定。
这些链路已有内建子进程、独立 Runtime 插件与取消/race 证据；尚未完成真实
Profile one 的账号就绪、客户端与全部执行 Journey，不能将目录发现称为登录
或任务成功。

| 接入点 | 目标处理 |
| --- | --- |
| `ChatInput`、获准目录、默认及 Conversation 选择 | 保留统一入口和资源身份，扩展类型投影 |
| Provider 配置、Grant、KEK、安装、私有环境和进程监督 | 保留各自 Owner，Runtime 使用已有能力 |
| `runtime_admission_service.go`、Turn 的运行分派 | 完整 CLI 只进入原生执行，单次模型调用进入 Model Provider |
| `external_runtime_turn.go`、`external_runtime_service.go`、`externalruntime` | 接收所选执行器配置，管理待建立/可恢复绑定、事件、取消及输出 |
| `ProviderService.callCLI`、`CLIExecutor()` 及 Provider 的 `cli` adapter 注册 | 退出完整 CLI 路由，旧包装调用及其专属 wiring 删除 |
| `provider_plugin.go` 的完整 CLI `Generate` 分支、`PrepareBackend` 和 CLI context | 退出模型 SDK 的 Agent 执行接入；独立模型插件继续走最小模型合同 |
| `prepareCLIBackend`、`BackendProviderID` 绑定及 `StartBackendForwarder` 调用链 | 退出完整 CLI 配置和执行；旧专属消费者与无消费者实现一并删除 |

只包装单次模型调用的子进程仍可实现 Model Backend，按模型合同显式注册，
不能用保留旧 CLI 分支的方式接入完整任务。完整 CLI 的平台模型绑定不转换成
Runtime 的隐藏配置；原生登录未就绪时显示具体状态，既有 HTTP 资源继续由原
Owner 管理。原 `backend_provider_id` 数据库列仅保留迁移标记，没有设置或解析
来源的 API。原 Owner 保存有效原生配置时，经同一 record/version CAS 清除标记；
UUID、原 Grant 和默认保持不变。未保存时执行仍明确拒绝。

执行选择的 wire 与持久字段已接入：原默认 CAS Owner 保存
`ExecutionSelection`，Turn 准入和 queue 冻结原 record/target，attempt 的完整性
hash 包含该引用。客户端选择、Conversation 管理、所选适配器执行与旧路径退出
已沿同一身份接通；完整原生产品证明仍须由当前源码 Journey 完成。

旧名称选择在准入时沿有效 Owner 解析，并将实际 record ID 固定到 Turn 和队列。
准入事务通过同一 Provider 权限服务重新核对该记录；共享同名记录仍优先，
预检后的重建、遮蔽、禁用、类型变化或撤权不能替换已选身份。
原始请求、幂等 hash 及继承关系保持不变。

历史 HTTP 快照缺少执行选择或完整的旧记录字段时，只能以原连接指纹核对
同一内置 HTTP 记录、Owner、endpoint、协议和模型。核对使用内存副本；
新 attempt 和当前 binding 保存实际引用，历史字节及 hash 不回写。
缺失指纹、部分矛盾字段、CLI／插件或变化的执行身份不获得这一转换。
工具续接按原记录重新验证权限，历史快照的重复调用保留原配置表达。

原 Conversation 与客户端默认/Topic 投影保留同一选择。能力 readiness 和命令
快照请求也传递该引用，Station 重新校验原 record 和当前权限，不能按同名记录
替换。客户端切换或清空选择时立即撤销旧 readiness；读请求期间的新选择需要
一次后续读取。绑定操作的普通刷新保留当前选择，Session/reset 撤销旧回调。

## 参考依据与本轮验证

核对参考源码：OpenCode `68ea328db1` 与外部 Provider 参考仓库 `dc4ea09524`。
OpenCode 的 `packages/core/src/provider.ts` 使用捆绑厂商包。
后者的 `internal/domain/provider/providers.yml` 与 Google strategy 使用
Google OpenAI compatibility endpoint。其产品 Hook 合同位于
`internal/domain/plugin/hook.go`，`KnownHookEvents` 定义统一事件表，
`EventBlocks` 定义事件能否阻断即将发生的动作；`Stop` 阻止正常结束，
`PostToolUse` 与 `PostToolUseFailure` 只观察已经发生的结果。
公共载荷由该参考仓库 `schemas/` 下的 v1 `hook-payload.schema.json` 定义。
其 Hook manager 管理规则与 Agent 选择，projection 转换原生格式，dispatch
按事件的实际执行位置调度。`internal/foundation/hooks/hooks.go` 属于另一套聊天
回调，不作为本设计的产品 Hook 依据。

据此采用已有 Provider 目录、具体厂商适配和一份 Hook 配置；不复制参考项目的
框架、状态库或所有事件。参考实现并不证明每个 CLI 都支持同一同步阻断能力，
各适配器仍需实际协议与运行证据。

Gemini 调用沿 Google `/v1beta/openai/chat/completions` 复用现有 OpenAI-compatible
消息、工具与流式传输。保留目录中的原生 `/v1beta` base，调用适配器将 root、
`/v1beta`、兼容 base 或完整 endpoint 归一；不增加 CLI 模型绑定。
HTTP 合同测试覆盖 Bearer 凭据、endpoint、非流式 usage、流式文本与工具片段、
工具续接、429/Retry-After，以及真实 ProviderService 目录创建、共享凭据、
授权调用和撤权拒绝。上游为本地 HTTP 合同服务，不是 Google 真实账号验证。

当前共用 OpenAI 流式解析未保留 usage；本轮不据此承诺 Gemini 流式计费已完整。
模型发现及可见能力仍按现有目录与 discovery Owner 处理。当前选择列表、默认版本
校验及 Turn 模型选择冻结已经存在；完整 CLI 的类型分派、原生事件接入与产品
Agent Hooks 已沿原 Owner 实现。Linux 原生 Journey 已运行会话级 Hook、
工具前人工判定和原生命令审批；这些观察不代替其他事件、厂商及完整生命周期证明。

有类型的执行选择已接入原 Conversation 创建、版本更新和读取，以及 Desktop
的 Topic、默认设置、发送与原生传输。保存按原记录 ID 校验，重命名保留选择，
同名重建不能替换原记录。省略原生模型须具有全模型 Grant，具体模型 Grant
仍保留其目录项。上述范围以及就绪检查、旧名称选择的身份冻结通过增量服务和
客户端检查；完整 CLI Runtime 切换已有实现，完整原生产品证明仍须完成，
不能只凭目录或源码检查声称任务可用。

<a id="public-sdk"></a>

## 模型 SDK 与 CLI 提供方合同

模型 SDK 位于 `packages/sdk/go/provider/v1`，wire 源位于
`model/domain/provider_plugin/provider_plugin.proto`。作者核心实现
`Describe`、`Generate`，连接检查与发现可选，SDK 负责 wire cancellation。
`LoadProviderPlugin` 保留为单插件的启动/握手/校验/注册激活原语；受管生命周期
（包安装、台账、热切换、崩溃监督、重启对账、卸载）由
`service/providerplugin.Manager` 统一编排，经 `service.PluginActivator` 调用该原语，
Dashboard 管理员端点见 `subserver/dashboard/handler_ai_plugin.go`。旧的
`PT_PROVIDER_PLUGINS` 聚合加载器已删除。详见
[Provider 插件受管生命周期](../provider-plugin-lifecycle/README.md)。

Anthropic 模型调用传入原生工具定义，并保留 `tool_use` 请求与
`tool_result` 的原始 ID。缓存只给同一份消息块添加标记；流式参数片段
完整结束并校验后才交回 Runner。格式错误不触发自动重试或凭据轮换。
响应与续接使用同一份原始调用 ID 校验，执行前拒绝空白或冲突的 ID。
`message_stop` 后不再接受工具片段；HTTP 传输中断保留原始错误。
请求中的资源观察按原顺序投影为消息块，缓存使用相同投影，不移入开场
系统提示，也不生成持久化用户消息。

完整 CLI 通过已有 external-runtime owner 接入，目标输入为执行身份、工作区、
资源快照和用户输入；输出为真实事件、终态和输出引用。实际 wire 字段沿现有
Agent/Task/Skill/Workspace/Artifact Model 扩展，不在此建立大而全的统一接口。

现有 CLI invocation 与 ExternalRuntime Manager 已共用
`service/cli.RunProcess` 的进程启动、双向管道、stderr 限长、取消和进程组回收。
原入口现支持由协议消费者提供 `InputStream`，在读取 stdout 的同时持续回传
原生请求和决定；它与静态输入互斥。输出结束或取消时关闭输入并等待生产者退出，
随后才清理进程及原生 daemon。真实子进程检查覆盖等待决定后才产生副作用、
两次交互、阻塞写入取消与各退出路径。该检查只证明传输底座，尚不证明任何
厂商 CLI 的审批接入或原 Turn 权限决定已经完成。
调用方保留工作区、私有环境、授权检查、协议解析及结果的归属；TRAE 的原生
daemon 清理在该调用结束前完成，清理失败保留失败。Runtime 的会话 JSONL
保留完整有界正文及其空白，只有明确完成事件、合法绑定和成功退出同时成立才
接受成功；原生 error、矛盾完成正文及完成后的事件均拒绝。该进程底座的完成
不代表普通 CLI 的 Runtime 分派、独立 wire、多槽绑定或产品 Journey 已完成。

CLI 提供方负责内部模型连接、账号、Skills loader、项目规则发现与原生格式。
平台登记执行器和能力，交付获准资源并核对回执。对于要求某资源的任务，
不支持该资源时启动前拒绝，不用默默拼 prompt 或忽略资源补成“兼容”。

### 后台 Review

内建 TRAE 的当前复盘身份与任务通过原生 `developer_instructions` 交付；
已完成 Conversation 作为独立 user 数据保留原消息与工具结果。它不继承前台
ContextInput，也不把历史指令提升到当前指令层。已安装 0.213.1 的受控模型
测试核对实际消息角色、仅 Memory/Skill 的工具目录与原结果回流，并保留
合法零动作结束；这些观察不证明真实模型选择或完整产品 Journey。
该 Review 的 MCP 服务以原生 `required=true` 启动。已安装 CLI 的直连与
原位置管道检查确认：工具列表延迟 2.453 秒时，首个模型请求仍包含原
Memory/Skill 目录；目录失败时不开始模型调用。可选 MCP 的后台启动会让
首个请求遗漏尚未就绪的工具，不能用于这个必需的 Review 通道。

2026-12-03 已确认：CLI 完成任务后，后台 Review 继续由所选 CLI 执行，
通过原生通道访问 Station 的 Memory/Skill。沿 ReviewService 保留触发、
结果、nudge、来源记录、辅助预算和 deadline；沿 ExternalRuntimeService
适配原生执行，不选择独立 HTTP 模型，不恢复 XML 文本工具解析。

原生 Review 使用原 Turn 冻结的 record ID、配置版本和 Actor/Agent 身份，
重新校验当前 Grant。原生工具入口仅暴露既有 Memory/Skill 注册定义，
由原 Owner 执行、返回真实结果并保留原 Review/Turn 来源。
复盘输入保留已完成动作及结果作为证据，不重新提交前台任务或重复执行工具。
当前复盘任务单独进入系统指令；完成会话的 JSON 只保留原历史消息、工具调用
及结果。历史“不要调用工具”等指令仍是证据，不能替代当前 Memory/Skill 任务。
原生命令和文件步骤由原 Turn 事件库补充到这份只读证据：仅选择本次历史包含的
已完成 Turn 及其最新 attempt，核对原 Actor/Agent/Conversation、快照和执行位置。
保留原事件序号、方法、参数 hash 和可读的完整原生 JSON 参数；聊天最终回答
不能替代这些步骤，base64 参数也不能作为可读过程。重捕获不成为第二次执行，
未选分支及墓碑消息不提供步骤。完整输入超过原生帧上限时拒绝，不截断后宣称
学习成功。事件、消息、ToolCall 和权限均不因这份投影而新增或回写。
原生通道失败、撤权、超时和预算耗尽记录具体失败，不能标记为成功或静默
跳过学习。

历史 HTTP attempt 尚无这些 Review 身份字段时，原重试仍须校验其不可变快照
和原连接指纹。只有指纹与当前内建 HTTP 准入相同、确认同一 record、Owner、
endpoint、protocol 和 model 后，才能在比较中补齐身份，并让新 attempt 保存
当前字段；历史快照及 hash 不变。缺失指纹、部分字段或身份变化不能使用此资格，
旧 CLI 的复盘也不因此获得执行权限。

后台 Review 现由 `ExternalRuntimeService.ExecuteReview` 接入。Turn 完成并
保存最终回答后，传入其冻结的 `provider_record_id`、配置版本、Adapter 版本
及执行器类型；Review 不恢复前台 session。官方 MCP Go SDK 提供一次复盘
拥有的 loopback HTTP 通道，令牌仅进入私有进程环境，入口只公布原注册表的
Memory/Skill 定义。原生请求 ID 保持结果关联，重复 ID、混合批次和越界调用
在执行前拒绝；任一通道错误后不再接受写入。
工具回调恢复原 Review 和 HTTP 请求的期限、取消信号，并响应原请求 ID 的
原生取消通知。SDK 拒绝的 HTTP 或 JSON-RPC 交换也计入失败；只有成功列出
工具才算通道已连接。清理先等待已准入的请求和工具回调退出，再删除工作区、
保存复盘结果。未响应取消的回调在清理期限后记录失败，不能宣称已全部回收。
原生输入在未改写的已完成对话证据之后，明确请求执行当前复盘；历史 Turn 的
“只回复”或“不调用工具”限制不延续到这次 Review。当前复盘任务仍决定允许
使用的工具；没有值得保存的新信息时可以不调用工具，文字总结本身不算保存。

内建执行器由现有 CLI Executor 注入原生 MCP 配置，插件显式声明
`native_review` 并通过 Runtime SDK 的同一 `Executor.Execute` 接收 Review 通道。这次操作
由 Runtime 调用，不经过 `Generate` 或平台 HTTP backend。未声明的插件
不能调用该方法。当前实现每次启动预留一次辅助调用预算，并最多接收八次工具
请求；120 秒 deadline 覆盖整个任务。2026-12-03 已确认 CLI 按整次 Review
扣一次共享辅助预算，HTTP Review 仍按每次模型调用扣预算。CLI 原生循环及重试
由提供方管理，Station 不据这次启动计数承诺内部模型调用次数。
当前 Grant 在启动和每次工具调用
前重新检查，原生失败不会换用 HTTP 模型。
Review 的启动参数不能放宽 Runtime 的原生工具限制；SDK Review 与前台 Execute
共用请求 ID 登记，重复或已取消的调用不能停止另一项正在执行的工作。
当前内建 Review 的工具限制已在 TRAE CLI 0.213.1 核查：使用所选模型的
`direct` 工具模式，仅批准原 Memory/Skill MCP 操作，禁用其他内建工具、
代码执行入口、子 Agent、Hooks 与插件加载。启动前核对真实二进制版本；
版本变化或其他内建 CLI 尚无验证过的限制时，保留具体失败，不启动、不扣
辅助预算、不切换执行器，也不把学习标记为成功。提供方插件仍须在其原生
适配中满足同一工具限制。

独立模块的 CLI 二进制和插件已通过真实 MCP 请求，验证原 Memory 写入、
Skill 创建与修改、原 Review/Turn 来源、授权/配置变化/预算拒绝、超时回收
及 SDK 声明/取消/空结果拒绝。该证据属于通道与持久化合同验证。
真实厂商 CLI 的原生配置、登录及完整产品 Journey 仍需证明；完整 CLI
前台 Runtime 和旧 backend/Generate 已有合同证据，原生目录投影与真实厂商
证明仍需继续完成。

## Runtime SDK 原生观察与决定

Runtime SDK 的原生观察与回收已接入原入口：`tool_activity` 使用 typed
`ToolActivity`，不再转发无结构的 Content。明确文件引用由原
`CaptureNativeItemOutputsWithReader` 回收；声明 `output_reader` 的插件通过同一
受管 RPC 提供原始字节，文件和 HTML 依赖继续使用原校验与 Artifact 保存流程。
延后回收使用原 `RetryNativeArtifactCapture` 的执行、配置、位置和事件检查，
只调用读取方法，不启动或恢复 CLI。

`native_approval` 由 SDK 的活动 Execute 上下文回传原请求，接入同一
ToolDispatch 决定链。等待时事件锁已释放；拒绝、取消或回调失败阻止动作。
通用生命周期回调通过同一 Execute 的 `RequestNativeHook` 提交，
主机用 `ExecuteWithCallbacks` 返回有界判定与上下文。Adapter 必须分别声明
实际回调事件和可阻断事件，不能用厂商通知名推断能力。该 SDK 通道已接入
原 Turn Hook 调度、动作账本和上下文来源检查；既有审批回调仍使用原权限决定链。
独立模块验证工具前允许/拒绝、真实写入后的成功与失败观察、Stop 在同一次
Execute 中继续，以及重放不执行动作。客户端与服务端共享原请求取消和结束等待；
非法来源、改变原 native Turn、重复回调、观察事件返回拒绝、错误被插件忽略时，
均不能报成完成。内建 CLI 的原生事件投影仍须按真实二进制协议接入并验证，
不能将公开 SDK 插件测试计作该厂商的证明。
内建完成 item 的后置观察已接入原捕获与 Turn 事件 Owner，覆盖自动获准的工具，
无需制造权限 ToolCall。源码回归核对成功、实际失败、拒绝、完整大整数与输出、
原事件先保存、重复完成只执行一次、变更结果与原事件篡改拒绝。
超大输出留在原事件，判断动作记为未执行。已安装插件保留原回调，
不同时执行此观察路径。不具有后置回调的内建执行器仍只提供持久观察，
不能据此承诺原生等待或当前 CLI 循环消费补充上下文。
内建 MCP Hook 的启动信任检查使用原生 `hooks/list`、`config/batchWrite`
和再次读取，信任范围限定到本次生成的声明及其精确内容哈希。
声明来源、版本哈希或信任读回不符时，不创建原生线程。
回调传输复用原 `NativeTools` 的请求身份、取消和结束等待；Hook 允许继续时，
不返回能代替原生审批的授权。私有无账号检查已在已安装的 TRAE CLI 0.213.1 上
通过原 `PrepareNativeTask` 与 `RunProcess` 核对这项信任操作及停机。
当前 TRAE 内建同步回调支持 `PreToolUse`、`PostToolUse`、`PostToolUseFailure` 和
`Stop`，已接入原 Turn 的规则快照与动作账本。
原始 MCP 载荷、请求 ID、会话元数据、原生 Turn 和 item 均保留；消费判定或回放前
核对当前 attempt、原会话、完整载荷与执行位置。只有 Hook 的任务也共用原 MCP，
回调失败取消同一次原执行，结束前等待回收。TRAE CLI 0.213.1 的私有本机测试已
实际触发回调：允许后命令执行且原审批仍生效，拒绝后命令不执行，成功与失败
后置回调保留实际输出及错误；四种配置同时启用时，补充上下文进入同一原生模型循环，
回调工具不进入模型工具列表。Stop 第一次拒绝后，同一会话及原生 Turn 继续，
第二次允许后结束。其继续执行的原因包括拒绝原因及补充上下文；正常结束不接收
下一步上下文。Station 回归还核对后置捕获不重复执行 Hook、共享辅助预算耗尽
结束原执行、已结束 Turn 的迟到判定只保存结果且不发布进度。该测试使用本机模型夹具，
证明原生协议及消费行为；真实账号、Station 与 Linux 客户端 Journey 仍需验收。
未验证的其他原生事件不据此开放。
独立模块经真实安装入口验证即时文件回收、Turn 结束后回收、原事件保留、
允许后执行及拒绝后不执行。SDK race 用例还验证分块范围/摘要、文件变化、
外来引用、取消汇合和审批等待中的进度。该证据是源码与协议集成验证；
真实厂商和 Linux 客户端 Journey 仍需完成，不能据此宣称完整产品验收通过。

## 输入资源交付

原生登录/配置由原记录的既有凭据入口显式导入，不能从 Station 账号自动取用。
`native_account` 指定原 adapter 和目标，文件只接受该 adapter 的登录/配置路径；
密钥及包内字节均以原 UUID/Owner 绑定加密保存。运行时解密后投影到所属
私有状态目录，启动前仍核对原记录版本和授权。独立 Review 使用独立 HOME；
并发目录查询各自使用临时 HOME，确认取消或停止后才释放。原生账号导入、
删除、Owner/目标/有效期拒绝、私有文件和同一账号来源的原生子进程消费已有
聚焦合同测试；管理界面的导入操作与真实厂商登录仍需产品 Journey 证明。

内建凭据按 adapter 的 `credential_environment` 类型映射交付，不支持的类型
在准入与启动前拒绝。Runtime Connection 保留原始 kind、fields 和有效期。
Runtime 插件通过 Describe 声明 `native_account_paths` 与账号是否必需；管理、
导入、执行、独立目录查询和停机后刷新使用同一声明。必需的原生账号不能由
调用插件的访问凭据替代。独立插件已验证精确路径的导入、实际读取、加密刷新
及未声明路径拒绝；这些仍是合同证据。

Skill 输入沿 `SkillService.PrepareNativeSkillPackages` 读取本轮获准的原始
Skill ID 和版本，包含完整 `SKILL.md`、references、scripts 与 assets。
Agent 私有库和个人库均由原 Actor/Agent Owner 校验；Station 不能读取设备独占
资源，也不能因只拿到元数据而遗漏包的一部分。正文保留原字节，资源使用原
不可变内容服务的大小和 SHA-256 校验。

选定包的版本、路径、执行 Owner、文件摘要与整包摘要在启动前进入原
ContextLedger；Runtime 在提交输入和实际启动时核对同一 attempt 的 ledger，
再校验当前能力授权。SDK 的 `skill_packages` 声明允许插件接收完整字节，
每个包须返回对应 ID、版本和摘要的 `delivered` 回执。只有另行声明
`skill_readback` 才可返回 `loaded`；缺失、重复、外来版本或越界回执均拒绝。
回执沿原 Turn 进度事件持久化，不生成另一套资源状态库。交付不授予脚本、
网络或文件写入权限；原生载入回执也不证明模型已经采用这些内容。

内建 Codex 与 TRAE 的 Unix Runtime 按原生目录交付完整包；TRAE 使用
`TRAE_HOME/skills`，Codex 使用 `CODEX_HOME/skills`。原始包在同一私有状态内
按 ID、版本和整包摘要保留，原生目录只链接本轮选定版本；切换选择不删除旧版
资源。链接创建与校验使用已打开的目录句柄，启动前再次核对全部文件和当前
链接。没有选定包时清空此前的加载选择，项目 `AGENTS.md` 和提供方自带 Skill
保持原位。原始正文缺少可加载的 YAML 元数据时明确拒绝，不自动改写正文。
其他内建适配器或平台尚无验证过的 loader 时仍在启动前拒绝必需包。

内建回执只使用 `delivered`，不宣称模型已采用 Skill。TRAE CLI 0.213.1 的真实
`skills/list` 已确认上述目录和不可变包链接可发现；它没有证明完整执行或模型
采用。独立 Runtime 插件的实际文件读取、原始 Skill Owner、原 ledger 和撤权
检查仍属于合同证据；完整客户端 Journey 继续需要证明。

原 PromptAssembly 的 Profile 身份/配置、策略、已确认 Memory、获准 Knowledge
及工作区引用现在通过 `ContextInput` 保留原引用顺序、正文和摘要，每轮交付，
恢复原生会话时也交付本轮选取的内容。历史、摘要、Runner 工具 schema 和
Skill 索引不作为原生历史重放；Skill 仍使用完整包。工作区引用仍是原 Owner
的读取投影，引用存在不证明实际读写根已经可用。

`prepareExternalRuntimeExecutorInstructions` 从原记录及已固定配置版本读取全局
提示，先写入同一 ContextLedger；实际分派再次核对，遗漏或外来来源拒绝。
旧的“首轮正文前插入全局提示”已经退出。Codex/TRAE 的身份、策略和配置段通过
原生 `developer_instructions` 交付，包含原来源、摘要、正文和顺序。
恢复时使用本轮版本，没有选定规则时显式清空旧指令。Memory、Knowledge、
工作区引用及完整文本附件仍进入资料输入，manifest 保存全部原始来源。
原 `ValidateNativeTaskArgs` 禁止用户覆盖指令配置；其他内建 CLI 尚无已验证的
指令优先级入口时，必需 Profile 规则在创建状态前拒绝。Linux 原生参数超过
单参数容量、Windows 完整命令超过 CreateProcess 容量时明确失败，不截断。
Windows 使用 Go 原进程入口的参数转义，未增加另一套命令编码器。

源码检查覆盖原 Turn/ledger、全局提示、恢复、完整 Skill/附件及撤权；
真实子进程检查保留根目录与子目录的 `AGENTS.md` 原字节，并分别读取原生
指令参数和资料输入。这些检查没有证明厂商实际发现或模型采用项目规则。
当前安装的 TRAE 0.213.1 原生 `debug prompt-input` 在规则回读前返回
`model metadata could not be resolved`；没有模型任务执行，载入及冲突证明仍待完成。
该检查的私有状态使用原准备器与进程 Owner，原账号文件没有被改动。

原生优先级的源码依据是 Codex `8e5955ebab2f6a9d8a7d531cd2791d478d44b5ac`
的 `core/src/config/mod.rs`、`context/developer_instructions.rs` 与
`agents_md.rs`：配置指令进入 developer 层，项目规则由原文件系统发现器读取。
已安装 TRAE 的导出配置与 Thread 协议也声明该指令字段；协议声明不代替实际载入
和同一会话恢复的运行证明。

Codex/TRAE 前台审批现沿原 `PrepareNativeTask`、`RunProcess.InputStream`
和 app-server stdio 协议接入。初始化后创建或按原 thread ID 恢复会话，再提交
一轮输入。命令与文件修改请求进入原 Turn/ToolDispatch 的 ToolCall 和
`SubmitDecision`；新增 `native_agent` 执行归属，原 Station/设备工具 worker
不会再次执行该动作。决定提交及回复前核对原 executor record/version、
attempt 和 native thread。字符串与整数请求 ID 保持原表示，回复只批准或拒绝
本次请求，不增加原生会话的长期权限。重复、外来及未支持的请求明确失败。

审批等待不阻塞原生进度。现有位置代理和转发器通过同一 helper 管道传递请求
与回复；参数按原字节编码，回程核对完整请求。取消汇合审批回调，并撤销仍在
等待的原 ToolCall。原生 Turn 的成功完成事件、完整正文和成功退出分别检查，
正文按原 item 对齐流式内容及完成内容，避免重复或遗漏。
Linux 独立子进程、原 helper 管道和原决定服务的增量 race 检查已通过。
原生 item 的输出、退出码、文件变化和扩展字段按原参数字节保留。命令与文件
完成必须有真实终态，命令退出码非零按失败记录。原结果 Owner 只对匹配的
既有审批 ToolCall 写入 ToolResult；回执与同一 Turn 的事件在一个事务提交，
原字节重放不重复写入。没有审批请求的活动继续作为观察，不新增工具调用。

一个父 item 可能对应多个审批回调；父 item 完成不能证明每个子命令的结果。
多次审批或带独立 callback ID 的回执保存整体证据，并将回调结果标为未知，
不生成子命令成功事实。原生 Turn 在进程和进度仍运行时保持运行态，
等待由嵌套的 ToolCall 表达。已记录结果的原生批次不进入 Runner 续接，
成功结果也不会再次调度。

这些检查证明原 ID、允许/拒绝、原生结果、原字节重放、事务回滚和失效边界；
尚未证明实际厂商审批、客户端 Journey、输出文件回收或完整 Agent Hook
生命周期。

附件由原 `AttachmentAdmissionService` 经私有 OSS Owner 取得原始字节；
`InputFile` 保留附件 ID、对象引用、文件名、MIME、大小、正文摘要与完整来源
元数据。整份输入摘要进入原 attempt ContextLedger；实际启动再次校验 ledger
和对象 Owner、有效期、大小与摘要。更改显示文件名不会改变原生投影路径。
内建 CLI 将完整 UTF-8 文本附件交到原生输入，同时在所属私有状态保存只读
文件与 manifest。恢复会话仍保留旧投影，启动前拒绝文件、父目录或状态根
被替换的情况；不改写项目规则。尚未验证的二进制附件协议在启动前拒绝，
不把原生输入不支持的附件静默遗漏。

已有成果的“再次输入”沿原 `taskArtifacts.attachVersionToTopic` 上传完整 UTF-8
版本字节，并在原附件 `source.logical_artifact_version_id` 保留选定版本，
不借工作区路径或 Before/After 表达。原 LogicalArtifactService 在同一事务中
核对源成果及目标 Topic 的账号权限、源 Agent 归属、原版本真实字节/大小/类型
和摘要；同一账号可将自己的版本用于另一 Topic。更新当前版本不替换已选旧版本。
恢复草稿、Rust 传输、准入、原 ContextLedger 与原生 InputFile 保留这份来源；
实际启动再次通过原附件 Owner 校验，源正文被改动或删除时拒绝执行。
上述来源和客户端动作检查是合同证据，真实厂商选定版本 Journey 仍待完成。

Runtime 插件显式声明 `context_inputs`、`input_files`，按实际原生能力转换
对应输入。每项输入须返回完整来源及内容摘要对应的 `InputReceipt`；
`loaded` 另外要求 `input_readback`，并提供真实读取依据。回执继续进入原 Turn
进度，没有独立输入状态库。SDK 在调用前核对原始字节界限和编码后既有
4 MiB RPC 帧界限，前台输入不能进入独立 Review。当前两类输入的合计原始
字节界限为 2 MiB，超限明确拒绝，不截断资料。

原 Profile、Memory、Knowledge、附件准入、ledger、内建子进程和独立插件已通过
增量来源/回执/撤权检查，包含恢复输入和完整 CRLF 字节。上述结果是合同证据；
真实厂商客户端、实际工作区根、成果版本的真实原生消费及输出接入仍需证明。

前台 Peers 工具由原 AuthorizedCapabilitySet 和 ToolRegistry 选取，通过同一
原生 MCP 通道进入 `TurnService.dispatchExternalRuntimeTool`。每次请求重新核对
原 attempt、执行快照和当前能力；派发继续使用原 ToolBatch、人工审批、客户端
租约及资源授权、Station/设备 worker 和真实回执。CLI 原生工具 activity 仍只
报告已发生的动作，不进入此派发入口。
内建 app-server 的 `mcpServer/elicitation/request` 只接入本次 `peers_turn`
已注册工具的发送握手：原会话、Turn、唯一进行中的 MCP item 与原始参数必须一致，
表单必须无用户输入字段。响应只确认本次发送，不返回 session/always 信任。
其他服务器、未注册工具、重复或歧义 item 和一般用户表单均拒绝。实际 ToolCall
仍由上述原入口创建和审批；真实安装的 CLI 已验证原 SDK dispatch 一次，完整客户端
文件任务仍待同一 Native Journey 验证。

能力投影按固定执行选择交付：HTTP 使用派生的 `skill_view` 读取 Skill 正文；
CLI 使用原 Skill Owner 的完整资源包，不因这项派生读取器而要求 MCP 通道。
显式工具 manifest 仍保留其原名字和授权，不能按名字删掉实际获准工具。

原 ToolBatch 的 `result_consumer=native` 固定结果交给正在运行的 CLI。通用模型
续执行 worker 不领取该批次；原 continuation 仍提供领取租约与 fence。结果读取
在原 Turn 锁下校验当前 attempt、原快照和回执身份，工具拒绝或真实执行错误交回
原生循环；取消及结果未知不能生成成功回执或重跑副作用。普通 Peers 批次保持原
续执行及拒绝语义。

内建 TRAE 0.213.1 沿已验证的 MCP 配置入口交付当前工具名和私有 token；未验证
的内建适配器在需要 Peers 工具时拒绝启动。独立 Runtime 插件须声明 `tool_channel`，
原 Execute 的 `ToolChannel` 仅提供 MCP 地址、token 环境变量和本轮调用上限。
该通道不交付工具实现或工具凭据，也不授予 CLI 自身命令的执行权限。当前通道与
原执行/回执测试属于合同证据，真实厂商客户端交互仍需证明。

独立 Runtime 插件的原 Turn 集成检查已覆盖 MCP 实际调用、首次审批拒绝后继续、
第二次批准后原 Station Worker 执行一次、原回执字节回传及晚到 session 绑定。
原生活动不增加 Peers ToolCall，模型 worker 不领取原生结果；这些检查仍属于
源码集成证据，不能替代真实厂商和客户端 Journey。

沙盒的非 TTY 双向进程通道由原 `sandbox.Executor` 与独立 provisioner 提供。
`RunStream` 先核对当前分配的 Actor、Agent、工作区及 sandbox ref，再复用原分配
服务冷启动；不接收宿主工作根或回落执行器。通道保留独立 stdout/stderr、有界
输入输出和顺序帧，执行 Owner 在交付任务输入前取得真实进程组，结束时停止
所属组并核对原 Docker exec 的退出。任务取消沿原连接发送控制帧，输入结束后
仍保留取消通道；单块输入按原帧身份确认，使取消可越过未消费的输入。客户端
另保留最多五秒接收清理回执，断线或原所属组未退出时保持“清理未确认”。
Workspace 准入现在从原 attempt 的有效 readiness、当前 binding 和 manifest
读取执行位置，忽略 PromptAssembly 中作为描述的路径。设备路径只保留原
租约与各能力的 opaque resource ref；原资源查询同时校验 Actor 和 device，
原生执行不能把不同 grant/digest 的读写根合为一个项目。沙盒路径通过原
ToolRunner/Allocator 取得真实分配及 `/workspace`，不接受调用方提供的 host
路径或 sandbox ref。混合执行位置、过期或撤销租约、schema 不一致、原根更换
都明确拒绝；启动前再读原权限与分配，释放后不自动新建替代分配。

设备原 `workspace_grants` 已将规范路径与实际目录的文件系统身份共同纳入摘要。
ActiveWorker 从注册到续租持有该目录；原 ResourceRegistry 的 workspace 读取
只接受可复用 grant，逐项核对引用范围和实际目录摘要，再返回持有的目录。
同路径替换、符号链接和仅有旧路径摘要的引用均拒绝。文件内容编辑不改变目录
身份；每轮临时清理不删除 grant 或用户项目文件。这些检查尚不证明 native
任务已通过 Desktop 的完整传输与进程回收链路。

Station 原 Runtime Manager 已加入整次 native attempt 的临时双向缓冲，
并接入原签名能力轮询。请求的签名覆盖原生确认、输出与结束事实，响应保留
原 attempt、租约和资源引用；不生成 ToolCall 或持久任务队列。每块输入等待
设备确认，输出由原消费者处理后确认，轮询不等待任何管道消费。
当前源码检查覆盖分块完整性、背压、取消退出、跨账号拒绝与签名后篡改拒绝。
reset/删除通过原 fence 和位置来源选择同设备、同摘要的当前资源授权，
失效配置不提供执行权限，也不替换原目录。Desktop 的实际 helper 启动、原
目录持有、完整进程回收与客户端 Journey 仍须完成，不能从 Station 通道测试
推导这些能力已交付。

这些检查及 TCP 双向、Docker 协议测试属于源码集成证据。Manager 仍须接通
执行位置上的安装、私有状态和原生启动；工作区执行位置未就绪时在创建
Station HOME 前拒绝。不能据此宣称原生 CLI 已在获准项目目录执行。

1. 现有 PromptAssembly / Turn 上下文选取 Profile、Memory、Knowledge、Skills、
   附件与已有成果，冻结本轮版本和资源引用。
2. Workspace/Capability Owner 提供实际执行位置的读写根和资源授权。
   原 Turn Owner 在分派前将实际位置写入现有 Conversation 原生槽和本次 attempt，
   并保留原来源 attempt。恢复和 session 回执核对该来源，不能把 Station、
   另一设备或另一沙箱的会话用于原私有文件。设备租约续期只更新实际授权，
   同设备与同工作区摘要继续使用原位置；旧 session 缺少位置来源时明确拒绝恢复。
3. Runtime 固定本轮执行身份和 epoch，关联 manifest 及待建立或待恢复绑定。
   按提供方格式准备获准输入和文件投影；项目 `AGENTS.md` 保持原有路径。
4. 核对必需资源、授权及 Hook 支持，再提交输入启动或续接。已存在且获准的
   原生 session ID 用于恢复；新会话 ID 不作为所有 CLI 的启动前置。
5. 原生会话事件到达时按本轮冻结身份补入绑定；提供方可回读实际载入内容时，
   另行保存载入依据。预建会话只在适配器确实支持时使用。

项目规则不能被平台生成文件覆盖。Profile 与项目规则的冲突必须明确；
临时投影有独立路径与来源。执行脚本、网络与文件写入继续受已有 Capability
授权，不因 Skill 包被复制而获得额外权限。

## 输出与成果接入

提供方回报真实事件和明确候选文件/对象引用。Runtime 核对所属执行及工作区，
通过实际资源 Owner 读取获准内容，再调用既有 Artifact Owner。
本机文件沿设备能力读取，Station 文件沿所属工作区/对象通道读取，不能用
本机路径替代另一台机器的资源身份。

内置 app-server 的原输出消费者已在执行位置读取结构化文件变更候选和
完整命令输出。读取使用所属项目的 `os.Root`，拒绝越界、软链接、缺失、
读取中变化和超限文件；移动操作读取原协议 `move_path` 指定的目标。
原 helper 管道保留完整字节、大小和摘要。Station 原 TurnArtifact Owner
核对原 Attempt、运行权限、session 与执行位置，再由私有 OSS 保存原件，
与原活动事件一起登记来源。捕获事件保留元数据和原 item 参数，不另建正文库。
已有资源读取工具和逻辑成果版本服务消费同一来源；失败文件不能保存为
已完成文档。存储暂时不可用时保留待回收事件，恢复后的接入登记真实原件，
原失败事件不改写。当前源码检查已证明这条接入，真实厂商与客户端仍待验。
非交互 Codex/TRAE exec 的 JSONL 也沿同一输出消费者回收。原始事件与已观察
session 保存在同一来源中，文件变更只读取原事件报告的路径。该协议没有原生
Turn ID 和文件 Diff，因此保留缺省值，由本轮 attempt 关联执行；不改造成
app-server 事件。未知终态不回收，拒绝执行不产生原件。实际子进程和
原 Artifact/Version 服务的增量检查已通过，真实厂商与客户端证据仍分别验收。

Turn 结束后的补取使用 `/agent/turn/artifact/retry`，请求只引用所属
Conversation、Turn、attempt 和原事件序号。Station 从原事件恢复候选，
核对仍有效的原配置、绑定和资源权限，再由同一位置的读取 Owner 补取。
设备与沙箱沿原 helper 管道，Station 私有文件沿原 HOME；不启动厂商 CLI，
不续接会话，也不安装或清理资源。活动 Turn 尚未结束时明确拒绝补取。
成功补取追加捕获事件，`producing_event_seq` 指回保留的原事件。
已经观察到的正文和依赖必须保持原大小与摘要；变化或消失时拒绝替换。
重复请求复用已捕获原件，缺失或上传失败继续保留待回收状态。
源码回归已覆盖 Turn 结束后的实际文件读取、两类原失败、重复请求与权限
变化；这仍不替代真实厂商和客户端验收。

Linux 上已安装的 TRAE CLI 0.213.1 使用原生 `apply_patch` 创建文本；
无末尾换行标记会被该工具拒绝，未产生文件变化。原 CLI Journey 的
缺失依赖样本因此使用末尾含一个 LF 的 HTML，并在补取和原件读取时
核对包含该 LF 的完整摘要与字节。捕获通道不增删换行，也不把编辑失败
当成资源捕获失败；同一 Turn、attempt、item 和原事件的校验保持不变。
原补取 Journey 在读取器实际出现并核对完整原件后截取界面证据，再通过
原关闭按钮退出读取器、等待抽屉消失，随后才能继续在同一客户端发起下一轮。

Desktop 的原有有序阅读投影消费这些活动。开始、完成和补取事件保留各自序号，
同一 attempt/item 更新一个原生记录；AFTER 文件只在最终节点显示，OUTPUT
只在原生记录显示，不构造 Peers ToolCall。真实 exec 缺少原生 Turn ID 时，
展示、读取和下载保留该缺省值，仍核对原 session、item、事件及来源摘要。
待回收入口引用原始事件；执行尚未结束时说明禁用原因。补取结果更新同一
文件投影，并由原阅读 Runtime 重放追加事件。旧列表响应、退出登录或 reset
后的回调不能覆盖新捕获；失败保留已有文件和原执行状态。
这些接线已有增量源码和原型证据，真实 CLI 客户端与正式验收仍单独记录。

`TurnArtifact` 保留文件变化和 Diff；逻辑成果服务保存版本、正文及反馈/接受。
候选文件与逻辑成果按真实关联接通，不用扫描整个工作区或解析一段控制台文字
自动登记所有文件。HTML 的入口和依赖资源需要绑定同一版本；其他格式按既有
文件通道保存和已支持的 reader 展示，不承诺所有格式都可编辑。

HTML 捕获从原候选入口解析资源引用，再通过同一个项目读取通道捕获资源。
HTML 标签与 CSS 分别使用现成解析器；样式导入、样式中的资源以及 SVG 内的
资源引用继续按原相对路径解析，不扫描目录、不访问外部 URL。单文件最多
8 MiB，单 item 的入口与依赖合计最多 16 MiB；每个入口最多 128 个依赖，
解析深度最多 8 层。缺失、软链接、越界或超限资源保留具体待回收原因，
入口不能因此被登记为完整成果。尚不支持的 base、srcdoc、object、
CSS image-set、转义 CSS URL 和含 data URL 的 srcset 同样明确拒绝回收。

入口和依赖沿原 OSS 上传及读回校验，完整捕获后才与原活动事件共同登记。
`resource_bundle` 保存入口相对路径、依赖的大小、类型、摘要和私有对象引用。
整个 bundle 的摘要绑定入口与依赖字节；只改依赖也会产生新版本，
重新上传同样字节不会产生新版本。版本正文读取返回该版本的真实依赖字节，
人工修改只能沿用其明确 base 中已捕获的依赖；新依赖需要重新捕获。
Desktop 的原成果 store 保留原生来源及 bundle，读取时传回原 Attempt 和执行
位置，Rust 原读取入口核对所属 Topic 与完整来源。版本 cache 在入口和全部
依赖完成摘要校验后一起发布；不同版本的依赖分别保留，Session 退出全部清空。
共享文档读取器只使用已核验字节，将样式、图片与 SVG 引用改为本版内嵌资源。
预览沿文档 iframe 隔离，禁止脚本、表单与外部请求；缺失资源显示具体失败，
不能临时请求网络补齐。完整导出使用原相对路径将入口和依赖一起保存为 ZIP，
不把净化后的预览当作原件。
原 helper、客户端 store、共享读取器和 Desktop Rust 的源码检查分别证明
来源、摘要、内容净化和完整导出；真实面板的隔离呈现与厂商 Journey 仍待
接通及验收。

回收失败保留可重试状态，不伪造空壳成果。重复事件去重，修订产生新版本。
取消只清理所属临时投影与进程，保留任务文件及已回收版本。
输出可在执行中或结束时回收；取消可发生在任意步骤。Turn 完成后保留可恢复的
原生会话和其依赖资源，不能将本轮临时清理当作整个 session 关闭。

## 多执行器绑定与恢复

绑定的当前选择、槽位、epoch 和清理合同由
[Data Model](data-model.md#原生执行关联) 拥有。接入沿既有 Conversation persistence
和 `ExternalRuntimeService` 扩展，不另建会话服务。`ConversationRuntimeBinding`
已包含原生槽和当前运行投影，保存 A 与 B 各自的可恢复绑定。

A → B → A 时，B 的激活不会覆盖 A 的原生身份；返回 A 后核对同一 record ID、
目标、配置版本、授权及资源，在下一 Turn 准入时以新 epoch 激活原 ID。
选择修改本身不改变当前 Turn 的绑定。原生 ID 尚未返回时保留待建立状态；
迟到回执只更新其匹配的执行记录，不能将已经切走的绑定重新设为当前选择。
恢复失败和 reset 只影响所选槽；删除 Conversation 才回收它的全部绑定。
reset 首次响应、持久幂等重放及修订响应均保留原 Conversation 的 typed
ExecutionSelection，响应对象独立复制该选择，不能因序列化丢失当前执行器。
2026-12-04 已确认按 Conversation 生命周期保留非活动槽和恢复依赖，不增加
TTL 或数量淘汰。配置失效或撤权只禁止恢复；删除时清理全部槽，包含失效槽。

启动迁移只导入可由原始 attempt 验证的原生单份绑定；来源或 HOME 无法核对时
保留原记录并标为恢复不可用。恢复和新 reset 的 HOME 必须由同一
Actor/Agent/Conversation 的原始完整性快照证明，不能清理猜测路径。
槽切换、定向 reset、全槽删除/重试、迁移及 HOME 归属已有增量源码和 race
检查；真实客户端恢复与资源交付仍需产品证据。

## 管理、客户端与文档

Dashboard 继续登记模型连接与 CLI 执行器，资源、角色和能力管理复用各自 Owner。
Desktop / Mobile 消费执行事件和同一成果版本；Applet 单次 `ai.chat` 继续使用
QuickCompletion，不启动完整 CLI。Agent 会话消费同一有类型的执行选择，
单次模型调用仍消费模型默认。

产品 Agent Hook 规则和选择由现有 Agent 配置 Owner 保存，Settings Store/Runtime
读取规则、运行记录和获准能力，公共 `HookManagementSurface` 呈现并提交原命令。
HTTP 能力的类型和工具描述符取自原 MCP 服务目录，不取自本地内建/插件工具目录。
阅读投影只保留启停、类型和描述符，沿原 Command Snapshot 的 READY 状态、
Actor、Agent 版本、有效期、能力 ID/版本和提供方工具名核对，不复制凭据或注册工具。
事件名、时点及判定统一遵守 [Design 的事件表](design.md#事件与触发时机)。
Turn 固定有效版本，会话级事件记录当时选定版本。Peers Runner 在真实执行点调用，
CLI Adapter 转换原生事件、载荷和判定回调。Run 记录与同一 Agent 事件流关联，
原生投影和事件重放不能成为重复调度入口。成果检查沿 Artifact 原合同执行。

设计与图引用既有 [任务/资源/成果合同](../task-workbench/data-model.md)、
[工作区执行边界](../workspace-execution/design.md)、
[Provider Control Plane](../provider-control-plane.md) 和
[Managed CLI Installation](../provider-managed-cli-install.md)。
其中部分工作台合同为已接受目标，需与本文件列出的实际实现范围分别阅读。

图仍归现有 Agent 根模块：配置与使用投影、执行拓扑、职责矩阵、
资源交付/成果接入时序及 Hook 执行时序。
官网 JSON 只引用 canonical spec，不另维护节点和箭头。
`pnpm --dir apps/official-site build` 生成相同 SVG 的独立 HTML 阅读页。

## 后续实现证明

- HTTP 插件只实现核心接口也能调用获准配置模型；CLI 独立使用提供方模型连接。
- 项目 `AGENTS.md` 未被改写；选定 Skill 的正文、references、scripts、assets
  按正确版本及 execution owner 交付，实际能力与回执一致。
- 资源不支持、不可读、撤权和规则冲突明确失败，不静默替换或扩大权限。
- 同一 Turn 的原生会话与工具循环保持真实事件，工具不被 Station 重复执行。
- CLI 输出可读取真实字节并进入既有成果版本；缺文件、越界及摘要变化不伪装成功。
- 文档、代码、HTML 依赖与二进制按实际能力回收；查看、下载、反馈和后续引用
  命中同一版本，重放不重复注册，修订保留历史。
- 取消、失败和重启保留用户工作区与已回收成果，恢复和临时资源清理互不替代。
- 同一选择器显示获准 HTTP 模型及 CLI 配置；切换只影响下一轮，旧 Turn、
  session 和事件不串用；撤权后旧选择不可执行。
- 同一 Hook 规则作用于两个执行器；真实工具前阻断成立，必需拦截不支持时拒绝，
  后置事件不冒充阻断；重放不重复执行，原生与 Station 不双调度。
- Hook 超时、取消、未执行和结果未知分别显示；命令/HTTP/模型判断遵守权限、
  限长与有界执行，不递归调用自身。
- 会话开始/关闭不随每个 Turn 重复；工具前拒绝不执行工具，工具后按真实成功
  或失败触发；`Stop` 阻止结束后继续原 Turn，取消和 deadline 不受正常停止判定阻挡。
- 新 CLI 会话在输入提交后才返回 ID 时仍可建立绑定；没有 session 能力时不
  伪造 ID。重复、冲突和迟到回执按冻结执行身份处理。
- 完整 CLI 的 record ID、Grant 和默认保持关联；单一 Runtime 分派成立，
  旧 `Generate`、backend 绑定与转发不再承接完整 CLI。
- A → B → A 恢复 A 的原生会话并使用新 epoch；旧事件不串入当前执行。
  配置失效、撤权和定向 reset 按绑定范围处理；Conversation 删除回收全部槽。
- CLI 后台 Review 仍使用所选执行器；真实原生调用保存 Memory、创建或修改
  Skill，原 Actor/Agent/Turn/Review 来源保持不变。撤权、预算耗尽和通道失败
  不重复执行前台动作、不改用 HTTP 模型，并保留复盘失败。

Gemini HTTP 合同已在先前修订验证。当前分支的统一目录、个人默认、Topic 覆盖、
Turn/attempt 冻结、多绑定、资源、审批、成果和 Hook 沿现有 Owner 接入；
完整 CLI Runtime 分派与旧路径退出已有源码及合同检查。
下一步完成同一 Linux 原生 Journey 的当前源码证明并修复实际失败。
用户已选择本机 Linux 验收；macOS/Windows 实机仍未验证，不以编译结果替代。
