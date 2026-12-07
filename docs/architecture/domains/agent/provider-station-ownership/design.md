# Model Provider 与 CLI Agent — 设计

Status: accepted. Owner: Agent domain. Updated: 2026-12-02.

本方案已确认。当前分支已沿统一的管理和选择入口接入 Model Provider 的最小
SDK 与完整 CLI Agent Runtime，并退出旧 CLI Generate/backend 转发链。
多绑定、资源交付、原生审批、成果与 Hook 已有实现及增量合同检查；
Linux 原生产品 Journey 尚未完整通过，源码实现与产品证明分别记录。

## 执行边界

Model Provider 负责一次模型调用。完整的 CLI Agent 负责一轮任务中的模型、
工具和原生会话循环，由 Agent Runtime 接入。两者按执行责任分类，HTTP 或
子进程只是传输方式。一个只完成一次模型调用的 CLI 包装器仍可实现 Model Backend。

Agent 服务始终拥有 Conversation、Turn、历史、权限、预算和持久事件。
Peers Runner 执行自己的模型与工具循环，调用 Model Provider；外部 CLI 自己
执行循环，Agent Runtime 管理其原生会话、运行状态、取消和事件映射。
两条路径最后都回到同一条 Agent Conversation。

<iframe src="/architecture-assets/provider-plugins.zh.html?embed=1" title="Agent 两条执行链" width="100%" height="660" loading="lazy" allowfullscreen style="border:0;border-radius:12px"></iframe>

<details><summary>SVG 版本</summary>

![Agent 两条执行链](../provider-execution.zh.svg)

</details>

[打开完整架构图](/architecture-assets/provider-plugins.zh.html).

图中实线只表示执行分派。绿色是 Peers Runner 的模型调用链，蓝色是 CLI Agent
的执行链。下方是两者消费的既有管理底座；它不参与模型或工具循环。
CLI Agent 的模型连接、协议、账号和模型选择属于 CLI 提供方。
Agent Runtime 不绑定我们的 HTTP Provider，也不准备模型 endpoint、凭据或转发器。

## 配置入口与统一使用

设置按对象提供两个入口。用户在“模型连接”中配置 HTTP Provider 的 API key、
endpoint 和模型；在“CLI Agent”中选择提供方、安装版本、原生登录与执行配置。
CLI 的内部模型连接仍由提供方管理，平台只展示原生配置入口及就绪结果。

Dashboard 的执行器设置由完整共享界面
`@peers-touch/ui-composite/ai-provider-settings` 呈现，原型和生产只提供各自的数据与动作。
共享设置遵循 UI System 复合层的现有供应方边界：表单、输入、文件选择与确认
只消费 `@peers-touch/ui` 公共原语，词典保留在 `packages/locales` 并由宿主注入
`t`。宿主提供 `UIProvider` 的主题与浮层范围，不再复制设置表单或引入第二套控件。
账号导入只允许当前适配器公布的账号/配置文件名；管理员选择本地文件，界面检查
重复项与大小，再将原 record ID、adapter ID、目标和原始字节送到既有凭据入口。
账号文件与 API 密钥完整替换同一凭据资源，沿原 Owner、加密保存与删除规则管理。
保存只表示输入已保存，实际登录和执行可用性由 CLI 验证。切换记录或管理员账号后，
迟到的文件读取不能提交到新记录；配置变化时保留草稿并要求载入最新配置。
保存或删除凭据后，界面读取当前记录；只有配置内容未变时吸收凭据导致的版本更新，
保留未保存的表单内容。并发配置变更继续要求显式载入，不能借凭据更新覆盖他人的配置。
两个入口复用既有共享管理和授权，不把同一连接保存到两处。

CLI 在执行或目录查询期间刷新账号文件后，执行 Owner 先等待子进程和原生 daemon
停止，再从同一私有目录读取获准且有大小限制的账号文件，回写原加密资源。
回写同时核对原 Owner、记录、配置版本和原封套；并发刷新、管理员替换或删除已发生时，
迟到结果不能覆盖当前账号。运行期刷新不推进配置或凭据池版本。
取消仍完成有期限的账号保存；资源停止未确认时保留私有目录并报清理失败。
下次执行读取原资源中的最新账号，替换投影会清除新账号没有包含的旧登录文件。

| 入口 | 内置常见选项 | 管理内容 |
| --- | --- | --- |
| 模型连接 | OpenAI、Anthropic、Google Gemini、DeepSeek、Ark、Ollama | 模型连接、凭据、模型目录及授权 |
| 模型连接 | OpenRouter、Mistral、Groq、Together、Cohere、OpenAI-compatible | 对应厂商适配、模型目录及授权；按实际协议验证 |
| CLI Agent | Codex、Claude Code、OpenCode、TRAE、Cursor | 执行器安装、原生登录、运行配置与能力 |

