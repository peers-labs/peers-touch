# Composite Promotion Pilot — Integration

> **Status**: 搜索实施合同；P2/P3 为候选 · **Owner**: Client Platform / UI System
> 描述双宿主如何接入复合层、测试如何改造、门禁如何联动、如何回滚。

## 1. 宿主适配模式（统一形态）

每个组件两侧各有一个**适配文件**，职责严格限定为数据装配与钩子映射：

```text
Prototype host adapter                 Desktop host adapter
  seed/prefs/local state                 store projection/runtime actions
        │                                        │
        ▼                                        ▼
  view model + t(makeTranslate)         view model + t(i18next)
  classNames: sk-* / data-search-*      classNames: pt-/pp-/sc-* / data-chat-*
        │                                        │
        └──────────────┬─────────────────────────┘
                       ▼
          @peers-touch/ui-composite（唯一组件实现）
```

适配文件允许 import：复合包、ui 原语（仅插槽内容需要时）、宿主自身 store/seed；
不允许再复制复合件的 DOM 结构或 CSS。

## 2. 分组件迁移映射

### 2.1 GlobalSearchSurface（组件一）

原型侧：

- `GlobalSearchOverlay.tsx` 瘦身为适配层：保留 `buildIndex`（seed 索引）、
  `SETTINGS_FUNCTIONS`、recent/quick 装配，输出 `SearchSurfaceModel`；
  键盘/roving/相位逻辑删除（复合件承担）。
- `DesignDirections.tsx` 仍持有 open 状态与 `onNavigate` 路由。
- `global-search.css` 中被复合件接管的规则删除；仅保留宿主专属壳规则（如有）。

互动对照接线仍在上述现有原型入口：

