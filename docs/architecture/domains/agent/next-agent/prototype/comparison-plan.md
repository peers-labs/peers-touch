# Agent 配置与使用：逐项对比和调整计划

> **Status**: drafting · 2026-11-16  
> **Owner**: Peers-Touch Agent Product  
> **授权**：用户要求在 Dashboard / Desktop 分流基础上自主逐项对比、补齐、再次复核；完成一项再进入下一项。  
> **性质**：当前产品原型的连续设计调整计划。不是生产实施 Plan Version，也不改写已接受架构。  
> **共同基线**：Peers `78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`；OpenCode `024a1462f55aa64243b859729b2d0816b42b17e3` / 2.3.0。

用户需要的是“配置后能用、用完能看清结果、遇到问题能继续”的完整体验。只增加目录或表单不能关闭差距。本计划连续使用同一份基线、同一工作空间和下述 15 项；不用小上下文临时任务或子 Agent 代替比较。

2026-11-16 用户修正：保留原 Agent Chat 与 Settings 模型列表；产品主路径是“创建 Agent，然后执行 Task”。体验以 TRAE Agent 模式为目标，内核以 OpenCode 为目标。0.7 因过度复杂被用户否定。下方 AC01–AC15 与 325 条结果保留为历史覆盖记录，不证明当前界面、用户认可或生产内核等价。本次按同一计划增加[交互修正](./agent-mode-correction.md)，不再将功能目录直接变成主导航。

## 共同依据与不变边界

- [继承基线](../inheritance-baseline.md)、[入口边界](../surface-boundary.md)、[交互合同](../experience-contract.md)。
- [全生命周期比较](../../../../../context/implementation-reports/20261115-agent-opencode-lifecycle.md)及其 111 条[源码索引](../../../../../context/implementation-reports/20261115-agent-opencode-lifecycle.sources.md)。Oxx / Pxx 引用均使用该固定版本。
- [既有持续任务产品合同](../../task-workbench/product-definition.md)、[Provider 控制面](../../provider-control-plane.md)。
- 用户提供的两张已有产品图：Settings → AI 能力目录；Agent → Topic → 会话及 Todo / File / Browser / Terminal / Memory / Branches 工作对象。图只用于功能承接。
- Dashboard 只管理 Provider / Model 接入、凭据、授权、协议与就绪。Desktop Settings → AI 管账户默认、个人 Skill / MCP / Plugin / Hooks / Knowledge / Memory 等。
- Profile 管身份、SOUL / AGENTS、能力绑定与角色范围。模型参数沿账户默认 / Topic 覆盖；不复制 OpenCode 的 Agent 模型 owner。
- 普通设置默认可见；高级能力默认折叠。折叠保留配置与绑定。修改默认影响下一轮，当前轮保留采用快照。
- 复用唯一 Desktop Shell、peers-ui 和现有工作对象语义。布局检查图只存仓库外 `/tmp`，用户通过 IP 打开运行原型。

## 每项的判定方法

每项必须走同一链路：入口 → 配置 → 保存与回读 → 绑定 / 选择 → 一轮使用 → 结果归因 → 修改或失败 → 恢复 → 第二轮复核。

比较三个不同结论：

1. **源码行为基线**：OpenCode 有什么实际实现，Peers 已有哪些 owner 与基础。
2. **原型体验**：用户能否完成配置和使用状态的可操作表达。可用模拟，但显式标记模拟。
3. **生产能力**：真实模型、工具、文件、网络、持久化与权限是否产生可回读结果。原型不能把这一列改为已达到。

源码未运行的基准行为标为 SOURCE_OBSERVED；原型动态检查通过标为 PROTOTYPE_OBSERVED；未证明的生产或性能结论保持 UNPROVEN。页面存在、命令退出码、自动流程完成和模拟成功均不能证明与 OpenCode 执行质量等价。

## 串行计划