内置目录不等于已经连接或已通过真实厂商验证。配置页必须展示未安装、
未登录、缺凭据、无模型权限及具体协议限制；已知配置模型不依赖模型发现。
厂商协议适配保持在 HTTP Provider 中，不把厂商差异暴露为多个会话操作流程。

Agent 会话只显示一个“执行方式”选择列表。列表同时展示“OpenAI / 已授权模型”、
“DeepSeek / 已授权模型”、“Codex / 已授权配置”、“Claude Code / 已授权配置”等
条目，允许在同一个列表内搜索；类型、Owner 和就绪状态作为简短辅助信息。
HTTP 条目选择模型连接和模型，CLI 条目选择执行器配置。提供方支持原生模型选择时，
沿该配置显示原生模型选项，不把 CLI 模型登记成我们的 HTTP 连接。

客户端消费 Agent 的同一获准执行目录，不拼接两个独立选择器。目录是既有模型
与执行器资源的读取投影，持久身份使用类型、不可替换的 record ID 和目标 ID；
显示名称不参与解析。个人默认与会话覆盖沿既有默认/Conversation Owner 扩展，
使用版本校验，不能另建一份前端默认或 CLI 默认数据库。

切换影响下一轮。运行中的 Turn 冻结执行选择、配置版本与 binding epoch，
后续事件按原执行归属显示。CLI A、CLI B 和 Peers Runner 不能共用同一个原生
session handle；返回某个 CLI 时只能恢复与原配置、Conversation 相符的 binding。
不支持恢复时明确要求新建原生会话，并保留当前 Conversation 历史。