1. 原 device search Journey 使用原 Query 的逐行读取及原 Open 已加载的 owner
   投影，组装帧、响应、目标和原始引用。共同合成输入在写入前固定，真实资源
   由原写入回执绑定；EvidenceStore 核验引用后写核验收据及输入文件清单。
   原 `DeviceSearchGate.seed` 先调用 `DeviceSearchCommonFixture.prepare`，
   将本轮全部消息及 Social 样本写入现有 EvidenceStore，再调用原内容写入。
   `device_search_fixture.py` 是共同输入的唯一定义；两处 seed 从中取正文，
   历史条数仍为原 Gate 的 55/21 条消息和每帖 22 条新评论。输入绑定原 run、
   source、actor manifest 及实际 actor/session epoch 观察，不另造 activation。
   写入回执逐份绑定 sampleKey、真实资源 ID 或原私密 ID 摘要、父对象及正文摘要。
   原接收者取得私密历史后核对读回摘要；Query 给出的评论 ID 还须核对写入摘要，
   正文相同不能替代该关系。缺项或身份变化会中止当前流程，不重写或重发样本。
    原 `deviceSearchPresentation` 的 `includeTextDigests` 选项只对已显示的原查询
    行计算 title/snippet/copyText 摘要。它先复制全部原值，计算后再核对
    actor、完整资源、读取向量和显示帧；失效不返回成功，也不另发 FIND 或 resolve。
    同一端口的 `openRequestId` 只暴露当前身份下原 Open 的真实 UUID。Search
    关闭并清空响应后仍可观察该次打开；身份变化或 reset 后不暴露旧 UUID。
    原 Gate 的 `DeviceSearchReplayRecorder` 在原点击前记录已显示的读取与 DOM
    行身份，原点击后按该 UUID 观察原 resolve 和目标动作，不增加查询或打开。
    这些观察与原 `visible` 的截图、DOM 使用同一稳定采集事务和 30 秒期限；
    数据已经更新而 DOM 仍旧、错行、错身份或引用旧操作时不能保存成功记录。
    原目标的每份正文按 ID 摘要关联写入前样本及实际回执，再核对已加载
    正文和作者；保留完整窗口及原顺序，未绑定的回复或正文明确拒绝。原返回动作完成后
    记录其截图引用。记录只进入现有 EvidenceStore，单文件与总量分别限于
    8 MiB、32 MiB；no-store 正文不进入读取传输，原型仍只能使用共同输入。
    原 Gate 收尾时将帧、原操作、动作转换和共同输入引用冻结为一份
    `search-original-journal`，仍通过原字段编码和证据写入保存。
    原报告只保留 `journalRef`、记录数量和缺项数量；报告中的脱敏内存列表
    不再充当回放输入。每份原帧保留实际 viewport，未打开的行、缺失的目标
    或返回记录逐项保存为缺项，不生成拒绝回执。日志写入失败仍须执行原
    客户端清理；清理本身失败时保留清理异常，并附上日志失败原因。
    冻结后的日志不能追加操作，重复收尾只返回同一引用。日志保存成功只
    证明原观察已记录；Portal 完整组装和实际双入口验收仍需分别完成。
    Social 目标由原 Moments Harness 的 `observeSearchTarget({originalRequestId})`
    观察。端口要求该 Open 已完成原 Social 目标动作，核对其真实读取、完整资源、
    resolver binding 和当前 detail 的 post/comment ID，再复制原 Store 已加载的
    动态、评论窗口和身份字段。它只返回正文摘要，计数和身份缺项明确为 unknown，
    已取得的零值仍为 acquired。计算摘要期间，账号、Station、导航、原 Open、
    私密 activation、正文、计数、窗口或身份变化都会拒绝结果；没有业务读取、
    profile 加载、导航或焦点动作。当前共同输入只包含 TEXT，其他内容类型及
    超过 8 MiB 的已加载快照明确拒绝，不裁掉媒体或历史窗口后报告完整。
     Chat Harness 的同名端口由 `acceptance/chat/searchTargetObservation.ts` 实现，
     只观察原 Messaging Open 已加载的会话、消息和当前线程。端口核对原读取、
     Messaging activation 及实际选择；正文和会话预览只返回摘要，原顺序和分页
     缺项保持不变。Gate 将全部已加载正文分别关联共同样本、原回执和线程父对象，
     重复 ID、两处投影内容不一致或缺少写入关系都会拒绝。
     Chat 和 Social 的返回检查共用 `tooling/acceptance/search_capture.py`：
     打开前的选中行、列表顺序与滚位绑定同一次截图，真实 Return 后再次采集并
     比较。原 Gate 和回放记录都消费这份判断；空基线或缺少有限位置不能通过。
