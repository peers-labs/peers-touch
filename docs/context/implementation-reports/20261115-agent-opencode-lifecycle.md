# Peers-Touch 与 OpenCode：Agent 全生命周期源码对比

> 研究日期：2026-11-15  
> 文档性质：固定版本的源码研究报告；不构成已接受的架构设计或执行计划。  
> Peers-Touch：`peers-agent` worktree，`feat/peers-agent`，`78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。  
> OpenCode：`dev`，`024a1462f55aa64243b859729b2d0816b42b17e3`。  
> 证据附件：[源码索引](./20261115-agent-opencode-lifecycle.sources.md)、[含源码摘录与文件 SHA-256 的证据集](./20261115-agent-opencode-lifecycle.sources.json)、[引用与源码完整性核验](./20261115-agent-opencode-lifecycle.verification.json)。  
> 验证边界：完成源码调用链、配置、协议、测试实现的交叉核查；未运行产品级 Agent Journey、同题性能对照或本报告提出的基准实验。

阅读导航：[核心结论](#decision) · [能力矩阵](#matrix) · [模型与执行](#execution) · [扩展与 MCP](#extensions) · [浏览器](#browser) · [记忆](#memory) · [根因](#causes) · [改进路线](#roadmap) · [同题实验](#benchmarks) · [证据边界](#limitations)

<a id="decision"></a>

## 1. 结论与决策摘要

**当前 Peers-Touch 已经拥有相当完整的 Agent 业务与治理基础，但在“模型拿到能力、组合能力、得到有效反馈、遇到中断继续完成工作”的执行连续性上，OpenCode 的源码实现更连贯。** 差距不能准确概括为“我们没有工具、记忆、任务或浏览器”。这些能力多数已经存在。更关键的问题是能力的生产可达性、模型协议覆盖、反馈形态和恢复语义能否共同形成一个可用闭环。[P01] [P05] [P08] [P16] [P30] [O06] [O07] [O17] [O33]

Peers-Touch 的优势集中在另一组能力：Actor 所有权明确的 Agent 定义、版本与依赖绑定、冻结的运行权限、跨 Client/Station 的执行凭据、持久用户决策、记忆候选审核、Skill 资源版本、产物采用与评测证据。这些结构适合把 Agent 作为可管理、可协作的产品对象。OpenCode 在本次核查的核心路径中，没有同等形态的业务治理聚合；它更擅长把开发者的当前意图直接转成模型驱动的工作流。[P21] [P22] [P24] [P28] [P43] [P45] [P51] [P53] [O25] [O39]

因此，追赶方向应该是**保留现有权限和证据边界，补齐实际执行链**。若直接复制一个更自由的本地循环，可能提升局部演示效果，却造成 Station 准入、设备授权、模型声明和副作用回执之间的第二套真源。若继续只增加表单、状态和校验，又会扩大“看起来具备能力，实际不能完成任务”的距离。

### 1.1 对当前实力最有解释力的六个差距

| 差距 | 源码事实 | 对用户的直接影响 | 判断边界 |
|---|---|---|---|
| 默认工具图存在断点 | 有委派执行基础设施，但默认 Tool Registry 没有注册 `delegate_task`；本地 Static/HTTP Plugin 执行器也未进入所查默认受治理调用链 | 用户配置和代码中存在能力，不代表模型能自主使用 | 高置信静态判断；具体部署可另行注入，不能外推为所有环境 |
| 原生模型适配不对等 | Peers 的 Anthropic Messages 路径未携带工具定义；默认目录也没有宣称 Claude 原生工具能力 | “接上 Claude”与“用 Claude 驱动本机文件、终端、浏览器”是不同结果 | 明确代码事实；不等于外部 Claude CLI 无工具 |
| 模型描述与用户授权不一致 | Desktop FullAccess 已允许任意 executable argv，但所查模型 `local_shell_exec` schema 仍有命令枚举与 allowlist 描述 | 用户开启完整访问后，模型仍可能认为不能使用需要的构建工具 | schema 不一致已确认；实际拒绝点及概率需运行验证 |
| 有截图动作，缺少模型视觉反馈 | Peers 浏览器 screenshot 工具返回字节大小、时间、会话和 tab 元数据；OpenCode 返回可进入模型上下文的图像内容 | 用户看得见页面，不意味着 Agent 能看见截图并据此修正行为 | 该工具边界明确；不否定其他附件路径的图像能力 |
| 压缩缺少同等持久窗口 | Peers 确实执行 LLM 摘要，但所查主路径将摘要用于当前内存消息；后续加载仍读取全部未删除历史 | 长会话可能重复处理旧历史，恢复后的有效上下文不够稳定 | 高置信路径推论；未测重复压缩次数与费用 |
| 组合、恢复和扩展机制较分散 | OpenCode 有 Code Mode、流中工具并发、后台子会话、持久 inbox、进程 daemon 和统一扩展 Hooks | 复杂任务需要的人类接力和重复模型往返更少，源码上有更强支撑 | 属结构比较；成功率、延迟、费用尚无同题实测 |

依据：默认可达性 [P01] [P05] [P12] [P20] [P26]；模型与 schema [P14] [P39] [P40]；截图 [P16] [O33]；压缩 [P06] [P07] [O14] [O15]；组合与恢复 [O06] [O07] [O08] [O18] [O22] [O26]。

### 1.2 需要保留和发挥的能力

第一，Peers 的权限不是一个“工具是否允许”的布尔值。运行准入把 Agent 版本、Provider/Model、能力、绑定资源和 readiness 组成冻结权威，设备执行再通过回执和恢复凭据收敛结果。这个边界比单机工具循环复杂，也有实际价值；它应该成为新能力的共同入口。[P03] [P21] [P22] [P51]

第二，Peers 的记忆和 Skill 具有产品级管理深度。记忆可以经历提取、审核、信任与采用，Skill 可以维护不可变资源和版本。OpenCode 的指令、历史、文件和 Skill 也能形成持续上下文，但本次未找到同等内置的受治理长期记忆聚合。Peers 在此具备差异化基础，缺口主要在检索质量、自动生命周期接入和真实收益验证。[P27] [P28] [P29] [P30] [P31] [P32] [O23] [O39]

第三，Peers 的 Task、诊断和产物模型能够表达“任务完成后如何确认这个结果属于哪次执行、哪些字节、哪个版本”。OpenCode 的会话快照、文件回滚和执行事件则更贴近开发工作本身。前者适合团队交付与可追溯采用，后者适合快速试错。两者可以在同一产品中兼容，但不能把新增业务字段当成执行能力提升。[P43] [P44] [P45] [O06] [O40]

### 1.3 本报告不支持的结论

- 不支持“OpenCode 全面领先”或一个无实测依据的总分。
- 不支持“Peers 没有自动压缩、文件工具、客户端 MCP、浏览器工具、动态 Skill”。
- 不支持“OpenCode 只是客户端循环，没有服务器任务恢复”。
- 不支持“OpenCode 子 Agent 无限递归”或“Permission Hook 能覆盖显式 deny”。
- 不支持“任一方已经内置完整的操作系统级 Computer Use”。
- 不支持把仓库历史 Acceptance 报告、测试文件存在或函数名叫 `WithRetry` 当成当前产品成功证据。

这些边界在下文逐项给出源码依据。

## 2. 研究口径、证据等级与可复核方式

### 2.1 比较范围

研究对象是两个固定源码快照中的 Agent 生产路径，包括 Agent 定义、模型适配、任务执行、工具、扩展、会话交互、浏览器、记忆、权限、恢复和交付证据。Peers 重点核查 Station Agent subserver、Desktop Rust 能力执行器、React 会话与工作台、共享 Agent 协议；OpenCode 重点核查 Core、Schema、Plugin SDK、GUI Plugins、Browser Plugin 及对应测试。

不比较 Applet 产品，不比较社交/联邦平台整体，不比较市场规模、定价、组织实力或未来路线宣传。Desktop 源码存在某能力不自动证明 Mobile 已有相同能力；通过外部 MCP 或 CLI 理论上能增加某能力，也不自动记为内置完成。

### 2.2 证据分层

| 标签 | 本报告含义 | 示例 |
|---|---|---|
| 源码确认 | 调用入口、实现与结果边界可以直接对应 | Anthropic 请求体没有工具参数；浏览器截图返回元数据 |
| 路径推论 | 由多个代码位置构成的行为推论，未在真实运行中观察 | 当前主路径未注册委派；后续回合可能重复压缩旧历史 |
| 未发现 | 在明确核查范围内没有找到接入证据 | 通用 OS Computer Use、已部署 A2A Agent 联邦 |
| 待实测 | 需要统一任务、模型、环境和故障注入才能判断 | 首次成功率、平均干预次数、长会话成本、MCP 兼容率 |
| 建议 | 根据差距提出的改进方向 | 持久压缩窗口、统一扩展生命周期；未获实施批准 |

本报告的一手材料是仓库源码。调用者、实现者、协议、测试互相印证，可以增强调用链判断，但它们仍属于同一产品实现，**不是三份独立的真实运行实验**。没有为满足来源数量而把同一事实重复包装。111 个证据条目是可定位的研究切片，既包含不同文件，也包含同文件的不同关注点；不把条目数当成覆盖率或质量分数。

### 2.3 “支持”必须拆成四个层次

1. **对象可表达**：协议或配置能写出这个功能。
2. **生产可达**：运行装配、注册、准入和客户端能力链实际连接。
3. **执行能闭环**：模型能发起、拿到有效结果、失败后继续或正确终止。
4. **产品已证明**：在当前源码和真实环境中完成用户 Journey。

例如，Peers 有 `DelegationService` 说明第一层和部分执行器存在；默认 registry 未注册 schema，则不能跳到第二层。浏览器能截到图，若模型只收到字节数，则尚未完成视觉执行闭环。历史测试有绿色结果，也不能替代第四层的当前证明。[P01] [P05] [P13] [P16]

这套口径也约束 OpenCode。Browser Plugin 接入 Builtin，不代表没有 Desktop attachment 时能启动浏览器；Code Mode 的 VM 限制不代表底层 shell 已被操作系统沙箱隔离；进程重启恢复是 at-least-once，不代表所有外部副作用 exactly-once。[O07] [O18] [O34] [O45]

### 2.4 源码快照与链接

正文使用 `[Pxx]` 指向 Peers 证据，`[Oxx]` 指向 OpenCode 证据。源码索引提供路径、精确行范围、提交、文件 SHA-256；JSON 还保存相应摘录。Peers 使用仓库相对路径，OpenCode 使用固定提交的 GitHub 链接；OpenCode 当前本地文件可以用相同相对路径核对。链接可达性不是本次网络验证内容，摘录与哈希用于降低远端链接变化的影响。

对于“未发现”的判断，必须同时阅读列出的生产装配边界和正文说明的检索范围。它不是某一行能直接证明的全仓库否定命题。未来发现新注册入口、特定构建标志或部署注入，应据此修订判断。

## 3. 生命周期拓扑与名词映射

### 3.1 Peers-Touch 的执行拓扑

以下图表达运行职责；共享 Proto 是合同来源，不是运行请求的中转层。

```mermaid
flowchart LR
    U[用户与 Desktop 会话] --> S[Station 会话与 Turn 准入]
    S --> A[冻结 Agent / 模型 / 能力 / 资源]
    A --> T[TaskRun / Turn / Attempt]
    T --> P[Provider 或 External Runtime]
    P --> G[工具提案与执行分派]
    G --> N[Station 工具 / MCP / Sandbox]
    G --> D[Device Inbox]
    D --> C[Desktop 能力执行器]
    C --> R[副作用回执 Ledger]
    R --> T
    N --> T
    T --> E[消息 / 事件 / 诊断 / 产物]
    E --> U
```

生产装配集中在 `agent.go`：创建记忆、Skill、Prompt Assembly、Provider、Admission、Tool Registry、外部运行时、Turn 和任务服务，再建立彼此依赖。[P01] 这种模式有利于追踪权威归属，也意味着“新建一个执行器”尚未完成能力接入：必须能经过模型定义过滤、运行权限、资源绑定和实际执行路由。

Client/Station 分离使 Peers 可以让远端模型在明确授权下使用本地能力。代价是每个环节都需要处理身份、版本、在线状态、恢复和结果收敛。这个架构成本应该纳入产品可用性判断；不能要求用户自行理解所有内部状态后才能完成普通任务。

### 3.2 OpenCode 的执行拓扑

```mermaid
flowchart LR
    U[CLI / GUI 用户] --> I[Session 输入与持久 Inbox]
    I --> C[Managed Server / Session Coordinator]
    C --> L[Session Runner / Model Step]
    L --> P[Provider 适配与 Request Hooks]
    P --> T[流式 Tool Called / 工具 Fiber]
    T --> X[工具 / MCP Pool / Code Mode]
    T --> D[Process Daemon / Persistent PTY]
    T --> B[Desktop Browser Plugin / CDP]
    X --> H[消息 / 历史 / 快照 / SQLite 状态]
    D --> H
    B --> H
    H --> L
    H --> U
