# Agent 核心能力闭合审查

日期：2026-11-28。范围：已核对的 G01–G13。架构依据：
[Modern Chat Agent](../../architecture/domains/agent/modern-chat-agent/README.md)、
[输入与产出来源](../../architecture/domains/agent/modern-chat-agent/data-model.md#212-attachmentref-and-artifactref)、
[成果原始来源](../../architecture/domains/agent/task-workbench/data-model.md#成果)。
这是当前实现的审查记录，不是新的产品方案、正式 Plan 或完成证明。

当前 G01–G13 已接入原生产 Owner，完成本地源码检查；真实 Native Journey
和正式 Acceptance 尚未运行。最新 G09 原始前/后快照、G10 读取/目录卡片、
G12 原子执行查看见 [工具与子任务记录](20261128-agent-core-tool-and-child-inspection.md)。
整链复查还将原 Turn diagnostics 改为只读消费者，原 Portal 只向当前父 Topic
的确切消息/Turn 注入回执处理动作；子执行不会获得该动作。新增回归与相关
检查共 30 项、类型及 primitive guard 通过。
原工作目录产出 Journey 使用 `report.md` 验证命名文档与不可变版本链；
同时验证缺少父目录时创建成功、父路径实际是文件时保留失败原因。
前侧快照保留为检查材料，不进入产出版本集合。Journey 代码检查通过，
这些动作的 Native 产品结果仍待运行。

当前停止链已继续接到原 browser 和 connector 入口。Browser 消费原 worker 的
停止信号和签名 deadline；废弃挂起的 CDP future 后，仍在原控制锁内停止当前页
加载和脚本、刷新位置与标题、废弃旧观察代次，要求重新截图，保留标签页与数据。
未确认的停止明确失败。Connector 当前只有本地连接状态/profile 投影，停止检查
位于原入口与结果发布边界，没有新增 provider 网络层。
Windows 原命令所有者已由 `taskkill` 改为内核 Job：子进程以 suspended 状态启动，
加入不可继承的 Job 后才恢复其唯一初始线程；关闭 Job 会结束已经失去父进程的后代。
这同时服务原 MCP stdio，没有第二套进程所有者。

本轮 SOURCE_CHECK：完整 Linux Native 编译、原 65 项回归、新增 browser 停止和
deadline 两项、connector 六项均通过。原 Windows Job 模块及四项 fixture/回归
已针对 `x86_64-pc-windows-gnu` 编译通过，尚未在 Windows 执行，也不是完整
Windows Desktop 编译或产品证明。最初目标库下载停滞并中止的记录保留，镜像安装后
编译通过。G09 已在同一 mutation Owner 保留完整前/后字节；
原生 Journey、正式 Suite、原型视觉对齐继续待完成。

本轮已在原 ToolRegistry 接入 `tool_artifact_read`：按原产出 ID 和字节游标读取
同任务日志、文本和快照，每页至多 2048 字节，返回原摘要、页摘要和下一游标。
原 OSS AttachmentReader 增加完整流与精确范围读取，上传完成校验不再把整份
工具产出放进内存。原 Provider 观察输入已同时承接成功 MCP 回执中的
PNG/JPEG/WebP 和 PCM WAV；按原工具内容、dispatch、私有对象、实际媒体格式、
模型能力和总预算准入，提交续执行时再次检查来源。Browser 原 session/tab/generation
检查继续生效，未知副作用不进入模型输入。

当前 SOURCE_CHECK：33 个顶层定向检查通过，包括实际 HTTP Provider 请求中的
PNG/JPEG/WAV 原字节与调用/回执顺序、大日志的后段原文与 UTF-8 游标、
跨任务/篡改/未知状态拒绝、1.5 MB 原对象流与后段 64 KiB 范围，以及旧附件和
Browser 检查。原 ContextWindow、续执行、ToolDispatch、Provider 权威回归通过。
首次图片 fixture 的 Kind 和 OSS fixture 的复合键错误记录保留，修正后重跑通过。
这些仍不是原生产品 Journey 或 Acceptance，G01–G13 未整体完成。

MCP 原内容归一同时补齐 CSV/TSV/NDJSON/YAML/TOML/XML 的实际扩展名与 MIME
essence，保留原字节和 dispatch。完整 Native 编译成功，29 项 MCP、3 项进程树、
4 项本地执行、13 项注册表、15 项 fenced executor、1 项通用图像来源，共 65 项
通过。原 Agent 注册接入编译及最终 Station 定向回归通过。首次 Native fixture
误把 MIME String 当作 Option 的编译失败记录保留，修正后重跑通过。

并行来源观察：本轮未编辑的
`packages/prototypes/shared/ui-system/agent/CreateAgentDialog.tsx` 在检查时被外部删除；
保留当前外部状态与原 142 项备份，不覆盖或重新创建。其余原备份项摘要仍一致。
后续检查观察到该文件已由外部恢复；本轮没有恢复它。当前 142 项原备份摘要全部一致。
原型同步与后续整体验证需按当前实际源码重新核对。

## 审查结论

本轮已把原 MCP 的配置/策略、stdio、HTTP/SSE、内容归一和测试拆为明确模块，
原配置 Owner 文件从 1918 行降至 1048 行。类型化短文本与资源进入原工具内容视图；
资源只有匹配原成果的 Task/Turn/ToolCall、大小、摘要和 MIME 才能打开。
通用 PNG/JPEG/WebP 使用 `tool_source`，浏览器截图保留原 `browser_source`；
真实媒体格式检查与 PCM WAV 读取后使用公共 Image/AudioPlayer。
原生定向检查 64 项、Desktop 定向检查 35 项、类型检查、Station 原来源检查及
primitive-layer guard 均通过，142 项既有改动摘要未变化。
这是 SOURCE_CHECK；模型读取与 G09/G10/G12 已在原 Owner 中接入，原生产品证明仍待完成。

本轮补充：MCP 的 stdio 传输已让原进程所有者同时管理读写线程；服务器不读取
stdin 时的停止和超时也会先结束进程树、再回收两条管道。原 OSS 下载入口已支持
授权后的精确范围和摘要条件；客户端使用同一个 StationClient 按页读取远端工具
原文。完整下载保持流式读取，EOF 核对长度和摘要后才发布用户选择的文件，
失败或账号切换保留已有目标。Native 定向检查与客户端检查已通过，
仍未进行原生产品 Journey 或正式 Acceptance，G01–G13 不声明整体完成。

沿用三条完整链：选择的文件与行范围进入原附件和 Topic 输入；工具结果进入原
ToolCall、执行回执和资源读取；文件原文进入原成果版本、查看、反馈、采纳和后续输入。
Station 保留业务事实，Desktop Rust 保留设备执行和文件权限，Runtime/Store 保留投影
与本地意图，组件组合现有 UI 原子组件。

已检查的实现没有引入另一套文件、MCP、工具决定或成果版本权威。浏览器截图仍要求
原 Task/Turn/Attempt/ToolCall/Device/CapabilitySession/BrowserSession/Tab/Generation
元组。普通文档读取复用原下载入口，比较本地登记与实际摘要或原 OSS 副本；HTML 和
CSV 公式只作为内容读取。账号切换期间的读取和决定回调有 Session/Runtime 代次检查。

当前主要缺口是新增能力的原生 Journey、可复用正式 Suite 与原型对齐。
不能用界面入口或多数源码测试通过宣称这些链已闭合。

## 源码与消费者

| 问题 | 原有责任边界及完整消费者 | 当前实现状态 |
|---|---|---|
| G01 文件搜索选择 | `ComposerAddMenu` → `agentAttachments` → `useAgentAttachmentDrafts` → `chat` → Station attachment admission | 已接真实文件暂存和同工作目录的继续搜索；原生 Journey 待验证 |
| G02 文件/行来源 | 原附件暂存、`AgentAttachmentRef`、Topic input/context ledger | 已接路径、原始摘要、行范围、Git side/revision、准确 UTF-8 原文、OSS 准入、模型摘要与持久草稿/历史；原生 Journey 待验证 |
| G03 任意命名文档版本 | Station `logical_artifact_source/service` → `taskArtifacts` → version panel/export/input | 已支持既定 UTF-8 文档格式和历史版本导出；端到端原文证明待验证 |
| G04 原文查看 | 原 `agent_turn_artifact_download/preview` → `chatArtifacts` → Portal；workspaceFs → File Dock；immutable version → version panel | 共用 Markdown/CSV/TSV/JSON/source reader，分页面读取、完整复制；原生验证待完成 |
| G05 完整命令日志 | Rust `tools` / `local_executor` → 回执、progress、原授权读取 → toolRuntime/UI/model | 已接原执行/续租/停止、完整字节保留、本地与远端游标查看、未知回执的中断原文恢复、流式上传、原进度事件及模型分页读取；产品证明仍待完成 |
| G06 新目录写入 | 原 workspace grant/path guard → side-effect start → Rust file write → original receipt | write/edit 共用授权目录句柄，已支持父目录创建、独占临时文件、原子替换及符号链接防护；具体失败随 FAILED 回执进入模型、重放与 UI；13 项原生回执检查已通过，产品 Journey 待完成 |
| G07 粘贴/拖入 | ChatInput → 原附件规范化/暂存/上传/Topic admission | 共用原暂存；Linux 通过 Tauri 原生 drop 的逐文件 asset grant 读取真实字节，其他平台沿 DOM File 路径。只接可见且可用的 composer，保留 Topic/账户/reset/unmount 围栏；原生拖入操作的产品证明独立核对 |
| G08 请求历史 | 已承认 user messages → 本地历史投影 → 原 composer draft/attachments | 已恢复真实文本与引用并保留未发送草稿；原生操作与持久草稿验证待完成 |
| G09 差异反馈 | 原文件/差异 source → 行/side/reference → 原 steer/queue/direction | File Dock 使用真实 hunk 坐标，原工具快照保存完整前/后原文并核对私有 OSS 精确选区，进入原 composer；原生提交待证明 |
| G10 工具展示 | 原 ToolCall typed result/progress/resource → ToolCallCard/authorized reader | 已消费原失败、进度、MCP 内容及读取/目录回执；原 shell 搜索保留原命令与输出，位置由当前设备/Topic/授权根校验；原生证明待完成 |
| G11 未回答问题草稿 | toolRuntime → 原 client draft storage domain → ClarificationQuestion → 原 submitDecision | 已隔离 Task/ToolCall/Revision/Payload 与账号代次；已保留原 ask_user；原生恢复待验证 |
| G12 子执行查看 | 原 parent tool → 原 child task/execution owner → inspect → return parent | 原委派回执保留实际子 Conversation/Turn，Portal 校验原父子关系后分页只读原输入/输出/工具/诊断；保留父草稿与选择，不开放 Atelier；原生证明待完成 |
| G13 通用工具资源 | proto-first typed content/resource → 执行/回执 → 授权字节读取 → display/model | 原内容归一、界面及模型读取已接，PNG/JPEG/WebP 和 PCM WAV 使用原来源与真实格式检查；产品证明仍待完成，browser PNG 不作通用资源证明 |

## 后续依赖和证明

先补来源与资源契约，再补实际存储/执行及授权读取，然后一次切换显示、模型和反馈
消费者。完整命令日志与通用资源共用原设备资源登记，不另外建立日志服务。安全写入
沿原 mutation 回执边界完成。子执行读取必须从原 parent 关系验证权限。

实现后先跑受影响的功能与信任边界检查，再冻结当前源码。原生 Journey 与正式
Acceptance 使用同一套准备好的非 stable Profile，不为每个场景重新部署和登录。
旧生命周期 19 项结果继续保留为历史；改动后的产品证明按实际源码、契约、运行环境、
fixture 与 Gate 版本判断能否复用。

已观察检查：Desktop 7 个测试文件 61 项通过；Desktop TypeScript 检查通过；
原生文档格式/UTF-8 准入的独立 Rust 测试通过；此前 Station 成果与 OSS 源测试通过。
这些检查不代表原生 UI、完整 Native Rust 编译或正式 Gate 已通过。

原型和组件树：本轮采用现有 UI Identity 与原子组件。原型 worktree 中有预先存在的
并行改动，已保留；当前新增行为的运行和视觉对齐仍为待验证，不能宣布原型同步完成。

本轮新增验证：原始 Rust `tools` 模块的独立编译与 19 项检查通过；完整 Desktop
测试二进制编译成功，其中 13 项 fenced executor 检查通过，包括失败原因持久恢复、
不重复写入、已有 lost-ack/unknown-side-effect 防护。首次运行被 IDE 的旧动态库
阻断，清除测试进程的 `LD_LIBRARY_PATH/LD_PRELOAD` 后同一二进制通过，原失败日志
保留。Desktop 失败投影/消费者 28 项与类型检查通过，Station 原工具回执/成果
定向检查通过。142 项预先存在的并行改动摘要仍全部一致。

来源链新增检查：Desktop 7 个文件共 57 项检查与 TypeScript 检查通过，包含原始
CRLF/Unicode 行字节、Git 前后坐标、原持久草稿恢复、晚到上传/读结果与 Topic 清理。
Station 原附件准入检查通过，新增实际 OSS 原文/模型来源摘要与非法来源检查。
完整 Native Desktop 二进制编译及 UTF-8、摘要、路径检查通过；这仍属于源码检查，
不代表已经完成原生文件选择、方向提交或正式 Acceptance。

执行生命周期改动沿用原 `ToolDispatchService`、签名 Pull 和 `FencedExecutor`。
worker 同时只管理一个原请求，PREPARED 报告期间与续租互斥；执行期间允许轮询和续租。
Pull 的 execution reports 按 actor/device/session、request、ToolCall、fence、dispatch
sequence 和 payload hash 校验，只把原 Turn 和 ToolCall 的取消/退休事实投影为停止
控制。续租不重新派发已承认 PREPARED 的 outbox。终态仍由原 ledger 提交，租约
revision 已变化时使用原 recovery credential，提交与续租互斥；不重写 envelope。
取消若在原副作用开始前到达，不触发 side-effect latch。worker 退休停止并回收自身
线程。Unix 命令在独立进程组中运行；正常结束、超时和取消均关闭该组后回收输出线程。
stdout/stderr 总字节统计包含所有实际读取的字节，失败回执保留已读取的部分输出。

执行控制的 Station 定向检查已通过，包括原 PREPARED 身份跨续租保留、取消投影、
外部 actor/device/session 和篡改 fence/payload 拒绝、旧租约与恢复回执检查。
完整 Native Desktop 测试二进制编译成功；原 tools 22 项、fenced executor 15 项、
supervisor 16 项、local executor 4 项，共 57 项通过。旧超时断言调整为检查带部分
输出的明确失败、原错误码和退出时间，首轮失败记录保留。142 项已有改动摘要仍
全部一致，diff whitespace 检查通过。本段属于实现记录，尚未证明完整日志持久恢复、Windows
子进程树退出、MCP 的停止传播及产品原生 Journey，不把当前执行线程或部分输出
当作 G05/G13 完成证明。

完整内容保存已沿原资源注册表实现：stdout/stderr 每块实际字节进入 L2 SQLCipher，
预览各保留 8 KiB，完成后发布不可变 metadata。超大结果保留完整原文并返回摘要引用。
文件产出从可变 workspace locator 改为原注册表内的不可变字节。新增原
`TurnArtifact.tool_source`，Station 按原请求、attempt、ToolCall、device、session
和 fence 校验后持久化；FAILED 回执可保留日志。原私有 OSS 上传从注册表字节读取，
不写明文临时日志。原 preview 增加精确来源核对和有界 byte offset 读取。

当前源码检查：Native registry 8 项、fenced executor 15 项、supervisor 16 项、
local executor 4 项及原 Station transport 21 项通过。真实子进程输出 1,400,001
字节的检查确认超出预览后的全部字节可从重开注册表读取。Station 原成果/回执检查
与新增失败资源来源检查通过；Desktop 原 artifact 26 项与类型检查通过。初次原
browser immutability / raw result 回归失败已修复并保留；supervisor 的旧测试
加密数据库使用进程内临时 key，复跑改用独立测试 storage 后通过，旧失败未删除。

这些是源码与真实子进程检查，仍不代表 G05/G13 产品闭合。工具卡片和原文读取器
的 byte cursor 消费、progress 持久投影、模型通用资源消费、MCP 取消/资源归一、
崩溃时未完成 stream 恢复与 Windows 子进程树仍待完成。原生 Journey、正式
Acceptance、原型运行与视觉同步均尚未执行。

原本地工具资源查看现使用连续字节页：每页最多 64 KiB、500 行，保持完整
UTF-8 字符和 CRLF。Store 核对原 Task/ToolCall source、字节位置、size、
原摘要和范围摘要，只保留当前页正文及游标历史。旧读请求晚到不会替换新页。
工具卡片通过原 `TurnArtifactBar` 进入同一 Portal；完整原文走原授权下载，
注册表引用不再交给 OS 当作路径。远端 OSS 大资源分页仍未接入。

原 L2 注册表的 pending writes 记录采集时的精确来源。回执账本恢复同一
request/fence 时才完成中断字节；普通打开和范围读取不能结束活动流。
`RECONCILED_UNKNOWN` 回执保存这些原文但不制造 ToolResult、continuation
或成功。已有完整文件快照在用户随后修改工作区后仍可原样读取，并且不会重复
执行写入。原 multipart 上传使用逐块读取器，EOF 校验完整摘要；无需再将
整份日志构造成上传用内存副本。

当前检查：原生文档范围 2 项、registry 11 项、fenced executor 15 项、
Station client 21 项，共 49 项通过；Desktop 4 文件 37 项与类型检查通过；
Station 原成果/回执与 unknown 资源来源检查通过。实际子进程退出而不执行
析构/终态回执后，1,474,560 字节可恢复；独立请求未被结束。首次测试的
输入大小/fixture 必填字段错误及旧“未知没有任何产出”断言失败记录保留。
旧断言改为验证快照原字节、未知状态、无重跑、无成功和无 continuation，
不放宽原副作用标准。142 项已有改动摘要仍一致，diff whitespace 通过。

本段仍为源码检查。进度持久事件/投影、MCP/connector/browser 的停止传播、
MCP 资源归一与模型读取、远端分页、Windows 进程树、G09/G10/G12、
原生 Journey、正式 Acceptance 和原型视觉一致性尚未完成。

## 原 ToolCall 进度与 MCP 原始内容

原签名 pull 的 `ClientCapabilityExecutionState` 已进入 ToolCall 的字节计数、
原 TurnEvent 和 `toolRuntime`。相同报告不重复发事件，终态不再接受新进度；
每个工具的计数独立，回放与本地 JSON 缓存保留 uint64 精度。组件只显示投影。
进度事务先锁 Turn 再更新原 ToolCall，执行前释放 pull 的 lease 锁。

MCP stdio 已复用命令进程树，并在结束后回收有界读取线程。HTTP 原交换改为
一个可取消的异步 runtime，挂起时取消会关闭实际连接。原 MCP 内容按新生成的
`ToolResultContents` 转为短文本或原资源引用；完整嵌入内容进入同一 L2 注册表，
保留 MIME、字节数、摘要、原请求与 fence。服务器提供的 artifact 数组不能
指定本地引用；URI 只是标签。`isError` 和传输错误通过原失败适配器进入 FAILED
回执，已经保存的原资源在后续归一失败时仍保留。

当前已有 Native 24 MCP、3 进程树、4 local executor、11 registry、15 fenced
executor，共 57 项通过；Desktop 原进度投影 23 项及类型检查、Station 原进度/
回执来源检查通过。源码与真实子进程检查的证据位于
`/tmp/agent-core-implementation-20261128/mcp-content-strict-final-native-*`
与 `mcp-content-desktop-final.log` / `mcp-content-types-final.log` /
`mcp-content-station-final.log`。
原 stdio 测试的多行内联参数被执行策略拒绝，已改用真实脚本文件；
初次 native 编译的私有构造方法错误已修正，失败日志均保留。

这些仍为 SOURCE_CHECK。已接入的取消、原文读取、下载与停止链，均需在当前源码的
真实 Journey 中继续证明；原生 Journey、正式 Suite 和原型一致性仍待完成。

## 媒体拒绝、文件缺失与重启验收

G13 在原 `mcp_binding_revocation_journey` 中继续使用同一个 stdio 连接、绑定、
Direct 接收端和 Suite 模型。先保持原撤销证明，再显式启用同一绑定，并分别选择
纯文本和不支持音频的模型声明。每轮只运行一次真实 MCP；成功回执及四份原始
CSV、JSON、PNG、WAV 保留，原公共读者仍应显示准确字节。模型续轮必须拒绝，
原生界面必须给出具体模型选择原因，接收端不能收到图片或音频。随后同 Topic 的
文本轮必须成功且没有历史媒体。模型声明在原配置 Owner 按版本恢复。
这是已写入的验收路径，尚未在产品运行。

G10 的原读取 Journey 通过原 actor 文件故障接口临时移走 `brief.md`。旧回执
打开当前位置必须显示拒绝，不能用历史正文或另一工作区同名文件代替。原文件
恢复后必须能读取准确字节，检查结束保留同 Topic、草稿与原回执。版本 Journey
复用其已有的第二次冷重启，从旧 read 回执打开实际 v2，保留原 read/write 回执；
未新增客户端重建或改变四场景 Suite 的资源预算。

本次定向回归 33 项通过，记录为
`/tmp/agent-core-implementation-20261128/media-recovery-qualified-checks.log`。
更广的 Native runner/static 检查共 143 项，保留 10 项失败和 1 项错误；完整记录为
`media-recovery-native-contracts.log`，不能宣称该检查包通过。它们涉及既有源码
字符串断言、恢复顺序、选择器和驱动入口，并非产品 Journey 的运行结果。

Native 源码同步仍要求整个 worktree 干净，实际检查位于
`tooling/acceptance/core/source_sync.py:532–543`。原 142 项和并行 6 项未提交改动
逐件摘要保持不变。本次没有再次启动同条件下必然失败的同步，没有把这些其他
任务改动提交、隐藏或搬到另一个源码根。当前产品 Journey 与正式 Suite 均为
**BLOCKED / UNPROVEN**，旧 19 项生命周期结果不能证明本次新增能力。
本次原 Suite 声明审查通过，但 `runtimeProofState=NOT_RUN`；Gap Detector 因没有
正式 `acceptance-plan` 指针关闭检查，原失败保留于 `recovery-proof-gap.log`。
本次没有为通过检查而制造 Plan 或证明；三个必需 Native Gate 仍未执行。

原型同步仍为 **UNSYNCED**：共享 `ToolCallView.tsx:73–98` 仅显示读取路径与
委派摘要，未承载生产读取正文、位置动作和真实子执行查看；通用 MCP 媒体与
模型拒绝恢复也缺少同链原型。相关原型与组件注册表仍属受保护的并行改动。
组件树源码保持现有 Agent PageHost、按需 Portal/公共读者和原 Runtime/Store
投影；生命周期、隐藏渲染和视觉一致性仍需真实客户端取证，不作通过声明。

## 续轮：原生播放与选行反馈

此前未提交改动已按用户“提交，继续”的授权保留并形成本地检查点。
本轮继续在 `peers-agent` 使用原 one-slave Profile；不复用旧提交的通过结论。

原 Native MCP 的 `21555190b` 运行实际点击 WebKit 播放按钮，记录了可信输入、
原 WAV 播放与时间推进。运行在关闭检查失败：节点已脱离页面、暂停、
移除 `src` 且 readyState 归零，但 `currentSrc` 保留旧 URL。两层清理均通过，
Runtime Cell 为 CLEANED；整条 Journey 仍失败。

WebKit `HTMLMediaElement::prepareForLoad` 会停止取数、重建播放器并清空解码状态，
无来源分支设置 NETWORK_EMPTY 后返回，并不清空 `currentSrc`。原验收现在同时
核对断开、暂停、无 src、无 srcObject、无 source 子节点、NETWORK_EMPTY、
HAVE_NOTHING 和关闭后时间不再变化，继续保留旧 URL 观察记录。31 项原 MCP
回归通过；新的原生关闭检查尚待运行，不把这次源码校正称为产品通过。

G09 原型在原 ToolCall、时间线、File Dock 与 Topic Composer 中补齐选行反馈，
使用同一个 `SourceFeedback` 业务组合和原草稿 Owner。来源、版本、行范围、
原文与备注随既有草稿/输入保存；添加不会发送或替换已有输入。真实浏览器已
观察工具前后拖选、备注、聚焦、刷新保留、提交引用和无效行号禁用。窄窗口
控件均在所属内容宽度内，页面没有横向溢出；截图已实际检视。原型类型检查、
Portal build 和公共控件边界检查通过。

File Dock 的 Git 基线选行也经过实际浏览器操作：原工作目录草稿保留，返回后
显示准确文件名、基线和行号。工具卡片与工作目录共用原 Topic 草稿接收入口。

这些属于 SOURCE_CHECK、UX_REVIEW。原型仍为 drafting，当前提交的 Native
MCP/Layout、真实模型差异与成果 Suite、完整 G01–G13
功能/架构/UIUX 审查继续待完成。原 Topic 标题重复与三层工具栏发现保留，
不通过修改原型来替生产偏差作解释。