2. `DesignDirections` 的 loader 只接收同 worktree 声明的合成 fixture 清单，
   核对允许根、SHA-256、版本与预算，经 `admitReplay` 后按 owner 分发。
   清单和响应流在解析前限量读取，失败保留具体诊断。原静态 `searchCapture`
   在同一允许根内提取呈现字段，保持原数据不变；`searchDemo=open-return` 是带标签的
   普通设计示例。两者都不能冒充完整原生互动输入。
    私密行的 `commonFixture` 绑定输入、写入回执、读回、父对象及该次原查询观察。
    清单的 `artifactRoot` 仅指定这些原始引用的本地传输目录，仍受同 worktree
    允许根限制。加载器核验原文件字节的 SHA-256、run/source/actor 和完整读取关系，
    再按 Rust 的 80/240 个 Unicode scalar 与 Desktop 正文行规则，从共同输入
    生成可安装的标题、摘要和复制文本。原生诊断字符串不成为这些字段的来源。
    每份引用读取上限 8 MiB、共同输入相关引用合计上限 32 MiB；缺项、格式摘要
    不一致、父评论不匹配或准备后修改帧都会拒绝安装。no-store 标志保持原值。
    Social 完整目标由 `commonFixture.objects` 绑定每次原 Open 的目标观察和
    已加载窗口中的全部正文；每份正文分别绑定共同输入、真实写入与读回。
    `search-replay-social-common.ts` 使用原加载器的同一字节预算与引用缓存，
    核对原 UUID、generation、actor/activation、source、完整读取向量与资源。
    它保留原评论窗口的全部 ID、数据顺序、父对象、回复关系和游标。原卡片
    另观察实际 DOM 前序行的 ID、最近父行和 depth；数据顺序不替代呈现顺序。
    完整拓扑须覆盖完整窗口，并在共同输入准入中与原观察完全一致。
    原 Feature 将根行及回复交给同一 `MomentCommentRow.replies` 槽，不平铺、
    重排正文或推算未观察的层级；缺行、重复行或 unknown 拓扑拒绝回放。
    标签只从所属行取得，父行不能借回复的作者或时间。任何缺失、
    替换或正文摘要不符都拒绝。作者、时间、计数及选择按原观察逐字段核对，
    acquired/unknown 不互相替代；正文只安装共同输入中的值。准备结果绑定
    当前对象、行、读取、目标和 Open，公开内容同样不能在准备后更换读取向量。
    每个窗口安装后重查原 Portal 总预算，重复窗口不能无限放大共同输入。
    `searchTargetPresentation.ts` 只读当前原卡片的作者、头像色值及字形、
    时间文案、时间元素属性和来源说明；卡片还须匹配当前账号与作者。
    未呈现、重复或 bitmap 头像的相应字段保持 unknown，不取正文。
    这些值与 viewer 身份一并进入原快照，摘要计算期间变化同样拒绝；
    Portal 逐字段核对后使用原值，不重算相对时间或补 seed 资料。
3. `GlobalSearchOverlay` 保留稳定 captureId/generation 的 adapter 生命周期，
   按记录响应一起更换 model、labels 和 targets。缺响应保留原帧并报告
   `UNRECORDED_ACTION`；每次草稿变化先使播放 generation 失效，输入法草稿不派发
   记录动作。关闭或新意图通过请求 ID 取消 host 和目标 Feature。
   动作绑定当前 frame/revision，响应帧保存实际完成读取和逐行读取集合；
   多页旧行沿用原调用，缓存命中不产生新 ID。内容打开同时核对 readRequestId、
   原 Open UUID、source 及完整 ResourceRef，功能目标不伪造内容读取。
4. `ChatFeature` 按 capture/generation、actor/activation、objectKey 和原
   Open/读取/行选择一个已准入的完整窗口。同一 conversationId 可保留多份原
   操作观察，但会话轨只展示一个身份；选择窗口时一并替换该身份的已观察
   元数据、完整消息顺序和线程，不按会话 ID 合并或取最后一份窗口。
   原 workingSet 保留会话及线程草稿，`ConversationView/ThreadSheet` 只滚
   自己的 viewport 并回报目标接收。错作用域、取消或缺锚点不安装窗口。
   Settings 在真实 section 布局后回报接收，不带虚构 resolve。
    Social 进入原 `MomentsFeature` 的同一有界容器及 `MomentCard`。
    `useMomentsReplay` 按 capture/generation、actor/activation、objectKey 和
    原 Open/读取/行选择一个完整窗口；同一 postId 的其他窗口不能替换它。
    评论保留记录顺序和回复 ID，使用原 ReadingAnchor 接收指定 post/comment；
    只滚自身容器，取消或错作用域不回报接收，隐藏恢复不重复定位。
    记录未包含的写入和资料动作不接本地 seed 回调；未知计数不变成零。
5. 原 host 关联请求 ID，在接收后关闭搜索，并等待共享退出相位释放焦点边界。
   焦点失败重开搜索；header 的 `data-search-return` 动作重开同一 adapter，
   保留查询、选择和滚位。当前 frame/revision 不匹配的旧回执不能交接焦点；
   capture/actor 替换取消旧请求并清理旧对象。