```

OpenCode 当前源码包含管理式服务器、持久执行 claim、inbox、进程 daemon 和 Desktop 浏览器桥接，不应继续用“纯本机 CLI 的临时循环”描述它。[O05] [O07] [O08] [O21] [O48]

模型执行与工具状态使用 scope、事件与 Fiber 协同。工具调用事件一旦完整出现即可启动本地执行；工具执行和 Provider stream 保留各自顺序，最终 Step 结算受到取消保护。[O06] 这种组织减少了模型层与执行层之间的空隙，但也依赖插件、Permission 和工具实现正确处理副作用。

### 3.3 Task、Turn、Step 不是一一对应关系

| 用户关心的语义 | Peers-Touch | OpenCode | 比较时的注意点 |
|---|---|---|---|
| 一个长期对话容器 | Conversation 与消息/事件 | Session 与消息/parts/history | 名称不同不决定能力 |
| 一次用户意图的执行 | Turn，与 Chat TaskRun 根执行关系 | Session execution/turn，由 coordinator 管理 | 比较准入、取消、恢复，而非是否有 `Turn` 类 |
| 一次模型尝试 | Attempt、Provider Call、ExecutionStep | Assistant model step、retry attempt | 单次尝试与整个用户任务应分开计费、诊断 |
| 用户管理的任务卡 | `AgentTask` 手动生命周期 | 无同形业务任务卡核心聚合 | 任务卡不能自动算作自主执行 |
| 多节点业务协作 | Collaboration Task / 编排节点与 Gate | 子 Session、Goal 等组合 | DAG 与后台子 Agent 是不同机制 |
| 对话内清单 | 持久 Todo 工具 | Todo 工具 | 都不是完整任务调度器 |
| 长期自主目标 | 定时 Job/编排等现有入口 | Goal 通过 idle hook 继续推进 | Goal 的停止条件和重启语义需要单独比较 |
| 待执行输入 | Turn 队列与 amend | durable inbox、steer/queue-next | 排队与修改正在执行的意图不是同一能力 |

Peers `task.proto` 明确把 Agent Task card 定义为手动生命周期。[P10] ChatTask 则是执行恢复的根，存在检查点与持久 outbox。[P08] 编排另有节点恢复机制。[P11] Todo 是会话中的清单数据。[P35] 将这些名字全部汇总成“我们有 Task”会掩盖它们是否相互驱动。

OpenCode 则把大量行为归入 Session。`SessionRunCoordinator` 同一 Session 串行推进，多个 Session 可以并行；这不是“没有 task runtime”，而是选了不同的聚合边界。[O05] 判断谁更强，应问“新消息、工具结果、用户回答、子会话结果如何进入下一次模型调用”，而不是数对象种类。

<a id="matrix"></a>

## 4. 同口径能力矩阵

矩阵中的“已接入”只表示本次源码能追踪到生产路径；**所有行均未获得本次真实产品验收证明**。“部分”表示具体边界在单元格内列明；“未发现”受第 2 节范围限制。两侧使用同样标准。

| 维度 | Peers-Touch 当前源码 | OpenCode 当前源码 | 差距及证据 |
|---|---|---|---|
| Agent 身份与管理 | 已接入：Actor 所有权、共享、版本、依赖打包 | 已接入：配置/transform 注册，primary/subagent/all | Peers 管理深；OpenCode 执行定制灵活 [P02] [P52] [P53] [O01] [O02] |
| 系统提示与运行策略 | 已接入：类型化提示、Prompt Assembly、冻结权威 | 已接入：agent/request/Hook 转换、Plan 插件 | Peers 偏稳定合同；OpenCode 偏可编程策略 [P29] [P51] [O04] [O13] |
| 原生模型工具协议 | 部分：OpenAI-compatible/Ollama；Anthropic 原生未携带 tools | 已接入：多 Provider 原生适配与请求转换 | Provider 数量不能代替协议能力 [P39] [P40] [O12] |
| 模型重试 | 部分：分类、凭据与 overflow 恢复；若干错误直接返回 | 已接入：退避、jitter、retry-after、类型化重试窗口 | 对暂时失败的持续执行不同 [P04] [O11] |
| 执行持久性 | 已接入：TaskRun/Turn、outbox、checkpoint | 已接入：SQLite claim、inbox、restart sweep | Peers 中断 LLM turn 不盲目回放；OpenCode at-least-once 恢复 [P08] [O07] |
| 输入排队与中途引导 | 部分：队列、首次 dispatch 前 amend | 已接入：steer 和 queue-next，持久输入 | OpenCode 更能表达执行中纠偏 [P09] [O08] |
| 上下文压缩 | 已接入算法；持久有效窗口未找到同等主路径 | 已接入：后台/原生压缩、持久边界 | Peers 需补恢复后的上下文连续性 [P06] [P07] [O14] [O15] |
| 文件读写与编辑 | 已接入：工作区本地工具与结果回执 | 已接入：工具管道与文件快照/回滚 | Peers 并非只有聊天；文件级开发恢复 OpenCode 更贴近工作流 [P14] [O17] [O40] |
| Shell | 已接入：Standard 与 FullAccess；argv 执行 | 已接入：命令字符串、后台通知、daemon | Peers 模型 schema 与 FullAccess 有错位 [P05] [P14] [P15] [O20] |
| 交互终端 | 部分：PTY/沙箱终端和元数据，通用模型控制工具未注册 | 已接入：persistent PTY 与进程生命周期 | 终端 tab 不等于 Agent 能持续读写同一 shell [P19] [P20] [O21] |
| 工具程序化组合 | 未发现同等原生 Code Mode | 已接入：受限 VM、catalog、嵌套工具分派 | OpenCode 有减少跨模型回合的机制 [P05] [O18] [O19] |
| 子 Agent | 部分：执行器/限制存在，默认委派 schema 不可达 | 已接入：命名 Agent、后台子 Session、深度限制 | Peers 首先是接线问题；OpenCode 也非无限递归 [P12] [P13] [O22] |
| 业务协作编排 | 已接入：节点与 Gate 恢复 | 已接入不同形态：Session/子 Agent/Goal | 不能以 DAG 的存在直接推断自主协作效果 [P11] [O09] |
| Skill | 已接入：索引/正文、动态管理、不可变资源版本 | 已接入：目录/URL/内置资源、lazy load、transform | Peers 治理深；OpenCode 外部接入连贯 [P27] [P28] [O23] [O24] |
| Station/Client MCP | 已接入两侧执行；连接生命周期部分 | 已接入：pool、SDK、动态工具、资源/提示等 | 协议与会话深度差距明显 [P23] [P24] [P25] [O29] [O30] [O31] |
| Plugin 运行时 | 部分：Static/HTTP 本地 manifest；默认治理链未接通 | 已接入：本地/npm/内置、SDK、scope、reload | 插件功能和可扩展框架不是同一层 [P20] [P26] [O25] [O27] [O28] |
| Agent Runtime Hooks | 部分：窄 MemoryProvider 接口；非通用扩展总线 | 已接入：model/session/permission/shell/tool Hooks | 开发宿主 Hook 安装不能记作产品运行时 Hook [P33] [O13] [O26] |
| 浏览器动作 | 已接入：CDP、snapshot/click/fill/submit 等 | 已接入：Desktop CDP 与更完整动作/诊断 API | OpenCode 动作和观察配套更深 [P16] [P17] [O32] [O34] |
| 浏览器视觉回路 | 部分：截图工具结果为元数据 | 已接入：图像内容回到模型 | Peers 关键反馈断点 [P16] [O33] |
| 通用 OS Computer Use | 未发现内置统一 observe/action/verify 链 | 未发现内置统一 observe/action/verify 链 | 两者浏览器能力均不能外推为全桌面控制 |
| Web Fetch/Search | fetch 已接入；不等同通用搜索 provider | fetch/search 已接入，搜索可插件化 | Peers 公网读取与浏览器也要分开 [P38] [O42] [O43] |
| User Asks/Form | 已接入：问题/选项、持久决策与 revision/hash | 已接入：多问题、多选、自由输入、通用 form | Peers 决策持久性强；OpenCode 表达力强 [P34] [P58] [O35] [O36] |
| Todo | 已接入：持久会话清单 | 已接入：会话清单工具 | 都需核对真正完成的产物 [P35] [O37] |
| 会话动态 UI | 已接入专用卡片与固定工作台；通用生成组件未发现 | 已接入 GUI contribution registries；任意模型 HTML 会话执行未确认 | OpenCode 可扩展 UI 更强；不能等同动态可执行 HTML [P36] [P37] [O38] |
| 长期记忆 | 已接入：审核、版本、检索、Prompt snapshot | 已接入指令/历史；同形语义记忆治理未发现 | Peers 明确优势基础，召回效果待验证 [P29] [P30] [P31] [O39] |
| 定时/持续工作 | 已接入：scheduled job 共享准入 | 已接入：opt-in schedule、leader lease、Goal | 两者均须尊重不同续跑与授权边界 [P46] [O09] [O44] |
| 权限与跨设备副作用 | 已接入：冻结权威、设备本地授权、receipt recovery | 已接入：显式规则、ask、Hook、执行 scope | Peers 边界更细；OpenCode 显式 deny 同样不可覆盖 [P21] [P22] [P51] [O41] |
| 交付与评测 | 已接入：Evaluation 聚合、诊断、产物版本/检查 | 已接入：运行事件、文件快照、行为测试 | 治理证据与任务成功必须共同测量 [P43] [P44] [P45] [O40] [O49] |

## 5. Agent 定义：管理对象与可编程执行策略

### 5.1 Peers-Touch 的定义能力

Peers Agent 包含持久身份、类型化配置以及模型、effort、thinking 等运行相关字段。CRUD 根据 Actor 所有权和共享关系区分可见与可修改范围。[P02] [P53] 这比“一个 Markdown prompt 名字”更适合作为团队、权限和发布的产品对象。

更重要的是，Agent 配置没有被当成任意工具开关集合。工具能力、绑定资源、版本与 readiness 由对应服务管理，运行时再恢复并冻结权威。[P03] [P51] 从产品语义看，这是“用户定义 Agent 的意图”与“运行环境允许它执行什么”的分离，避免导入一个 Agent 包就自动取得本地执行权限。

`AgentPackageService` 已有 import/export 结构，包含 Agent 身份和依赖绑定。涉及本地资源时，导出/导入并不虚构资源已可用，而是明确保留未解析依赖。[P52] 因而可以说 Peers 有可移植 Agent 包基础；不能说一个包天然自包含、跨机器免配置运行。

### 5.2 OpenCode 的定义能力

OpenCode 使用 Agent registry 和 transform，定义中有 system/model/request 配置和 primary/subagent/all 模式。[O01] [O02] Builtin Build、General、Explore 有不同默认权限和角色定位。[O03] 这些定义不以账户共享和资源审核为中心，而是服务当前执行方式。

Plan 模式值得关注：它通过实际 Hooks 改变会话行为和工具约束，不只是提示词里写“先做计划”。[O04] 用户或插件能对 Agent registry、模型请求、会话阶段施加一致修改，因此定义可以触达运行机制。

这组能力的实际收益是：定义一个“只读调查 Agent”或“按项目约定进行实现的 Agent”，可同时约束默认模型、可用工具、输出行为和会话推进。Peers 当前定义更容易表达身份、版本和资源关系，对通用运行策略的插件化改写较少。

### 5.3 差距与补齐方向

Peers 无需把 Agent 退化为配置文件。应该把执行策略扩展为版本化、受准入约束的合同：哪些阶段可修改提示、哪些规则可配置、哪些工具可组合、在哪些状态需要用户决策。运行策略扩展不能通过 `config_json` 绕开能力真源。

优先验证三种实际定义是否有效：只读调查 Agent、具备构建权限的实现 Agent、使用特定 MCP/Skill 的业务 Agent。观察模型是否真的按定义调用工具、错误是否能回到同一任务，而不是仅验证配置能保存。

<a id="execution"></a>

## 6. 模型驱动：协议完整性、重试与预算行为

### 6.1 Provider 目录与原生工具能力必须分开

Peers `ProviderService` 有不同协议分派，OpenAI-compatible 与 Ollama 路径支持工具相关处理；Anthropic Messages 的 `callAnthropic` 参数和请求体则没有工具定义入口。[P39] 请求体核心是：

```go
body := map[string]any{
    "model":      model,
    "max_tokens": maxOutputTokens,
}
// 后续填充 system/messages，按需设置 stream。
```

这段摘录位于 `provider_service.go:1653–1710`。判断不是“没看见一个 tools 字符串”这么简单，而是分派调用、函数参数、请求构造和能力目录相互对应。默认目录中的 Claude 能力是 text/stream/cache，没有 `native-tools`；Google Gemini 目录也不能当成已接好的原生工具协议，所查可用 Provider 判定并不覆盖同等 Native Gemini 路径。[P39] [P40]

因此，当前目录的保守声明是合理的。差距是协议能力没有补齐，不是虚假宣称已经支持。对于用户，结果很具体：原生 Claude 能正常文本对话，并不能据此推断它能在这个 Peers 原生循环中编辑文件、启动 shell 或控制浏览器。

OpenCode 的 Provider registry 使用多个原生适配与动态载入路径，同时提供模型/request/transport 等扩展合同。[O12] [O13] 更强的地方是将模型选择与执行所需能力结合，而不是仅多列几个供应商名称。

### 6.2 CLI transport 与 external Agent 是不同边界

Peers 已有受管理 CLI runtime，以及由环境配置决定是否启用的 external Agent manager。不可用的 adapter 不会被直接广告为可执行能力。[P01] [P41] 外部引擎通过会话、epoch 和标准事件归一化进入本系统。[P42]

但 CLI 文本/结果传输与“由 Peers 原生 Tool Registry 驱动的模型工具循环”不能合并统计。外部 Claude/Codex 引擎自己能使用哪些工具、如何提问、何时需要人工接管，要看 adapter 的真实协议覆盖。把外部引擎的全部 UI、插件和浏览器能力算给 Peers，会掩盖交互和授权边界。

合理的产品表达应是两类能力：原生模型执行，以及受适配器约束的外部 Agent 执行。用户选择它们时，应能知道工作区、模型、工具和恢复究竟由谁拥有。

### 6.3 重试的真实分支

Peers 存在错误分类、凭据池、上下文溢出压缩和 failover 相关逻辑。但 `turn_service.go:3270–3390` 中 RateLimit、ModelNotFound、Timeout 等分支会直接返回对应类型错误；函数名含 Retry 不等于这些情况都会自动退避并持续执行。[P04]

OpenCode 的 `model-retry.ts` 则包含指数退避与 jitter、retry-after、网络不可达的独立重试窗口、超时次数限制，并暴露 session.retry 扩展点。[O11] [O13] 这使“服务临时限流，等一会继续”有更清晰的运行机制。

Peers 不应简单在冻结运行期间悄悄切模型：模型改变可能影响能力、预算、上下文和权限，所以必须重新准入。[P03] [P51] 真正要补的是“保留任务意图和已完成结果，创建可解释的新 Attempt”，以及清楚区分同配置重试、凭据轮换、模型切换和用户重发。

### 6.4 预算耗尽后的产品行为

Peers 对输入和运行预算的检查可在继续执行前形成明确失败，诊断能追踪具体原因。[P04] [P44] OpenCode 在最大 step 达到时有关闭工具、生成最后文字总结的分支。[O16] 两者都限制自主执行，但终止时用户得到的信息不同。

硬终止适合防止越权和无限费用；可恢复的总结适合告诉用户已经做完什么、哪些结果可信、下一步如何继续。建议 Peers 维持预算上限，同时提供稳定的阶段结算：剩余任务、已完成副作用、失败原因、可选的新准入动作。不能把一段乐观总结当成成功，也不应丢掉已经完成的工作。

本节未测任何模型的成功率、价格或响应速度。关于协议能力的判断来自代码；关于连续执行收益是待实测的结构推论。

## 7. Task/Turn：执行连续性、排队、恢复与长期目标

### 7.1 Peers 的根执行已经具备持久恢复基础

`ChatTaskService` 把 Chat TaskRun 作为根执行，使用持久 outbox 与 checkpoint 协调后续工作。源码明确区分客户端掉线与 Station 进程重启：客户端连接断开不应终止服务端工作；进程重启后的中断 LLM turn 不盲目回放，而是终结为失败，让用户通过新 turn 继续。[P08]

这不是“没有恢复”，而是采用了保守的恢复合同。尤其是模型输出已经触发工具副作用时，无条件重放有重复写入或重复外部操作风险。Peers 对工具回执另有恢复机制，终结一个 LLM turn 与确认一个已经执行的工具结果是不同动作。[P21] [P22]

编排路径还存在节点/Gate 级别恢复。[P11] 因而要分别评估聊天 turn、工具副作用、协作节点和计划任务，不能用其中一个失败分支概括全系统。当前问题是用户的高层意图如何在这些边界之间连续保留：服务端已经知道哪些副作用完成，用户却可能仍需重新组织提示来继续任务。

### 7.2 OpenCode 选择持久 claim 与 at-least-once 续跑

OpenCode 的 execution restart 明确记录：

> `Recovery is at-least-once: local coordination prevents concurrent drains, not repeated external side effects after a crash.`

它依据持久 execution claim 查找未正确释放的执行，管理式服务器确认旧进程死亡后由后继实例执行 sweep。默认对一个 turn 的重启恢复次数设上限，避免无限 crash-loop。[O07] 这比一般的内存 abort controller 更完整，也比“重启就从头跑”更细致。

对持久进程 daemon 中仍存活的 shell，restart 路径能尝试重新挂接并恢复工具结果。不能将 OpenCode 的重启语义概括为“所有 shell 都取消后重做”。[O07] [O21] 同时，at-least-once 已明确表明外部副作用仍可能重复；恢复能力不能被表述为 exactly-once。

两个产品其实在取舍上互补。Peers 更强调副作用结果和权限恢复，OpenCode 更强调维持用户执行意图。建议 Peers 将“可以安全恢复的上下文/只读步骤”“需要确认已完成结果的副作用”“必须重新准入的模型/能力变化”表达为同一续跑流程中的不同条件。

### 7.3 队列与 steer 的语义差距

Peers `TurnAdmissionService` 有容量为 8 的待执行队列，以及预创建 turn 身份和可重复取消处理。amend 能修改首次 dispatch 前尚未开始的输入，但受队列状态限制。[P09] 这解决的是“先排队，再执行”和“发送后迅速改错”。

OpenCode inbox 区分 `steer` 与 `queue-next`：前者让新意图在执行中的合适边界影响后续推进，后者保持下一轮独立执行；相关输入持久化。[O08] 用户说“先别改文件，只给我定位”时，这种区别非常重要。若只有排队，当前任务可能仍继续写文件；若所有消息都立刻强行中断，又可能损坏正在结算的工具结果。

Peers 的演进重点应是定义输入在哪个边界生效，并给用户一个可理解的状态：已排队、已用于下一次模型请求、正在等待不可中断结果、已取消。实现上要保留不可变执行提案和回执权威，不能让 steer 偷改已准入的副作用参数。

### 7.4 长期 Goal 与定时 Job

OpenCode Goal 通过 session idle hook 判断是否继续推动目标，目标状态持久化，跨 boot 条件变化时有暂停语义。[O09] [O10] 它不是普通 Todo，也不是纯 cron。Goal 的持久状态和当前 Session 的 restart 续跑是两条相关但不同的机制。

Peers scheduled jobs 共享 Turn admission，因此调度没有另开一条绕过模型和能力权限的执行捷径。[P46] OpenCode schedules 同样是 opt-in，并有 leader lease，避免把所有运行实例都当调度主节点。[O44]

差距不在能否“定时叫一次模型”，而在长期目标的终止、暂停、用户纠偏和成果确认。Peers 若要提供长期 Agent，应将 Goal/任务目标与执行 Attempt 分离：目标可以继续存在，失败尝试不必被假装恢复成功；新一轮执行必须能继承可信结果，并明确剩余授权和预算。

### 7.5 取消与资源寿命

OpenCode 对用户 stop 和系统 teardown 采用不同处理：工具可以协作停止并结算自身结果，超时后再被强制打断；最终工具/Step 事件受到取消保护。[O06] 这一细节说明“响应取消”与“让结果正确终态”是两个责任。

Peers 的设备 ledger 和回执恢复也围绕结果收敛，而不是简单删掉执行记录。[P21] [P22] 当前两侧都值得保持的原则是：关闭会话、取消模型、终止工具、删除业务数据、关闭 Browser/PTY worker 各自有不同 Owner。终端进程的寿命尤其不应仅由前端 tab 是否挂载决定。

## 8. 上下文：压缩算法、持久有效窗口与模型一致性

### 8.1 Peers 的自动压缩是真实实现

Peers `CompressionService` 使用估算 token 与上下文窗口比较，默认触发阈值为窗口的一半；估算包含 `len(content)/4 + 10` 形式的启发式。它能剪除旧工具输出、在保留工具调用/结果配对的边界拆分历史，并通过实际模型调用生成结构化摘要。[P06] Turn loop 在执行前调用压缩，并将摘要调用计入 Provider trace 和用量。[P04]

这已经明显超过“仅在 system prompt 里要求简洁”。若按旧口径说我们没有自动摘要，会导致错误地重做已经存在的算法。

但启发式不等于所有模型的真实 tokenizer。中文、代码、多模态附件和工具 schema 的成本可能与字符估计不同。当前阈值是实现参数，不是“最优压缩点”的证据；应通过真实输入 token、摘要成本和后续任务成功率一起评估。

### 8.2 持久窗口是更大的缺口

`runCompression` 生成摘要后，在当前消息集合中加入 system 摘要并重新构建 prompt；所查 `loadMessages` 则按 sequence 读取全部未 tombstone 的历史消息。[P07] 在这个主路径中，没有发现与 OpenCode completed compaction window 同等的持久“下一次只重放哪些消息”的边界。

这带来一个高置信静态风险：

```text
本轮加载完整历史
→ 触发压缩
→ 当前内存中使用摘要与近期消息
→ 本轮正常结束
→ 下一轮重新加载完整未删除历史
→ 旧历史再次进入压缩判定与处理范围
```

不能据此声称已经测到了重复费用或错误答复；但持久窗口缺失本身是明确需要验证的架构点。摘要 trace 存在，并不等于后续历史 replay 使用摘要窗口。保存一份“摘要文本”也不够，必须保存窗口边界、关联模型、压缩状态和回放规则。

### 8.3 OpenCode 的压缩与历史是共同机制

OpenCode 支持后台预计算与原生 compaction，根据已测/估算使用量、reserve/keep 等参数形成策略，也有缩小保留范围后重试的路径。[O14] 历史层持久化压缩完成标记和有效边界；原生模型窗口只在模型条件匹配时重放。[O15]

这里的优势不是“摘要更聪明”——本报告没有测摘要质量——而是压缩结果成为下一次执行的历史合同。模型切换可能要求不同的上下文处理，持久窗口不能无条件拿给另一种模型使用。

### 8.4 Peers 应补齐什么

需要一个由 Conversation/Turn 历史 Owner 管理的持久有效窗口：包含原消息边界、摘要结果、生成它的模型/配置、输入来源和完成状态；新回合与重启应采用同一规则。旧消息保留用于审计与搜索，不必物理删除。

验证应该覆盖正常下一轮、Station 重启、模型切换、摘要失败、工具调用/结果跨边界，以及用户回滚/删除消息后的失效。重点是确认“用了哪一份历史”，而不是只断言摘要字符串非空。

## 9. 文件、Shell 与终端：授权、表达和进程连续性

### 9.1 Peers 具备真实本地工具

Desktop Rust 工具执行器中有文件读写/编辑和 shell 能力，不应将 Peers 描述为只能聊天。[P14] 这些操作通过被授权的工作区和本地 capability worker 执行，Station 不直接把所有本机路径当自己可访问的文件系统。[P20]

Standard shell 使用命令/子命令 allowlist 和 argv 约束，限制执行时间与输出。FullAccess 则允许任意 executable argv，源码注释明确包含构建工具、安装包、git 等更完整的开发工作；超时为 600,000ms，输出上限为 1MiB。[P14] FullAccess 权限来自设备用户当前 capability session，模型和 Station 不能自行提升。

### 9.2 FullAccess 已存在，问题在模型看到的合同

Workspace Selector 在 FullAccess 时将相应本地能力审批收敛为 AUTO，Standard 则保持 MANUAL 等规则。[P15] 所以“Peers 所有 shell 调用都要手动确认”也是错误描述。

然而，Tool Registry 的 `local_shell_exec` 定义仍包含命令枚举和 allowlist 风格描述，所查定义生成链没有随本机 FullAccess 更新这组模型 affordance。[P05] [P14] 比如用户已经批准执行需要的 Python 构建脚本，模型仍可能收到“command 必须从这些名字选择”的 schema。

必须精确区分两个结论：

- **确认**：设备实际允许集合与模型 schema 描述不同。
- **待实测**：provider/tool argument validation 在哪里拒绝超出枚举的值，模型会否自行放弃、误用其他命令或反复询问。

修复方向是让准入后的工具定义准确反映用户显式授权；不要仅修改 Tooltip，也不要通过删除整个 schema 校验放弃权限边界。

### 9.3 argv、shell 字符串与沙箱不是同一个问题

Peers 的本地工具以 `Command`/execvp 风格执行 argv，不隐式启动 `/bin/sh -c`。[P14] 这能减少把参数当 shell 元字符解析的风险，但意味着管道、重定向、复合命令不是自动可用语法。用户需要的 shell 工作流应由明确的终端或 shell 能力提供。

FullAccess 的工作目录固定在被授权 workspace，并不等价于操作系统级文件访问隔离。任意可执行程序是否能读到其他路径，取决于进程真实权限和其他边界；不能把 cwd 误当完整沙箱。OpenCode 命令字符串更贴近开发者 shell 习惯，但同样不能因为 Code Mode 有 VM 就假设底层命令有 OS sandbox。[P14] [O18] [O20]

Peers 也有 provisioned sandbox tool runner，属于另外的执行 Owner。[P47] 产品上应让“本机用户授权”和“受配置管理的沙箱执行”有明确区别，工具结果需能告诉模型在哪个环境发生了操作。

### 9.4 OpenCode 的 shell 与进程 daemon

OpenCode shell 支持命令、workdir、后台运行与结果通知，长执行可以转入后台，避免模型循环只能等一个很短的同步结果。[O20] persistent PTY service 将模型执行与实际进程分开管理，restart 路径可以接管仍存在的工作。[O21] [O07]

这对安装依赖、运行测试、启动服务、持续读取输出特别重要。若后台任务只是一个状态字段，缺少后续通知和输出读取，模型仍无法确定何时继续。OpenCode 的结构较完整地覆盖了这条链。

Peers 当前终端 session 服务包含元数据和 sandbox 代理。[P19] Desktop 工作台也有终端 tab。[P36] 但生产模型工具目录没有发现通用 `terminal open/write/read/resize/wait` 一组操作。[P05] [P20] 因而不能从终端 UI 的存在直接推断模型能持续驱动同一交互 shell。

### 9.5 应以哪种任务验收

“执行 `pwd` 返回结果”只能证明最短路径。更能说明开发可用性的任务是：启动一个真实测试进程，观察中间输出，发现输入提示，继续输入，进程结束后读取最终输出，并在会话取消/服务重启后正确说明进程是否仍存活。

Peers 应复用已有 terminal/worker/receipt Owner，为模型增加可解释的进程句柄与结果续接。不要另建一个没有设备授权、无取消结算、无回执的新 shell 服务。

## 10. 工具调度与 Code Mode：多次调用和程序组合

### 10.1 流式工具执行的差别

OpenCode `session/runner/step.ts` 在 Provider stream 发布完整 tool-call 事件后启动独立 Fiber，工具可与后续 stream 消费并行。取消时处理协作停止，输出截断和最终事件通过共同 publisher 收敛。[O06]

Peers 所查循环组装 Provider 返回的工具调用，形成受治理的批次提案，再经过准入、审批/设备回执继续运行。[P04] 不应因此断言 Peers 所有工具严格串行；批处理内可能有并行执行。确认的差别是 OpenCode 源码明确把流式工具启动、执行 scope 和结算共同组织，而 Peers 更以提案/权威/结果恢复为中心。

对于短工具密集任务，模型网络往返、审批等待和工具准备可能占据主要时间。没有统一 trace 数据前，不能报出“快几倍”。应该比较完整工作在多少模型请求、多少等待状态和多少人工干预后完成。

### 10.2 OpenCode Code Mode 的真实能力

Code Mode 是原生 `execute` 工具，模型提交代码，在受限 VM 中通过精确 catalog 调用工具。它要求使用 catalog 中的原始路径和签名，支持 `search` 发现相关工具，建议独立调用使用 `Promise.allSettled`，未等待的调用在 scope 结束时被中断。[O18] [O19]

工具内调用并未旁路普通执行逻辑：它仍将 name、input 和上下文交回同一 executeTool 管道，失败转成模型可理解的工具错误，附件/文件结果保留到外层结果。[O18] Permission 与 Hook 管道由普通工具 Owner 提供。[O17]

例如，一个任务需要读取多个配置、按结果分支查询，再把结果聚合成报告。普通工具循环可能要模型反复观察和发起下一组调用；Code Mode 可以在一次模型给出的程序中完成确定性分支、并发与聚合，只把最终必要信息返回。它减少的是某些工作中的模型往返和上下文噪声，不是自动提升所有任务推理质量。

### 10.3 Code Mode 的限制

它不是任意 Node.js：没有任意 import、直接文件系统、一般 timers 等能力；网络和工具均经受控通道。也不是安全隔离的总保证：若允许的工具本身是全权限 shell，工具副作用仍由 shell 权限决定。[O18]

因此，Peers 的 allowlist shell 与 Code Mode 解决不同问题。前者约束本地命令，后者让模型程序化组合被允许的工具。二者可以并存，不存在“有 shell 就不需要 Code Mode”的替代关系。

### 10.4 Peers 的适配方向

本次没有在 Peers 默认 Tool Registry 找到同等 `execute`/catalog 组合入口。[P05] 建议将工具程序视为一种受限执行提案：每个内部调用继续使用既有 runtime authority、资源版本、预算、审批和 receipt；外层程序只能操作确定的工具 catalog，不能向本机增加隐式权限。

需要保留内部调用明细、取消结算和可恢复结果。若为了降低往返把十个副作用合成一个不可观察的黑箱，只会增加事故后恢复成本。收益验证应该测“相同任务的有效模型请求与 token”，并检查并发是否改变副作用顺序。

## 11. 子 Agent 与协作：执行器存在和自主委派可达

### 11.1 Peers 已有委派执行基础设施

`DelegationService` 有子任务数量、深度、超时和并发边界：最多 3 个子任务，校验拒绝 `Depth >= 2`，每个子任务超时为 5 分钟。[P13] [P59] 子工具集合是请求工具与父工具的交集，并移除 `delegate_task` 等禁止工具，因此深度字段不能被解读为已经支持任意两层递归委派。[P59] 子 turn 循环能执行受限工具集合，并使用当前 Agent/Provider/Model 等配置。[P12]

这说明并非从零缺一个“子 Agent 执行器”。但它更接近有边界的子工作执行，尚不能据此声称模型可以选择任意命名专长 Agent、为每个子任务选择独立模型并让它们在后台持续工作。

### 11.2 默认生产图的断点

沿生产 `agent.go` 装配与 `NewToolRegistryService` 追踪，未发现默认 `delegate_task` schema 的注册。源码中相关名字出现在旧 registry 注释、禁止委派的限制和 Turn 分派分支，不等同于模型工具定义的可达注册。[P01] [P05] [P12]

这是一类典型“执行器有了，入口没有接上”的问题。LLM 不会因为 Go 服务对象存在就自动知道能委派；工具定义必须经过 registry 过滤和运行准入才进入 Provider 请求。

结论应写为“在本次默认生产装配中不可达”，而非“所有部署都不支持子 Agent”。若另有动态注册、构建开关或外部 Agent transport，需要单独验证。本报告未发现足以推翻当前默认路径结论的入口。

### 11.3 OpenCode 的命名子会话

OpenCode subagent 工具通过 builtin plugin 注册，能够创建子 Session、选择已定义 Agent、明确模型 override，并迅速把 SessionID 返回父工作，使后续结果/追问可指向同一子 Session。[O22] 其行为测试覆盖实际子调用相关语义，测试存在不等于本次已执行。[O50]

它也有限制：默认 subagent_depth 为 1，General/Explore 的默认规则明确禁止继续 spawn。把它描述为无限递归自治系统不符合源码。[O02] [O03] [O22]

与 Peers 的差距主要在三点：默认可达注册、子 Agent 的明确身份/模型语义、后台子 Session 结果回到父任务的连续交互。Peers 的业务 DAG 和 Gate 提供另外的治理能力，不能直接替代这些交互。

### 11.4 联邦与 A2A 边界

Peers 的平台是联邦架构，不能因此认定 Agent 已经通过 A2A 在远端自主协作。所查 A2A README 仍是草案设计，在核查的生产 Go 装配中未找到已部署实现。[P48]

如果未来需要跨 Station Agent 委派，必须单独定义远端身份、能力、预算、结果来源、取消、重复调用和用户授权。当前优先级仍应是把本机/本 Station 的默认委派闭环证明，再扩展到跨域自治。

## 12. Skill：渐进载入、动态管理与运行资源

### 12.1 Peers 的 Skill 已超出静态提示文件

Peers Skill service 有渐进的索引与正文获取、`skill_manage` 管理路径和版本相关能力；Skill resource service 管理不可变资源、执行 Owner、大小、哈希和存储位置。[P27] [P28] Prompt Assembly 把 Skill、memory、knowledge 的来源与采用关系加入快照和 ledger。[P29]

因此，仓库 IDE Skill 的安装与产品 Skill runtime 要分开：前者指导编码 Agent 如何工作，后者是用户 Agent 在产品执行中使用的资源。Peers 两者都存在，不应只根据 `.trae/skills` 判断产品扩展能力。

这套资源模型的价值在于复现：某次运行到底使用了哪个 Skill 正文、哪个脚本字节和哪个绑定版本，可以明确说明。其成本是一个外部 Skill 从下载到可用可能需要更多资源、Owner 与 readiness 操作。

### 12.2 Guard 不是执行沙箱

Peers Skills Guard 使用危险模式检查，能识别一些命令与内容风险。[P50] 这类扫描可以支持审核，但不能代替真实执行隔离，也不能保证“通过扫描的 Skill 一定安全”。合法开发说明可能包含危险命令示例，模式扫描也可能误伤它们。

更好的边界是将内容风险提示、运行权限、执行资源隔离分开：允许用户在知情与明确授权下保留合法内容，同时限制真正的副作用。不能把“跳过内容检查”暗中变成删除资源，也不能让 Skill 正文自行提升本机权限。

### 12.3 OpenCode 的渐进发现与加载

OpenCode 支持目录、URL、内置 runtime 资源和 registry transform，并有 `skill://` 虚拟资源的按需载入。[O23] 网络发现能下载 index/资源，并对路径遍历等边界做处理。[O24] Plugin bundle 的资源也可进入 Skill 使用路径。