Conversation 保存当前执行选择，以及按执行器 record ID、目标和配置版本区分的原生
绑定。切到 B 时保留 A 的可恢复绑定；切回 A 时重新校验授权、配置和恢复能力。
下一 Turn 实际激活绑定时分配新的 binding epoch，原生 session ID 可以保持不变；
旧运行的事件仍属于旧 epoch，不能写入新运行。HTTP 选择没有原生 session ID。
可恢复绑定与依赖资源按 Conversation 生命周期保留，不按非活动时间或数量淘汰。
配置失效和撤权禁止恢复；删除 Conversation 时由原 Owner 回收全部绑定。
具体绑定字段、失效和清理由 [Data Model](data-model.md#原生执行关联) 定义。

<iframe src="/architecture-assets/provider-experience.zh.html?embed=1" title="配置分开，Agent 会话统一使用" width="100%" height="720" loading="lazy" allowfullscreen style="border:0;border-radius:12px"></iframe>

<details><summary>SVG 版本</summary>

![配置分开，Agent 会话统一使用](../provider-experience.zh.svg)

</details>

两条执行链写入同一 Agent 事件流，使用同一时间线组件展示正文、思考、工具进度、
原生审批、Diff、成果、Hook 结果、结束与失败。接收、运行中、等待审批、完成、
失败和取消遵守同一 Turn 状态合同。进行中有真实进度反馈；提供方不报告的思考、
usage 或 Diff 明确不可用，不造数据。CLI 工具事件只展示已发生或正在发生的动作，
不能把原生工具再交给 Peers Runner 执行一次。

审批和 Hook 拦截是执行能力；只有原生协议确实支持等待、回复和阻止执行时才提供
对应操作。临时断线通过同一事件重放恢复显示，不能重新执行 Hook 或工具。

## 最小合同

### Model Provider

`ProviderService` 只负责模型后端的注册、准入、一次调用和模型结果归一。
内置 HTTP 适配器和独立插件遵守同一模型合同。公共 Go SDK 的必需接口是：

```go
type Backend interface {
    Describe(context.Context, *DescribeRequest) (*DescribeResponse, error)
    Generate(context.Context, *GenerateRequest, func(*StreamEvent) error) (*GenerateResponse, error)
}
```

`Describe` 声明身份、版本、模型协议和实际能力。`Generate` 接收本次调用的
连接快照、模型、消息、system、tools、附件和选项，返回文本、reasoning、
工具请求、usage 和结束原因。传递完整上下文不改变历史的归属。

工具请求是模型输出；Peers Runner 负责审批、执行、追加结果和下一次模型调用。
HTTP Backend 不创建原生 Agent 会话，也不负责历史裁剪、工具执行或任务恢复。

| 可选能力 | 使用条件 | 不提供时 |
| --- | --- | --- |
| `Connector.Connect` | 检查当前连接是否可用 | 仍可直接调用已配置模型 |
| `ModelLister.ListModels` | 上游支持模型发现 | 使用静态目录或配置模型 |

能力必须同时被声明和实现。SDK `Serve` 负责 stdio 关联、事件传输和 wire
`Cancel`；取消匹配请求的 context 后，Backend 必须停止实际上游工作。
`plugin_id + version` 标识适配器包，`provider_id` 标识 Owner 内的连接，
`record_id` 是不可替换的存储身份，wire protocol 是独立的模型协议。

### CLI Agent Runtime

Agent Runtime 接收已授权的 Turn、工作区、资源引用和输入，选择注册的 CLI Adapter，
启动或续接其原生执行，输出 Agent 事件和明确的终态。它不把完整任务转换成
`GenerateResult`，也不向 CLI 重放一份未经其协议支持的扁平历史。

必需的执行动作是运行一轮任务和取消运行。资源交付、原生会话恢复、reset、
工具审批和成果输出按提供方真实协议声明。资源需求无法满足时在启动前明确拒绝；
不把 Skills 静默变成普通文本，也不要求所有 CLI 提前实现全套资源功能。

启动前准备本轮输入、获准文件投影和执行身份，不以已经取得原生 session ID
作为统一前置。提供方支持独立创建会话时可以提前取得 ID；否则在提交输入并启动后，
按真实会话事件补入当前绑定。没有原生会话能力时仍按 Turn 身份执行和取消，
明确不支持原生恢复。资源准备成功、原生载入成功和会话创建是分别记录的事实。

| 内容 | 唯一归属 | 对外表示 |
| --- | --- | --- |
| Conversation / Turn / 持久事件 | Agent 服务 | 同一条对话及其事件序列 |
| CLI 原生 session handle | 现有 ExternalRuntimeService | 与 Conversation、adapter、配置版本绑定的私有句柄 |
| 原生模型与工具循环 | CLI Agent | 适配器映射的进度、工具、审批和结果事件 |
| 原生资源与协议转换 | CLI 提供方的 Adapter | 已准入的资源交付和真实支持能力 |
| 内部 HTTP 模型连接与账号 | CLI 提供方 | 提供方自行配置及报告的运行就绪状态 |
| 进程启动、退出、回收 | 现有进程监督与安装服务 | task/session 拥有的资源生命周期 |

位置恢复沿原 attempt 的加密启动记录核对进程与目录身份。macOS 使用内核进程
唯一标识、boot session 与本次执行标记识别原工作，保留退出监视，并通过带进程
版本校验的系统接口停止它。检查期间身份变化时在原期限内重新确认；不能仅凭
PID、一次退出事件或关闭请求认定全部工作已停止。缺少原锁、身份或停止确认时
保留清理未确认，禁止恢复和释放相关状态。

已在 CLI 内执行的工具只报告事件，不能再加入 Peers Runner 的工具队列。
CLI 不支持原生审批时，不展示假审批按钮，也不宣称 Station 可逐次阻止其工具。
模型 usage、finish reason 未被原生协议提供时明确标为不可用，不能填造模型调用结果。

完成任务后的后台 Review 继续由该 Turn 所选的 CLI 执行，使用原生工具通道
访问 Station 的 Memory 与 Skill。ReviewService 保持触发条件、结果记录、
来源追踪、辅助预算与 deadline 的唯一归属；原生适配由现有 Runtime 负责。
不另选 HTTP Review 模型，也不从文本解析工具命令。
CLI 每次后台 Review 启动前扣一次共享辅助预算，整次任务最长 120 秒，
最多执行八次 Memory/Skill 调用。CLI 内部模型循环与重试由提供方管理，
Station 不逐次计数；HTTP Review 仍在每次模型调用前扣共享辅助预算。

Review 关联原 Turn 的执行器 record ID、配置版本及 Actor/Agent 身份，调用时
重新检查授权，并使用原 Turn 已固定的位置，不重新分配工作区。独立的私有
cwd 与 HOME 不读取前台项目规则、原生会话或输入。远端原生通道经同一执行
管道传递有界请求与响应，原工具 Owner 保留请求 ID、取消、授权和调用预算。
原生通道只暴露该 Review 获准的 Memory/Skill 操作，继续由
既有服务执行并返回真实结果。前台已完成的工具只作为复盘证据，不能重放。
原生通道、授权或预算不足时保留具体失败，不以静默跳过代替经验保存。

## 职责与共享管理

<iframe src="/architecture-assets/provider-contract.zh.html?embed=1" title="资源、执行与成果的职责归属" width="100%" height="880" loading="lazy" allowfullscreen style="border:0;border-radius:12px"></iframe>

<details><summary>SVG 版本</summary>

![Model Provider 与 CLI Agent 的职责归属](../provider-ownership.zh.svg)

</details>

管理入口按用户管理的对象区分为“模型连接”和“CLI Agent”。我们的 HTTP
endpoint、模型目录和 API 凭据归模型连接；CLI 的内部模型配置和登录由提供方
负责。现有 Dashboard 登记 CLI 执行器、可用能力和运行准入，复用已有安装、
工作区与进程管理，不增加 CLI → HTTP Provider 引用。

模型连接与 CLI 配置继续使用 `agent_providers` 的原有 record ID、Owner 和 Grant；
执行器身份就是该记录的 UUID。管理和选择入口消费有类型的读取投影，CLI 提供方
的原生模型目录仅作为执行配置的选项，不登记为平台 HTTP 模型。
完整 CLI 的获准选择只分派到 Agent Runtime，由该 Owner 按 `CLIAdapterID`
选择适配器。旧的单次 `Generate` CLI 包装及其 backend 绑定、模型转发不再承接
完整 CLI。保留和退出的具体接入点见 [Integration](integration.md#接入与旧路径退出)。

不创建新的凭据库、授权系统、安装器或进程监督器。资源均沿用显式
`actor` / `station` Owner；资源 Owner 与请求 Actor 分开。管理员用独立且
实时校验的 Dashboard session，Actor JWT 只允许授权消费、个人默认及策略允许的个人管理。

共享模型连接的身份优先；同名共享连接被禁用或拒绝时，不能回退到个人连接。
个人模型连接默认关闭。配置、模型、凭据、Grant 和个人默认保留各自版本约束。
共享秘密不进入读取投影，凭据仍由现有 KEK 加密封套保存。

## 统一 Agent Hooks

Hooks 配置 Agent 在生命周期事件发生时执行的动作。设置入口为“Agent → Hooks”，
统一管理规则、适用 Agent、启停和运行记录。Agent 继承获准全局规则，也可选择
具体规则；系统必需规则由原策略 Owner 管理。共享修改沿 Dashboard 管理权限，
Actor 只操作获准个人配置。

事件名、触发时机和判定含义由 Agent 统一定义。规则按事件、工具名和任务属性
匹配，执行器身份只作为可选筛选条件。配置页展示所选执行方式实际支持的事件及
阻断能力，规则本身保持同一身份和版本。

| 配置 | 含义 |
| --- | --- |
| 事件 | 使用下表的 Agent 生命周期事件名 |
| 匹配 | 按工具名、任务属性筛选；无匹配条件时作用于该事件 |
| 动作 | 执行获准命令、调用获准 HTTP 目标，或执行无工具权限的模型判断 |
| 失败处理 | 可阻断事件显式选择拒绝动作或记录后继续；观察事件只能记录失败与补充上下文 |
| 超时与启停 | 每个动作有 deadline；修订影响后续 Turn，紧急撤权立即阻止后续访问 |

### 事件与触发时机

Session 是可承载多轮输入的 Agent 会话，Turn 是一次用户输入及其后续执行。
创建或实际恢复会话时触发 `SessionStart`；每轮输入触发 `UserPromptSubmit`。
一轮完成保留会话，只有会话真正关闭时才触发 `SessionEnd`。

| 事件 | 何时触发 | 判定影响什么 |
| --- | --- | --- |
| `SessionStart` | 会话创建或实际恢复后、处理用户输入前 | 观察和补充会话上下文 |
| `UserPromptSubmit` | 每轮用户输入进入执行循环前 | 可拒绝本次输入；拒绝后不发起模型或工具调用 |
| `PreToolUse` | 已取得工具请求、实际执行工具前 | 可拒绝本次工具调用；通过后仍须取得有效授权与必要审批 |
| `PermissionRequest` | 本次调用需要审批，提交实际审批请求前 | 可拒绝请求或补充审批上下文；审批决定仍归权限 Owner |
| `PostToolUse` | 工具执行成功、取得结果后 | 观察结果和补充后续上下文，不能撤销已执行动作 |
| `PostToolUseFailure` | 工具实际执行失败、取得错误后 | 观察错误和补充后续上下文；没有执行的拒绝不属于此事件 |
| `PreCompact` | 执行循环准备压缩上下文、压缩前 | 可拒绝本次压缩；无法继续满足上下文限制时明确失败 |
| `SubagentStart` | 子 Agent 已创建、开始处理任务前 | 观察和补充子 Agent 上下文 |
| `SubagentStop` | 子 Agent 准备结束、提交结束状态前 | 可阻止其结束，由该子 Agent 在原预算内继续 |
| `Stop` | 执行循环准备结束本轮、提交完成状态前 | 可阻止正常结束，让原 Turn 继续执行 |
| `SessionEnd` | 会话已关闭时 | 记录关闭原因；不能恢复已关闭会话 |

审批、压缩和子 Agent 事件只在对应行为实际发生时触发。执行结果、成果版本与
Turn 的完成、失败、取消状态沿既有业务事件保存。成果服务的检查与接受沿其原合同
处理。

### 一轮执行的顺序

Turn 准入时先固定执行选择、资源引用及有效 Hook 规则。执行循环随后触发
`UserPromptSubmit`，允许后才把输入交给模型。模型请求工具时，先触发
`PreToolUse`；通过后校验实际授权，需要审批时触发 `PermissionRequest` 并等待
审批决定。只有获准的调用才真正执行工具。

工具成功触发 `PostToolUse`，失败触发 `PostToolUseFailure`。执行循环将真实结果、
错误及获准补充上下文交回模型，再决定是否调用下一个工具或生成答复。
准备正常结束时触发 `Stop`，允许后才提交本轮完成状态。

命令、HTTP 和模型判断沿已有 Capability、网络、凭据及预算边界执行。
模型判断只返回受限判定，不能调用工具或触发自身 Hook。全局规则与 Agent 选择
合成有效快照，固定规则版本、顺序和失败策略；规则解析失败明确返回。
`SessionStart`、`SessionEnd` 使用其会话事件发生时选定的有效规则快照，并记录版本。

下图展示一轮工具成功、无需人工审批的正常路径。会话开始与关闭在该轮之外；
压缩、子 Agent 和异常分支按上表的真实时点触发。

<iframe src="/architecture-assets/provider-hooks.zh.html?embed=1" title="Agent 生命周期与 Hook 触发顺序" width="100%" height="1040" loading="lazy" allowfullscreen style="border:0;border-radius:12px"></iframe>

<details><summary>SVG 版本</summary>

![Agent 生命周期与 Hook 触发顺序](../provider-hooks.zh.svg)

</details>

| 分支 | 后续执行 |
| --- | --- |
| 输入被拒绝 | 保存拒绝原因并结束本次输入；会话保持可用 |
| 工具或审批被拒绝 | 不执行工具，将拒绝结果交回原执行循环；不触发工具成功/失败 Hook |
| 工具执行失败 | 触发 `PostToolUseFailure`，将真实错误交回执行循环，由其决定下一步 |
| `Stop` 阻止结束 | 将理由交回原执行循环，继续同一 Turn；不重复触发用户提交事件 |
| Hook 超时或执行失败 | 按该事件允许的失败策略处理；记录具体错误，不把未执行记为成功 |
| 取消或运行 deadline 到期 | 从任意当前步骤停止所属工作，提交取消或失败状态；正常停止判定不能阻止强制终止 |

执行前判定按固定顺序完成。需要交给后续模型的观察结果在有界等待后进入上下文；
通知动作可用有界队列异步执行，失败留在运行记录。输出限制大小并脱敏，取消停止
所属 Hook 请求与进程，终态写入沿现有事务处理。

### 执行接入与记录

Peers Runner 在自己的执行循环中触发上述事件；CLI Adapter 将原生事件、载荷和
判定回调映射到同一合同。每个动作只分配一个实际执行位置，原生配置是带规则版本
的临时投影，回执关联同一运行记录。只拿到事后 activity 时只支持观察；必需的
同步阻断无法实现时，启动前指出具体规则并拒绝运行。可选规则不支持时明确显示未执行。

统一载荷包含协议版本、事件名、会话及执行身份、事件 ID、工作区引用。
输入事件附用户输入；工具事件附调用 ID、工具名、参数及真实结果或错误；
会话关闭附原因，子 Agent 事件附子会话身份。会话级事件可以没有 Turn，禁止伪造
一个 Turn 关联。原生扩展字段不得覆盖公共字段或包含凭据。

每次调用关联规则 ID/版本、会话、存在时的 Turn/attempt、事件 ID 与动作索引，
保存状态和唯一执行位置。重放只读记录；重复交付不再执行动作。外部 HTTP 通知
传递同一幂等键，执行中断且结果未知时保留“结果未知”，不自动重试有副作用的动作。
当前分支已沿原 Agent Owner 接入 Hook 管理、规则快照、动作账本及两条执行链。
Linux 原生 Journey 已观察到会话级 Hook 和原生工具前审批；所有事件和厂商能力
仍须分别验证，不能把 SDK 或合同测试计作完整产品证明。

## 输入资源：规则、Skills、资料与工作区

资源继续由既有 Agent、Skill、Knowledge、Memory 和 Workspace 服务拥有。
Turn 冻结本次选择的版本资源和授权；工作区文件记录实际观察与使用依据，
保持其可变文件身份。CLI 提供方负责原生接入方式。
HTTP Model Backend 只收到组装后的模型输入，不承担资源库或文件挂载职责。

| 资源 | 真源 | 交给执行器的内容 |
| --- | --- | --- |
| 项目 `AGENTS.md` 等规则 | 获准工作区中的原始文件 | 真实路径、内容摘要及工作区权限，保留目录层级 |
| Agent / Profile 规则 | 既有角色配置 | 本轮冻结的规则版本，通过提供方支持的原生入口交付 |
| Skills | SkillService 的版本与绑定 | `SKILL.md`、references、scripts、assets 的完整选定版本 |
| Memory / Knowledge | 各自既有服务 | 获准的版本引用和本轮选定内容，按需经受控工具读取 |
| Tools / MCP / Connector | 既有 Capability 与 ToolDispatch Owner | 本轮获准能力及受控调用入口，不传授额外权限 |
| 附件、已有成果 | 文件或 Artifact 的版本真源 | 可读取的具体内容引用、类型、大小、摘要 |
| 工作区及输出位置 | Workspace / Capability Owner | 已授权的读写根、资源引用和执行租约 |

设备工作区的摘要绑定规范路径和实际目录身份。原 worker 持有目录句柄，
续租继续校验该目录；native 启动通过原 ResourceRegistry 解析获准引用并保留
同一目录句柄。同路径目录被替换、变成链接或消失时拒绝启动和恢复，不把新目录
当作原项目。只有路径摘要的旧引用不能证明目录身份，须重新取得工作区授权；
已建立的原生会话仍受其原位置绑定限制。

设备整次 CLI 任务沿原签名能力轮询传输，同一请求覆盖原生输入确认、输出字节
和进程退出事实。传输数据绑定原始 attempt、设备、租约及资源引用，不生成
ToolCall。原 Runtime Manager 只在执行期间保留双向各一块有界缓冲，确认后释放
字节；输出在原消费者处理完成后确认。轮询不等待原生 stdin 或模型输出处理，
续租不受慢管道阻塞。任务结束或连接丢失后移除临时通道，恢复仍由原会话槽和
attempt 的恢复记录负责。重置和删除读取原 fence、HOME 与位置来源，使用原
设备当前持有的同根授权；配置失效不阻止回收，也不允许改用其他目录。

Desktop 由原 ActiveWorker 持有本次 helper、目录和读写线程，整次任务不占用
ToolCall 执行槽。启动在原租约门内校验授权；Unix 子进程通过已打开目录进入
cwd，Windows 持有禁止替换目录的句柄。输入真正写入后才确认，停止、撤权或
连接丢失时先关闭输入，使原 CLI 进程 Owner 回收子进程，再等待 helper 与
读写线程结束。Windows 的原 CLI Owner 先将暂停进程的实际启动身份写入加密
记录，再通过 helper 私有诊断管道交接同一个原生 Job。Desktop 在原租约门内
核对创建时刻、原生 Job 与 helper Job 的成员关系，持有句柄后确认交接，
CLI Owner 才恢复用户代码。取消、过期及重复交接不能恢复执行。原 ProcessTree
保留两个 Job，查询活动进程数归零后才确认进程回收；管道取消绑定实际读写线程
的句柄，取消监视器随管道结束并汇合，不能取消同一线程随后进行的文件写入。
Go 同时在原恢复记录中固定停机确认文件的实际身份，将该文件句柄和加密确认
内容交给原 Desktop 进程 Owner。该 Owner 在两个 Job 归零、所有管道线程结束后
才写入并刷盘，然后释放句柄。恢复核对同一文件身份、原启动记录摘要及确认内容；
空文件、被替换文件和未完成写入均不能证明停机。该确认只证明所属进程已停，
daemon 与临时目录仍由原恢复流程分别处理，最后向原 reset Owner 提交完整回执。
进程回收失败不能上报成功退出。
有活动管道时缩短原轮询间隔，空闲时恢复原间隔。开发、安装和发行构建准备
同一个 Go helper，并按 Cargo 实际目标校验二进制；CLI 安装和私有运行状态
仍归原安装与进程服务。

Windows 的 npm 安装复用原 Node、包安装与激活流程。安装器校验官方 ZIP 摘要，
在持有的 staging 目录内解包，再读取包的原始 `bin` 声明。原激活文件只指向
共享 Node 与不可变安装版本中的 JavaScript 入口；运行前转成结构化参数，
不经过 npm 的 `.cmd` 或 PowerShell 脚本。安装与版本探测沿原进程 Owner，
失败回滚恢复同一激活文件，取消先汇合进程与进度管道，再删除 staging。
Unix 保留既有 wrapper 与 current 链接，Windows 不另建 current 指针。
Windows 源码与常驻回归用例已编译，实机安装和厂商执行仍待证明。

项目文件保留原有规则，不被 Runtime 改写成一份全局 `AGENTS.md`。
Profile 规则通过提供方的原生指令入口交付；需要文件投影时使用明确的私有路径，
记录来源和版本，不能覆盖项目文件。不同来源的优先级由显式约定及原生协议表达；
无法满足约定时返回具体冲突，不随意拼接或按同名替换。

Codex 与 TRAE 的本轮身份、策略和配置规则通过原生 `developer_instructions`
交付，保留来源、版本、正文摘要和原始顺序。执行器的全局提示同样先进入本轮
ContextLedger，不能只在首轮正文前插入。原生会话恢复时重新交付当前选择；
没有选定规则时显式清空该指令项。项目规则仍按提供方原有目录层级发现，
Memory、Knowledge、工作区引用和附件作为本轮资料交付，不取得开发者指令优先级。
启动参数不能覆盖本轮指令配置；适配器无法表达所需优先级或原生参数容量不足时，
在启动前明确拒绝，不截断规则。实际权限仍由原 Capability 与审批合同决定。

Skill 是带资源的包。只传 `SKILL.md` 正文不能等同于交付完整 Skill；
脚本仍受实际执行权限约束，安装或读取 Skill 不自动授予命令、网络或写入权限。
CLI 提供方的内置 Skills 仍由提供方管理，不自动导入 Peers Skill 库。
提供方必须区分自身内置能力与本轮交付的 Peers 资源，报告实际可用范围。
Codex 与 TRAE 的完整包投影使用原私有目录和目录句柄链接。Windows 使用相同
原生目录，文件权限按实际 DACL 检查；缺少系统符号链接权限时，在启动前明确
拒绝所需包。源码支持和包已写入均不代表厂商实际载入，Windows 原生载入仍待验证。

CLI 的 `AGENTS.md` 搜索规则、Skills 目录、资源下载和原生协议由提供方 Adapter
实现。我们交付授权引用与可读字节，核对交付回执；原生协议能回读实际载入内容时
再记录载入依据。已复制文件、已发送文本、实际载入和真正执行是不同事实。
缺少回读能力不能宣称资源已被模型采用。

Peers 的 Tools/MCP/Connector 沿既有 Capability 授权与 ToolDispatch 调用；
提供方按真实支持能力接入该入口，不复制工具目录和凭据。CLI 原生工具仍由 CLI
执行和报告，不能回送到 Peers 再执行一次。
CLI 在发送 Peers 工具请求前询问通道使用时，Adapter 只确认本次已注册通道、
原生 Turn 内唯一待发送的工具及原始参数；工具审批、预算与执行继续由 ToolDispatch
决定。通道握手不保存会话或永久信任，也不能代答其他服务器或要求用户输入的表单。

## Artifacts：原生输出进入同一成果链

<iframe src="/architecture-assets/journey-agent-resources.zh.html?embed=1" title="CLI 资源交付与成果回收" width="100%" height="1040" loading="lazy" allowfullscreen style="border:0;border-radius:12px"></iframe>

<details><summary>SVG 版本</summary>

![CLI 资源交付与成果回收](../provider-resources.zh.svg)

</details>

CLI 提供方回报文本、执行事件和明确的输出引用。工作区文件是执行产物；
被选为成果的文件经现有 Artifact 服务接入后，才有稳定的成果身份和版本。
普通文件改动不自动变成成果，控制台一句“已生成”也不证明文件存在。

资源图展示支持原生会话的首次执行：先固定 Turn 身份、资源快照和待建立绑定，
核对资源准备与授权，再提交输入。原生会话事件在启动后返回时补入 ID；
预建会话是提供方的可选能力。图中在原生执行结束后回收成果，再提交 Agent Turn
的完成状态；提供方在执行中给出稳定输出引用时，也可提前回收。
取消可发生在任意阶段，立即停止所属工作并保留已有记录和成果。
临时投影清理不得删除仍用于原生会话恢复的资源。

Runtime 核对输出所属 task、turn、工作区和读权限，通过实际资源 Owner 读取
字节或获准对象，检查路径、大小和摘要，再交给现有 Artifact Owner 注册。
提供方无法给出可读内容时保留“未回收”状态，不能生成空壳成果卡片冒充成功。

已有 `TurnArtifact` 保存文件变化、Diff、locator 和来源；已有
`LogicalArtifactService` 保存逻辑成果、不可变版本、反馈、检查和接受。
两类对象按真实关联连通，不为 CLI 再建一份成果库。Peers Runner 的输出也走
同一条成果接入链。

| 输出 | 接入规则 |
| --- | --- |
| Markdown、文档、代码 | 保存真实正文或对象引用及来源，修订产生新版本 |
| HTML 与相关图片、样式等资源 | 入口与依赖绑定同一成果版本，预览不能偷读可变工作区 |
| PDF、图片及其他二进制 | 沿既有文件/对象通道保存获准字节；按已支持能力查看或下载 |
| Diff、命令输出、日志 | 保留执行与变化证据；只有被明确选为交付结果时才登记为成果 |

成果版本关联 task、conversation、turn、来源资源和内容摘要。查看、下载、
反馈、检查、接受及后续轮次引用同一版本。CLI 退出成功不等于成果通过检查；
用户接受也不能只由提供方的“完成”事件推断。

清理只删除所属运行的临时投影、缓存和进程资源。任务工作区、用户原始文件及
已回收成果按各自 Owner 的保留规则处理；取消不能顺带删除用户数据。
通道中断后的回收使用原始启动记录：TurnAttempt 保存加密的恢复能力，
实际启动端保存认证过的进程身份、原程序与私有环境。reset fence 固定这些
引用，沿原位置回收；不从当前配置重新找程序、不分配替代工作区，也不按进程名
或未经证明的 PID 清理。原 Owner 先持久化停止回执，再允许位置端删除所属状态，
重试复用已确认的停止事实。启动身份缺失或记录损坏时保留现场。
当前分支已接入完整选定资源、原生文件与 HTML 依赖回收、不可变版本及重取入口。
相关合同和拒绝路径已有增量检查；本机原生 Journey 的文件查看、下载重开、
修订与 HTML 预览尚未全部执行成功，成果闭环仍需产品证明。

## 失败与生命周期

运行沿用 Agent 的 Turn 准入、并发和预算限制，不创建无限排队或另一套调度。
HTTP 模型输入遵守已准入的 context window、附件大小和调用 deadline；超限明确拒绝。
原生执行沿用 task/session deadline 和工作区限制。事件按执行内的顺序号写入
同一持久流，重放按事件身份去重；SDK 的顺序与 ACK 约束限制未消费事件，
消费者失败或持续阻塞时取消所属运行，不把模型 delta 或原生事件无限缓存。

| 情况 | 处理 |
| --- | --- |
| HTTP 单次模型调用失败 | 按该调用的错误与重试策略返回，不切换到 CLI Agent |
| CLI 退出、断流或协议错误 | 保留已收到的事件，标记当前执行失败，不自动重跑可能已产生副作用的整轮任务 |
| 原生 session 不存在或 resume 不可用 | 返回明确的恢复失败；新建会话必须是显式操作 |
| 必需资源不支持、不可读或授权失效 | 启动前拒绝；后续读取重新校验，不按同名文件或其他 Skill 替代 |
| 原生成果引用不可读、越界或摘要变化 | 不提交成果版本，明确标记未回收或冲突，保留可核对的执行记录 |
| 取消或关闭 | 停止拥有的请求、CLI 进程及子进程，清理临时投影，保留任务资源和已回收成果 |

共享安装保持不可变版本和原子激活。私有 HOME、配置、cache、tmp 和工作区
属于 Actor 与运行/session，发现操作也使用同一隔离规则；目录隔离不是 OS sandbox。
原生 session 按适配器协议保留可恢复状态，不能在每轮结束后无条件删除。
TRAE 等由运行启动的 daemon 必须在所属资源关闭时被停止。

现有 [Managed CLI Installation](../provider-managed-cli-install.md) 保持安装、
二进制解析和私有环境的唯一合同；[Provider Control Plane](../provider-control-plane.md)
保持鉴权、凭据和共享资源管理的唯一合同。本次改变执行职责，不复制这些机制。

## 客户端与验证边界

Desktop、Mobile 和 Applet 通过 Station 消费获准资源。Agent 会话在同一列表中
选择 HTTP 模型或 CLI 执行配置；Applet 单次 `ai.chat` 使用
Station QuickCompletion 的模型调用合同，不能隐式启动完整 CLI Agent。

两条执行链均使用既有 Agent 事件与 Session epoch。客户端不持推理凭据、
不本地安装 CLI、不创建 app-global 模型配置。后台共享管理只挂载当前编辑对象。

设计验证应证明：独立 HTTP 插件只实现最小接口也能调用配置模型；CLI 的多次
模型/工具动作只对应一个 Agent Turn；项目规则与完整 Skill 资源按冻结版本交付，
不覆盖原始文件；原生恢复保留同一 Conversation；工具不会被重复执行；
CLI 不依赖我们的 HTTP 模型连接；真实成果可回收、查看、修订和重新引用，
越界或未回收结果不会被伪装成成功；切换后旧 Turn 不串入新执行，原生会话不串用；
同一 Hook 规则在两条链的实际触发位置一致，重复事件不重复执行，
必需拦截不支持时明确拒绝，取消和结果未知不会被伪装成成功。
这些是完整执行接入的证明条件。合并后的实现已有同一获准目录、带版本校验的
个人默认、Topic 覆盖，以及 Turn/attempt 对原 Provider、模型和准入快照的冻结；
排队与重试继续使用原选择，不由后来修改的默认替换。完整 CLI 现按原 record ID、
CLIAdapterID、目标和配置版本进入 Agent Runtime，内建与独立 Runtime 插件共用
原生任务与取消合同；旧 Generate/backend 转发链已退出。原生目录仅投影执行
选项，无目录或 HTTP context window 时仍可选择获准配置；显式模型 ID 与受限
授权保持对应。

当前分支已在原 Conversation Owner 内实现多执行器绑定与恢复、资源交付、
原生审批和多类型成果接入；Hook 管理与执行仍复用原权限、工具和动作账本。
后续完成同一 Linux 原生 Journey 的切换、成果、所选 CLI Review、重启、
取消、reset 与撤权证明，并修复实际失败。macOS/Windows 的源码和编译检查
不能代替实机证明；本轮按用户选择在本机 Linux 验收，其他平台保持未验证。
原默认、权限、资源库与会话服务继续是唯一 Owner。

相关字段、源码接入点和决策分别见 [Data Model](data-model.md)、
[Integration](integration.md) 和 [Decisions](decisions.md)。
