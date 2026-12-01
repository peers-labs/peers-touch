# 下一版 Agent 功能承接审查

> 历史记录：0.3 反例用于后续原型修正。当前设计按 [0.6 继承基线](./inheritance-baseline.md) 继续既有边界，当前验证见 [0.6 复核](./prototype/revision-06-review.md)。

> **Review**: changes required  
> **Target**: NA-20261115 / 0.3 的产品合同、交互原型与模块消费关系  
> **Source**: `peers-agent` / `feat/peers-agent` / `78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a` 加当前未提交设计  
> **Method**: 作者自行源码审查、九个反例浏览器复现；不是独立 Agent 签署或生产 Acceptance。

这是 0.3 的历史审查，源码行号属于当时版本。0.4 已依据本报告改写原型；当前行为、源码指纹和复核入口见 [0.4 可操作任务复核](./prototype/revision-04-review.md)。本报告的结论不应移作 0.4 的当前结论。

**结论：主阅读结构有连续性，但仍存在功能承接断点，不能声称“每个功能没有孤岛”。** 前一轮 33 条检查覆盖了按钮、状态、部分保存及模拟正常路径，没有覆盖下面的组合反例。

管理留在 Dashboard、Desktop 开箱即用的边界成立。管理功能未在 Desktop 出现，不构成孤岛；需要检查的是发布结果、实际依赖和可用性是否被任务准入消费。

## 1. 判断方法

每项从入口沿以下链追踪：谁提供输入 → 哪个对象保存 → 谁消费 → 哪个结果发生变化 → 结果如何进入下一步 → 失败/取消/返回如何承接。一个按钮能打开页面、一个状态能变为“已采用”，都不能独自证明这个链。

本报告区分：

- **交互有承接**：原型动作、状态及返回关系存在；不代表模型和工具已运行。
- **承接断点**：正常组合动作会卡住、丢输入或改写错误的上下文关系。
- **仅占位/未表达**：合同里有方向，原型没有可评审的消费路径。
- **明确延期**：不属于当前广告范围，不当作已实现，也不强行加到首屏。

优先级中的 P1 表示阻塞这版的闭环设计对齐，P2 表示次要完善。它们不是对生产漏洞的评级。

## 2. 九个已复现的断点

### F01 · P1：修订冲突只有阻止，没有解冲突出口

路径：建议稿 v1 → 直接修订但不保存 → 返回阅读 → 在 composer 请求新版 → 得到 v2 → 继续旧修订。

观察：编辑草稿保留在 `editBase=1`，当前版已是 2；“保存新版本”和“采用这版”都不可用。界面提供继续编辑/比较，但没有保存为分支、明确基于新版继续、放弃这份编辑等动作。用户不能通过界面解除这个状态。

断点是“保留草稿 → 处理基础版本变化 → 继续保存”。仅提示“请先核对”没有消费方。

修正应由成果协作合同拥有：保留三份事实——基础稿、当前稿、人工编辑稿；让用户比较后选择合并、保留为独立版本或明确放弃编辑，不能自动覆盖当前稿。