验证需同时保留原 Native Gate、原型实际入口和最终同样本对照三份结果；
缺原生 owner 投影或矩阵 cell 时仍是未完成范围。目前步骤 2–5 的原型端口
进入 drafting 验证。原读取／Open 的只读观察和 Portal 读取合同已接线；
写入前共同输入及回执绑定已接入原 Gate，尚未取得该接线的当前源码原生证明。
no-store 呈现映射、Social 完整窗口校验及原 Feature 接收已通过源码检查；
实际同样本组装、完整入口互动对照和当前源码原生证明尚未完成。
新可见未知态仍在原型审查范围，未获得当前源码确认，不能据此进入生产。
完整准入、迟到回执、
异常恢复和当前源码对照须复验，不以示例点击成功替代。

生产侧：

- `SearchOverlay.tsx` 瘦身为适配层：`useSearchStore`/`searchPresentation`/
  `searchFrames`/`searchActions` 保留，把 frame 收敛为 `SearchSurfaceModel`；
  roving、IME、copy 的**DOM 行为**进复合件，store 动作仍由 intents 回调触发。
- `SearchHost.tsx` 保留 lazy 加载和 ⌘K 入口；首次访问后保留适配器，让共享组件完成退出帧。
- `functions.ts`、`SearchResultMeta.tsx` 和来源说明的数据装配留宿主。
  说明内容通过 `model.info` 进入共享 Popover，刷新通过 `onRefresh` 调用强制查询。
- `SearchOverlay.css` 已删除；浮层及说明内容的样式全部由共享 `search.css` 管理。
  既有命令菜单通过共享包的 `search.css` 导出继续使用同一套样式，清除旧路径引用。
  命令执行仍由命令菜单负责，不计入本次搜索业务验收。
- `SearchHost` 首次打开后保留适配器，传递真实 `open`，由共享组件完成退出帧和焦点恢复。
  宿主只保留访问寿命；显示状态、选中与滚位继续来自原 Search store。

阻断判据：若 progressive frame 的 `isProgressive/pendingSources/stalled`
无法用 model 字段表达而必须把 store 传入组件，按 design §8.1 停为阻塞。

### 2.2 IdentityProfileCard（后续候选，本轮不实施）

原型侧：

- `IdentityCard.tsx` 瘦身为适配层；`IdentityTrigger` Popover 包装留原型
  （Popover 是 ui 原语，Trigger 属宿主编排）。
- moments 条数据由 moments 宿主经 props 装配；硬编码中文全部转 key。
- `AuthorCard.tsx`、`ChatIdentity.tsx` 两个消费方改为消费适配层。

生产侧：

- `PublicProfileCard.tsx` 瘦身为适配层，三态 variant 映射保留；
  `UserSquareAvatar` 经 `avatarSlot`、关系动作经 `actionsSlot`
  （`ProfilePrimaryAction` 不动）、技术详情复制经 `onCopyTechnical`
  回调，feedback 留宿主。
- 三个消费方（`MessageSenderProfileCard` author、`UserProfilePopover` self、
  `ChatDetailPanel` sheet）只改 import 与装配，变体语义不变。
- `profileCard.css` 随组件搬迁；`northstar.css` 中 popover 外壳规则留宿主。

### 2.3 ConversationRail（后续候选，本轮不实施）

原型侧：

- `ChatRail.tsx` 瘦身为适配层：`SessionRows` 的行 DOM 删除；`ContactsPane`、
  `RequestCard`、`ContactSection` 整体留原型（经 `contactsSlot` 注入）。
- `ChatFeature.tsx` 继续持有全部 seed 状态与回调，只改装配出口。
- `chat.css` 中 rail/row 规则搬迁，composer/message 等规则不动。

生产侧：

- `ChatSessionList.tsx` 瘦身为适配层：store 投影、`searchResults`、
  `buildContextActions`、`handleSelect` 保留；行 DOM 与轨头由复合件承担。
- `renderContacts` 机制映射为 `contactsSlot`；`ChatSearchDropdown` 经
  `railExtraSlot`；`CreateGroupModal`/`FindPeopleModal` 留宿主。