| 顺序 / criterion | 从用户视角的比较 | OpenCode 固定源码依据 | 原型调整前的具体差距 | 本项要闭合的配置与使用链 |
|---|---|---|---|---|
| 01 / AC01 模型基座 | 选择授权模型，调推理 / 输出参数，知道本轮用什么 | O12/O13；`schema/config/{provider,model}.ts`、`core/src/variant.ts` | 三个固定模型、无 Provider 身份区分、无推理变体与参数、无就绪恢复 | Provider 分组 / 搜索、完整 pair、能力 / 就绪、账户默认、Topic 覆盖 / 清除、参数继承、本轮快照；Dashboard 管接入 |
| 02 / AC02 角色与规则 | 建角色、复用规则、只计划或执行、控制步数 | O01–04/O39/O41；`schema/config/agent.ts` | 仅名称 / 两段文字 / 简单绑定；无模式、预算和配置导入导出 | Profile 身份、SOUL / AGENTS、计划 / 执行模式、步骤预算、复制 / 停用、版本、个人包导入导出、来源与优先级 |
| 03 / AC03 会话与上下文 | 换任务、搜索、附件、压缩后继续、旧轮可看 | O05/O07/O14–16/O39/O40/O44 | 仅固定两场景；无轮次归因、压缩窗口、会话搜索 / 分叉 / 导出 | 任务草稿、会话内容搜索、附件读状态、采用项、不可变轮次、压缩及有效窗口、分叉 / 导出 / 归档；旧记录保留 |
| 04 / AC04 Skill | 导入技能和资源、按需调用、升级后验证 | O23/O24；P27/P28 | 只有规则字符串；无 SKILL.md / 资源 / 来源 / 版本 / 显式调用 | 新建 / 导入、资源、触发说明、个人 / 工作根范围、版本 / 校验、绑定、`/skill`、加载回执、停用 / 删除后不再采用 |
| 05 / AC05 MCP | 接远端或本机服务，登录，发现和调用工具 / 资源 / 提示 | O29–31；P23–25 | URL 字符串无 transport / 位置、授权 / 目录 / 调用回执 | stdio / HTTP / SSE、Station / 当前设备、argv / env 引用、OAuth / 凭据引用、timeout、探测 / 重连、tools / resources / prompts、可见调用和错误恢复 |
| 06 / AC06 Plugin | 安装指定来源、启停、更新、看到贡献能力 | O25/O27/O28/O38；P26 | 只有说明字符串；无来源 / manifest / 激活失败 / 贡献项 | 本地 / 包 / Git 来源、版本锁定、manifest / 贡献工具、权限、激活 / 故障 / 重载、绑定、同一工具回执、卸载及旧轮快照 |
| 07 / AC07 Hooks | 定义触发时机与动作，了解对工作的影响 | O13/O17/O26/O41；P33 | 只有输入前 / 成果前字符串；无工具事件、顺序、失败策略与追踪 | 用户创建规则、事件 / matcher / 顺序、提醒 / 规则 / 命令引用、超时 / 失败策略、试运行、绑定、本轮影响与错误、停用；deny 不被 Hook 绕过 |
| 08 / AC08 Knowledge / Memory | 多份资料、多条记忆、范围 / 来源、纠错、第二轮召回 | O39 与 Peers P29–32/P57 | 单条偏好、正文列表，无索引 / 多条来源 / 角色范围 / 纠错版本 | 知识导入 / 可读与索引状态 / 更新版本；记忆候选确认 / 拒绝 / 纠正 / 忘记 / 搜索 / 范围；本次排除、采用版本、第二任务召回 |
| 09 / AC09 Ask / 表单 / Todo | Agent 问多问题、结构化回答、明确待办和结果 | O35–38；P34–37 | 问答固定于两示例；Todo 固定三步；无通用表单 / 对话内 Todo 编辑 | 多问题 / 自由答案 / 校验 / 取消、Dynamic UI 字段状态、回答回执与继续、Todo 添加 / 编辑 / 完成 / 委派结果回流 |
| 10 / AC10 输入与恢复 | 排队 / 调整 / 停止 / 继续各有结果，失败不丢输入 | O05–08/O11/O16；P03/04/08/09 | 队列不能排序、失败状态泛化、无预算 / 限流 / 工具失败细节 | FIFO 编辑 / 排序 / 取消 / 暂停、steer 消费 / 拒绝、停止当前轮、断连核对、已执行 / 未执行 / 未知、重试与更换模型保留草稿 |
| 11 / AC11 工作根与权限 | 选择执行设备 / 根目录，明确只读 / 审批 / FullAccess | O02/O41；P14/15/20–22/P47/P51 | 固定 peers-demo、只一个 allow / deny | 设备 / Station sandbox、工作根绑定、read / write / shell / browser 策略、allow / ask / deny、单次 / 本任务批准、范围说明、出根 / deny、执行回执 |
| 12 / AC12 Browser / Terminal | 开终端输入、运行服务、浏览页面、接管并交还 | O20/21/O32–34；P16–19 | 单预置终端日志和模拟登录页，缺 session / tab / cwd / 观察代 | 终端 session / viewer / 命令 / 状态 / 退出码、服务链接；Browser tab / 地址 / 导航 / 观察 / 人工接管 / 重新观察 / 图像反馈 / 断连 |
| 13 / AC13 成果与版本 | 打开文件 / Diff、修改、检查、采用、分支与导出 | O40；固定版本 `core/src/{snapshot,session/diff}.ts`；P43–45（O42 是 webfetch、O44 是 schedule，不作为成果证据） | 文档版本基础已有；无通用成果 / 多文件 / 分支工作对象 | 文件列表 / 内容 / Diff、版本归因、反馈 / 人工编辑冲突、检查与采用分别对应版本、导出、分支查看、历史恢复需明确副作用 |
| 14 / AC14 持续目标 | 定义完成条件、预算，后台继续并看失败 / 进展 | O09/O10/O16；P08/P11 | 候选没有 Goal 生命周期 | 目标 / 完成条件、剩余预算、暂停 / 继续、未知 / 受阻 / 达成、结果回读；串行共享上下文，不以子 Agent 脱离原目标 |
| 15 / AC15 Discover / Cron | 找扩展、定时运行并回到任务；语音输入按 2026-11-17 用户决定暂缓 | `core/src/{voice,schedule,job}.ts`；P46，voice 仅保留研究 | 外层沿用孤立设置页，未连候选 workspace | Discover 搜索 / 安装回目录；Cron 时间 / 时区 / Agent / 去重 / 历史 / 立即运行同一轮准入；Voice 不计入本期交付 |

