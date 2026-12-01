(function () {
  const desktop = [
    { id:'D01', title:'助手与新任务', purpose:'选自己的助手，也可以直接从默认助手开始。', entry:'Agent 空态、输入区的助手选择',
      features:['按用途选用自己创建的助手，看到适合做什么与当前可用性。','描述目标，附资料，发送才开始任务。','任务示例与模板只填写草稿，不暗中发送。','默认助手开箱即用；创建和定制在 D13，不作为首次任务的必经步骤。','提交失败保留目标和资料；不可用说明具体影响。'],
      next:'我的助手 D13 → D01 使用 → D02 任务，D03 资料。', back:'个人绑定问题回 D13/D14；Provider/Model 问题由 A01/A02 处理。' },
    { id:'D02', title:'任务与会话', purpose:'每件事有自己的连续对话，随时找回。', entry:'最近任务导航、任务标题',
      features:['沿原 TopicRail 新建、查找、重命名、置顶与重新打开；会话中的归档保留内容。','当前 Agent 的任务列表；选择 Agent 恢复上次选中的 Task，重复选择不新建任务。','明确正在做、等回答、等授权、暂停、失败与完成。','多任务切换保留内容；真实后台继续仍未证明。','每任务独立保存草稿、队列、成果选择与阅读位置。','旁聊/fork 沿既有合同；不继承审批、活动进程与完成证明。'],
      next:'选中的任务 → D04 对话、D05 进展、D10 成果。', back:'切回来 → 恢复原位置；中断 → D12。' },
    { id:'D03', title:'上下文与资料', purpose:'清楚知道助手这次拿到了什么。', entry:'添加资料、拖放、“资料与要求”、选段引用',
      features:['选择文件、文件夹、链接和自己在 D16 管理的知识资源。','本地预览；区分已选择、读取中、已读取与无法解析。','选择工作位置与读写范围；环境管理在 D17。','引用消息/成果选段，携带对象与版本。','资料可增加、替换、排除；已消费内容保留本轮快照。','查看本次采用的助手规则、能力、知识、历史、偏好与接收条件。'],
      next:'有效资料与引用 → D04/D05；资料依据 → D10。', back:'读取失败可替换/重试；移除选择不删除历史依据。' },
    { id:'D04', title:'对话与消息', purpose:'在原对话里理解进展，并持续表达目标。', entry:'任务主阅读区',
      features:['流式文字、Markdown、代码、图片、附件与来源引用。','消息操作：复制、引用、修改后重发、重试与分支。','区分用户要求、助手答复、工具结果和系统状态。','长内容摘要与具体对象联动，点击打开文件/页面。','问答直接回复；不强制每次生成计划或成果文件。','上下文整理有提示，保留有效历史与原始消息。'],
      next:'自然语言意图 → D05 推进；决定 → D06；成果 → D10。', back:'停止/流失败保留已收到内容，续接交给 D12。' },
    { id:'D05', title:'计划、进度与子协作', purpose:'知道正在做哪一步，以及为什么。', entry:'任务中的进展摘要，按需展开',
      features:['任务需要时生成计划/Todo，步骤随目标和补充调整。','步骤状态、依赖、当前动作及完成依据可以查看。','工具调用记录与执行结果关联，避免装饰性进度条。','委派子任务：目的、范围、状态与结果按需展开。','子结果回到父任务，父任务明确采用、重做或忽略。','子失败、超时或预算耗尽不假报父任务完成。'],
      next:'计划步骤 → D08/D09 执行；子结果 → D04/D10。', back:'计划受阻 → D06 请求信息/权限，或 D12 恢复。' },
    { id:'D06', title:'问答与动态 UI', purpose:'缺什么就问什么，回答后原任务继续。', entry:'原对话中的待回答请求',
      features:['文本补充、单选、多选、结构化表单与确认。','动态 UI 可呈现任务相关的选择、表格或图表交互。','字段校验提供具体原因，并保留已填内容。','回答携带当前请求版本，直接改变计划与结果。','支持稍后回答、拒绝、过时请求与重复提交处理。','动态 UI 使用受限原生组件，不执行任意页面脚本。'],
      next:'回答 → 原轮 D05；授权结果 → D08/D09。', back:'拒绝/未回答保持等待，任务与资料保留。' },
    { id:'D07', title:'介入、队列与控制', purpose:'方向不对时能纠偏，下一件事能排队。', entry:'同一任务输入区与停止动作',
      features:['补充当前工作，与下一轮再做是两个明确意图。','补充有待采用、已采用、拒绝、过时和撤销回执。','队列可查看、编辑、排序和取消，编辑草稿持久保留。','停止等待当前动作结算；暂停队列，不丢后续要求。','继续先承接未完成原轮，再处理队列。','能力不支持中途调整时明确原因，提供停止或下一轮。'],
      next:'当前补充 → D05 原轮；队列 → D02 下一轮。', back:'已采用动作不能假撤回；未知副作用交 D12 核对。' },
    { id:'D08', title:'文件与电脑操作', purpose:'看清助手要操作什么，必要时自己接手。', entry:'执行进展里的文件/电脑对象',
      features:['文件读取、搜索、编辑与差异预览。','电脑操作过程、截图观察与动作结果反馈。','读写范围、本次批准/拒绝和批量动作范围说明。','动作前后有可读回执，不把已授权当操作已成功。','人工接管与交还；交还后重新观察真实状态。','文件冲突、权限不足和动作失败回到当前任务。'],
      next:'真实观察/工具结果 → D05 下一步；变更 → D10。', back:'拒绝保留数据；动作结果未知 → D12，避免重放。' },
    { id:'D09', title:'浏览器与终端', purpose:'网页操作、登录与命令都跟着这件任务。', entry:'进展中的网页/终端对象，按需打开',
      features:['浏览器页面、标签、导航、截图和提取结果。','登录/CAPTCHA 等由用户接管，交还后重新观察。','持续终端输入输出、长命令进度、结束码与检查结果。','打开终端即进入本次工作位置，不增加启动表单。','长进程跟随任务；切页面不关闭，重开可恢复连接。','页面/终端断开、超时、人工停止有明确后继。'],
      next:'网页资料/命令结果 → D03/D05；检查输出 → D10。', back:'资源离线交 D12；接管期间助手停止相关动作。' },
    { id:'D10', title:'成果、检查与采用', purpose:'拿到能看、能改、能验证、能再用的结果。', entry:'对话里的具体成果链接',
      features:['文档、代码差异、表格、图片和网页成果按类型阅读。','选段反馈、直接编辑与继续修改，保留人工内容。','版本历史、比较、合并、另存与明确放弃草稿。','检查绑定成果版本与本次条件；内容/条件变更后失效。','来源、测试和证据可打开；规则检查与人工确认分开。','采用、应用变更、复制、下载/导出；必要写入仍需授权。'],
      next:'已采用成果 → 用户使用；新修改 → D03/D07。', back:'检查不通过继续改；版本冲突保留双方内容并给出口。' },
    { id:'D11', title:'我的记忆与偏好', purpose:'我确认、管理与纠正；任务按相关性参考。', entry:'我的记忆、对话记忆建议、“资料与要求”',
      features:['查看候选/已确认记忆、适用范围、来源与实际采用记录。','确认“以后也这样做”，或选择仅本次，不自动升级临时指令。','新增、编辑、纠正、停用与忘记自己的记忆。','本次排除某条记忆；每个助手可以单独关闭记忆参考。','后续任务按相关性采用有效版本，并能说明依据。','查看更新/删除后的失效与检索状态；历史记录按权限保留。'],
      next:'我的确认/纠正 → D13 助手参考设置 → D03 下一轮消费 → D10 来源。', back:'停用/忘记停止未来召回；已消费记录不被静默改写。' },
    { id:'D12', title:'恢复与持续目标', purpose:'停下来、断开后，仍能从正确位置继续。', entry:'当前任务的暂停/失败/离线状态',
      features:['区分用户停止、模型中断、电脑离线与服务重启。','先核对真实动作/成果，再决定继续，避免重复写入。','未知结果可看已有变化、保持暂停，不能假成功。','刷新/重开恢复草稿、决定、队列、进展与成果。','已准备的持续目标：唤醒条件、进展、预算与停止条件。','后台完成/待决定通知回到原任务，不抢当前焦点。'],
      next:'恢复事实 → D02/D05；持续目标结果 → D10。', back:'仍未知保持暂停；个人能力回 D14/D17，模型基础故障回 A01/A02。' },
    { id:'D13', title:'Agent 名册与 Profile', purpose:'沿现有名册创建角色，Profile 保存身份与能力。', entry:'Agent 名册 → 创建 / Profile；输入区选择角色',
      features:['身份、用途、SOUL.md 与 AGENTS.md 独立编辑；归当前 Actor。','普通 Chat 模型由 Settings 账户默认 / Topic 完整 Provider-Model 对覆盖，Profile 不持默认模型。','在 Profile 绑定 Settings 中准备的 Skill/MCP/Plugin/Hooks、知识与角色记忆范围。','编辑、复制、版本、启停与删除沿原 Owner；删除历史另作明确操作。','配置草稿与原任务保留；缺失依赖回 Settings 修复再回 Profile。','新轮读取新规则，当前轮保持快照；停用/即时撤权仍生效。'],
      next:'D14/D15/D16/D11 准备我的能力 → D13 绑定 → D01 直接使用。', back:'模型不匹配保留任务，回 D02 模型选择；个人依赖回 Settings 对应项修复再绑定。' },
    { id:'D14', title:'Settings → AI · Skills / MCP / Plugins', purpose:'需要扩展时按需配置；普通用户不必先理解这些概念。', entry:'外层全局齿轮 → Settings → AI → 高级能力（主动展开）→ Skills / MCP / Plugins；Profile 高级绑定链接跳到同一页',
      features:['Skill 导入指令/资源、预览、版本、启停与绑定助手。','MCP 添加本机/远程连接，管理认证、重连、工具/资源/提示目录。','Plugin 安装、能力声明、执行位置、配置与受限接口。','安装、绑定、连接可用与本次调用成功分别表达。','权限、执行位置、连接失败与目录变化给具体修复动作。','移除/撤权失效后续目录；任务中工具结果回原模型 step。'],
      next:'我的扩展目录 → D13 绑定 → D05/D08/D09 执行 → D04/D10 回流。', back:'连接与配置回本模块；模型不支持工具回 D02 模型选择；已有任务保留。' },
    { id:'D15', title:'Settings → AI · 我的 Hooks', purpose:'需要自定义生命周期行为时，由用户定义自己的规则。', entry:'外层全局齿轮 → Settings → AI → 高级能力（主动展开）→ Hooks；Profile 高级能力绑定',
      features:['选择 session/input/model/tool/压缩/result/idle 等触发点。','配置观察/转换/拒绝行为、顺序、超时与失败处理。','查看规则影响、执行记录与作用的任务/助手。','绑定、启停、修改和撤销自己的规则；配置错误保留内容。','副作用经统一工具与权限通路，不绕过用户拒绝。','事件/定时持续目标仅在有界执行能力成立时可选入。'],
      next:'个人 Hook → D13 绑定 → D05 生命周期 → D04/D10 可见影响。', back:'失败按类型阻断或降级；不伪造任务完成，不自动扩大预算。' },
    { id:'D16', title:'Settings · Knowledge', purpose:'沿已有知识 Owner 管理个人资料与引用。', entry:'全局 Settings → AI → Knowledge；资料选择器；Profile 绑定',
      features:['创建知识集合，导入文件/链接/文本，预览正文。','编辑、替换、版本、移除与更新解析/索引。','指定哪些个人助手或本次任务可以参考。','区分知识正文与个人记忆；知识不自动变成全局偏好。','实际引用返回来源与版本，移除影响后续召回。','解析失败保留原资料，支持换文件/重试与检索诊断。'],
      next:'我的知识 → D13 绑定或 D03 单次选择 → D05 消费 → D10 来源。', back:'无法解析不标已读；更新不改写已消费的成果依据。' },
    { id:'D17', title:'环境与执行方式', purpose:'沿现有 Workspace 与设备权限，不另造执行管理中心。', entry:'当前任务 Workspace Selector；既有设备设置；外部引擎按需展开',
      features:['本机执行准备、系统权限、设备连接与可读写工作位置。','个人预算、并发隔离和任务资源保留/释放策略。','完整外部引擎安装/登录/能力检查与助手绑定，按需展开。','原生/外部单轮唯一 Owner；不支持控制/恢复给真实限制。','任务中的批准与管理配置分开，已配置不等于已授权本次动作。','离线、过期授权、未知动作回当前任务核对。'],
      next:'我的执行能力 → D13 绑定 → D03 位置 → D06/D08/D09 操作。', back:'离线/未知回 D12；用户手动进程不因任务结束被擅自关闭。' }
  ];
  const admin = [
    {id:'A01',title:'Provider 管理',purpose:'Dashboard 只准备底层模型调用通道。',entry:'Dashboard → Provider',
      features:['沿既有统一编辑器新增/编辑 Direct Model 或 CLI Provider。','连接、安装、实际调用验证分别表达；启停与凭据轮换。','设置底层调用限额、超时、可访问用户范围。','凭据保管在原 Provider Owner，不下发 Desktop 配置。','原生协议工具/图像 conformance 属于补齐；目录授权不等于调用成功。'],next:'Provider 通道 → A02 授权模型目录 → Settings 账户默认 / D02 Topic 覆盖 → D04。',back:'失败保留管理配置；Desktop 任务保留草稿，不能伪造调用成功。'},
    {id:'A02',title:'Model 管理',purpose:'向 Desktop 用户提供可信的模型目录和能力。',entry:'Dashboard → Model',
      features:['同步/添加/编辑模型，关联 Provider 与真实模型标识。','核对文本/图像/工具/流式/上下文上限能力。','设置授权范围与底层能力；个人账户默认仍由 Desktop 用户选择。','模型启停、能力变化与替代约束，不静默换不等价模型。','输出当前用户可用的模型目录；Knowledge/Memory embedding 也消费底层 Provider/Model。'],next:'授权目录 → Settings 账户默认 / D02 Topic 覆盖 → D01/D04 使用。',back:'能力不匹配在当前任务换模型；底层故障回 A01/A02。'}
  ];
  const coverage = [
    ['Agent 定义','D13 名册 / Profile → D01 使用','继承身份、SOUL/AGENTS 与绑定；无 Dashboard 发布前置。'],
    ['驱动大模型','A01/A02 → Settings 账户默认 / D02 Topic 覆盖 → D04/D05','Profile 不设置普通 Chat 默认模型；单轮唯一执行 Owner。'],
    ['Task / Turn','D02 任务会话 + D05 推进 + D07 准入','每次输入、决定与检查对应确定的执行轮。'],
    ['Skill / MCP / Plugin','D14 用户安装配置 → D13 绑定 → D05/D08/D09','知识由 D16 管理，实际进入 D03 上下文。'],
    ['Computer use','D17 个人设备/权限 → D06 本次批准 → D08','观察、动作、接管和结果属于同一任务。'],
    ['记忆','D11 用户确认/治理 → D13 参考范围 → D03 消费','本次排除、纠正和忘记均在 Desktop。'],
    ['会话与交互','D04 消息 + D06 动态 UI/User Asks','D05 Todo/子任务；D07 排队/介入；D09 终端。'],
    ['浏览器','D17 个人环境 → D09 页面/接管 → D05','登录、截图和工具输出必须影响原任务。'],
    ['Hooks','D15 用户配置 → D13 绑定 → D05 生命周期','公共 Hooks/扩展/知识/记忆仅预留，不是当前 Dashboard 模块。']
  ];
  const esc = text => String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const short = {
    D01:'助手选用 · 用途 · 模板 · 发送 · 可用性',
    D02:'新建/查找/归档 · 执行轮 · 分支 · 多任务 · 草稿',
    D03:'文件/文件夹/链接 · 引用 · 读取状态 · 来源快照',
    D04:'流式消息 · 富内容 · 重试/重发 · 分支 · 上下文',
    D05:'计划/Todo · 步骤依赖 · 工具记录 · 子任务 · 回流',
    D06:'User Asks · 单/多选 · 表单 · 动态 UI · 授权',
    D07:'纠偏 · 采用回执 · 队列编辑/排序 · 停止 · 继续',
    D08:'文件编辑/差异 · 电脑观察/动作 · 批准 · 接管',
    D09:'网页/标签/截图 · 登录接管 · 持续终端 · 长进程',
    D10:'成果阅读 · 选段改写 · 版本/冲突 · 检查 · 采用/导出',
    D11:'自己的记忆 · 候选/确认 · 范围 · 纠正/忘记 · 排除',
    D12:'中断核对 · 恢复 · 预算 · 持续目标 · 通知',
    D13:'名册 · 身份/SOUL/AGENTS · Settings 绑定 · 私有版本',
    D14:'Skill · MCP · Plugin · 用户安装/配置 · 连接/权限',
    D15:'个人 Hooks · 触发点 · 顺序/超时 · 规则 · 运行记录',
    D16:'知识导入/正文 · 版本/索引 · 绑定 · 来源 · 更新/移除',
    D17:'个人设备/位置/权限 · 外部引擎 · 预算 · 隔离 · 资源',
    A01:'通道/协议 · 地址/认证 · 凭据轮换 · 限额 · 连接',
    A02:'模型目录 · Provider 关联 · 能力 · 可用范围 · 默认'
  };
  const baseline = {
    D01:['继承','task-workbench C01/C02','AgentWorkbench / AgentRail / ChatInput','默认角色直接用；原型：R01/R05'],
    D02:['继承 + 补齐','task-workbench C02/C03 / 根 data-model §1','TopicRail / ConversationRail / Turn admission','AC03：内容搜索、轮次快照、摘要/有效窗口、分叉、导出、归档找回；真实持久重启与语义检索未证明'],
    D03:['继承 + 补齐','task-workbench C04/C11','PromptAssembly / ContextLedger / KnowledgeSettings','原型：文本、知识、规则快照；文件夹与二进制解析未演示'],
    D04:['继承 + 补齐','modern-chat-agent / task-workbench J01','Turn SSE / Message /CompressionService','AC03/09：消息搜索、摘要、问答回执与轮次来源；任意模型回复、原生图像协议与 durable compaction 未证明'],
    D05:['补齐 + 新增','task-workbench C10；C16 原 deferred','Todo / DelegationService / ChatTask','原型：计划和有界子结果；自主委派默认可达仍待生产补齐'],
    D06:['继承 + 补齐','根 design §3 ask_user','ToolCallCard / ResolveToolDecision / continuation','AC09：多问题/自由回答、任意字段表单演练、逐字段校验、取消/恢复、Todo 委派回填；真实模型生成动态 UI 未证明'],
    D07:['继承 + 补齐','task-workbench C03 / J03','Turn FIFO / cancellation / queue projection','原型：队列编辑、停止、恢复；控制竞态生产未证明'],
    D08:['补齐 + 新增','WE-D04/D07；C07 原 deferred','本机 tools / fenced receipt / FullAccess','原型：范围批准与差异；Native 电脑观察/动作未实现'],
    D09:['继承 + 补齐','task-workbench C06/C08 / WE-D08','browser runtime / TerminalSession / PTY','AC12：多终端/cwd/命令/退出码/服务，多标签/导航/观察代/接管/再观察/图像反馈与断连；真实 PTY/CDP 未接线'],
    D10:['继承 + 补齐','task-workbench C05/C09/C10 / J04','Artifact Owner / Portal / reader','AC13：多文件/字节 Diff/版本归因、人工草稿/冲突、检查/采用、实际导出与显式恢复副本；真实文件/Git/编译未证明'],
    D11:['继承 + 补齐','task-workbench C12/J09 / 可用性 V08','MemorySettings / Memory Owner','原型：确认、纠正、忘记、本次排除；通用召回质量未证明'],
    D12:['继承 + 新增','task-workbench C18 / MCA-D19；Goal 原 deferred','checkpoint / receipt / recovery','AC10/14/15：分类失败/未知核对、同上下文目标/轮数/无变化暂停/版本绑定达成；定时到点/FIFO/时段去重/运行历史；真实后台 lease/语义 judge 未证明'],
    D13:['继承 + 补齐','根 design §1 / task-workbench C13/J08','AgentProfilePage:296–522,681–754','原型：名册、独立文档、绑定、返回；模型归 Topic'],
    D14:['继承 + 补齐 / Plugin 新增','MCA-D15/D16A / 可用性 V09 / §6','modules/skills,mcp / SkillsTab / MCPTab / PluginManifest','AC04–06/15：Skill 包/资源/版本、MCP 连接/OAuth/目录/调用、Plugin 来源/激活/权限/工具回流；发现安装回个人目录；真实协议和安装执行未证明'],
    D15:['新增候选','可用性 §6 Plugins/Hooks CRUD deferred；本轮提议重开','现有宿主 Hook；产品 Runtime 消费面待补','AC07：7 类事件、matcher/顺序/超时/失败策略、试运行与本轮追踪；失败返回、用户跳过保留数据，deny 不绕过；真实投递与 shell 未证明'],
    D16:['继承 + 补齐','可用性 V07 / task-workbench C11','modules/knowledge / KnowledgeSettings / Knowledge Owner','AC08：多文本导入/解析状态、正文/来源/范围/版本、模拟索引失败恢复/实际正文导出/第二任务消费；语义索引未证明'],
    D17:['继承 + 补齐','workspace-execution / provider ownership / MCA-D29','Workspace Selector / CLIENT worker / ExternalRuntime','AC11：设备/Station/工作根、read/write/shell/browser 策略、单次/本任务/FullAccess/即时收紧；外部引擎安装与系统权限未实现'],
    A01:['继承 + 补齐','provider-control-plane.md','Dashboard Provider editor / ProviderService','复用原管理原型；本页不新建管理员流程'],
    A02:['继承 + 补齐','provider-control-plane / 根 data-model §1','Model catalog / ModelServiceTab / default authority','原型：Desktop 目录/默认/Topic；原管理入口不重造']
  };
  const featureKinds = {
    D01:['继承','继承','继承','继承','补齐'], D02:['继承','继承','继承','继承','补齐','继承'],
    D03:['继承','补齐','继承','继承','补齐','补齐'], D04:['补齐','继承','继承','继承','继承','补齐'],
    D05:['继承','补齐','补齐','新增','新增','新增'], D06:['继承','补齐','继承','补齐','继承','补齐'],
    D07:['补齐','补齐','补齐','继承','补齐','继承'], D08:['补齐','新增','继承','继承','新增','补齐'],
    D09:['补齐','继承','继承','继承','补齐','补齐'], D10:['补齐','继承','补齐','补齐','继承','继承'],
    D11:['补齐','继承','继承','补齐','补齐','补齐'], D12:['继承','补齐','继承','补齐','新增','继承'],
    D13:['继承','继承','补齐','继承','补齐','继承'], D14:['继承','补齐','新增','继承','补齐','补齐'],
    D15:['新增','新增','新增','新增','新增','新增'], D16:['继承','补齐','继承','继承','补齐','补齐'],
    D17:['继承','补齐','继承','继承','继承','继承'], A01:['继承','继承','继承','继承','补齐'],
    A02:['继承','补齐','继承','继承','补齐']
  };
  const linked = text => esc(text).replace(/\b([DA]\d{2})\b/g, id => `<a href="#${id}" data-jump="${id}">${id}</a>`);
  function render(modules, id) {
    document.getElementById(id).innerHTML = modules.map(m => {
      const b=baseline[m.id];
      return `<details class="module" id="${m.id}"><summary><span class="row"><span class="id">${m.id}</span><h3>${esc(m.title)}</h3><span class="chev">›</span></span><span class="disposition">${esc(b[0])}</span><p>${esc(m.purpose)}</p><span class="preview">${esc(short[m.id])}</span><span class="preview">${esc(m.entry)} · ${m.features.length} 个功能点</span></summary><div class="detail"><div class="basis"><b>继承依据</b><p>${esc(b[1])}</p><p class="meta">${esc(b[2])}</p><a href="../../inheritance-baseline.md">打开源码继承表</a></div><ol>${m.features.map((f,i)=>`<li><span class="feature-kind">${featureKinds[m.id][i]}</span>${esc(f)}</li>`).join('')}</ol><div class="handoff"><b>承接（可点击跳转）</b><p>${linked(m.next)}</p><b>失败 / 返回</b><p>${linked(m.back)}</p><b>当前原型 / 缺口</b><p>${esc(b[3])}</p></div></div></details>`;
    }).join('');
  }
  render(desktop,'catalog'); render(admin,'admin-catalog');
  document.getElementById('crosswalk').innerHTML=coverage.map(c=>`<article><h3>${esc(c[0])}</h3><p>${esc(c[1])}</p><span class="meta">${esc(c[2])}</span></article>`).join('');
  let selected='desktop', expanded=false;
  function tab(value) {
    selected=value;
    for(const el of document.querySelectorAll('[data-tab]'))el.setAttribute('aria-selected',String(el.dataset.tab===value));
    for(const id of ['desktop','dashboard','coverage'])document.getElementById(id).hidden=id!==value;
    document.getElementById('expand').hidden=value==='coverage';
  }
  for(const el of document.querySelectorAll('[data-tab]'))el.addEventListener('click',()=>tab(el.dataset.tab));
  document.getElementById('expand').addEventListener('click',()=>{
    expanded=!expanded;
    for(const el of document.getElementById(selected).querySelectorAll('details'))el.open=expanded;
    document.getElementById('expand').textContent=expanded?'收起全部功能点':'展开全部功能点';
  });
  document.getElementById('theme').addEventListener('click',()=>{
    const dark=document.documentElement.dataset.theme!=='dark';
    document.documentElement.dataset.theme=dark?'dark':'light';
    document.getElementById('theme').textContent=dark?'浅色':'深色';
  });
  for(const el of document.querySelectorAll('[data-jump]'))el.addEventListener('click',event=>{
    event.preventDefault(); const id=el.dataset.jump; tab(id.startsWith('A')?'dashboard':'desktop');
    const target=document.getElementById(id); target.open=true; target.scrollIntoView({block:'start',behavior:'smooth'});
    target.querySelector('summary').focus({preventScroll:true});
  });
})();