- `chatGeometry.ts`、`chat.css` 行高/角标规则随组件搬迁；宽度
  `CHAT_RAIL_WIDTH` 内联样式留宿主（并行工作流敏感，不接管布局宽度）。
- 不修改 `SocialChatPage.tsx`、`tauri.conf.json`；若接线必须触碰
  `SocialChatPage`，仅做 import 替换并在提交信息登记。

## 3. 测试改造

同样本入口也可直接消费原最终 Gate report。manifest 仍声明
`fixtureKind: synthetic-acceptance`、本地同源 `path`、实际 `sha256` 和
`artifactRoot`，新增 `reportRef` 指向同一个 `reports/<gate>.json`；URL、引用
和摘要必须一致。`search-replay-original.ts` 读取该报告命名的冻结日志，
保留原 FAIL/BLOCKED/PASS、原 commit、二进制摘要和 `workspaceDigest`。
工作区标识沿用验收 owner 的 `clean` 或 `sha256:<hex>`，不生成替代摘要。

组装和共同输入准入共用 `ReplayArtifacts` 的 8/32 MiB 字节预算及同一缓存。
每份 JSON 先核验实际字节，再按唯一字段表解码；最终报告按原报告格式读取。
原 frame 保存实际 viewport、解析后的主题模式和文档 locale；读取 locale
也从原 response vector 核对。缺失或冲突时拒绝，不能猜测主题和语言。
Chat/Social 的字段组装与正文验证共用原映射函数，正文只来自写入前样本。

原 `begin_open` 先采集这一次点击前的完整界面。结果、逐行读取及完整 source
vector、正文摘要、身份、输入、筛选、窗口和主题语言均与既有帧一致时，沿用
该结果帧；选择变化属于该帧内的真实交互。每次点击仍单独保存
`search-original-operation-frame`，包含原 owner、当次选择和滚位、截图及 DOM，
其 `beforeObservationRef` 贯穿原 Open、日志 entry 和 Return。
因此，选择变化不另造结果读取；新读取仍保留为新完整帧。

Portal 核对操作前观察与完整结果帧的关系，只允许 `model.selectedKey` 不同；
点击行必须与当次选中行一致。Return 比较当次点击前基线，不与最初帧的选择
混用。新读取、内容或窗口变化不能借用旧帧；隐式匹配失败时保留新的完整
结果帧，指定旧帧时直接拒绝。已经记录的帧及原动作前后帧均保留；此接线
不自动补点、不缩减结果，也不签发未发生的 Open。

原 Gate 在共同样本写入前将操作顺序、样本选择规则及原状态断言冻结到
`scope.replayRequirements`。recorder、assembly、admission 消费同一定义；
不能令 required 等于已录 entries。必需步骤缺操作、错顺序、缺目标或缺
Return 均拒绝完整轨迹，空 gaps 或原报告 PASS 不能替代这些检查。
未执行的其他行保留显示与原读取，没有目标或 refusal；播放报告未录操作，
不借其他帧的动作，且不因此缩减生产操作或未完成的人物入口等义务。