它的优势是外部包接入、发现、选择和运行提示的连续性。Peers 的优势是版本与采用治理。用户真正关心的是：“装入一个已有 Skill，Agent 是否知道何时用，是否能读取需要的脚本/参考，是否能在授权环境执行并拿到结果。”

### 12.4 建议验证的差距

应选择同一个包含正文、references 和可执行脚本的外部 Skill，在两侧分别完成首次安装、首次发现、首次调用、版本更新和回滚。记录被模型发现的原因、资源解析步骤和执行环境，避免只测 Skill 列表里出现一个名字。

Peers 最有价值的改进是提供这条 Journey 的完整接线与可复现结果，而不是放弃资源版本。动态 CRUD 本身已存在，不应重复建设另一个静态 Skill 管理器。

<a id="extensions"></a>

## 13. MCP：双端能力、连接池与协议生命周期

### 13.1 Peers 已有 Station 和 Client 两侧 MCP

Station MCP runtime 实现 stdio、HTTP 和 SSE 相关调用，Server service 管理不可变 revision 和受权威约束的工具分派。[P23] [P24] Desktop Rust 也有 MCP 配置和执行路径，包含本地配置保护及认证相关字段。[P25] “Peers 只能在 Station 使用 MCP”不符合当前源码。

这对产品定位很重要：访问远端业务系统可以由 Station 执行；访问用户本机工具可以由 Client 执行。两侧资源绑定、可用状态和权限必须明确，不能让同名 MCP server 随意切换执行位置。