顺序固定为 AC01 → AC02 → … → AC15。每项完成动态检查并记录下面的结果后进入下一项。跨项依赖提前只建立数据槽，不把尚未实现项算成完成。

## 完整用户复核场景

- **U01 配置后开展资料工作**：选择授权模型 → 创建助手及规则 → 导入技能 / 知识 → 绑定 → 新任务采用 → 回答问题 → Todo → 正文 / 来源 → 选段修改 / 新版 → 检查 / 采用 → 纠正记忆 → 新任务采用新版本。
- **U02 配置后开展代码工作**：授权模型 → 角色执行模式 / 预算 → MCP / Plugin / Hook → 工作根和权限 → Ask → 工具调用 / Diff → Terminal → Browser → 人工接管 / 归还 → 失败修复 → 检查 / 版本。
- **U03 长工作与中断**：共享原任务上下文 → 队列编辑 / 排序 → 压缩 → 停止 / 刷新 → 核对未知结果 → 恢复 → 预算耗尽 / 换模型 → 持续目标达成条件。
- **U04 日常使用层次**：首次使用普通设置可直达；高级折叠不占主流程 → 展开配置 → 返回原 Profile / 草稿 / 任务 → 搜索和导出；语音 / 定时 / 扩展发现回到同一工作空间。

这些是完整产品路径，不用两个固定答案的场景代替能力覆盖。原型检查证明状态与配置流；生产同题成功率、性能、真实权限和副作用恢复另需 current-source 运行证据。

## 实际调整与再次对比