Return 的原 `visible` 事务观察完整 model/labels/theme、owner/read、viewport、
environment 和上下文。recorder 直接保存同次事务为新完整帧，再绑定该 Open
UUID、`beforeObservationRef`、返回帧和 owner 引用；不发额外查询，不使用
下次 `begin_open` 的帧补签。assembly 核对帧、读取、截图、DOM 与原返回位置，
Portal 取消旧回调后一次安装新帧及查询/筛选/选择/滚位。缺帧或错绑定保留
诊断，不展示旧帧冒充成功。源码检查可证明这些关系，不能代替真实入口：
多次 Chat Open 的完整窗口现在分别通过原操作准入，并在原 `ChatFeature`
按操作绑定安装；此接线已通过源码反例，仍须原生和实际入口对照。
Chat 会话预览绑定原 owner 在完整已加载主消息窗口中选中的最后一条消息 ID。
线程回复不参与预览选择；正文相同不能代替消息身份。原观察核对预览的类型、
发送者和正文，再沿该 ID 的共同输入、原回执和读回取得原型正文。
只有缓存预览而没有对应已加载主消息时明确拒绝，不另读窗口外消息。
消息时间使用原 Native formatter 的分面证据；未挂载 DOM 保持 unknown，
不冒充已看到时间。完整窗口、原 Open UUID、逐行读取、正文回执与时间证据
由同一个 `originalMessagingFields` 准入，修改证据使既有 prepared input 失效。
线程根保留独立 thread 时间比较，不改变原型根的 UI。当前源码反例覆盖
原 root/reply 选择、完整已加载顺序、回退来源、跨窗口正文/时间戳、
混合 owner、原始时间文字（含空白及 0），并拒绝根作为回复或未挂载根；
同一分钟内的时间戳变化、真实 DOM 挂载/归属变化及闭合证据篡改；
这些检查不替代当前源码的原生目标、滚位和 Return。人物入口仍未完成，
不能用枚举、种子导航或缩减原断言核销。

原最终报告入口的源码检查还覆盖原本地功能导航与无内容调用的 functions
查询转换。导航使用实际序号和已观察的 Settings 目标，查询使用原 action
区间；错误身份、序号、目标、前后帧或未开始的请求均拒绝。
它们只证明加载器与原观察的关系检查，不证明原 Gate 已完成必需轨迹或原生互动。

| 现有测试 | 改造后 |
|---|---|
| `searchOverlayAlignment.test.ts` | 6 项现有结构检查读取唯一共享 CSS，继续检查输入焦点、固定轨道、覆盖与动效；共享行为测试及真实入口补充行为证据，结构检查不作端到端证明 |
| `profileCardAlignment.test.ts` | 恢复目标分支的原测试，继续验证原 `PublicProfileCard`；本轮没有资料卡晋升 |
| `chatRailAlignment.test.ts`、`chatContactsAlignment.test.ts` | 原测试保留；本轮没有会话轨晋升 |
| north-star.suite.json | 选择器不改；实现引用路径（implementationRefs）更新到复合包；evaluate-specimens  digest 重新绑定 |

复合包测试基线（每个组件至少覆盖）：

1. 空/有数据/错误三态渲染；
2. 键盘交互（搜索：↑↓ Enter Esc IME；rail：搜索瓦片 Esc；卡片：details 开合）；
3. intent 回调被正确触发且组件不发起任何副作用；
4. `surfaceHooks` 注入的类名/数据属性出现在合同指定区域；
5. 插槽缺省与传入两种路径；
6. 快照式 DOM 结构断言（锁定 ARIA role 与层级）。

## 4. 门禁与登记联动