### 13.2 核心差距是一次 RPC 与完整会话的区别

所查 Peers Station stdio 路径按操作启动进程、initialize、call，然后结束；Client 路径也以单次连接/调用为中心。HTTP 调用每次重新初始化，没有找到与 OpenCode 同等的持久 session/header 生命周期。[P23] [P25]

SSE 路径主要是发送请求并从响应中提取数据，不能据此确认已经实现完整 legacy SSE 的建立、端点发现、持续事件和重连语义。所查协议版本为 `2024-11-05`。[P23]

这种实现能够支持部分简单、无状态 MCP 工具，却可能在需要连接状态、会话 ID、通知、认证续期或交互请求时暴露问题。报告不把所有 MCP 判定为不可用；问题是“名称上支持某 transport”与“协议生命周期完整”之间存在差距。

### 13.3 OpenCode 的连接与动态能力

OpenCode MCP pool 根据配置、认证和 cwd 等条件管理连接。[O29] Client 基于官方 SDK，覆盖现代与 legacy transport、资源、prompts、elicitation、OAuth 以及相关事件能力；其中部分新机制或事件属于实验性边界，不能宣称每个 server 全兼容。[O30]

MCP tool registry 还处理 schema 和工具列表变化、通知后的动态更新以及媒体结果。[O31] 这意味着 MCP server 不是一次调用完就丢弃的工具集合，而是可以在运行中变化的连接资源。

源码差距的实质是资源生命周期：谁拥有连接、何时复用、配置和凭据变化何时失效、工具变化如何更新模型 catalog、用户回答如何回到 server、进程退出如何处理。Peers 当前的 revision 权威可以保留，但需要在它之下补齐连接 Owner。

### 13.4 兼容性不能只用一个 calculator 测试

建议使用同一组 MCP server，至少覆盖无状态 stdio、stateful stdio、Streamable HTTP、legacy SSE、OAuth、动态工具通知、resource/prompt 和 elicitation。分别测试首次调用、第二次调用、认证变化、进程断开、配置 revision 更新和用户中途取消。

OpenCode 测试文件中包含多种协议/能力的行为测试，可作为用例来源；本次未执行它们。[O47] Peers 的比较指标应是正确完成的协议交互和可继续的用户任务，而非初始化 JSON 能返回或 list_tools 能显示。

### 13.5 推荐的 Peers 边界

Station 与 Client 分别保有真实连接资源，由不可变配置 revision 和授权决定其创建/复用。一次 ToolRun 仅租用连接；它取消时不应随意销毁其他会话正在使用的连接，配置或凭据变化则必须按 Owner 规则失效。

能力扩展应与模型 catalog 同步。特别是资源、prompt、elicitation 和媒体结果，需要进入相同任务/用户回答/附件管道，不能只加几个 RPC method 就记为 MCP 完成。

## 14. Plugin：局部 manifest 执行器与完整扩展运行时

### 14.1 Peers 存在非 Applet 的 Plugin 实现

Desktop `application/plugins/mod.rs` 定义 JSON `PluginManifest` 和 Static/HTTP 工具运行时，具备安装、存储和工具列表相关逻辑。[P26] 因此，不应该说 Peers 完全没有 Plugin，也不应该把 Applet 当成这里的替代品。

但是，沿默认能力 executor allowlist 与 Station Tool Registry 核查，未发现这类 Plugin executor 已接入当前受治理模型工具链。`execute_plugin_tool` 的使用主要在自身测试边界；一些报告/backfill 字段中出现 `custom_http_plugin`，也不能证明生产入口可达。[P05] [P20] [P26]

正确状态是“局部实现存在，默认执行图未接通”。这个发现与 delegate_task 一样，说明当前问题并非只差开发一个类，而是有能力代码跨不过统一准入和分派边界。

### 14.2 OpenCode Plugin 的扩展范围