| 项 | 设计 / 原型结果 | 动态证据 | 再次对比与剩余生产差距 |
|---|---|---|---|
| AC01 | PROTOTYPE_OBSERVED：Provider 分组 / 搜索、完整 pair、推理方式、参数与就绪原因；账户默认 / Topic 覆盖 / 清除、本轮快照；设置草稿往返保留 | `/tmp/peers-next-agent-review-20261115/ac01-checks.json`，18 条真实浏览器交互；宿主 / 模块类型检查和 Portal 构建通过；IP 下 UUID 故障已修复 | 原型配置与下一轮状态已补；真实目录 / OAuth / 协议 conformance / 请求参数消费仍 UNPROVEN，不称执行等价 |
| AC02 | PROTOTYPE_OBSERVED：身份 / 规则、计划 / 执行、高级折叠的步骤预算 / 单轮追加、复制 / 停用 / 版本、个人包导入导出 | `/tmp/peers-next-agent-review-20261115/ac02-checks.json`，18 条真实浏览器交互；类型检查通过；导出实际下载并回读 JSON | 角色配置→下一轮消费和移植草稿已补；生产规则加载、真实执行步数 / 权限和跨账户移植仍 UNPROVEN |
| AC03 | PROTOTYPE_OBSERVED：会话内容搜索、不可变轮次采用记录、附件读状态、可编辑摘要 / 有效窗口、恢复原文、指定轮次分叉、完整导出、归档 / 找回；草稿刷新保留 | `/tmp/peers-next-agent-review-20261115/ac03-checks.json`，18 条浏览器检查；会话 JSON 实际下载回读；宿主 / 模块类型检查通过 | 对照 `session.ts:341–393` 和 `session/compaction.ts:38–110`，已补配置 / 使用状态；分叉明确不回滚文件。生产 token 测量、模型摘要质量、native compaction、durable restart / at-least-once 副作用核对仍 UNPROVEN |
| AC04 | PROTOTYPE_OBSERVED：SKILL.md 与文本资源导入 / 校验、来源 / 版本 / 工作根、草稿恢复、个人绑定、按需 `/skill` / 触发词、加载回执、升级历史、停用 / 删除与技能包导入导出 | `/tmp/peers-next-agent-review-20261115/ac04-checks.json`，18 条浏览器检查；资源改变本轮时长、正文改变预算；导出包实际回读并重新导入；宿主 / 模块类型检查通过 | 对照 `skill.ts:34–91`，已补发现目录与资源加载的用户路径；原型采用显式调用和可见关键词模拟。生产文件根扫描、远端发现、模型语义触发、沙箱脚本和真实 Skill 权限仍 UNPROVEN |
| AC05 | PROTOTYPE_OBSERVED：HTTP / SSE 兼容 / stdio、Station / 当前设备、argv / env 引用、OAuth / 凭据引用、超时 / 协议、连接与发现、tools / resources / prompts；任务内调用参数 / 错误 / 恢复 / 加入下一轮，删除后保留记录 | `/tmp/peers-next-agent-review-20261115/ac05-checks.json`，20 条浏览器检查；资源 / 工具结果进入下一轮资料；提示词进入草稿；宿主 / 模块类型检查及 primitive-layer-guard 通过 | 对照 O29–31，已补配置→授权→发现→调用→采用的用户路径，保存、连接和执行成功分开表达。生产真实双位置 client / OAuth / transports / 超时 / registry 通知 / elicitation / 信任边界仍 UNPROVEN；SSE 为原型兼容提案 |
| AC06 | PROTOTYPE_OBSERVED：本地 / 包 / Git 来源与版本锁定、Manifest 校验 / 贡献项、显式授予权限、保存与激活分离、初始化失败清理 / 显式重载、工具错误与原参数恢复、更新 / 停用 / 卸载；接入 MCP 同一工具回执和下一轮资料链 | `/tmp/peers-next-agent-review-20261115/ac06-checks.json`，17 条浏览器检查；模块类型检查通过；三个来源和失败恢复实际走查 | 对照 `plugin/source.ts:7–65` 与 `core/src/plugin.ts:135–161,257–274`，已补来源 / 生命周期 / 贡献工具的用户路径。原型明确使用有限 handler；生产安装隔离、模块执行 / cleanup、依赖与权限 enforcement、热重载副作用仍 UNPROVEN |
| AC07 | PROTOTYPE_OBSERVED：个人规则创建 / 草稿、7 类事件、matcher / 顺序、提醒 / 规则 / 命令引用、超时 / 失败策略、试运行、绑定 / 停用 / 删除、本轮追踪；输入失败保留草稿、成果前失败暂停 / 用户本轮跳过、工具前阻止 / 完成后错误保留结果；deny 不提升权限 | `/tmp/peers-next-agent-review-20261115/ac07{,-extra}-checks.json`，21 条浏览器检查；模块 / 宿主类型检查和 primitive-layer-guard 通过 | 对照 `core/src/plugin/hooks.ts:18–33,85–107` 和 `plugin/effect/tool.ts:21–51`，已补配置 / 消费 / 失败返回；个人 Hook UI、非工具事件失败策略为 Peers 提案。生产真实事件投递、shell 引用 / 权限、并发顺序、timeout cleanup 仍 UNPROVEN |
| AC08 | PROTOTYPE_OBSERVED：知识多文件导入 / 可读状态、来源 / 工作根、保存与索引分离、索引失败恢复 / 版本 / 正文导出；多条记忆候选确认 / 拒绝 / 纠正 / 忘记、个人 / 助手 / 工作根范围、触发词 / 搜索、任务内候选与来源、单条 / 本次排除；第二任务召回更新版本、旧轮保留原依据 | `/tmp/peers-next-agent-review-20261115/ac08-checks.json`，21 条浏览器检查；实际导出正文回读；模块 / 宿主类型检查通过、Portal 构建成功（随后条件回读修复通过模块类型与动态复核）、primitive-layer-guard 通过 | 对照 O39 与 P29–32，已补知识 / 记忆配置到用户确认后的消费链。动态检查发现并修复记忆排除后旧预算残留：下轮重新计算无记忆条件，保留原稿。生产解析 / 语义索引 / Actor 隔离 / durable forget 与召回精度仍 UNPROVEN，关键词匹配不证明语义等价 |
| AC09 | PROTOTYPE_OBSERVED：同一问答合同承接资料整数 / 单选与代码多选 / 自由答案；任意字段表单演练、逐字段校验、草稿刷新、取消暂停 / 反馈继续、原始答案回执；Todo 添加 / 编辑 / 状态 / 取消 / 历史，委派回填结果进入本任务下一轮资料，后续生成保留手动状态 | `/tmp/peers-next-agent-review-20261115/ac09-checks.json`，17 条浏览器检查；模块类型检查通过；中途预览服务已退出，核实空端口后恢复并验证 IP 页面身份 | 对照 `tool/plugin/question.ts` 的多题 / 自由答案 / 两类取消与 `todo.ts` 四种状态，已补配置→回答→继续→结果回流的用户链。自由输入保留，不强行映射为已支持平台；实际模型生成动态 UI、工具审批、子执行协作、durable question 投递仍 UNPROVEN |
| AC10 | PROTOTYPE_OBSERVED：待处理输入 FIFO / 提前 / 延后 / 编辑 / 取消留记录 / 暂停 / 刷新；逐轮消费与 steer 采用 / 拒绝 / 过时；模型限流 / 断流 / 授权 / 上下文 / 工具 / 检查分类，等待 / 次数 / 原请求回草稿 / 换模型新轮；未知保持核对，已执行必须读到已有结果，未执行继续原轮；压缩后允许重试，工具修复后需新成功回执 | `/tmp/peers-next-agent-review-20261115/ac10{,-extra}-checks.json`，27 条浏览器检查；模块类型检查、primitive-layer-guard 和 diff 格式通过；IP 200；固定 111 条来源逐一匹配记录 Git 对象 SHA-256 | 对照 O05–08/O11/O16，已补输入管理和可判定恢复路径；原型 2 秒限流等待 / 10 次上限仅演练，不宣称覆盖 OpenCode 全部 transport / retry-after 策略。生产 durable FIFO、并行工具 fence、真实请求计费与错误分类、at-least-once 副作用核对 / 重附后台作业仍 UNPROVEN |
| AC11 | PROTOTYPE_OBSERVED：当前设备 / Station 沙箱、工作根、只读 / 按操作审批 / 显式确认 FullAccess；read / write / shell / browser 的 allow / ask / deny 与资源规则；单次消费 / 本任务同资源批准、撤销、出根拒绝、在线恢复；代码读取→写入→命令分别审批，MCP / Plugin 走同一策略，本轮 authority 保留、即时收紧生效 | `/tmp/peers-next-agent-review-20261115/ac11-checks.json`，24 条浏览器检查；模块类型、primitive-layer-guard、diff 格式通过；覆盖旧批准 / FullAccess 不绕过 deny、写入不随恢复重放、换根下一轮采用、MCP 资源出根 | 对照 `core/src/permission.ts:184–210`、`schema/src/permission.ts` 与 P14/15/20–22，配置→批准→执行回执→撤权 / 恢复已补；FullAccess 下单独 ask 仍需批准。生产系统权限、沙箱边界 / symlink 解析、设备可信执行、并发准入与 durable 操作回执仍 UNPROVEN |
| AC12 | PROTOTYPE_OBSERVED：工作根自动打开交互 shell、多终端 / writer / viewer / detach、cwd / 命令 / 输出 / 退出码、运行服务与 Browser 入口；多标签 / 地址 / 前后退 / 关闭、观察代 / 元素引用、Agent 填写与点击、人工接管 / 交还后重新观察、图像 / 页面反馈与下一轮资料；断连 / 刷新回读原 session，不重放命令或页面动作 | `/tmp/peers-next-agent-review-20261115/ac12{,-extra}-checks.json`，41 条浏览器检查；SVG 实际下载回读，图像和终端输出进入下一轮；模块类型、primitive-layer-guard、diff 格式通过，IP 200 | 对照 O20/21/O32–34 与 P16–19，会话→操作→结果→人机交还→恢复已补；后退 / 重载也经过权限，旧 grant 不绕过新 deny，关闭最后人工标签可解除任务等待。页面仅有限示例，任意外部页面明确未获取；图像是标注模拟的 SVG，非真实页面捕获。生产 PTY / CDP / lease fence、网络访问、真实截图模型输入、断连进程证明与跨设备重附仍 UNPROVEN |
| AC13 | PROTOTYPE_OBSERVED：多文件列表 / 正文 / 字节 Diff、手写 / 导入文本、文件与轮次归因、选段反馈、人工草稿 / 冲突 / 另存、检查与采用分别绑定版本；全文件与版本实际导出；指定轮次分叉带当时文件；显式确认恢复为新版本，原当前稿与后加文件留历史 | `/tmp/peers-next-agent-review-20261115/ac13{,-extra}-checks.json`，24 条浏览器检查；下载 JSON 回读、模块类型和 primitive-layer-guard 通过；首次脚本在分叉后误找已关闭的对象面板，修正导航后完整路径通过；预览当前 IP 端口 3274 | 对照 O40 的文件级 restore 和 P45 的不可变版本 / 检查来源，已补用户可操作成果链。Diff 来自模拟文件字节，非固定展示片段；会话分叉明确不是 Git 分支；恢复只影响成果副本。生产真实文件 digest / 上传 / Git 分支、编译验证、并发编辑、snapshot 文件级回滚与外部副作用核对仍 UNPROVEN |
| AC14 | PROTOTYPE_OBSERVED：目标 / 完成条件与总轮数预算、逐轮确认 / 自动继续、暂停 / 追加 / 刷新恢复、受阻 / 未知 / 达成及历史；在同一会话串行继续，保留用户草稿与资料；达成绑定检查、阅读采用的具体版本，修改后失效 | `/tmp/peers-next-agent-review-20261115/ac14-checks.json`，13 条浏览器检查；模块类型和 primitive-layer-guard 通过；动态检查发现暂停后完成轮次未入账，已修正并完整复核 | 对照 O09 的同 Session idle 续轮、预算 / 3 次无变化暂停与 O10 状态，已补用户可操作生命周期；总轮数上限 50、字符 / 文件变化仅模拟，不冒充 token 预算或语义 judge。生产 idle driver、后台 lease / 计费、durable boot 暂停、语义完成判定与可靠副作用核对仍 UNPROVEN |
| AC15 | PROTOTYPE_OBSERVED：Discover 搜索 / 类型 / 来源 / 版本 / 资源、安装失败恢复、回个人目录绑定后调用；Voice 授权 / 权限 / 语言 / 转写失败与保留口述、编辑追加草稿、下一轮消费与刷新中断；Cron 五段表达式 / 单次 / 间隔 / IANA 时区、同任务助手 / 准入 / FIFO、手动时段去重、到点自动触发、失败重试 / 未知回原轮、删除取消未开始输入并保留历史 | `/tmp/peers-next-agent-review-20261115/ac15{,-due}-checks.json`，28 条浏览器检查；真实时钟到点触发并确认原任务成果改变；模块 / 宿主类型检查通过 | 对照 `voice.ts` 的已授权语音模型与 transport、`schedule.ts` 的时区 / 时段 / 去重 / 错过跳过和 P46 的统一 Turn admission，配置与使用路径已补。目录、录音与转写为显式演练；原型页面关闭后不运行，刷新暂停。生产真实 marketplace / 包完整性、音频与 realtime / WebRTC、DB leader lease / durable scheduler、条件触发与费用计量仍 UNPROVEN，不能宣称这些执行能力等价 |