依据：[ObjectView.tsx:L50–L67](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/ObjectView.tsx#L50-L67)、[采用阻塞:L90–L93](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/ObjectView.tsx#L90-L93)、[saveRevision](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L141-L146)。浏览器反例 F01。

### F02 · P1：停止后继续会跳到队列，未承接当前未完成工作

路径：代码任务执行中 → 输入下一轮要求 → Stop → 当前仍未完成 → “继续任务”。

观察：停止前 `progress=1`、队列一条；继续后队列立即清空，后续要求成为新的用户输入并进入批准态。当前工作没有先恢复，也没有让用户明确放弃它。

“暂停当前工作”和“暂停后续输入箱”被同一个按钮处理，`resume()` 在存在队列时直接调用 `admitNext()`。

修正：分别记录原工作是否完成/停止/未知，以及队列是否暂停。默认恢复原工作；若用户要直接做后续要求，应明确选择并保留原工作终态。恢复队列不得隐式替代未完成目标。

依据：[resume:L114–L121](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L114-L121)、[admitNext:L92–L99](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L92-L99)。反例 F02。模拟长执行仅用于稳定复现，之后 Stop/继续/入队均由正常产品动作触发。

### F03 · P1：待发送资料与已采用来源共用可变列表

路径：示例资料已经被参考 → 成果完成检查并采用 → 在 composer 移除该资料 → 查看任务上下文。

观察：上下文显示“这次未添加资料”，但 `checkedVersion=1`、`acceptedVersion=1` 仍有效。旧结果没有自己的采用来源快照，移除动作改变了历史解释。

这里缺的是“资料选择 → 本轮冻结来源 → 成果/检查绑定”的承接关系。

修正：下一轮待发送资料与每轮已采用资料分开。移除待发送资料不改变过去的采用记录；明确撤销/变更已消费来源时，失效对应的检查及采用依据并给出后续动作。

依据：[移除资料:L35–L39](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/Composer.tsx#L35-L39)、[上下文资料:L101–L103](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/ObjectView.tsx#L101-L103)、[Source/Revision 模型](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/state.ts#L4-L19)。反例 F03。

### F04 · P1：普通文字续改不以当前成果为基础

路径：直接保存带 `MANUAL-BASE-041` 的人工稿为 v2 → 不引用选段，直接说“在当前稿上润色，保留标记” → 得到 v3。

观察：v2 的正文仍在历史，v3 丢掉人工内容并回到固定示例正文。`begin()` 只有存在选段引用时才构造 `resultText`，普通继续清空它，随后 reader 使用默认示例。

不能要求用户每次修改都先引用，否则“一起改文档”的自然输入路径中断。

修正：当前成果、指定基础版和本次修改要求共同成为续改输入。原型也应模拟基于当前稿的变化；没有真实生成器时明确给出候选修订，不能恢复另一份示例正文。

依据：[begin:L60–L75](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L60-L75)、[默认正文:L113–L114](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/state.ts#L113-L114)。反例 F04。

### F05 · P1：结果条件没有进入检查消费

路径：把结果条件改为“价格对比表和五项上线风险” → 保存 → “重新检查这版” → 采用。

观察：正文没有这些内容，仍得到当前版检查与采用标记。保存条件有旧条件快照和失效动作，检查端却只写 `checkedVersion`。

原型允许模拟检查，但模拟结果也应说明检查了什么、条件由谁核对、哪些仍未满足。这个反例不推导真实生成质量结论。

修正：按条件 revision 和成果版本形成检查记录；机器项、人工阅读项、无法验证项分别有处理者。改变条件后必须进入新检查/人工确认，不能靠固定检查文字解除。

依据：[saveCriteria:L147–L152](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L147-L152)、[固定检查:L81–L93](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/ObjectView.tsx#L81-L93)。反例 F05；违反 A14 的目标/来源失效含义。

### F06 · P1：队列编辑草稿在刷新后丢失

路径：队列已有原始输入 → 打开“修改后续输入” → 写新内容但不保存 → 刷新。

观察：只剩原始队列文本，编辑 Dialog 与新文字没有恢复。队列编辑存于 Composer 局部 `useState`，与持久任务草稿脱离。

修正：编辑草稿绑定 task/input/revision，与保存动作分开持久。刷新、关闭暂存和准入竞争都保留草稿；取消编辑与取消已排队输入分别表达。

依据：[局部状态:L10](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/Composer.tsx#L10)、[队列编辑:L69–L81](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/Composer.tsx#L69-L81)。反例 F06；前一轮刷新只验证了 composer 文本，没有验证这一输入槽。

### F07 · P1：偏好确认有记录，相关召回和本次排除未表达

路径：确认“整理建议时保留资料来源” → 新任务明确说“这次不要参考已记住的偏好，只回答一加一”。

观察：普通问答仍记录相同 `usedMemory`。没有相关性、范围或本次排除的模拟消费，记忆只是一个全局布尔开关和字符串。

合同中的 M09 → M05 → 模型消费已经存在；当前原型不能证明这一链，也不能用一行“已参考”代表记忆收益。

修正：候选确认、有效记忆、按任务相关召回、本次排除与实际注入分别有事实。给出相关任务收益和无关任务不消费两个可操作例子；保持记忆库管理在 Dashboard。

依据：[usedMemory:L71](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L71)、[remember:L153–L156](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L153-L156)。反例 F07；原型模拟局限，生产召回质量未验证。

### F08 · P1：没有读取的资料被统一标为已参考

路径：选择大于 120 KB 的文本文件 → 发送资料任务。

观察：存储正文只是“仅保留文件名，未读取正文”，执行阶段仍统一写 `consumed=true`。用户进入来源面时看到“本轮演示已参考”。

修正：区分已选择、读取失败/未支持、已读取、已进入执行上下文。保留不支持资料并提供换格式/稍后处理等出口；生成依赖缺失资料时不能宣称已有依据。

依据：[attach:L11–L20](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/Composer.tsx#L11-L20)、[统一标记:L43](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L43)。反例 F08。

### F09 · P2：评审里的“调整已采用”可脱离消费结果

路径：长执行中提交补充 → 在评审场景标为“调整已采用” → 继续模拟执行。

观察：调整状态为 applied，补充没有出现在成果。场景直接改状态；计时执行仅消费 pending 项，已改为 applied 的项被跳过。

这是使用评审面板产生的模拟一致性问题，不能泛化为所有正常调整失败。原计时路径会消费 pending 项并追加示例记录。

修正：评审场景应驱动同一消费事件，状态、采用位置和结果由同一事实产生；不要单独改“已采用”标签。

依据：[计时消费:L31–L44](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L31-L44)、[场景改状态:L179–L180](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/useWorkspace.ts#L179-L180)。反例 F09。

## 3. 两个需要补具体产品路径的设计点

### F10 · P1：计划/Todo/子 Agent 仍缺可评审的因果链

NA06 required 同时包含计划、Todo 和子 Agent。原型只有一段“回归验证协作”说明，没有 Todo 对象、实际子任务 reader、子结果被主任务采用的事件。

J08 与 M08 定义了父子会话、预算及结果回流，架构并非没有 Owner。但 A11 只覆盖并行子执行及隔离，没有明确验证“计划项 → 工具/子任务 → 项完成/失败 → 主任务继续”的关系。

需要补：何时由助手提出计划，用户何时需要确认/调整；每项挂哪个执行；子失败后父任务如何继续；父停止如何处理子执行。不要恢复固定四步模板，也不要让用户手工搭编排图。

依据：[NA06](./product-definition.md)、[子执行仅说明:L41–L44](file:///home/shuxian/peers-some/peers-agent/packages/prototypes/desktop/features/next-agent/src/Conversation.tsx#L41-L44)、[J08](./journeys.md)、[A11](./acceptance-matrix.md)。

### F11 · P1：动态 UI 有边界原则，缺具体用户输入到成果的承接

NA04/J04/S6 提到了表单和可操作 HTML。当前只展示代码复现单选；文档中的 sandbox/typed bridge 原则没有变成一条可操作资料 Journey。

需要补一个具体任务：例如读资料后按方向筛选建议 → 用户调整选择 → 动作由原 request 消费 → 主任务更新建议稿。必须同时走校验失败、旧卡过时和刷新保留值，才能判断动态 UI 是否帮助完成工作。

这不是要求广告任意脚本执行，也不要求把技术配置移回 Desktop。

依据：[NA04/J04](./product-definition.md)、[J04 的动态输出段](./journeys.md)、[S6](./delivery-blueprint.md)、原型 `ObjectKind` 与单选决定。原型未实现通用动态输出，属于设计表达缺口。

## 4. 可见功能逐项承接表

“有承接”只限原型中的交互关系，所有真实模型/工具执行仍 UNPROVEN。

| 功能 | 输入 → 保存/消费 → 后续 | 当前判断 | 对应断点/边界 |
|---|---|---|---|
| 新任务、示例目标 | 点击 → 填写草稿 → 用户发送 | 有承接 | 示例不暗发 |
| 最近任务、查找与切换 | 查询/点击 → selectedId → 原任务草稿/正文 | 有承接 | 普通返回有既有检查；不推导多窗口同步 |
| 按用途选助手 | kind → 分类及回复标签 | 仅占位 | 没有发布实例/版本；默认 general 还会按输入改类 |
| 普通问答 | 输入 → message → 固定示例答复 | 仅占位 | 无具体问答生成，未接模型 |
| 资料选择、拖入、预览 | File → Source.text → reader | 部分承接 | 不支持读取 F08 |
| 资料移除与来源回看 | sources 过滤 → 当前上下文 | 断点 | 待发送/已消费共用 F03 |
| 提交/不可用保留 | draft → begin/拒绝保留 → 消息/重检 | 部分承接 | 不可用为全局模拟；非 per-Agent readiness |
| 运行活动与来源披露 | activities → details/对象入口 | 部分承接 | 来源消费标记 F08；无真实 tool/result stream |
| 问答及补充文字 | answer/supplement → user message → approval | 有承接 | 原型分支固定，没有通用 request schema |
| 允许/拒绝/重新允许 | 决定 → phase/blockedOn → running/paused | 有承接 | 真实 scope 与重放未验证 |
| 结果条件修订 | criteriaDraft → acceptance/旧快照 → 检查失效 | 断点 | 再检查没有消费条件 F05 |
| 当前工作补充 | steering → pending/取消/采用/拒绝 → 反馈 | 部分承接 | 正常计时消费存在；场景独立标签 F09 |
| 下一轮创建/保存修改/取消 | queue → admitNext → 新输入/新授权 | 部分承接 | 编辑槽刷新 F06、继续顺序 F02 |
| Stop 与继续 | 停止当前/暂停队列 → resume | 断点 | 跳过未完成当前工作 F02 |
| 成果摘要与打开 | 当前结果 → document/diff reader | 有承接 | 固定正文/代码内容为模拟 |
| 文本选段/键盘段落引用 | text+version → reference → composer → begin | 部分承接 | 引用有传递；普通续改基底 F04 |
| 人工修订、返回阅读、保存 | resultEdit/editBase → 新版本/检查失效 | 断点 | 基础版变化没有解冲突 F01 |
| 历史版本与比较 | versions → 所选正文/前版正文 → 返回阅读 | 有承接 | 历史只读；不是实际代码回滚 |
| 失败输出→修复新版本 | failed → 保存旧版/生成新版 → 新检查 | 部分承接 | 旧版保留已表达；检查消费 F05 |
| 重新检查与采用 | checkedVersion → acceptedVersion | 部分承接 | 任意条件可被固定检查解除 F05 |
| 指定版下载 | 所选正文 → data URL/下载字节 | 有承接 | 既有下载字节检查；不代表提交/发布 |
| 终端查看/输入/重开 | terminalInput → terminalLines → 同任务回显 | 仅模拟控件链 | 不存在 PTY → 模型下一步消费 |
| 网页接管/登录/交还 | human/page flag → 等待/活动 → 可继续 | 仅模拟控件链 | 没有真实 DOM/截图回流和登录阻塞 request |
| 偏好确认/仅本次/下轮显示 | memoryChoice/global flag → usedMemory | 断点/占位 | 相关召回与本次排除 F07 |
| 中断/未知核对/保持暂停 | interrupted → unknown → inspect/pause | 部分承接 | 无盲目重放；核对终态仍需评审场景供给 |
| 刷新、对象返回与输入保留 | localStorage → task/reader/composer | 部分承接 | 队列编辑 F06；只保存一个 objectScroll |
| 后台任务进展 | 每 task 计时推进 → 任务行状态 | 部分承接 | 无完成/待决定通知 opener 的具体路径 |
| Todo 与子执行查看/回流 | 仅静态说明 | 未表达 | F10 |
| 动态 UI 到任务成果 | 仅单选决定及文档原则 | 未表达 | F11 |
| 评审场景与主题 | Dialog → 模拟 state/tokens → 返回 | 有承接 | 场景确认一致性 F09；不是产品功能 |

## 5. 大版本能力与模块关系

| 能力 | 已声明的逻辑承接 | 当前差距 |
|---|---|---|
| NA01 开始/找回/继续 | M01 → M02 → 投影与 reader | 主路径有表达；F02/F06 与后台通知路径缺口 |
| NA02 原生模型工具 | M02 → M03 → M04/M06/M07 → 结果回 M03/M10 | 架构链明确，当前原型完全未接真实执行 |
| NA03 纠偏/队列/停止 | M02 输入/控制 → M03 安全边界 → 投影 | F02/F06/F09；不能只检查队列数组变化 |
| NA04 问答/动态输出 | M06 request → M02 决定 → 原任务 → M10 | 单选有表达，动态输出 F11 |
| NA05 文档/终端/浏览器 | M07 资源 → M06 结果块 → M03/M04 → M01 | 文件 reader 有表达；终端/网页停在模拟控件链 |
| NA06 计划/Todo/委派 | M08 子执行 → 父上下文/结果；M03 推进主轮 | Todo 与执行/验收关系 F10 |
| NA07 版本/检查/采用 | M10 接收字节与条件 → M02 判定 → M01 | F01/F03/F04/F05；下载相对完整 |
| NA08 压缩/恢复 | M05 窗口 → M03 checkpoint → M07 核对 → M02 续接 | 原型没有窗口/核对事实，只表达了安全暂停 |
| NA09 扩展生命周期 | Dashboard 原 Owner → 发布/目录 → M02/M06 → 执行 | 有 Owner，不是管理孤岛；需发布实例/逐依赖可用性及实际调用回流 |
| NA10 记忆 | M09 确认/版本 → M05 授权相关召回 → 模型 → 来源回看 | F07；一个 flag 不能证明收益 |
| NA11 身份/跨设备 | Actor/Station/设备权限 → M02 准入 → 授权投影/opener | J10 有定义，未在原型表达另一设备动作和迟到回执 |
| NA12 外部引擎 | Dashboard 绑定 → M11 单独执行 → M02 投影 | 可选；只模拟“不支持调整”，真实会话未接 |
| NA13 持续目标 | Job/有界唤醒 → 原执行 Owner → 预算/停止 | 可选，当前没有广告；若纳入发布，需独立完整 Journey |
| NA14 OS Computer Use | 明确 deferred | 不算当前孤岛，不先补一个空入口 |

11 个模块都在架构表中有输入/输出与 Owner。表中有箭头只证明设计意图；当前不能用这些描述证明真实执行闭环。尤其 Task、Input、Source、Revision、Check、Memory、Child execution 的消费身份和版本必须实际连起来。

## 6. 应补的关系，而不是更多入口

建议先在同一任务内补五组关系，再推进第一轮冻结：

1. **当前工作 ↔ 后续输入**：停止/完成/未知、当前恢复和队列恢复分别表达，保留每个输入编辑槽。
2. **资料 ↔ 本轮上下文 ↔ 成果/检查**：已选择与实际采用分开，冻结来源版本；未读取不标采用，变更按依赖失效。
3. **成果基础版 ↔ 人工稿 ↔ 助手修订**：普通续改也基于当前稿，基础变化有可执行出口。
4. **条件 ↔ 检查者 ↔ 采用**：每个条件有机器/人工/未验证处理者，检查结果绑定版本和条件。
5. **管理与协作结果 ↔ 原任务**：发布/readiness、记忆召回、Todo/子结果、动态 UI 决定都要产生任务可消费的事实。

无需增加第二套侧栏、管理表单或通用控制台。这轮的问题主要在状态与对象关系，继续美化页面无法解决。

## 7. 验证与结论边界

本轮执行 `audit-continuity-v03.mjs`，九个反例均按预期复现，无浏览器运行错误。脚本正常退出表示“反例观察一致”，不是九项产品通过。

证据为 machine-local 调试输出：`/tmp/peers-next-agent-review-20261115/continuity-audit.json`、复现脚本和 `continuity-*.png`。JSON 含七个原型源文件 SHA-256。已实际查看编辑冲突、移除来源仍采用、条件未消费三个截图；其余依据动作后状态与源码。

本轮只新增审查记录，未修原型或重写目标合同，未重启/关闭预览，也未提交或推送。生产模型、工具、权限竞争、AT/性能与多设备证明仍未运行。本版保持 proposed/drafting，审查结论是 **changes required**。