OpenCode public context 提供 Agent、Session、Tool、Skill、Permission、Shell 等核心域接口；插件可以通过明确的 transform/API/Hook 合同影响不同阶段。[O25] Plugin source 支持内置、本地和包来源，使用文件图指纹及加载版本管理变化。[O27]

运行激活还有 scope、失败 revision/readiness 与清理机制：失败的插件载入不能被当成已经成功激活，旧 scope 的副作用需要正确释放。[O28] 这比“从 JSON 中读一个 HTTP endpoint，再注册一个工具”更接近完整扩展运行时。

需要限制一个容易过度推论的地方：public context 里出现某个域，不代表该域每个动作都有 Hook。实际 Hooks 以 `aisdk/session/permission/shell/tool` 等定义为准，其他能力可能通过 transform 或 API 表达。[O13] [O26]

### 14.3 扩展的可信度与版本不是次要问题

OpenCode 的高信任插件可以在同一运行进程中影响请求和工具行为；Code Mode 受限 VM 不对所有插件提供等同隔离。Peers 若引入类似开放能力，应选择明确的信任 profile：受治理资源/工具扩展、受限脚本组合、高信任运行策略插件分别定义权限。

当前 Peers 已有绑定、版本和 runtime evidence，可以用来让一个插件到底修改了什么、参与哪次执行更加明确。最不合适的方式是保留旧 manifest executor，再新增一套全能 plugin manager，两者各自决定工具是否允许。

### 14.4 追赶的优先顺序

先证明现有 Plugin 工具能够通过默认 registry、binding、admission 和 executor 完成一次真实调用；再定义 SDK 和生命周期，最后扩大可修改阶段。单纯新增很多 Hook 名称，没有注册顺序、失败回滚和 scope cleanup，仍不能算可用生态。

## 15. Hooks：开发宿主集成与产品 Agent Runtime

### 15.1 两类 Hook 必须分开

本次安装的开发流程 Hook 是编码宿主集成，用于让执行开发任务的 Agent 遵守项目规范。它不等于 Peers 产品中，用户定义的 Agent 能在模型请求、工具执行、会话压缩或停止时调用自定义 Hooks。

Peers 产品源码有窄范围的 `MemoryProvider` 生命周期接口，包括若干会话/记忆事件定义。[P33] 但在所查生产装配中未找到完整的 SetMemoryProvider 接入和 `OnSessionEnd` 调用闭环，不能从接口存在宣称已集成 Honcho/Mem0/Hindsight 等外部记忆系统。名字出现在注释不构成运行证据。

### 15.2 OpenCode Hooks 进入实际执行 Owner

OpenCode Model/Session 合同覆盖请求调整、重试与阶段行为；tool 管道有真实 before/after 接入。[O13] [O17] Hook 注册由统一 Owner 管理顺序和 scope，插件卸载后相应作用域要释放。[O26] Plan 与 Goal 的实现进一步证明 Hooks 不只是预留接口，而是被实际功能使用。[O04] [O09]

这类机制的价值是减少每新增策略就修改整个 runner。例如，用户希望“读取敏感文件前提示”“测试失败时追加项目诊断”“会话 idle 时继续 Goal”，可以在适当边界表达，而不是分叉模型循环。

### 15.3 权限 deny 不是可被 Hook 随意覆盖

OpenCode `permission.ts` 中显式 deny 会在 `permission.evaluate` Hook 前返回。保存的允许也不能覆盖明确 deny。[O41] Hook 可以调整其余 allow/ask 决策，不能据此宣称插件拥有无条件越权入口。

这一点与 Peers 的冻结 runtime authority 是兼容的：可扩展策略必须处在已授权边界内。高信任插件通过其他 transform 改写配置是另一个信任问题，需要单独定义，不能混淆为 Permission Hook 自带越权。

### 15.4 Peers Runtime Hook 应有的合同

建议按实际 Owner 提供阶段：准入后 prompt/request 变换、工具提案前后观察、执行结果归一、压缩完成、用户决策提交、turn 结算、会话 idle、资源释放。每个阶段说明可读字段、可改字段、错误如何影响当前任务、超时与取消、执行顺序和版本。

冻结的权限、提案哈希和已执行副作用不可由 Hook 偷改。用户授权的行为应能具体完成，但 Hook 失败也不能让任务进入既不失败又不继续的状态。

<a id="browser"></a>

## 16. 浏览器：动作、观察、人类接管与视觉反馈

### 16.1 Peers 浏览器不是静态预览

Desktop 浏览器模块使用真实 chromiumoxide/CDP worker，管理浏览器会话、tab、截图/快照和操作，并有 screencast、人类控制 lease 与 generation 失效逻辑。[P17] 模型桥接已包含导航、snapshot、click、fill、submit、screenshot 等工具。[P16]

Station browser service 管理会话元数据，不应被误认为存储全部网页正文、cookie 或浏览器进程。[P18] 真正页面状态由客户端 worker 拥有。用户在 UI 中接管和模型自动操作之间，必须尊重 lease 和 generation，而非两者同时随意操作同一 tab。

### 16.2 截图返回链是明确缺口

Peers screenshot 工具完成捕获后，将 byte_size、captured_at、session 和 tab 等信息返回模型；所查结果没有图像 bytes、data URI，也没有供模型取回图像的受授权 locator/digest。[P16]

结果可以证明“动作完成了”，却不能支持模型检查“弹窗有没有关闭”“布局是否错位”“某个 DOM 之外的画布内容是什么”。用户 UI 的 screencast 或截图显示不能替代模型输入。

OpenCode Browser Plugin 则把捕获结果包装成实际图像 file content/data URI，进入模型结果内容。[O33] 这使观察、动作、再观察之间具备视觉闭环。它仍取决于模型是否支持图像和任务是否真的利用图像，不能从返回图像推导所有视觉任务都能成功。

### 16.3 OpenCode 的动作与诊断深度

OpenCode Browser RPC 覆盖导航、元素选择/检查、hover、drag、evaluate、wait、对话框、文件上传/下载，以及 network/console、frame、trace、CPU/heap、Lighthouse 等诊断面。[O32] Desktop 层有实际 CDP 执行实现。[O34] Browser plugin 位于 builtin activation 路径，跨宿主的网络/结果传输由桥接承担。[O45]

无需用操作数量制造分数。更有意义的差别是：复杂网站任务通常需要等待异步状态、处理 dialog/upload/frame、检查网络和错误，再修正操作。Peers 的当前基本工具可完成部分 DOM 流程，OpenCode 提供了更完整的后续诊断和纠偏条件。

### 16.4 浏览器可用性受运行环境约束

OpenCode Browser 需要 Desktop attachment；没有对应宿主时，builtin 注册不保证可以操作浏览器。元素引用的寿命、页面切换、连接断开和结果不确定时的重连提示也影响真实成功率。[O32] [O34] [O45]

Peers 也依赖已授权客户端、在线 worker、正确会话/tab 和控制 lease。不能把“浏览器工具出现在工具列表”当成网站已能自动完成。建议统一观察 browser runtime availability 与操作结果，不让用户到最后一个动作才发现执行宿主缺失。

### 16.5 近期最值得做的修复

第一是把 screenshot 经既有附件/权限链返回给模型，保证图像字节来源、大小、类型、会话与版本都可核查。第二是补齐关键等待、dialog、upload 和结果观察语义。第三是让人类接管后，Agent 重新获取可用页面状态和引用。

真实验收应包括：在动态网站中完成表单，遇到上传与确认弹窗，用户中途接管后返回，模型依据新的截图/DOM 继续，并检查最终服务器结果。仅点击一个按钮或显示截图不足以证明这条链。

## 17. Computer Use 与 Web：应避免的能力外推

### 17.1 本次未找到完整 OS Computer Use

通用 OS Computer Use 至少需要：捕获实际桌面/窗口、向模型提供观察、执行系统级鼠标键盘或无障碍动作、维护焦点和窗口身份、重新观察确认结果，以及权限/接管/取消边界。

本次核查两侧生产核心、Desktop adapter 和模型工具 schema，没有找到这样统一的内置链。Peers 的 `screen_capture` 权限标识或测试中的 xdotool 使用，不等于注册给模型的系统桌面工具；OpenCode 的 Electron BrowserWindow/CDP 操作，也不等于能控制任意桌面应用。

因此，这个维度当前应写“两侧内置完整链均未发现”。外部 MCP/CLI 可以补充，但必须展示真实接入、模型调用和结果反馈才能改判。不能把测试 harness 的动作能力算给用户 Agent。

### 17.2 浏览器自动化和 Computer Use 的交集

浏览器属于受控应用环境，CDP 能提供较清晰的 DOM、网络与页面身份。OS 层缺少同等统一协议，动作往往更依赖焦点、窗口位置、权限和视觉解释。把已有浏览器工具扩充为全桌面工具，需要新的 host capability 和运行合同。

Peers 的 Client/Station 模型有适合承接 OS 能力的授权/receipt 基础，但尚不构成完成证据。OpenCode 的 Desktop plugin 基础也有扩展空间，但同样需要系统动作和观察适配器。

### 17.3 Web Fetch/Search 是另外一组能力

Peers 有 `web_fetch`，包含对公网目标和读取边界的约束。[P38] 它适合提取公开页面，不具有登录交互和浏览器状态。OpenCode webfetch 提供转换相关能力，websearch 则通过插件化搜索实现。[O42] [O43]

产品层应区分公开读取、搜索发现、已登录浏览器操作和系统桌面操作。若模型选择 fetch 读取一个需要登录的网站，失败时应能转向已授权 browser，而不是只重复同一请求；这一转移的实际成功率需要运行验证。

## 18. 会话交互：User Asks、Todo、动态 UI 与工作台

### 18.1 Peers 的专用交互已具备基础

Peers 有 `ask_user` 澄清工具，表达一个问题和可选选项。[P34] 会话 UI 为澄清、Todo、网页、文件、shell 等结果提供专用卡片。[P37] 工作台包含 summary、files、browser、terminal、memory、branches 等固定面板。[P36]

这种设计适合将执行过程中的关键信息可视化：用户不必从原始 JSON 判断哪个工具正在等待回答。但固定专用卡片的覆盖范围受产品预先定义的类型约束，第三方能力未必能提供适合自身任务的交互。

Peers 用户决策走受治理执行链，强调持久状态与 revision/hash 一致性。其优势是回答能够与具体待决策操作关联，不会把一个旧页面的点击当成新提案的批准。完整真实恢复仍需在当前产品 Journey 中证明。[P34] [P58]

具体提交链在 `tool_dispatch_service.go:1527–1598、1753–1788`：事务先检查 idempotency key/canonical hash 的 replay，锁定 Actor 与 tool-call 对应行，验证 approval identity 和 expected revision；只有澄清工具能提交 answer。提交时同时更新 decision ID、revision、payload hash、approval/status，并将澄清答案写入 `clarification_answer`。[P58] 这比一个前端 Promise resolve 更明确地保证回答属于哪次决策。Turn 后续从 claim 中读取已提交答案，未提交则报无效状态，避免把临时 UI 数据直接当执行结果。[P04]

### 18.2 OpenCode 的问题与 Form 表达更丰富

OpenCode question 工具支持多问题、多选和自由回答；Form service 将结构化表单作为一般交互能力。[O35] [O36] 这可以一次表达多个独立决策，减少用户与模型之间来回确认。

但 Form pending 等待主要通过进程内 Deferred 与保留机制完成。[O35] 不能把结构化表单丰富程度与跨进程待决策恢复混为一谈。Peers 在持久决策边界上更有基础，OpenCode 在问题类型和组合表达上更完整。

对 Peers 的建议是扩展问答 schema，同时维持已存在的持久决策 Owner。一次表单提交必须带回同一任务的明确答案；模型收到表单后要真正继续执行，而非只在 UI 上显示“已回答”。

### 18.3 Todo 不等于完成状态

两侧都有 Todo 工具，Peers 清单持久化，OpenCode 工具可以更新会话内工作项。[P35] [O37] Todo 的 useful point 是记录计划和进展，但“模型把状态改成 completed”不是产物、测试或服务器结果已经成功的证明。

建议让 Todo 完成项能够关联实际执行/产物，而不是把每次状态更新都当验收。对话的任务目标、清单、执行 attempt 和交付确认分别有不同可信度。

### 18.4 动态 UI 的三个层次

| 层次 | 含义 | Peers | OpenCode |
|---|---|---|---|
| 专用结果卡 | 产品内置针对某类工具的展示 | 已有 | 已有相应工具/GUI展示 |
| 可扩展宿主 UI | 第三方贡献 panel、slot、composer、代码动作、设置等 | 默认通用贡献机制未找到同等实现 | public GUI contribution registries 已有 |
| 模型生成互动界面 | 模型在会话中生成可交互 schema/HTML，动作安全回到任务 | 本次未确认通用链 | 本次未确认任意可执行 HTML 会话链 |

OpenCode GUI plugins 的公共 registries 包含 CodeBlock/CodeBlockAction、Slot、Panel、Settings、Composer 等。[O38] 这证明 UI 扩展面存在，但不是“模型想画任何互动 HTML 都能直接执行”。Browser preview 或 artifact 的展示也是不同边界。

Peers 的工作台应保留业务意义：文件、终端、浏览器、记忆各自拥有状态和资源。若新增动态 UI，应使用受限制的 schema/action 合同，把按钮点击和表单提交绑定回现有用户决策/工具流程，避免在渲染器中隐式启动本机行为。

### 18.5 排队、离线和会话一致性

