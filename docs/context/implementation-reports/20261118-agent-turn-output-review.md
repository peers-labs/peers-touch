---
status: draft
owner: Agent / Client Platform
date: 2026-11-18
classification: source-research-and-design-candidate
---

# Agent Turn、回答与多媒体产出：真实代码差距及逐步实施方案

这是基于当前工作区源码的研究报告、可操作原型和架构候选。生产内核尚未按本方案改造；本报告不代表设计已确认，也不是冻结的执行计划。

## 1. 建议先做什么

推荐先把**有序 Turn 投影和现有文件变更事实**接完整，再升级工具结果和资源读取。我们的主要缺口不是缺几个媒体控件，而是信息在协议、存储投影、页面渲染之间被压平或丢弃。

- Station 已有带顺序、attempt 和 actor 边界的持久事件，写入后再分发。应复用这个事件 Owner，客户端按游标恢复；不新增平行事件库。[P04][P05][P06][P08]
- Desktop 合并多个模型 leg 时覆盖正文和 thinking，工具聚合后又统一排在正文前。中途解释、读文件、搜索、编辑、运行之间的顺序无法完整表达。[P02][P20]
- TurnArtifact 已有修改类型、前后摘要、统一差异和截断标志；客户端产物投影丢弃这些字段。先透传现有事实，就能提升文件集合的可审阅性。[P11][P12][P14]
- 工具结果还是 `Content string`。共享图片、音频、视频、隔离 HTML 控件虽已存在，却缺少从工具结果到授权资源的完整消费链。[P24][P25][P26]
- OpenCode 的有序内容、工具专用表达和时间线值得借鉴；**其任意 MIME 契约不等于所有 MIME 都有完整预览**。当前默认工具输出通道只提取文本，FileMedia 明确支持图片、音频、SVG，其他二进制有降级；不能据此宣称原生视频/PDF 全部完成。[O03][O06][O07][O08][O09]

用户要的阅读路径是：参考来源与思考按需展开 → 说明和执行过程交错 → 最终回答直接阅读 → 一组关联文件和媒体 → 查看、复制、播放、下载、继续任务。过程不应成为一长串默认展开的诊断卡。

### 1.1 取舍与破坏范围

本报告的“目标”拆成**已有基础、比较判断、采用方式、变更影响**。结构优势来自源码，不等于已测效果、成功率或性能更优。完整 A–M 的 85 个节点取舍见[整体生命周期报告](20261118-agent-lifecycle-review.md)；本报告展开对应的 S0–S7。

| 片 | 比较／处置 | 保留 | 新增／替换 | 影响与数据边界 |
| --- | --- | --- | --- | --- |
| S0 | 产品不同，固定 Peers 合同 | 现有 Agent/Task/事件/资源 Owner | 基线、取舍与验收设计；不改内核 | 文档增量；生产未实施 |
| S1 | 借 OpenCode 有序阅读，适配 Peers | Station 持久事件/ASC、现有 Markdown/工具卡 | 替换新 Turn 的覆盖正文和工具前置分区投影 | 内部替换；旧历史不猜造顺序、不清消息 |
| S2 | 两边结合 | Peers 现有 diff/hash/截断事实 | 借专用 patch/变更集合表达，透传丢弃字段 | 增量投影；不造第二 diff 服务 |
| S3 | 借 text/file 契约，结合 Peers 授权 | 文本工具、资源 Owner、版本、ledger | 替换 string 作为唯一结果源；新增 ToolContent/ResourceRef 与模型编码 | 协议扩展、内部替换；旧端文本由唯一新真源派生，不维持双可写路径 |
| S4 | 两边结合 | LogicalArtifactVersion/check/accept 和真实 Markdown | 成果集合、结构/目录与原始字节消费 | 增量；不替换版本 Owner 或默认复制全部工作区 |
| S5 | Peers 媒体原语 + OpenCode file 分派结合 | 现有图/音/视频、隔离 HTML 原语 | 接真实结果 resolver，补格式和资源故障路径 | 增量；不承诺万能 viewer，播放效果优势未测 |
| S6 | 借独立 fork/恢复机制，适配 Peers | ASC、回执、版本、旧消息分支 | 资源跨设备读取、独立 Conversation fork 和结果动作 | 行为／协议增量；不删除旧 branch；未知副作用不盲重跑 |
| S7 | 同题验证，当前不判谁整体更好 | 原型证据与生产证据分开 | 继承、新增、对齐、结合四组真实证据 | 验收工作；当前均未取得生产通过结论 |

**依赖修订：S3 先完成稳定资源引用、授权字节与模型图像编码，整体路线对应 R4a；之后才能做 R3 视觉辨认和纠错。完整成果 UI／播放器／viewer 属于 R4b，可后置。** 不能先做视觉闭环，再补它所依赖的图像通道。

### 1.2 必要性和成本复审：S0–S7 不是首期全部必做

2026-11-23 复审：先做真实有序阅读、现有 diff/文件交付、停止/恢复；图像模型、音视频播放、独立 fork、第二设备与完整会话搬迁按实际产品范围启用。**本节覆盖原先偏宽的 S0–S7/12 类任务首期建议。** 已经向用户公布的能力仍须验证或修复；暂缓只适用于新增范围，不把假支持保留在入口。