## 效果与风险复核

0.7 曾完成 AC01–AC15 的原型调整与再次复核，逐项交互检查共 325 条，记录见[历史 0.7 对比结论](./revision-07-opencode-comparison-review.md)。其界面方向随后被用户否定；本次列表恢复后需要以新证据判断，不能沿用旧计数当作当前完成证明。

| 完整路径 | 实际结果 | 证据 |
|---|---|---|
| U01 资料工作 | 模型默认、角色规则、Skill 与知识绑定 → 问答 / Todo → 选段改版 / 检查 / 采用 → 记忆纠正与知识更新 → 第二任务采用新版本，旧轮保持原依据 | `journeys-checks.json` 的 U01 5 条完成记录 |
| U02 代码工作 | 执行角色、MCP / Plugin / Hook、工作根与逐项权限 → 工具回执 → 代码 / 测试 / Diff → Terminal 失败与恢复 → Browser 接管 / 再观察 / 反馈 → 新版检查与采用 | `journeys-checks.json` 的 U02 5 条完成记录 |
| U03 长工作与恢复 | 后续输入排序 / 暂停 → 摘要压缩 → 刷新保留队列和草稿 → 串行消费 → 未知核对 / 暂停 / 恢复原轮 → 同上下文持续目标 / 总预算暂停；单轮预算另由 AC02/AC10 复核 | `journeys-checks.json` 的 U03 3 条完成记录；`ac14-checks.json` |
| U04 日常层次与布局 | 常用设置直达、高级默认折叠、返回原任务；1920 / 1280 / 860 / 480 / 390 px 亮暗阅读面与草稿返回；发现 / 语音 / 定时实际回原任务 | `journeys-visual-checks.json` 13 条通过；`ac15{,-due}-checks.json` |