Peers 的 Turn 队列已有输入身份与取消；旧 OfflineQueue 的操作 CRUD/sync 元数据不等于一个离线自主模型 worker。[P09] 没有可用 Provider 或执行宿主时，排队状态不应让用户误以为 Agent 在后台工作。

OpenCode durable inbox 的 steer/queue-next 提供更直接的运行期意图控制。[O08] 两侧都应该用用户能理解的阶段反馈，而不是要求用户区分很多内部 task/turn 字段。最关键的验证是重新打开会话后，清单、待回答问题、队列、实际运行进程和下一次模型输入相互一致。

<a id="memory"></a>

## 19. 记忆：治理深度、检索质量与生命周期接入

### 19.1 Peers 的长期记忆是真实优势基础

Peers `MemoryService` 支持显式写入确认、提取候选与审核、版本/信任状态、相关检索及快照/事件。[P30] Review service 能生成后台记忆/Skill 学习候选。[P32] Prompt Assembly 把采用的 memory/skill/knowledge 来源和哈希关联到运行输入。[P29]

它覆盖了“模型说要记住一件事”之后的问题：记什么、谁批准、哪个版本可信、何时被采用、如何追溯。对于长期工作和多用户环境，这比无条件把所有聊天提取入向量库更加可管理。

但是管理深度不等于检索效果好。若合适记忆没有进入当前 prompt，或者过期记忆被错误采用，再完整的治理流程也没有兑现用户收益。

### 19.2 默认 embedding 的质量边界

Peers 支持可配置 embedding provider；默认 fallback 是词袋/hash 风格表示，并非训练出的语义 embedding。[P31] 这对相近词汇匹配可以有作用，但中文分词、同义表达、跨语言与概念性问题的召回不能凭“有向量”推断。

例如用户之前说“构建时只编译改动平台”，后来问“这次别把所有端都跑一遍”。词面差异较大，默认 hash fallback 能否稳定召回该偏好，需要真实查询验证。这个例子是测试建议，不是本次观察到的失败。

改进方向是显式选择和验证 embedding Provider，设计中文/代码/业务混合检索评估，并把采用来源展示给诊断。无需为了追赶 OpenCode 而移除审核与版本。

### 19.3 生命周期接口不能替代调用

Peers `MemoryProvider` 定义若干生命周期方法。[P33] 所查生产链没有完整装配与 OnSessionEnd 触发证据，因此不能推导“每个会话结束都会自动送入某外部记忆服务”。Review 候选生成是已有路径，外部 memory hook 接入是另一件事。

需要分别核查触发时机、候选审核、重复处理、删除请求和异常处理。如果用户拒绝记忆候选，下一次自动提取是否反复生成同一项，也属于产品质量问题，不能仅通过接口单测确认。

### 19.4 OpenCode 的长期上下文是不同形态

OpenCode 有持久类型化 instruction entries，并通过 Session history、文件 AGENTS/Skill、快照和配置形成持续工作上下文。[O39] [O15] [O23] 它并非没有记忆；只是本次未在核心中找到与 Peers 同形的“语义候选—审核—信任—版本—采用”内置聚合。

压缩摘要主要服务同一会话有效上下文，文件快照服务工作区状态；都不应自动归为跨会话语义长期记忆。反过来，Peers 的 artifact 版本回滚也不能当成 OpenCode 文件快照回滚的完全等价能力。[P45] [O40]

### 19.5 跨会话检索与用户收益

Peers 还有关键词会话搜索，受明确作用域限制。[P49] 长期记忆、会话搜索和压缩摘要可以互补：记忆提供稳定偏好，搜索找原始证据，压缩维持当前会话预算。三者应共享来源身份，但不要混成一个无法解释的“总 memory”。

最终应测三类问题：偏好召回是否正确、事实/决策是否能追溯到来源、错误/过期记忆是否能撤回并停止影响新任务。只测 API 中记忆条数增长没有意义。

## 20. 权限、产物与结束：可追溯不应妨碍有效执行

### 20.1 Peers 的冻结权威是重要基础

Runtime authority 要求当前 Agent 版本、Attempt、Admission、readiness 和 runtime snapshot 相互一致；缺失或来源不符会拒绝执行。[P51] Device worker 再以本地用户授权执行能力，receipt ledger 持久记录副作用结果。[P21]

恢复凭据用于拿回已有终态结果，不代表可以再次发起同一副作用。[P22] 这能防止因网络响应丢失而随意重做设备操作。但不能把局部 receipt 语义推广为全系统 exactly-once：外部系统和每个工具还需要自己的幂等与恢复边界。

OpenCode 使用显式 Permission 规则、用户 ask 和 Hook；明确 deny 提前返回。[O41] 重启机制则声明 at-least-once。[O07] 两侧都存在真实权限模型，只是 Peers 对跨设备权威、版本和结果恢复的表达更细。

### 20.2 治理与可用性之间应有明确连接

一个 readiness gate 如果只是告诉用户“能力未就绪”，没有帮助正确绑定、准备资源并继续任务，会把内部复杂性转给用户。反过来，为了减少提示直接跳过 gate，又会让模型、资源版本和设备授权脱节。

改进应发生在资源 Owner 的完整修复路径：当前缺哪个具体资源、由谁准备、成功后哪些证据失效/刷新、原任务如何在新 Attempt 中继续。UI 的错误说明是这个流程的一部分；完成用户诉求的实际路径才是验收标准。

Peers FullAccess 已有显式本机授权，其用途就是让用户主动承担更完整开发执行的权限。[P14] [P15] 模型 schema 应如实反映这一授权，而不是把已授予的能力继续藏起来。显式拒绝的边界则仍须保留。

### 20.3 产物治理与文件快照的不同价值

Peers 产物协议表达逻辑身份、不可变版本、检查来源、反馈与采用。[P45] 它适合回答“这个交付版本是否就是那次检查的字节”。OpenCode file-aware revert 则根据会话快照处理工作区变更和消息回退。[O40]

前者偏交付可信度，后者偏工作过程恢复。若用户让 Agent 改代码后撤销，只有一个产物版本记录不保证工作区已回滚；若用户采用一个报告，只有文件快照也不保证采用决策指向经检查的版本。

Peers 可将文件工作状态和交付 artifact 通过来源关联，同时保持各自 Owner。不要为了一个“统一产物服务”让任意文件状态、模型输出和用户采用共用一个含糊的 mutable 对象。

### 20.4 会话删除与外部清理

Peers conversation deletion 将可见删除放在事务中，并根据用户读取的 expected version 判断目标。外部 cleanup 不可逆，因此先准备 reset fence，失败时保留可恢复状态，不能重建可能已经指向被移除目录的绑定。[P54]

这说明结束生命周期已经考虑外部 Agent 资源，不是单纯删除一行 Conversation。浏览器/PTY 的实际 worker 仍需要由其 Owner 释放；删 Station 元数据不意味着设备进程自动消失。[P18] [P19]

OpenCode 插件 scope、进程 daemon 和 Session 的寿命也不同。[O21] [O28] 用户停止当前模型工作，并不天然授权杀掉所有相关后台服务。验收应包括结束后资源归属清晰，尤其不应擅自影响用户独立启动的进程。

## 21. 评测与整体可用性：源码成熟度不能代替任务结果

### 21.1 Peers 已有原生评测基础

Evaluation service 管理 benchmark、dataset、case、run 等聚合，冻结 Agent/模型相关配置，并通过共同 Turn kernel 执行。[P43] Turn evidence service 可关联调用、尝试、上下文与诊断。[P44] 这些能力适合将本报告的差距转成持续回归测试。

Provider tool、ChatTask recovery、memory lifecycle 等现有测试能说明工程团队关注的行为边界；本次只阅读了测试，没有执行。[P55] [P56] [P57] 它们不能被复述成当前版本已经通过完整产品验证。

OpenCode 同样有 Session runner、Goal、MCP、子 Agent、原生 compaction 与 shell restart 行为测试。[O46] [O47] [O49] [O50] [O51] [O52] 这支持其执行语义的可复核性，不提供本报告所需的统一任务成功率。

### 21.2 五个应共同测量的指标

| 指标 | 定义 | 为什么比功能数更有用 |
|---|---|---|
| 首次完成率 | 固定任务/环境/授权下，无额外人工提示而完成可验证结果的比例 | 直接反映当前执行闭环 |
| 人工干预负担 | 完成任务所需的额外确认、改配置、重发和接力次数；区分合理决策与系统故障 | 不把正常业务选择与坏体验混计 |
| 连续性 | 排队/回答/掉线/重启后，可信结果与原意图能否继续 | 检测 task/turn/进程寿命断点 |
| 有效执行成本 | 模型调用、实际 token、工具耗时、等待耗时与费用；按任务成功结果归一 | 避免只比较一轮响应速度 |
| 扩展首次可用性 | 同一 Skill/MCP/Plugin 从导入到真正完成首次任务的步骤与失败点 | 检测 registry、binding 与 runtime 接线 |

本报告没有这些实测值，表中未填分数。不能用源代码文件大小、函数数量、按钮数量或工具数量估算这些指标。

### 21.3 源码可以给出的可用性判断

对“完成常见开发任务”而言，OpenCode 在流式工具启动、shell 后台结果、子 Session、Code Mode、MCP pool、持久压缩窗口、Browser 图像和可扩展运行策略上有更连续的机制。[O06] [O15] [O18] [O20] [O22] [O29] [O33] 这是本报告判定其执行可用性结构更成熟的主要依据。

对“可治理的长期团队 Agent”而言，Peers 在身份、绑定版本、用户决策、记忆候选、产物采用和评测聚合上有更完整的业务表达。[P28] [P30] [P43] [P45] [P51] [P53] 但其优势是否能转化为用户成功，取决于这些对象能否参与实际工作，而非仅在后台被记录。

无法据此判断两个产品在所有用户群上的总体满意度。当前更准确的定位是：Peers 已有平台化 Agent 骨架，OpenCode 的执行机制在开发场景中连接得更紧；Peers 应用自身治理基础补齐执行能力，才能形成差异化。

### 21.4 静态复杂性与维护成本

Peers Turn 与 Orchestration 主文件承担大量职责，涉及模型、工具、权限、恢复和诊断。[P04] [P11] 这种集中组织利于最初查找入口，但修改一个阶段时容易牵动多个生命周期。OpenCode 将 coordinator、step、retry、history、compaction、restart、plugin 等职责拆开，并使用 scope 管理执行资源。[O05] [O06] [O07] [O11] [O15] [O26]

不能把文件大直接定性为架构差，或把文件多定性为更优。可以明确的维护风险是：若 registry、schema、executor 和运行准入由不同位置单独维护，就容易出现本报告已找到的可达性/schema 错位。结构调整应围绕这些具体问题，而非单纯拆文件。

<a id="causes"></a>

## 22. 根因模型：六种结构问题及其相互作用

```mermaid
flowchart TD
    A[能力代码存在] --> B{生产注册与准入一致?}
    B -->|否| B1[模型无法发现或调用]
    B -->|是| C{模型协议与 schema 准确?}
    C -->|否| C1[授权能力无法表达]
    C -->|是| D{结果包含足够观察信息?}
    D -->|否| D1[执行后无法检查和纠偏]
    D -->|是| E{上下文与结果可持续?}
    E -->|否| E1[长会话与恢复断裂]
    E -->|是| F{任务能组合并继续?}
    F -->|否| F1[过多模型往返或人工接力]
    F -->|是| G[可验证的用户结果]
```

图中判断不是运行测量分数，而是根据前文代码组织得出的检查顺序。

### 22.1 注册、准入与执行器缺少自动闭合校验

表现是 delegate_task 和旧 Plugin executor 存在，但默认模型工具图没有同等入口。[P01] [P05] [P20] [P26] 根因是“执行器已实现”的状态没有强制要求一个完整、可发现、可准入的工具合同。

建议建立构建/运行装配层的闭合检查：每个被宣称可用的 tool 必须有 schema、Owner、执行路由、能力绑定和结果合同。删除陈旧声明和不可达旧路径，与增加新注册同样重要。这是结构性修复，不是继续增加配置字段。

### 22.2 Provider 适配与能力目录按不同节奏演进

Peers 目录保守声明了 Anthropic 能力，实际执行也未携带 tools；问题是用户需要的模型驱动协议未补齐。[P39] [P40] 外部 CLI 又提供另一条执行路径，容易让不同层的能力被混计。

建议建立 per-protocol conformance：工具 schema、stream tool call、tool result、图像/文件、取消、用量、错误和压缩如何映射。目录根据真实 conformance 派生可用能力，保留原生与 external runtime 的边界。

### 22.3 人类授权没有完整反馈到模型 affordance

FullAccess 的本机允许集合已经改变，但模型仍看到 allowlist schema。[P05] [P14] [P15] 类似风险也可能出现在 MCP 动态工具或资源 readiness 更新后。

建议把准入后的可执行集合与模型工具定义绑定到同一个版本。授权可以扩大能力，但必须是用户明确操作；撤销必须让旧定义失效。应验证模型实际请求，不只检查 UI 模式值。

### 22.4 观察结果与人类展示是分开的通道

浏览器 screenshot 的动作结果没有图像回到模型。[P16] [O33] UI 显示成功容易掩盖模型观察不足。

建议将结果合同定义为模型可消费的内容、用户展示和可追溯 artifact 三种关联视图。图像有授权 locator/bytes，文本有明确来源，错误区分动作失败与结果未知。不能用一个 `success: true` 替代后续验证材料。

### 22.5 持久业务状态与有效运行上下文没有完全统一