| 片 | 应不应该做 | 最小值得投入的范围 | 专家估算与归并 |
| --- | --- | --- | --- |
| S0 | 应做，复用已有研究 | 当前运行/源码基线、首期类型与失败/保留合同；不重复本轮研究 | W00 2–4 人日，整体共享 |
| S1 | 必须做 | 沿持久事件替换有损新 Turn 投影，旧历史降级；复用 Markdown/工具卡 | W04 5–9 人日，含基础游标接线 |
| S2 | 必须做，成本较低 | 透传已有 diff/hash/截断，真实文件修改集合；不新建 diff 服务 | 局部 1–3 人日，已含 W06 4–7，不与 S4 再加总 |
| S3 | 图像/视觉启用时必须 | text/resource 最小契约、稳定引用、授权字节；选定一个图像模型编码 | W10 6–11 + W11 4–7 = 10–18 人日；不含全 MIME 模型消费 |
| S4 | 核心文件交付应做，收窄结构预览 | 真实下载/版本/采用/反馈和成果索引；JSON/CSV 保原字节；复杂数据 viewer 后置 | 局部 2–3 人日，含在与 S2 共享的 W06 4–7 |
| S5 | 有真实媒体输出再接 | 复用既有播放器/隔离 HTML；PDF/Office/未知文件先下载 | W19 2–4 人日，资源前置 W10 只算一次；不含音视频模型理解 |
| S6 | 恢复应做，其余按需 | 核心先 cursor/回执恢复；独立 fork/会话迁出与第二设备分开启用 | W07 6–10 已含整体恢复；fork W16a 5–9、档案迁出W16b 4–7、设备W28 3–6按需加；尚无W10则资源基础另加一次6–11 |
| S7 | 每个启用路径必须验，不扩大承诺 | 文本/真实文件修改交付/长工具输出/停止断线；图像、媒体、子任务、fork、第二设备按支持范围加验 | 必要 E2E 已含各 W 包，不再立“全格式验收”重复计价 |

上述为熟悉项目的工程师人日，含必要设计、实现、协商/迁移和真实 E2E，**不是实测工时、报价或日历排期**。Desktop+Station、既有工具与一种已支持原生协议为估算主范围；W 编号用于整体成本归并。整体建议持续工作范围 48–86 人日；加浏览器视觉 58–104 人日；S 表是该范围的投影视角，**禁止再把 S 表总和加到整体上**。完整 85 项及唯一工程包在[整体必要性与成本复审](20261123-agent-necessity-cost-review.md)。

最贵的是协议、授权和失败语义：S3 的混合版本/模型编码、S6 的未知副作用、持久恢复和跨设备。已有 diff 字段、下载/版本操作和播放器接线相对便宜。不做万能 viewer，不等于放弃交付；原字节真实下载是核心。能够播放与模型能够理解必须分开定范围。音视频模型消费仅建议 W20 的 2–4 人日可行性探索；供应商/任务未选定，不杜撰实施总价。

### 1.3 每次都能体验的增量开发

用户视角的候选路线见[可见增量开发路线](20261123-agent-visible-increment-proposal.md)：先真实回复→读对目录→拿到文件→可信差异，再补有序阅读、queue/决定/停止、恢复和真正steer。每次交付同一入口、一个操作、前后效果及实际证据；源码/接口完成不独立算用户进展。有序投影可先真实事件只读对比，再一次正式切换；持久窗口/资源协议保留原子边界。这是待评阅路线，不是冻结Plan或生产通过结果。