完整 Search 的生命周期由
[原型总账 §4.2](../../../../engineering/prototypes/README.md#42-完整界面的确认与生产准入)
负责。总账绑定呈现源码摘要、双 adapter 和实际入口；pre-edit context
返回该映射。Desktop Vite 在启动、热更新及构建时检查确认，review/CI
检查 adapter 结构、全宿主共享 CSS 边界及生命周期反例。

后续可见调整先通过现有 Intake 在原型中核对；需要调整时先改共享 UI，
原型已正确时可保留并展示该目标。`ui-review` 绑定当前反馈轮次、原型 ID、
源码摘要及实际渲染/交互证据；Agent 按设计哲学以 `ui-admit` 记录规则摘要和
判断，真实用户确认以 `ui-confirm` 记录原话和证据。明确要求用户亲审时拒绝
Agent 代替确认，不重复索要已有的同轮确认。生产接入须通过 `before-implement`；
不能先改 Desktop DOM/CSS 后把原型同步成结果。原型可展示草稿，生产拒绝
摘要不匹配的草稿。Agent 放行不等于用户验收，用户否决回同一 Intake 修订
哲学、原型并复验。两种准入均不能替代原 Native Journey、UI-AC01/02/03
或正式 Acceptance 的通过证据。

- [ ] `registry.ts`：对应 GAP 转 implemented；双宿主切换完成后转 vetted 并登记 consumedBy。
- [x] `catalogue.ts`：只登记本轮 `ui.comp.search-surface` 与实际模型、
      区域、键盘和几何合同；资料卡和会话轨不登记为已实现。
- [ ] `prototype-import-baseline.json`：私写件删除后重算，只减不增。
- [x] `primitive-layer-guard.mjs` 覆盖 `.ptc-*`；完整界面守卫默认扫描所有
      app/prototype CSS，禁止覆盖共享类与旧宿主钩子，不把全量历史原语债务
      纳入本次迁移。
- [ ] `architecture-modules.json`：本模块投影（文档评审通过即登记，实现状态随组件更新）。
- [ ] locale：新 key 同步 en/zh-CN 与原型 STRINGS，过 `check:locales`。
- [ ] `north-star.suite.json` implementationRefs 与证据 digest 重跑。

## 5. 验证顺序（每组件）

```text
复合包 check + test
  → 原型 check + evaluate-specimens（north-star + boards，0 console error）
  → Desktop check（locales/social-wire/runtime-boundaries/tsc）
  → Desktop vitest 全量
  → Desktop vite build
  → primitive-layer-guard / prototype-import-guard
```

上述源码检查只排除局部接线错误。搜索还须完成
[UI-AC01/02/03](./acceptance-contract.md)：原型实际入口、同一份原生展示数据和
主题的回放对照、可还原的一处共享可见修改，以及原 Native Desktop Journey。

`chat-device-search-native-e2e` 在 Catalog 显式要求 `desktop-macos-native` 和
`acceptance-binary`。环境负责 Station/Actor fixture，Cell 负责当前源码二进制
与原生输入资格；Runner 将二者都交给原 Gate。此 Journey 不操作文件选择器，
其附件由既有 Messaging 上传动作创建，因此不要求额外 chooser capability。
不在命令字符串里手工设置 cell 来代替 Runner 的清单与资源生命周期。

原 Gate 的 `presentationCaptures` 记录完整 `SearchSurfaceData`、已解析文字及
pt 主题。把其中一次 capture 保存为 JSON，原型启动后使用
`/?site=frontend-eles&eles=directions&searchCapture=/@fs/<capture绝对路径>`，
从原左轨搜索按钮打开；本地同源文件回放只存在于原型，不进入发布版本。
对照时取 capture 的实际 viewport，比较内容、顺序、所有轨道和焦点；截图用于
视觉复核。业务通过状态仍以原 Gate 为准，回放不能授权资源或模拟业务通过。

## 6. 回滚策略

- 组件粒度 = 回滚粒度：每个组件的库代码、双宿主切换、测试、登记放在同一组
  提交内（可多个 commit，但作为一个可整体 revert 的序列）。
- 复合包新增是加法，回滚宿主切换即恢复现状；包内未消费代码在下一组件开始前
  不允许累积（组件一未合入，不开组件二）。
- 回滚触发：端口阻塞、视觉评审否决、gate 选择器无法静态保全、specimen 0 console
  error 无法修复。
- 不使用 feature flag 长期并存；双实现并存窗口限定在单个组件的评审周期内。

## 7. 残留与后续推广（试点结束时输出）

- 未晋升复合面清单：ContactsPane/RequestCard、ChatSearchDropdown、
  FindPeople/CreateGroup 弹窗、moments 复合面、settings 复合面、agent 复合面。
- mobile 可行性评估：composite 包无 web-only API（除 DOM 本身），理论可被
  mobile web 复用；native Lynx 不支持能力按 UI-D02 返回 unsupported，本试点
  不动 mobile 代码，结论仅作记录。
- legacy 钩子退役：待 gates/suite 选择器迁移到 `data-ui-*` 后单独立项。