Peers 保存许多任务和 trace，但压缩结果没有找到同等持久 replay window。[P07] 自动学习接口也存在未接通的边界。[P33] 因而“状态存进数据库”不一定维持下轮模型上下文。

建议先定义有效输入的真源：当前窗口、采用的记忆/Skill、待回答问题、排队输入和已结算工具结果。正常推进与重启采用相同重建规则，避免恢复代码另造上下文。

### 22.6 执行机制扩展较分散，修复流程容易停在错误终态

OpenCode 的 Hook、Code Mode、后台 shell/子 Session 能把新的策略与结果送回共同 runner。[O18] [O20] [O22] [O26] Peers 有多种 service，但普通用户任务遇到故障后，仍可能需要人工跨功能接力。

建议围绕一个统一的 continuation 合同演进：失败可以被终结，但用户目标与已完成结果可以继续；每次新准入必须明确原因和变化。资源修复、等待用户回答、子任务通知、恢复回执都应归入这个流程。

这些根因相互关联。只修注册，会暴露 Provider/schema 问题；只修工具执行，会暴露图像和上下文缺口；只增加重试而没有副作用边界，会制造重复执行。应按完整纵向链交付。

<a id="roadmap"></a>

## 23. 建议路线：先闭合已有能力，再增强组合和生态

以下是待评审建议，未进行产品代码修改，也不表示已经接受架构。优先级按用户任务影响与依赖关系判断；不提供未经估算的工期。

### 23.1 P0：消除当前默认链的确定性断点

| 改进 | 主要源码 Owner | 应复用的现有机制 | 可观察验收结果 |
|---|---|---|---|
| 默认委派接通或明确撤销不实入口 | Tool Registry、Turn/Delegation、Agent 装配 [P01] [P05] [P12] [P13] | 能力准入、深度/并发预算、父子执行来源 | 原生模型能调用获准委派，子结果回到父任务；未授权时明确拒绝 |
| FullAccess schema 与真实授权一致 | Registry、Desktop tools、Workspace Selector [P05] [P14] [P15] | 设备用户显式授权、session scope、AUTO/MANUAL 规则 | 已授予权限的构建命令能表达和执行；撤销后旧能力失效 |
| Browser screenshot 返回模型图像 | browser agent_tools、附件结果链 [P16] | 现有浏览器 worker、会话/lease、附件授权 | 模型依据截图区别视觉状态，并完成下一步正确动作 |
| 压缩形成持久有效窗口 | Turn、Compression、消息历史 Owner [P06] [P07] | 原消息、Provider trace、snapshot 与来源 | 下一轮/重启重放同一有效窗口，旧历史不被无条件重复注入 |
| 完成 Anthropic 原生工具协议 | ProviderService、能力目录 [P39] [P40] | admission、工具定义、用量和诊断 | 同一文件/shell/问答任务通过原生 Anthropic 完成工具往返 |
| 处理旧 Plugin executor 可达性 | 本地 plugins、capability executor、registry [P20] [P26] | 资源版本、tool proposal、device receipt | 存在的 Plugin 工具进入同一治理链；旧不可达路径清理明确 |

这些改进不一定同等大小。原生 Provider 协议和持久压缩窗口需要更完整设计；注册/schema 对齐看起来较小，也必须从真实模型请求验证闭环。

### 23.2 P1：提高复杂任务的连续执行能力

| 改进 | 依赖 | 可观察验收结果 |
|---|---|---|
| MCP 完整连接生命周期 | P0 工具/结果合同明确 | 同配置连接复用、动态工具更新、stateful server、OAuth/elicitation 完成 |
| 模型驱动持久终端和后台任务 | 现有 PTY/worker/receipt、准确本机权限 | 启动、读取、输入、等待、取消和重启后的进程身份一致 |
| 受限 Code Mode | 已闭合工具 catalog、预算、结果收敛 | 内部工具不绕过权限，独立调用并发，取消与结果明细完整 |
| 命名子 Agent / 后台子 Session | 默认委派可达，父子身份合同 | 父任务等待/继续/追问均指向正确子任务，深度限制不丢失 |
| Runtime Hook SDK 与 scope | 可明确的 lifecycle Owner | 注册顺序、失败语义、卸载清理和显式 deny 边界经验证 |
| Form 与 steer | 持久用户决策、inbox/turn 边界 | 多问题提交后真实续跑，中途纠偏在声明的边界生效 |

### 23.3 P2：扩大差异化与自动化范围

- **记忆质量**：使用实际 embedding/retrieval 评估，完善中文、代码和业务决策召回，证明长期工作收益。[P30] [P31]
- **扩展 UI**：在固定工作台之上提供 schema/action 和贡献接口，保持资源与交互 Owner，不引入渲染器权限旁路。[P36] [P37] [O38]
- **长期目标**：把计划任务、编排与用户目标连成明确的暂停、续跑、预算和结果确认机制。[P11] [P46] [O09]
- **OS Computer Use 探索**：在 Host capability、观察反馈和人工接管合同清楚后，再增加系统桌面执行；当前不能标成已完成。
- **跨 Station Agent 协作**：在本地委派闭环完成后，再评审 A2A 的身份、预算、取消和副作用边界。[P48]

### 23.4 不宜采用的追赶方式

不要把 OpenCode 的 Effect/TypeScript 文件结构原样复制到 Go/Rust。可借鉴的是语义：scope 生命周期、持久 inbox、工具 catalog、有效历史窗口、稳定进程句柄和统一 Hook Owner。Peers 需要与既有 Client/Station 和 Proto 合同适配。

不要用新 wrapper 长期包住旧不可达路径；迁移时应明确删除旧 Owner 和陈旧声明。不要为降低确认次数改变显式拒绝规则，也不要让外部 Agent session 在本系统中隐式拥有所有本机能力。

不要只优化报错。每个改进应有一条真实任务完成路径；如果用户只能更清楚地知道“仍然不能使用”，可用性差距并未收敛。

<a id="benchmarks"></a>

## 24. 同题对照实验方案：可执行但尚未运行

本节给出下一阶段研究协议。所有结果栏当前均为**未运行**，不代表本次执行授权，不包含合成或模拟数据。

### 24.1 共同环境与记录

选择同一个模型及可比原生协议、相同温度/预算、同一工作区快照、同一网络和授权 profile。若一侧不支持该协议能力，应记录“此配置不可执行”，不要悄悄替换模型后继续计分。模型差异可以另开一组实验。

每次保存任务输入、模型实际请求、工具定义、tool-call/result、人工回答、产物、用量、耗时分类与源版本。失败分成不可达、准入/资源、模型协议、工具执行、结果观察、上下文、恢复和任务理解，避免全部归入“模型不好”。

同一 scenario 的 build、账户、浏览器、数据库和 login 由 Suite 复用；每个案例只重置自己的数据和工作区。故障注入只作用于实验拥有的运行资源。用户独立进程不在测试资源中。

### 24.2 实验 A：从意图到代码、测试和交付

**任务**：在同一小型仓库修复一个已知可复现缺陷，要求读取实现、定位原因、编辑代码、执行真实回归测试并给出变更说明。

**验证**：源码 diff 与正确修复一致，原失败用例通过，没有不相关变更，最终说明引用真实运行结果。分别用 Standard 与显式开发 FullAccess profile，记录必要授权和错误干预。

**判别差距**：文件/shell 可达性、FullAccess schema、模型工具协议、测试结果回到模型。完成率与成本均未测。

### 24.3 实验 B：暂时限流、超时和预算终止

**任务**：相同模型任务中注入受控 RateLimit/Timeout，另一个案例达到 step/token 预算。

**验证**：重试符合明确上限和 retry-after，用户不会得到重复副作用；预算结束提供已完成结果和可继续信息。若需要换模型，能观察新准入与新 Attempt。

**判别差距**：Peer 直接错误分支与 OpenCode retry policy 的实际影响。[P04] [O11] [O16]

### 24.4 实验 C：长会话压缩与重启

**任务**：同一会话累积真实工具输出直到触发压缩，随后提问早期决策、继续工作、重启实验服务，再继续同一任务。

**验证**：工具配对完整，早期重要决定不丢失，使用的有效窗口可追溯；后续请求中旧历史没有被意外重复注入，摘要模型/配置变化触发正确失效。

**判别差距**：持久 replay window、压缩成本与回答正确性。不能把消息数量固定为某个虚构“最佳长度”。[P06] [P07] [O14] [O15]

### 24.5 实验 D：排队、纠偏、问答和 Todo

**任务**：Agent 正在工作时，用户发出“先停写，只调查”；再发送独立下一项任务，回答一个多问题表单，关闭并重新打开会话。

**验证**：steer 与 queue-next 语义明确，正在结算的副作用不被偷偷改参数，回答进入正确 turn，Todo 与真实结果一致，队列顺序和取消幂等。

**判别差距**：运行期意图控制、持久用户决策与 Form 表达。[P09] [P34] [P35] [O08] [O35] [O36]

### 24.6 实验 E：后台终端与断点续接

**任务**：启动一个长运行程序，读取阶段输出，向交互提示输入答案，等待结束；在第二次运行中重启实验拥有的 Agent 服务，在第三次运行中用户取消。

**验证**：进程身份、cwd、输出游标、最终 exit code 和取消结果正确；幸存进程不被无故重做；已完成副作用不被错误复写。

**判别差距**：同步 shell、持久 PTY、daemon 和 receipt recovery 的实际共同表现。[P19] [P21] [P22] [O07] [O20] [O21]

### 24.7 实验 F：多工具组合和子 Agent

**任务**：调查多个独立模块，按读取结果进一步查询，汇总为一个有源码引用的报告；另一个任务由明确专长 Agent 并行调查后交给父 Agent。

**验证**：所有工具遵守同等权限，结果来源可追踪；内部程序分支不使用未列 catalog 的工具；子任务深度、取消、模型身份、父子结果关系明确。

**判别差距**：默认委派可达性、Code Mode 的有效请求减少、后台子会话交互。普通工具与 Code Mode 的差异应在同一 side 也单独对照。[P05] [P12] [O18] [O22]

### 24.8 实验 G：真实外部 Skill/Plugin 首次可用

**任务**：导入同一个含脚本和参考资料的 Skill，完成首次任务，再更新并回滚；导入一个实际 Plugin 工具，并测试失败加载后的修复和卸载。

**验证**：模型正确发现并载入资源，脚本在声明的环境执行；每次使用能关联版本；旧插件 scope 清理，失败 revision 不广告可用。

**判别差距**：目录/资源/绑定/registry/执行的连续性，而非 UI 列表出现名字。[P26] [P27] [P28] [O23] [O27] [O28]

### 24.9 实验 H：MCP 协议与状态

**任务**：分别调用无状态/stateful stdio、HTTP、legacy SSE 和 OAuth server，触发工具列表更新、resource/prompt 与 elicitation。

**验证**：第二次调用保留应保留的状态，配置/凭据变化正确失效；服务端事件更新能力，用户回答回到 server，媒体内容进入模型。

**判别差距**：连接池、协议生命周期、动态 schema、认证和双端执行 Owner。[P23] [P24] [P25] [O29] [O30] [O31]

### 24.10 实验 I：动态浏览器和人工接管

**任务**：在同一自有测试网站完成包含异步状态、视觉反馈、上传、dialog 的操作；用户中途接管后交回 Agent。

**验证**：模型拿到真实图像/DOM，旧引用不继续操作新页面，最后检查服务端数据；断线结果未知时不盲目重复提交。

**判别差距**：观察反馈、操作配套、browser lease 和桥接结果。[P16] [P17] [O32] [O33] [O34]

### 24.11 实验 J：跨会话记忆与可撤回来源

**任务**：学习一个中文工作偏好、一个稳定决策和一个短期事实，在新会话中用不同措辞调用；随后修改/撤回其中一项。

**验证**：正确采用相关来源，未批准候选不被当事实，过期项不继续影响新任务，原始会话证据可追溯。对 instruction/文件方式也使用同等问题，避免偏袒某种数据结构。

**判别差距**：Peers 记忆治理与检索质量、OpenCode 指令/历史方式的实际效果。[P29] [P30] [P31] [P49] [O39]

### 24.12 输出方式

实验结果应按 scenario 给出成功/失败事实、根因、真实 trace 与产物，才计算汇总指标。需要失败原始材料，而不是只收集漂亮截图。先进行少量可重复的机制验证，再设计统计样本；没有足够样本前不报告稳定百分比或延迟优劣。

<a id="limitations"></a>

## 25. 不确定性、反证入口与本次交付范围

### 25.1 仍需实测或补证的判断

| 判断 | 当前依据 | 能改变判断的证据 |
|---|---|---|
| 默认委派不可达 | 生产 wiring、registry、dispatch 对照 | 同版本真实 Provider 请求中出现有效 delegate schema，且完成调用 |
| FullAccess schema 影响执行 | 设备允许与模型定义不一致 | 真实请求、provider validation 和模型行为 trace；可以证明具体影响大或小 |
| 压缩可能重复处理旧历史 | 内存应用与完整 reload 路径 | 持久窗口入口或连续多轮/重启后的实际 replay trace |
| 旧 Plugin 未进入治理链 | registry/executor allowlist/使用检索 | 真实 production 注册和 capability 路由，带正确 binding/receipt |
| MCP stateful 兼容有限 | per-call 初始化、简化 transport | 完成同题协议 suite，或新的持久 client/transport 实现 |
| 浏览器缺模型截图反馈 | agent_tools 返回元数据 | 同工具实际将受授权图像内容送入模型请求的完整路径 |
| memory lifecycle hook 接入有限 | 接口与生产调用不闭合 | 生产注册、触发与结果采用证据 |
| 通用 OS Computer Use 未发现 | 两侧核心/desktop/schema 范围检索 | 完整内置系统观察—模型—动作—验证调用链与真实演示 |
| 业务治理上的 Peers 优势 | 记忆、资源、产物、Evaluation 聚合 | OpenCode 核心或已接入扩展中的同等实现，应按是否 builtin 区分 |