逐步执行的约束见[对齐与验收约束](20261123-agent-visible-increment-proposal.md#controls)：每个U仅按列出的有界子条款计结果，关联原节点不能整项代填。U06只有恢复实际缺失解释且用户能直接阅读才单列；U13限流/凭据/未知回执分别验；U21局部删除不证明全域purge。每次diff反查接受合同，证据分页面、真实模型/工具/持久读回和成果正确性三层；只修报错而动作仍失败不能关闭用户结果。当前入口/写集/运行矩阵与适用Task-Gate均尚未绑定，产品效果全部未证明。

## 2. 版本、范围与证据口径

| 对象 | 固定源码版本 | 核查口径 |
| --- | --- | --- |
| OpenCode | `024a1462f55aa64243b859729b2d0816b42b17e3`，本地 `dev` | schema、工具、模型适配、GUI、时间线 |
| Peers 当前开发工作区 | `932d3ac5e445a298a0a88ad04087527b83c51b3b`，`feat/peers-agent` | 工作树实际文件；HEAD 不代表所有未提交文件 |
| Peers 主工作区 | `78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a` | 对照真实 AssistantMessage/chat.ts；两文件与研究时 peers-agent 字节一致 |
| 原型研究基线 | 本轮修改前的 MessageBubble/types/ResultView | 归档切片 P28–P30，不等于本轮改造后的原型 |

证据集包含 59 个源码切片，保存文件 SHA256、路径、行范围和原文。它们是**源码观察**，不是模型运行、线上二进制或跨设备验收。代码链接用于定位；随着工作树变化，准确的研究原文以归档切片和 SHA256 为准。特别是本轮已修改的原型，不能用新文件去解释旧行范围。

本轮覆盖范围是一个有限闭集：OpenCode 的 11 种消息、3 种 Assistant 内容、2 种工具内容、14 个专用工具 renderer、13 种时间线行，加上 MIME 分类与统一兜底。没有穷举无限多个 MIME 字符串；穷举的是**所有分派规则、分派分支和未命中时的行为**。

不在本轮生产实施范围：新 Agent 调度内核、Provider 全面迁移、语音输入、真实生成图片/视频引擎、第三方文档转换、发布。音视频输出表达属于范围；语音输入继续延后。

## 3. OpenCode 的完整表达谱系

### 3.1 消息和有序内容

| 消息类型 | 用户含义 | Peers 应如何表达 |
| --- | --- | --- |
| `user` | 请求、文件、Agent/Skill 引用 | 输入气泡；保留提交时上下文 |
| `assistant` | 多段 text/reasoning/tool | 一个 Turn 中有序交错；最后一段回答不覆盖过程 |
| `shell` | 用户直接执行的 shell | 与 Agent 工具调用区分来源；展示命令、退出码和输出 |
| `skill` | Skill 加载 | 安静摘要；可核对来源与是否生效 |
| `system` | 执行期间系统更新 | 可读描述；不把模型侧全文强塞给用户 |
| `synthetic` | 系统生成的输入 | 明确合成来源；不能伪装用户原话 |
| `agent-switched` | 执行 Agent 变化 | Turn 内状态说明，历史绑定不随当前设置变化 |
| `model-switched` | 模型变化 | 可见切换点和本次采用模型 |
| `location-switched` | 项目/位置变化 | 指明位置变化；资源读取重新核对作用域 |
| `compaction` | 上下文压缩 | 展示压缩事件、保留内容及恢复边界 |
| `idle` | 一轮停止活动 | 区分已完成、用户停止、失败和等待 |

依据：[O01][O02][O24]。Peers 不必逐字复制这些内部标签，但每一种用户可感知的变化都应有明确表达。

Assistant 的内容按数组顺序包含 `text`、`reasoning`、`tool`。工具状态含 streaming/running/completed/error 及创建、运行、完成时间。时间顺序与工具身份是两个轴，不能先收集全部工具、再渲染一段正文。[O01][O05][O14]

工具内容联合为 `text` 和 `file`，file 携带 URI、MIME、可选名称。超长文本截断器尝试保存全文，返回截断文本、保存路径的 text 提示及成功时的 `metadata.outputPath`；原有 file content 保留，**不会为这份全文自动新增 file content**。保存失败明确写入提示。源码保留配置为 7 天并有回收流程，不构成永久资源承诺。`currentToolOutput` 仅抽取 text，file 不进入默认字符串；GenericTool 只展示标题、输入摘要和状态。**文件保存、模型消费、GUI 预览／下载，必须分别证明。**[O03][O06][O07][O18][O23]

### 3.2 专用工具 renderer：14 个分支及兜底

| renderer | 主要表达 | Peers 目标及注意点 |
| --- | --- | --- |
| `read` | 文件路径、片段；媒体专用分支 | 路径和读取范围可看；图像需授权资源引用 |
| `list` | 目录内容 | 可展开目录；区分工作区浏览与本轮成果目录 |
| `glob` | 文件名匹配结果 | 查询、命中路径、无结果、截断 |
| `grep` | 内容匹配 | 查询、文件、行号、片段；可跳转 |
| `webfetch` | URL 和抓取内容 | 来源、失败原因、内容片段；引用与成果分开 |
| `websearch` | 搜索命中 | 查询、来源列表、后续引用 |
| `subagent` | 子任务和进度 | 父子关系、完成/失败/等待；不能当作普通正文 |
| `execute` | 多个执行调用与输出 | 保留嵌套调用顺序；分页或折叠重内容 |
| `shell` | 命令、状态、终端输出 | stdout/stderr、退出码、截断、停止 |
| `edit` | 文件修改 | 前后内容或可信 diff；缺失不能显示 0 行 |
| `write` | 新文件与写入 | 写入回执、本轮产物引用 |
| `patch` | 多文件修改集合 | 新增/修改/删除、聚合差异与逐文件审阅 |
| `question` | 用户选择与回执 | 等待时露出问题；回答后折叠并保留决定 |
| `skill` | Skill 信息 | 加载来源、实际采用状态 |
| GenericTool（兜底） | 标题、输入摘要、状态 | 先提供可信摘要；未知内容类型可下载或显示不支持，不能凭名字猜 UI |

依据：[O04][O07][O17][O19][O20][O21][O22]。14 是固定注册分支数，不是“14 种任意工具都已完整支持”的结论。

### 3.3 时间线行：13 种投影

`TurnGap`、`UserMessage`、`Shell`、`Notice`、`TurnDivider`、`AssistantPart`、`Thinking`、`Error`、`Retry`、`CompactionQueued`、`TurnDiff`、`Worked`、`Activity`。

这些行覆盖间隔、请求、直接 shell、通知、Turn 边界、回答片段、思考、错误、重试、待压缩、变更、工作时长和当前活动。Peers 的页面无需复制 13 种组件，但底层投影必须保留足够事实，否则页上会把“执行完成”“停止”“等待用户”“资源不可用”混成同一状态。[O13][O14]

### 3.4 MIME 的四层支持边界

| 类型族 | OpenCode 契约/模型 | OpenCode 当前 GUI 证据 | Peers 原型目标 |
| --- | --- | --- | --- |
| 纯文本 / Markdown | text；部分附件转换为模型文本 | 正文、工具文本 | 正文和文件预览、复制/下载 |
| 代码 / diff | text 与专用修改工具 | 专用代码/差异表达 | 代码块、可信差异、文件集合 |
| JSON / CSV / 结构数据 | 可由 text 携带；不是所有 MIME 都有模型专用块 | 通用文本与专用分支；不宣称任意数据 viewer | 表格正文；保真结构文件预览/下载 |
| 目录 | `application/x-directory` 输入、read/list 等 | 目录和路径结果 | 目录索引；不是把目录当普通可播放文件 |
| PNG / JPEG 等图片 | read/model 有 allowlist；用户附件有图片分支 | 图片预览 | 缩略/放大、错误与恢复；需授权字节 |
| SVG | read/model 支持不等同任意 SVG 注入 | FileMedia 的独立分派 | 受控图片或源码预览；禁止作为任意活动 HTML 注入 |
| 音频 | file 契约可以携带；用户模型附件通道并非任意音频 | FileMedia 有音频分支 | 实际播放器；模型消费能力另验 |
| 视频 | file 契约可携带；不能据此认定模型读取 | 当前 FileMedia 没有完整视频 viewer 的证据 | Peers 已有 VideoPlayer，可接受支持编码的授权资源 |
| PDF | 用户附件模型通道支持 PDF | 非图片附件卡；没有完整 FileMedia PDF viewer 的证据 | 初期文件卡和下载；内置 viewer 另立切片 |
| HTML | text/file 不等于安全页面执行 | 未把它计为任意可执行 HTML viewer | 共享 sandbox HtmlPreview；禁脚本/表单/外部通信 |
| ZIP / 办公文件 / 未知二进制 | file 对象可带 MIME；用户附件模型适配未命中返回空数组 | 二进制/附件降级 | 文件名、类型、字节数、下载；明确无内置预览 |
| 超长 / 截断输出 | 尝试保存全文；截断文本加路径 text/metadata.outputPath；不自动新增 file content | 原有 file 保留；路径提示不等于完整 GUI 文件消费；7 天保留配置 | 标注截断与保存失败；将成功全文接授权资源后再提供读取；统计不得假装完整 |

依据：[O03][O06][O08][O09][O10][O11][O12][O15][O16][O18]。MIME 选择组件；资源授权决定能否取字节；模型能力决定能否消费；扩展名只能辅助展示，不能代替 MIME 或权限。

## 4. 真实代码、旧原型与本轮候选的差距矩阵

| 能力 | 当前真实代码 | 研究时原型 | 本轮候选 / 生产缺口 | 比较／处置／影响 | 实施片 |
| --- | --- | --- | --- | --- | --- |
| Turn 过程顺序 | 有持久事件；ChatMessage/leg 合并有损 [P01][P02][P05] | thinking/tools/content 分区 [P28][P29] | 原型新增 ordered parts；生产需事件只读投影 | 借 OpenCode 保序，适配 Peers；内部替换；H01 | S1 |
| 说明与工具交错 | 工具→产物→正文 [P20] | 完成工具整体折叠到正文前 [P29] | 安静摘要逐段交错；不能重建未记录历史 | 借有序阅读，适配 Peers；内部替换；H01 | S1 |
| 参考来源/思考 | TurnDetails 有来源、用量、原因 [P10] | 来源标签和单一 thinking | 来源折叠，思考摘要按需；精确归属需要 projection | 两边结合；增量投影，保留 diagnostics；F05/H01 | S1 |
| 读取/搜索/目录 | 工具分支和泛型输出 [P16][P19] | 少量工具卡；目录是 seed [P31] | 读/搜摘要与成果目录样例；真实路径跳转待接 | 两边结合；增量，保留路径授权；G03/I02 | S1/S4 |
| shell | 真退出码、stdout/stderr、截断 [P17] | 已有 TerminalSurface | 保留事实，默认摘要；展开才挂重内容 | 两边结合；增量，保留终端与回执；G04 | S1 |
| 多文件变更 | ToolCallCard 有差异；产物投影丢字段 [P12][P14][P16] | ResultView 根据示例 before/after 聚合 [P30] | 复用现有 diff；不能用推导行数替代生产统一 diff | 两边结合；字段透传，不重写 diff；G03/I02 | S2 |
| 最终回答 | LazyMarkdown 已有 math/diagram/footnote/alert [P23] | 裸 Markdown 更窄 [P29] | 本轮 rich Markdown；真实渲染器继续复用 | 保留 Peers rich Markdown，结合保序；增量；I01 | S1 |
| 文本逻辑产物 | code/document/diagram/structured 提取及版本/check/accept [P03][P32][P33][P35] | 文件写入结果，非真实逻辑版本 | 类型预览示例；生产复用版本 Owner | Peers 结构优势，保留并接通；增量；I07 | S4 |
| 工具多类型结果 | `Content string`，result string [P04][P24][P25] | 无 closed union [P28] | 原型 OutputView；生产必须协议+运行时+模型闭环 | 两边结合；内部替换＋协议扩展；I03 | S3 |
| 用户附件 | 任意 MIME 元数据，图外图标卡 [P21][P22] | file/image 简化类型 | 用户输入与 Assistant 产出共享资源表达但各自权限 | 两边结合；协议增量，保留输入；F02 | S3/S4 |
| 图片输出 | IMAGE URL；无通用成果资源链 [P04] | 无真实照片产出 | 原型图片预览；生产 resolve/权限/过期待接 | 两边结合；结果协议扩展，保留图片原语；I03 | S3/S5 |
| 音视频输出 | 共享 AudioPlayer/VideoPlayer 已存在 [P26] | 没接入 Agent 结果 | 原型可播文件；生产资源生命周期和编码另验 | Peers 视频原语＋OpenCode file/音频分派；增量；I04 | S5 |
| HTML/PDF/未知文件 | HtmlPreview 存在，文件详情偏元数据 [P13][P26] | 无结果 MIME 分派 | HTML 隔离；PDF/二进制下载降级 | Peers 隔离原语＋file 兜底结合；增量；I05 | S4/S5 |
| 恢复/重复/丢序 | actor-fenced ASC 事件回放 [P08]；snapshot 有损 [P09] | localStorage，非服务回放 | 原型资源恢复示例；正式断线/乱序/重试另验 | 两边结合；投影替换，保留 ASC；H01/H06 | S6 |
| 截图给模型 | browser tool 只有 MIME/byte_size 等元数据 [P34] | 无真实模型 | 不能用“截图成功”替代图像资源进入模型 | 两边结合；模型结果协议扩展，先资源再视觉；G05 | S3/S7 |
| 结果动作 | 文件读/上传/下载/版本/反馈/check/accept [P35] | copy/export/fork/retry 与本地反馈 [P30] | 原型动作可操作；生产版本/副作用语义待接 | 保留 Peers 版本，借独立 fork；增量行为；I06/I07/E05 | S4/S6 |

该表不打“完成度分数”：组件存在、协议字段存在和用户路径可用是不同证据等级。

## 5. Peers 产品表达候选

### 5.1 一个 Turn 的阅读结构

```text
用户请求 + 提交时的附件/模型/工作区
  参考来源（折叠）
  思考摘要（完成后折叠；活动时安静提示）
  “先确认当前实现。”
  读取 · 2 个文件 · 完成（可展开）
  “文件引用已有，但丢了变更字段。”
  搜索 · 3 处入口 · 完成（可展开）
  “改动只涉及投影。”
  编辑 · 2 个文件 · 完成（可展开）
  运行 · 检查命令 · 完成/失败（可展开）
  最终回答：结果 → 依据 → 仍未完成
  本轮产出：目录/文件/媒体；每项有自己的可用状态
  本轮变更：新增/修改/删除，逐文件差异
  复制 / 继续 / 从此处分支 / 导出 / 反馈
```

每段解释保留原顺序。连续同类工具可以形成一行可展开的组，但不能跨越解释文字分组。失败要露出原因摘要；等待问题直接可回答；完成的终端和差异默认不挂载，按需打开。原型沿用公共 `Collapsible`、`ListSection/ListRow`、`Markdown`、`CodeDiff`、媒体与 `Dialog`，只组合业务区域，不在页面重写 `.pt-*`。

最终回答不加大面积玻璃卡或彩色状态框。参考截图体现的是清晰的段落、标题、列表、粗体、行内代码和源码链接；底部只把相关交付放在一组圆角容器内。保留已认可的 Agent/Task 列表、输入框和右侧工作区。

### 5.2 产出不是文件修改的同义词

文件修改回执回答“本轮改了什么”；交付产物回答“用户拿走什么”；来源引用回答“结论依据什么”。三者可以关联同一文件，但不能因为读过文件就算交付，也不能因为写过日志就把所有日志放进成果。

产出集合中的多级目录是一个索引。选中叶子打开对应版本；目录不凭原始本机路径跨设备打开。图片可放大，音视频用户主动播放，HTML 在 sandbox 中预览；PDF/办公文件/归档和未知类型先提供真实下载，再解释当前不支持预览。不要“禁用但不给原因”，也不要把加载失败当成 Turn 失败。

### 5.3 本轮原型入口与样例

入口仍为：

`http://10.37.246.80:3274/?site=frontend-eles&eles=desktop&state=agent`

进入“全屏预览”，在 Agent 对话区点击“查看执行与产出示例”。新样例话题不会替换已有任务和草稿。

覆盖：纯文本、rich Markdown（标题/列表/表格/数学/脚注/告警）、代码、JSON、CSV、Mermaid、图片、音频、视频、HTML、PDF、未知二进制，以及本轮文件的多级目录。还有已停止但保留结果、资源加载中、链接不可用、重新获取、读取失败、等待选择等状态。

媒体是可实际解码/播放的示例文件；工具回执和重新获取为原型模拟。图片通过指定图片服务加载，服务不可达时展示失败，不伪造照片。此页证明的是表达和交互，不是生产工具执行或模型消费。

浏览器检查还发现共享 MediaPlayer 的一个生命周期缺陷：StrictMode 的 effect cleanup 清除 `src` 后，第二次 setup 没有恢复地址。修复位于共享媒体原语的 setup/cleanup 配对，使音频和视频在开发模式重复挂载后仍有来源；这属于本轮可操作原型所需的小修复，Agent 生产内核仍未改造。

## 6. 架构候选：复用既有 Owner

### 6.1 数据流与边界

```text
Native/Station/External executor
  -> Tool result：文本 / 授权资源 / 结构内容
  -> TurnService + ConversationService
       -> 既有 agent_turn_events（持久事实；seq/attempt/actor）
       -> live stream / ASC replay
  -> Desktop Runtime（消费与游标）
  -> Turn projection（稳定 partID、关联 toolCallID）
  -> AssistantMessage / Timeline / Result

资源读取：
  output.resourceRef -> 既有 artifact/workspace/attachment Owner
    -> actor/profile/source 校验 -> 字节/临时地址 -> ResourceView
    -> 用户播放器/预览
    -> 模型 adapter（独立校验能力和大小）
```

Station 持久事件：执行事实的唯一 Owner。[P05][P06][P07] 客户端 Timeline：只读展示投影，不新建调度或副作用执行权。资源服务：读取与授权 Owner；播放器只是消费者。逻辑产物版本、人工修订和 check/accept 继续由既有产物服务负责。[P32][P33][P35]

失败归属必须清楚：工具执行失败归执行者；资源过期归 resolver；解码失败归 viewer/格式；模型不支持该 MIME 归 adapter；事件重复/缺序归消费投影。前端不能因为媒体播放失败把已完成 Turn 改成失败。

### 6.2 候选契约

下述为待评审设计，名称不表示已存在的 proto：

```typescript
type TurnPart = {
  partId: string; turnId: string; attemptId: string;
  firstSeq: number; lastSeq: number;
  kind: "text" | "reasoning" | "tool" | "notice";
  phase?: "progress" | "answer";
  toolCallId?: string;
  // 可审计的来源关系；执行器给的思考摘要，不补造隐藏推理。
};

type ToolContent =
  | { kind: "text"; text: string; truncated?: boolean; fullResourceRef?: ResourceRef }
  | { kind: "resource"; mime: string; name: string; resourceRef: ResourceRef }
  | { kind: "structured"; schema?: string; value: unknown };
```

`ToolContent` 上表是完整候选；首期 S3 先 text/resource，structured 并非默认新增必需分支。只有固定结构任务确实需要时再定上限、schema 校验和模型转换，不能给任意对象自动注入 HTML。工具内容联合与 UI renderer registry 分开：未知工具可以携带已知内容类型，已知工具也可能返回未知 MIME。

`ResourceRef` 应引用已有 Owner 的标识：artifact/version、attachment 或已授权 workspace 文件；记录来源执行环境、actor、Turn/工具关系、MIME、大小、摘要与生命周期。URI 是获取方式，不能当作权限。禁止向 Station 传原始本机绝对路径；本机路径由本机解析，跨设备通过已有上传/附件机制转换。[P12][P15][P21]

生产最终 diff 应优先使用 `unified_diff`/change_type/digest 和可信统计；缺失显示“未提供”，截断显示“不完整”，二进制修改显示类型和摘要。不能拿简化 before/after 演示行数作为生产事实。[P14][P16]

### 6.3 协议升级与旧数据

采用显式能力协商，例如待评审的 `turn-content-v2`，按对端 capability 使用新内容；未启用时使用现有字符串契约。关闭开关可以回到现有消费链，旧字段仅在兼容边界转换，不保留两套长期调度 Owner。

旧历史只有平面正文/工具而没有顺序时，显示历史摘要视图，并明确不具备完整过程。只有真实持久事件可用于恢复顺序；不能用 tool 数组、相近时间戳或最终正文推断中间解释。新协议的结构化字段如果旧端无法安全表达，要明确提示或保真下载，不能静默丢弃。

## 7. 状态、生命周期及失败规则

| 轴 | 状态 | 用户表达与恢复 |
| --- | --- | --- |
| Turn | queued / running / waiting / completed / failed / cancelled / interrupted | 队列在输入框上方；等待时直接露出问题；停止保留已有过程和产出 |
| attempt | active / superseded / terminal | 新 attempt 有新身份；同一工具副作用不能随重放重执行 |
| tool | streaming / running / approval_required / completed / failed / cancelled | 工具摘要保留状态、耗时、退出码；详情按需 |
| content | partial / final / truncated | 不完整文本和 diff 清楚标注；完整输出有资源入口 |
| resource | loading / available / failed / unavailable / expired / denied | 每项独立提示；重取不改变 Turn 状态；无权限不自动扩大范围 |
| viewer | idle / loading / ready / playing / paused / ended / unsupported / decode_failed | 主动播放；离开/关闭停播释放资源；不支持可下载 |
| projection | caught_up / gap / reconnecting / conflict | 同 seq 去重；有缺口先回放；不制造新的执行 |

重连流程：恢复 actor/Turn → 从已确认 seq 读取 ASC 回放 → 幂等合并 part/tool 更新 → 接续 live → 保持滚动锚点和已展开内容。重复 seq 相同 payload 丢重复；同 seq 不同 payload 是完整性错误。缺序缓冲有上限，超限进入回放和明确提示。资源临时链接不当作持久身份。

停止、失败和插队后的未知副作用，需要回执查询或用户选择。重新获取媒体仅取字节；“重试任务”是新 attempt；两者不能使用同一个按钮暗中重跑写操作。

## 8. S0–S7：可以逐步落地的垂直切片

### S0：固定基线与契约评审

取舍：保留现有产品对象和 Owner；新增范围、比较判断、变更影响及验收合同。仅文档增量，生产无改动。

继承验收：现有身份、授权、事件、版本、回执边界逐项定位。新增验收：每个片列保留／新增／移除及不兼容、迁移、销毁范围。对齐验收：记录 OpenCode 对应机制与不采用原因。结合验收：选择同一端到端任务验证组合，当前均 UNPROVEN。

目标：用同一份输入在 Peers/OpenCode 上录制真实 Turn；冻结用户路径、产出范围和本轮候选边界，再进入执行计划。当前报告和原型是评审输入。

精确资料：`docs/architecture/domains/agent/next-agent/{README.md,design.md,data-model.md,delivery-blueprint.md}`；本报告；`model/domain/agent/{turn_stream.proto,agent.proto,workspace.proto}`。

新增候选资料：`next-agent/turn-content-design.md`、`turn-output-acceptance.md`。设计确认后再冻结 Plan Version；本轮没有自动把草稿升为 active。

用户验收：读→搜→解释→改→运行→最终回答→文件/媒体，逐项可触达；明确停止、加载失败、重试、跨设备。失败验收：不把示例回执和源码字段存在当真实完成。

### S1：真实有序 Turn 与阅读面

取舍：借 OpenCode 有序内容，适配 Peers 现有事件。保留 TurnService/ASC、LazyMarkdown/工具卡；新增 Runtime 只读 parts；替换新 Turn 的合并覆盖和工具前置分区权威来源。内部结构替换，不清历史；旧数据只读降级，不编造已丢失顺序。[P02][P05][P08][P20][P23][O01][O14]

继承验收：actor fence、已有 Markdown、工具状态和历史读取不退化。新增验收：多 leg/缺序/重连后新投影可读。对齐验收：真实 text→tool→text 顺序与参考机制一致。结合验收：从既有持久事件回放到 Peers rich Markdown，无新执行与平行历史库。

依赖：S0。首个用户价值：中途解释不消失，工具不挤在最终回答前。

现有修改目标：

- `apps/desktop/src/store/chat.ts`：`mergeAssistantTurnLegs` 不再覆盖作为唯一展示来源；保留旧摘要给旧数据。
- `apps/desktop/src/runtimes/{toolRuntime.ts,chatRuntime.ts}`：callID 更新与事件游标接入。
- `apps/desktop/src/components/messages/AssistantMessage.tsx`：按记录顺序渲染；复用 `LazyMarkdown.tsx`、`ToolCallCard.tsx`。
- `apps/station/app/subserver/agent/service/{turn_service.go,conversation_service.go}`：仅补足缺失的事件片段/关联，不复制持久库。

候选新文件：`apps/desktop/src/runtimes/turnProjection.ts`、`apps/desktop/src/components/messages/TurnTimeline.tsx`。投影由 Runtime 持有，消息组件只读。

完成条件：真实模型至少两次工具调用，中间文字仍在正确位置；断线回放不重复、不丢；来源和思考可展开；加载工具重详情不阻塞阅读。旧历史明确降级。

失败 oracle：重复 seq、乱序、gap、多个 leg、同 tool 多次更新、失败后最终解释、停止时 partial、长 Turn、用户正在上翻。重放不能调用工具。

### S2：现有变更事实透传与文件审阅

取舍：两边结合。保留 Peers diff/hash/截断与版本事实；借 OpenCode patch/变更集合审阅；只新增投影和组合 UI，不重写 diff 服务、不按示例推算生产行数。[P12][P14][P16][O17][O22]

继承验收：真实差异字段、写入失败和截断标志保真。新增验收：聚合与逐文件审阅一致。对齐验收：新增／修改／删除都有具体表达。结合验收：专用集合显示 Peers 回执中的真实 diff，无快照时不显示虚假零变化。

依赖：S0；可与 S1 分开交付。

现有目标：`apps/desktop/src/store/chatArtifacts.ts`、`store/chat.ts` 的 ChatFileArtifact、`components/messages/TurnArtifactBar.tsx`、`components/portal/views/ArtifactDetailView.tsx`。proto `TurnArtifact` 已有字段，不为样式再造新 diff 服务。

候选新文件：`components/messages/TurnFileChanges.tsx`。用现有 CodeDiff 和详情 Portal。

完成条件：一次真实 patch 涉及新增/修改/删除，集合与逐文件结果一致；查阅、收起、返回回答、聚合统计均保真。

失败 oracle：二进制、无 diff、截断 diff、同一路径多次写入、写失败、资源未上传。无完整快照不能显示虚假 `+0/-0`；失败写入不能列为成功交付。

### S3：工具内容联合与资源引用

必要性复审：图像成果或浏览器视觉启用时为必需；核心文本/文件先沿已有资源 Owner 保真交付。首期只闭合 text/resource 与选定图像编码，不一口气做 structured、全部媒体输入和所有 Provider。成本 W10/W11，见 1.2。

依赖：S1 的 identity/顺序契约，不依赖全部 UI 完成。先交资源与模型编码基础，对应整体 R4a；R3 视觉闭环消费这份基础，完整成果和媒体 UI 对应 R4b 后置。

取舍：借 OpenCode text/file 联合，结合 Peers 授权、资源版本和 ledger。保留文本工具与现有资源 Owner；新增 typed content、稳定引用与模型适配；替换 string 作为唯一结果源。协议扩展与内部替换不预设全面破坏旧端；混合版本协商先定，旧端字符串由唯一内容源派生，不保留双可写权威路径。[P04][P24][P25][P34][O03][O18]

继承验收：已有文本工具、资源权限、回执不退化。新增验收：授权资源可读取同 hash 字节，错误 MIME/过期/撤权可恢复。对齐验收：混合文本/file 内容可保序编码；不复制截断器只有路径提示的缺口。结合验收：真实截图字节进入支持模型请求；tool/model/UI 各自有证据。

现有目标：`model/domain/agent/turn_stream.proto`、Station `domain/tool.go`、`service/{turn_service.go,provider_service.go,sandbox/tool_runner.go}`、Desktop `runtimes/toolRuntime.ts`；`apps/desktop/src-tauri/src/application/browser/agent_tools.rs` 的截图结果。Provider 的消息编码与 sandbox 的 `ModelOutput()` 要同时消费新内容，不能只改展示侧。

候选新文件：Station `domain/tool_content.go`、Desktop `services/agentOutputResource.ts`。IDL 生成按既有流程进行；capability opt-in 的旧端文本只由新内容真源派生，兼容边界不成为第二内部来源。

完成条件：同一工具返回文本+图片资源，用户能看图，模型能读取受支持图像；截图工具不只报告 byte_size，返回可校验授权图像引用。文本截断有完整资源。

失败 oracle：错误 MIME、零字节、大小上限、无权限、过期、未知内容、旧端、模型不支持、读取失败。模型不支持媒体要明确转换/提示，不能静默空数组。真实图片源和模型请求证据分别采集。

### S4：统一产出集合、文本/结构与目录

取舍：两边结合。保留 Peers immutable version/check/accept、Markdown、下载 Owner；借专用工具与文件集合表达；新增目录索引和结构预览，原始文件保真。增量，不替换成果版本库、不把读过的文件自动当交付。[P23][P32][P33][P35][O04]

继承验收：v1 不可变、采用绑定版本、下载授权不退化。新增验收：目录叶子打开具体资源，JSON/CSV 原始字节可取。对齐验收：工具修改与交付都有清楚摘要。结合验收：文件集合→真实版本→check/accept→后续任务消费。

依赖：S2/S3。

现有目标：`store/chatArtifacts.ts`、`store/taskArtifacts.ts`、`TurnArtifactBar.tsx`、`ArtifactDetailView.tsx`、`LazyMarkdown.tsx`；既有 artifact/read/upload/download/version/feedback/check/accept 路由。

候选新文件：`components/messages/TurnOutputs.tsx`、`components/portal/views/OutputPreview.tsx`。

完成条件：纯文本、Markdown、代码、图、JSON、CSV、单文件、多文件与多级目录可阅读/下载；正文引用打开同一份版本。用户手动修订产生版本，旧输出不被无声替换。

失败 oracle：目录 traversal、删除的文件、重名不同路径、越权 leaf、超大 JSON、结构错误、加载失败、未知二进制。HTML 不执行任意活动内容；CSV 下载保持原始字节。PDF/办公文件初期明确下载降级。

### S5：图片、音视频与隔离页面

必要性复审：图片资源与模型编码归 S3；音视频播放/HTML 仅在实际输出类型启用时接线。PDF/Office/未知二进制核心只承诺真实下载，不默认增加 viewer。W19 不包含模型理解；未启用的新增类型不作为核心完成阻塞。

取舍：两边结合。Peers 已有视频播放器／隔离 HTML 原语，OpenCode 有 file/图片/音频分派；保留公共媒体控件，新增 Agent 结果 resolver 与错误恢复。属于增量接线；结构优势不等于已测播放体验领先。[P26][O08][O09]

继承验收：公共控件主动播放、清理与隔离边界保留。新增验收：真实字节、codec/Range、过期/解码失败路径。对齐验收：支持类型明确分派，未知文件可下载。结合验收：授权结果在 Peers 现有图/音/视频/HTML 原语可用；模型消费独立取证。

依赖：S3/S4。媒体控件复用 `packages/ui/web/src/media.tsx`，不要再造页面播放器。

现有目标：`OutputPreview.tsx` 的 renderer 分派、资源 resolver；必要时在公共媒体原语增加**复用型**错误/下载能力并同时补契约，不在 Agent 页面覆盖控件样式。

完成条件：PNG/JPEG 放大、音频和支持编码的视频主动播放；关闭或切换资源停播；HTML sandbox 无脚本/表单/外部请求。图片不可用不破坏回答。PDF viewer 不作为这一片默认承诺。

失败 oracle：损坏媒体、浏览器不支持 codec、Range 不支持、链接过期、离线、跳转来源、SVG 活动内容、自动播放失败、重复挂载。必须使用真实可播放字节验收；不能只检查 `<video>` 标签存在。

### S6：持久恢复、跨设备与结果动作

必要性复审：cursor/回执恢复和文件结果动作属核心，复用 W07/W06。独立 Conversation fork W16a、完整会话迁出 W16b、第二设备 W28 分别按需启用；未启用时保留现有 branch，用户可显式附文件开始新话题，不把 branch 叫独立 Session。下列完整候选合同仅在相应范围启用后验收，不为fork绑全量迁出。

取舍：借 OpenCode 独立 fork/资源引用的机制，适配 Peers Conversation、ASC、ledger 与版本。保留旧消息内 branch 和历史；新增独立 Conversation fork、跨设备授权引用与动作闭环。改变“独立分支”动作映射，涉及行为／协议增量，不删除旧 branch 数据。ASC／版本依据：[P08][P35]；fork 精确来源见[整体 E05 取舍与来源](20261118-agent-lifecycle-review.md#decision-E05)。

继承验收：回放不执行工具、原草稿和已采用版本不变。新增验收：授权第二设备取同 hash，过期重取只读取字节。对齐验收：独立 fork 后父子不互相覆盖。结合验收：fork/反馈/采用/引用保护一条任务跑通；停用能力后已发调用结算，当前轮下一 dispatch 也必须重核授权并拒绝。

依赖：S1/S3/S4，跨设备媒体包含 S5。

现有目标：`ConversationService.ReplayTurnEventsThrough`、Turn runtime 游标、现有资源上传/下载与版本路由、Chat 的 fork/retry/export/feedback 入口。

完成条件：刷新/重连读到同一顺序、同一 artifact/version；另一设备通过授权资源读取；从结果分支不影响源任务草稿；结果导出正文与产物引用可核对。

失败 oracle：设备本机路径、断网、actor 切换、撤销权限、资源过期、同 seq 冲突、上传未完成、停止与插队的未知副作用。重试新 attempt 明确；回放与重取无副作用。

### S7：真实同题验收、性能与交付

取舍：当前不宣称谁整体更好；新增四组证据——继承能力未退化、新增路径可用、对齐机制成立、结合端到端有效。原型观察只证明交互，不能替代生产证明。

依赖：已启用片达到各自契约；各片必要 E2E 含在对应工程包，不另加一轮万能类型工程。条件项仅在对外支持范围内成为必需。

12 类任务保留为类型索引：纯文本、代码修改、目录整理、结构数据、照片、音频、视频、HTML、PDF降级、未知二进制、超长工具输出、失败/停止/重连。**核心必须运行真实文本→读/搜→多文件修改→有序解释→最终回答→下载/版本读回，覆盖截断全文、失败/停止/重连；长会话范围另验压缩重启。** 图像/视觉启用才验模型请求和纠错；音视频/HTML 启用才验真实播放/隔离；fork、子任务、第二设备、完整会话迁出各随其范围。未启用的模型消费类型标明 deferred/unsupported，不以所有类型都模拟一次作为完成要求。比较口径分别记录 schema/model/tool/UI/resource/action；没有证据写“未证明”。

测试边界：确定性投影关键测试；实际启用协议的混合版本；模型消费请求/响应；Desktop 真实用户路径；第二设备随 W28 启用；长 Turn 首屏、追加和展开。性能预算在 S0/S1 明确后实测，不在此杜撰毫秒和成功率，也不为未启用的全类型增加测试矩阵。

完成条件：每个必需用户路径绑定当前源码 identity、输入、真实运行、结果和失败 oracle；原型差异逐项说明；再作生产 readiness 判断。

核心推荐：S0 → S1/S2 的真实顺序和文件事实 → S4 最小交付及 S6 既有恢复；S7 必要证据随包完成。**若启用视觉：S0 → S1 identity/顺序合同与 S2 → S3 资源/模型编码基础 → 视觉闭环；S4 → 按需 S5 → 对应 S6 → S7**。整体视觉依赖仍对应 **R2 → R4a → R3**，完整成果 UI 对应 R4b。S1 全部 UI 不阻塞 S3；条件项不让核心文件交付等待全部媒体。

## 9. 验收清单：原型观察与生产证明分开

下表为完整候选索引。按 1.2 的核心与条件范围取证：未启用新增类型/动作标 deferred/unsupported；已经公布的能力不能跳过。当前所有生产证明仍 UNPROVEN。

| 场景 | 原型需观察 | 生产最终需证明 |
| --- | --- | --- |
| 顺序 | 说明/读/说明/搜/改/运行/回答没有重排 | 从真实 eventSeq 回放及 live 组合顺序一致 |
| 工具详情 | 默认折叠；点击挂载；关闭卸载 | 真命令、退出码、截断和授权事实 |
| 正文 | 标题、列表、粗体、代码、表格、数学、脚注、告警 | 原生模型协议到持久文本保真 |
| 目录 | 多级展开；叶子打开对应产出 | 真实版本/路径权限；非整工作区快照 |
| 图/音/视频 | 图片解码、音视频实际播放 | 工具生成/读取字节、授权、codec/Range、模型消费分别验证 |
| HTML | sandbox 与 CSP；可阅读 | 原始文件保真，脚本/外部通信边界 |
| PDF/二进制 | 下载字节和 MIME；清楚说明无预览 | 真实生成/下载完整性与跨端处理 |
| 资源故障 | 状态原因、重取、返回回答 | expiry/denied/失效源等真实错误恢复 |
| 等待问题 | 选择或自由输入，回执保留 | 与工具暂停/继续状态原子绑定 |
| 停止/失败 | partial 保留，明确摘要 | 新 attempt、未知副作用处理、不重复执行 |
| fork/导出 | 源草稿不丢，正文与文件引用保留 | 真实持久分支/版本/动作路由 |
| 亮暗/窄屏 | 焦点、溢出、工作区工具轨不遮挡 | 打包 Desktop 与可用平台的真实验证 |

本轮实际检查结果另附 `20261118-agent-turn-output-validation.json`。在检查完成前，不把本表所有行标为通过。生产矩阵仍为 **UNPROVEN**；原型浏览器检查不能升级为生产验收。

## 10. 设计评审要定下的事项

1. 接受有序事件投影作为唯一新 Turn 阅读来源；旧数据采用明确降级。
2. 采用 typed tool content 与 capability opt-in；确定 ResourceRef 的既有 Owner 和跨设备转换方式。
3. 文件修改、交付产物、来源引用分别建模，但共享文件身份与版本关系。
4. 确认收窄的首期范围：文本/代码文件/成果索引/真实下载；图像视觉、音视频播放、HTML 隔离、fork/第二设备分别启用。PDF/Office/未知文件先下载，模型消费不得由 viewer 推断。
5. 确认上述逐片真实用户和失败验收后，再形成冻结执行计划。

这些是具体评审决策，不是请用户重新解释原需求。已经授权的研究、报告和原型会先交齐；生产重大改造待设计评审。

## 11. 源码索引与归档

完整源码证据在同目录 `20261118-agent-turn-output-evidence.json`；可视报告中每条来源可以展开研究时切片，并定位当前文件。源码索引由该证据集生成，不手工抄造行号。

[打开源码切片索引](20261118-agent-turn-output-sources.md) · [检查记录](20261118-agent-turn-output-validation.json)

核心证据：[P02] 合并覆盖；[P05] 事件记录；[P08] actor 边界回放；[P12] 产物字段丢弃；[P14] proto 已有差异；[P20] 页面分区；[P24] string 工具结果；[P26] 公共媒体原语；[O06] OpenCode 默认输出丢 file；[O08][O09] FileMedia 支持范围；[O11] 模型附件 allowlist。