综合脚本在 U01–U03 已完成后，窄屏阶段误等已隐藏的头部按钮而停止；保留原失败日志，没有把原脚本改成成功。修正为观察实际阅读面后，仅补跑 U04 布局路径全部通过。所有截图位于 `/tmp/peers-next-agent-review-20261115/`。

- **用户体验**：是否在原任务配置 / 修复后返回、是否知道这一轮采用什么；普通 / 高级层次是否保留，键盘 / 窄宽 / 长内容是否可用。
- **产品能力**：上表 15 项配置与使用两列均复核；模拟、降级、未接线逐项表达；未完成不可用“入口齐全”消除。
- **架构**：沿用 Provider / Model、Actor 个人目录、Profile / Topic / Turn、Knowledge / Memory、设备能力 owner；原型状态不得成为生产第二真源。
- **技术**：只改原型及设计文档；持久原型数据有版本校验和可读恢复；内部检查不启动真实 shell / 安装外部插件 / 存真实凭据。
- **质量与运维**：每项聚焦动态检查，整体类型 / 构建、IP 服务与当前 worktree 核对；截图仓库外。原型不修改用户进程，不宣称生产 conformance、性能或同题能力已等价。

原型总账继续 drafting。产品方向和生产架构未确认的部分保持提案；本次自主设计调整不伪造 confirmed / accepted 或生产实现授权。