负面判断保留范围限定；本报告不是所有可选插件、未来版本和所有部署的全称否定。源码足以支持结构性差距，不足以替代真实用户成功率。

### 25.2 已完成的开发流程接入

在 `peers-agent` worktree 执行了 `make skills IDE=trae`，安装项目 canonical Skills 与工作区 Hook 配置。安装结果中 Skills 与 Hook 配置检查通过；`make workflow-doctor IDE=trae` 通过。

集成源摘要为 `7b3631418f6b6fe1aa08213979529a5a47e69b59dc093fffe1d27563842852d5`。安装 audit 为 DEGRADED，原因是 callback probe 缺少真实宿主事件上下文：`HOOK_CALLBACK_CONTEXT_MISSING`，probe 状态 INVALID。**配置已经安装，真实事件回调尚未验证。** 这不表示 Hook 已经实际执行成功，也不构成产品 Runtime Hooks 能力证明。

### 25.3 本次实际工作与未执行工作

完成了固定版本源码研究、反证核查、报告与证据集整理，以及交付文件的路径、引用和哈希一致性检查。产品源码没有按本报告建议改动；未提交、推送、部署或重启产品服务，未运行提出的同题实验。

本报告存放在历史研究层，不取代 Agent 当前架构真源。后续选定改进后，应先评审对应 Owner、合同与验收路径，再进入开发。没有将临时研究推论沉淀为新的强制 invariant：`no_growth_needed`，原因是这些差距仍属于固定版本调查与待评审建议。

## 26. 核心源码阅读路线

以下索引帮助后续实现者按问题进入源码。精确摘录和文件摘要见附件；所有引用均属于本报告固定快照。

| 问题 | Peers 阅读顺序 | OpenCode 对照阅读顺序 |
|---|---|---|
| 能力为什么在产品里却不能调用 | 装配 [P01] → registry [P05] → authority [P51] → executor [P20] | Agent [O01] → Tool [O17] → runner [O06] |
| 某个模型能否驱动本地工具 | Provider dispatch [P39] → catalog [P40] → conformance tests [P55] | Provider [O12] → request contract [O13] → runner tests [O49] |
| 任务中断后应如何继续 | ChatTask [P08] → receipt recovery [P22] → recovery tests [P56] | coordinator [O05] → inbox [O08] → restart [O07] → shell tests [O52] |
| 压缩为什么没有延续到下轮 | Compression [P06] → apply/reload [P07] | compaction [O14] → history [O15] → native tests [O51] |
| 本机完整权限为什么没兑现 | Registry [P05] → Rust tools [P14] → Workspace Selector [P15] | shell [O20] → PTY [O21] → Permission [O41] |
| 子 Agent 为什么不能默认使用 | Registry [P05] → child loop [P12] → Delegation [P13] | subagent [O22] → builtin agents [O03] → tests [O50] |
| MCP 状态为什么不能连续 | MCP owner [P24] → Station runtime [P23] → Client runtime [P25] | pool [O29] → client [O30] → dynamic tools [O31] → tests [O47] |
| 插件如何进入整个生命周期 | local plugins [P26] → executor [P20] → registry [P05] | context [O25] → source [O27] → activation [O28] → Hooks [O26] |
| 截图为什么没有视觉反馈 | browser bridge [P16] → worker [P17] | tools image [O33] → RPC [O32] → CDP [O34] |
| 长期记忆为何未命中 | Memory [P30] → embedding [P31] → assembly [P29] → tests [P57] | instruction [O39] → history [O15] → Skill [O23] |
| 如何证明新能力真的改善用户任务 | Evaluation [P43] → evidence [P44] → artifact [P45] | runner tests [O49]、Goal tests [O46]、真实 Session/文件结果 [O40] |

### 引用定义

[P01]: ./20261115-agent-opencode-lifecycle.sources.md#cite-1
[P02]: ./20261115-agent-opencode-lifecycle.sources.md#cite-2
[P03]: ./20261115-agent-opencode-lifecycle.sources.md#cite-3
[P04]: ./20261115-agent-opencode-lifecycle.sources.md#cite-4
[P05]: ./20261115-agent-opencode-lifecycle.sources.md#cite-5
[P06]: ./20261115-agent-opencode-lifecycle.sources.md#cite-6
[P07]: ./20261115-agent-opencode-lifecycle.sources.md#cite-7
[P08]: ./20261115-agent-opencode-lifecycle.sources.md#cite-8
[P09]: ./20261115-agent-opencode-lifecycle.sources.md#cite-9
[P10]: ./20261115-agent-opencode-lifecycle.sources.md#cite-10
[P11]: ./20261115-agent-opencode-lifecycle.sources.md#cite-11
[P12]: ./20261115-agent-opencode-lifecycle.sources.md#cite-12
[P13]: ./20261115-agent-opencode-lifecycle.sources.md#cite-13
[P14]: ./20261115-agent-opencode-lifecycle.sources.md#cite-14
[P15]: ./20261115-agent-opencode-lifecycle.sources.md#cite-15
[P16]: ./20261115-agent-opencode-lifecycle.sources.md#cite-16
[P17]: ./20261115-agent-opencode-lifecycle.sources.md#cite-17
[P18]: ./20261115-agent-opencode-lifecycle.sources.md#cite-18
[P19]: ./20261115-agent-opencode-lifecycle.sources.md#cite-19
[P20]: ./20261115-agent-opencode-lifecycle.sources.md#cite-20
[P21]: ./20261115-agent-opencode-lifecycle.sources.md#cite-21
[P22]: ./20261115-agent-opencode-lifecycle.sources.md#cite-22
[P23]: ./20261115-agent-opencode-lifecycle.sources.md#cite-23
[P24]: ./20261115-agent-opencode-lifecycle.sources.md#cite-24
[P25]: ./20261115-agent-opencode-lifecycle.sources.md#cite-25
[P26]: ./20261115-agent-opencode-lifecycle.sources.md#cite-26
[P27]: ./20261115-agent-opencode-lifecycle.sources.md#cite-27
[P28]: ./20261115-agent-opencode-lifecycle.sources.md#cite-28
[P29]: ./20261115-agent-opencode-lifecycle.sources.md#cite-29
[P30]: ./20261115-agent-opencode-lifecycle.sources.md#cite-30
[P31]: ./20261115-agent-opencode-lifecycle.sources.md#cite-31
[P32]: ./20261115-agent-opencode-lifecycle.sources.md#cite-32
[P33]: ./20261115-agent-opencode-lifecycle.sources.md#cite-33
[P34]: ./20261115-agent-opencode-lifecycle.sources.md#cite-34
[P35]: ./20261115-agent-opencode-lifecycle.sources.md#cite-35
[P36]: ./20261115-agent-opencode-lifecycle.sources.md#cite-36
[P37]: ./20261115-agent-opencode-lifecycle.sources.md#cite-37
[P38]: ./20261115-agent-opencode-lifecycle.sources.md#cite-38
[P39]: ./20261115-agent-opencode-lifecycle.sources.md#cite-39
[P40]: ./20261115-agent-opencode-lifecycle.sources.md#cite-40
[P41]: ./20261115-agent-opencode-lifecycle.sources.md#cite-41
[P42]: ./20261115-agent-opencode-lifecycle.sources.md#cite-42
[P43]: ./20261115-agent-opencode-lifecycle.sources.md#cite-43
[P44]: ./20261115-agent-opencode-lifecycle.sources.md#cite-44
[P45]: ./20261115-agent-opencode-lifecycle.sources.md#cite-45
[P46]: ./20261115-agent-opencode-lifecycle.sources.md#cite-46
[P47]: ./20261115-agent-opencode-lifecycle.sources.md#cite-47
[P48]: ./20261115-agent-opencode-lifecycle.sources.md#cite-48
[P49]: ./20261115-agent-opencode-lifecycle.sources.md#cite-49
[P50]: ./20261115-agent-opencode-lifecycle.sources.md#cite-50
[P51]: ./20261115-agent-opencode-lifecycle.sources.md#cite-51
[P52]: ./20261115-agent-opencode-lifecycle.sources.md#cite-52
[P53]: ./20261115-agent-opencode-lifecycle.sources.md#cite-53
[P54]: ./20261115-agent-opencode-lifecycle.sources.md#cite-54
[P55]: ./20261115-agent-opencode-lifecycle.sources.md#cite-55
[P56]: ./20261115-agent-opencode-lifecycle.sources.md#cite-56
[P57]: ./20261115-agent-opencode-lifecycle.sources.md#cite-57
[P58]: ./20261115-agent-opencode-lifecycle.sources.md#cite-110
[P59]: ./20261115-agent-opencode-lifecycle.sources.md#cite-111
[O01]: ./20261115-agent-opencode-lifecycle.sources.md#cite-58
[O02]: ./20261115-agent-opencode-lifecycle.sources.md#cite-59
[O03]: ./20261115-agent-opencode-lifecycle.sources.md#cite-60
[O04]: ./20261115-agent-opencode-lifecycle.sources.md#cite-61
[O05]: ./20261115-agent-opencode-lifecycle.sources.md#cite-62
[O06]: ./20261115-agent-opencode-lifecycle.sources.md#cite-63
[O07]: ./20261115-agent-opencode-lifecycle.sources.md#cite-64
[O08]: ./20261115-agent-opencode-lifecycle.sources.md#cite-65
[O09]: ./20261115-agent-opencode-lifecycle.sources.md#cite-66
[O10]: ./20261115-agent-opencode-lifecycle.sources.md#cite-67
[O11]: ./20261115-agent-opencode-lifecycle.sources.md#cite-68
[O12]: ./20261115-agent-opencode-lifecycle.sources.md#cite-69
[O13]: ./20261115-agent-opencode-lifecycle.sources.md#cite-70
[O14]: ./20261115-agent-opencode-lifecycle.sources.md#cite-71
[O15]: ./20261115-agent-opencode-lifecycle.sources.md#cite-72
[O16]: ./20261115-agent-opencode-lifecycle.sources.md#cite-73
[O17]: ./20261115-agent-opencode-lifecycle.sources.md#cite-74
[O18]: ./20261115-agent-opencode-lifecycle.sources.md#cite-75
[O19]: ./20261115-agent-opencode-lifecycle.sources.md#cite-76
[O20]: ./20261115-agent-opencode-lifecycle.sources.md#cite-77
[O21]: ./20261115-agent-opencode-lifecycle.sources.md#cite-78
[O22]: ./20261115-agent-opencode-lifecycle.sources.md#cite-79
[O23]: ./20261115-agent-opencode-lifecycle.sources.md#cite-80
[O24]: ./20261115-agent-opencode-lifecycle.sources.md#cite-81
[O25]: ./20261115-agent-opencode-lifecycle.sources.md#cite-82
[O26]: ./20261115-agent-opencode-lifecycle.sources.md#cite-83
[O27]: ./20261115-agent-opencode-lifecycle.sources.md#cite-84
[O28]: ./20261115-agent-opencode-lifecycle.sources.md#cite-85
[O29]: ./20261115-agent-opencode-lifecycle.sources.md#cite-86
[O30]: ./20261115-agent-opencode-lifecycle.sources.md#cite-87
[O31]: ./20261115-agent-opencode-lifecycle.sources.md#cite-88
[O32]: ./20261115-agent-opencode-lifecycle.sources.md#cite-89
[O33]: ./20261115-agent-opencode-lifecycle.sources.md#cite-90
[O34]: ./20261115-agent-opencode-lifecycle.sources.md#cite-91
[O35]: ./20261115-agent-opencode-lifecycle.sources.md#cite-92
[O36]: ./20261115-agent-opencode-lifecycle.sources.md#cite-93
[O37]: ./20261115-agent-opencode-lifecycle.sources.md#cite-94
[O38]: ./20261115-agent-opencode-lifecycle.sources.md#cite-95
[O39]: ./20261115-agent-opencode-lifecycle.sources.md#cite-96
[O40]: ./20261115-agent-opencode-lifecycle.sources.md#cite-97
[O41]: ./20261115-agent-opencode-lifecycle.sources.md#cite-98
[O42]: ./20261115-agent-opencode-lifecycle.sources.md#cite-99
[O43]: ./20261115-agent-opencode-lifecycle.sources.md#cite-100
[O44]: ./20261115-agent-opencode-lifecycle.sources.md#cite-101
[O45]: ./20261115-agent-opencode-lifecycle.sources.md#cite-102
[O46]: ./20261115-agent-opencode-lifecycle.sources.md#cite-103
[O47]: ./20261115-agent-opencode-lifecycle.sources.md#cite-104
[O48]: ./20261115-agent-opencode-lifecycle.sources.md#cite-105
[O49]: ./20261115-agent-opencode-lifecycle.sources.md#cite-106
[O50]: ./20261115-agent-opencode-lifecycle.sources.md#cite-107
[O51]: ./20261115-agent-opencode-lifecycle.sources.md#cite-108
[O52]: ./20261115-agent-opencode-lifecycle.sources.md#cite-109
