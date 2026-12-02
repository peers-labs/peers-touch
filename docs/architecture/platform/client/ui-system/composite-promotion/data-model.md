# Composite Promotion Pilot — Data Model（端口契约）

> **Status**: 搜索使用当前源码合同；P2/P3 仍为候选 · **Owner**: Client Platform / UI System
> 搜索类型的唯一声明在 `packages/ui/composite/src/search/search.types.ts`。
> 本文解释字段用途与 DOM 钩子，不维护第二份平行类型。

## 1. 通用端口类型

```ts
/** 宿主翻译函数；复合包不感知 i18n 框架。 */
export type CompositeTranslate = (
  key: string,
  options?: Record<string, unknown>,
) => string;

/** 复合组件区域标识，各组件在自己的 types 内收窄。 */
export type RegionKey = string;

/** 宿主注入的 legacy 类名与数据钩子，保证既有 gate/suite 选择器不断裂。 */
export interface SurfaceHooks<K extends RegionKey> {
  classNames?: Partial<Record<K, string>>;
  dataAttributes?: Partial<Record<K, Record<string, string | boolean | undefined>>>;
}
```

规则：

- view model 一律普通对象/数组，禁止传入 class 实例、Promise、AbortController；
  异步状态由宿主收敛成 `status: 'idle'|'loading'|'ready'|'error'` 判别联合。
- 回调不得返回业务 Promise 给组件（组件不 await）；宿主自行异步并通过新 props
  回灌状态。
- 可选插槽缺省时组件渲染内置空态/不渲染该区域，不得抛错。

## 2. GlobalSearchSurface

### 2.1 视图模型

`SearchSurfaceModel` 是完整浮层的展示投影，没有业务请求或原生资源对象。

| 字段 | 用途与归属 |
|---|---|
| `query`、`displayedQuery`、`draftMatches` | 输入草稿与已展示查询分开；宿主同时核对 filter/mode。共享 UI 按展示查询高亮，防止旧结果误开。 |
| `status`、`isProgressive`、`loadingVisible` | 展示状态、逐批等待与固定输入槽内的延迟加载提示；宿主决定等待是否达到阈值。 |
| `groups`、`recentItems`、`quickFunctions` | 稳定行键、标题、摘要、meta/icon 节点及分组；最近仅空查询显示，快捷项按宿主给值显示。 |
| `filters`、`coverage`、`pendingSources` | 已解析的筛选和来源投影；组件不推断搜索权限或来源是否有效。 |
| `showEmpty`、`emptyTitleKey`、`errorKey`、`hasMore`、`opening` | 空态、失败、分页和打开反馈。布局轨道不因状态变化移动。 |
| `selectedKey`、`scrollTop` | 可选受控上下文。Desktop 使用原 store；不传时组件保存局部选中。稳定键用于返回和重排，不能改用数组下标持久化。 |
| `functionsMode`、`activateFirstOnSubmit` | 功能直接提交和原型默认首项操作；内容模式仍检查草稿与展示是否匹配。 |
| `groupTitleKey` | 宿主提供的组标题语义；每个实际分组以自身 `labelKey` 渲染。 |

`SearchResultRow.meta/icon` 可以接收宿主节点，`copyable` 明确是否显示复制。
资源 ID/source/kind 只用于原 Gate 观测和动作查找；组件不解析或授权资源。

`SearchSurfaceData` 在 `search-data.types.ts` 用 `Omit` 从上述类型派生，
仅将行的 React 节点换成 `metaText/iconId`；回放中的 `copyText` 来自当前原生
读取授权提供的标题和摘要，并用真实复制动作核对。`search.fixtures.ts` 是原型状态和
组件检查的同一份样本；生产源码不消费样本。原生 Gate 记录的
`SearchSurfaceCapture` 携带该数据、已解析文案和 pt 主题，供实际原型入口回放。
这些都是内存展示与诊断数据，不是新持久化模型。

### 2.2 意图回调

回调的完整签名同样以 `search.types.ts` 为准。`onQueryChange` 带输入法是否
完成的 admission 标记；filter/submit/retry/more 交给原查询 owner，
open/copy 只给稳定 `rowKey`。`onSelectionChange/onScrollChange` 回写已有
上下文。组件负责手势、键盘和焦点，宿主执行真实业务动作。

`model.info` 是宿主提供的来源说明文本，由共享组件渲染完整 Popover；`shouldRestoreFocus` 让导航将焦点
交给目标，普通关闭仍由共享 UI 恢复触发器。`model.info` 可序列化；
`shouldRestoreFocus` 是宿主回调，不属于可序列化数据。

### 2.3 区域键与钩子映射

`SearchRegionKey` 定义于源码，覆盖外壳、输入、组/行、命中、状态、coverage、
动作和关联插槽。hooks 只注入观测标识；它们不提供另一套样式。

### 2.4 必须保全的选择器（verified_fact）

| 宿主 | 选择器/钩子 | 来源 |
|---|---|---|
| 生产 | `.pt-search-overlay` `.pt-search-scrim` `.pt-search-panel` `.pt-search-field` `.pt-search-body` `.pt-search-row` `.pt-search-footer` `.pt-search-empty` `.pt-search-error` `.pt-search-more` `.pt-search-intents` `.pt-search-info` `.pt-search-coverage` `.pt-search-popover` | gates：device_search_runner、device_search_e2e、content_search_desktop、native_interactions_static 等 |
| 生产 | `data-focus-boundary`、`data-search-filter`、`data-resource-id`、`data-source-id`、`data-resource-kind`、`data-search-row-key`、`data-displayed-query`、`button.pt-search-row` 内的 `.pt-search-row-target` | 同上 + searchOverlayAlignment.test |
| 原型 | `[data-search-open]`、`[data-global-search]`、`[data-search-group=...]`、`[data-search-result]`、`[data-search-empty]`、`.sk-search-row`、`.sk-search-hit`、`.sk-search-boundary(-inline)` | north-star.suite `global-search-*` 7 场景 |

生产 `SearchResultMeta`、来源说明的数据装配、`SEARCH_FUNCTIONS` 留宿主。
行 meta 接收宿主渲染节点；来源说明接收纯文本段落和列表，共享组件负责按钮、
Popover 与内容布局。刷新通过 `onRefresh` 调用宿主强制查询；组件不内置搜索域知识。

### 2.5 原型 host 的互动输入

唯一类型声明为
`packages/prototypes/shared/ui-system/search/search-replay.types.ts`；
这些类型不进入 composite 的纯显示合同。`search-replay.ts` 负责准入和记录动作
匹配，`GlobalSearchOverlay` 负责把当前帧装成同一个共享 UI model。

| 数据 | 用途 |
| --- | --- |
| `PrototypeSearchReplay.version/identity/integrity` | 版本 1、源码/actor/activation/fixture 身份、原报告状态与已核验的 EvidenceStore 引用收据。 |
| `CapturedFrame` | 一次完整 `SearchSurfaceCapture`、显示 ID/revision、mode/filter、实际 `readObservation`、opaque rowKey 的显式目标及原拒绝结果。 |
| `search-original-operation-frame` | 原 Gate 每次内容 Open 前的实际观察 artifact。`frameRef` 关联完整结果帧，`ownerObservationRef` 指向当次 owner，保留当次选择、滚位、截图和 DOM；`beforeObservationRef` 贯穿原 Open 与 Return。选择可变化，完整结果、实际读取与环境必须一致。 |
| `CapturedReadOperation/CapturedRowRead` | 原 Query 实际 request ID、身份 partition、完整 source vector 与调用参数；逐行保留 source、完整 ResourceRef 及 progressive/final 阶段。`responseRead` 保留实际完成的空响应，缓存沿用原 ID。 |
| `MessagingProjection` | 原 owner 实际打开的有限会话/消息/线程上下文；保留 ID、顺序、正文、viewer-relative from 和可用状态。`openedBy` 将上下文绑定到 frame、row、readRequestId、原 Open UUID、resolved ResourceRef、destination 与证据引用，缺必需字段拒绝。 |
| `SettingsProjection` | 原功能导航目标；目标以原 `navigationSequence/navigationRef` 关联点击前帧及实际设置页，不使用 ResourceRef、resolve 或内容 Open UUID。 |
| `RecordedTransition` | fromFrameId/revision 下的 query/filter/submit/more/refresh/retry；`requestIds` 只记录该动作实际开始的读取，缓存或本地响应为空。响应帧保留自身读取集合，分页旧行不改签；More 绑定当前 continuation。 |
| `RecordedOpen/OpenRequest/OpenOutcome` | 原 Open UUID 与逐行真实读取绑定；host 的单调请求 ID 只管理播放接收，另核对 capture/generation/frame/revision/object/anchor。 |
| `OriginalReplayTrajectory` | 原共同输入中录制前冻结的 scriptId、操作顺序/样本规则和必需状态断言，以及每步实际 frame/row/Open 或导航序号的绑定。 |
| `RecordedReturn` | 某次原 Open 的真实 Return 引用、点击前观察引用、返回完整帧与 owner 引用及恢复上下文；不作为未发生的 query/submit 转换。 |
| `PrototypeSearchDemo` | 有明确标签的普通设计示例；没有原生 source、report 或 ArtifactRef，无法升级为原生对照。 |

所有回放对象以 `objectKey` 标识，目标和共同样本映射使用同一字段；
对象槽不再使用含义不明的 `key`。每次 Open 保留自己的完整已加载窗口，同一
会话的不同窗口不合并、不互相覆盖。所有显示行保留；只有在该帧实际执行的
行具有对应目标或原拒绝结果，未录点击报告具体诊断。必需互动由原脚本冻结
的轨迹判定，不由显示行或已录集合反推。target 的 source 必须等于发出该行的 source；message
与 thread 必须存在于对应对象。输入、目标和响应的字段及预算在准入时校验。
未支持媒体/owner 返回具体诊断，不补固定在线、已读、作者名或 snippet 正文。

Native 内容 target 通过 `originalRequestId` 选择一个明确的原 Open；同一行可以保留
多次原尝试，但不能凭数组顺序选择回执。原 resolve、Open 和目标观察引用必须
与 `openedBy` 的同次操作相连；文件已核验不等于它属于这次打开。Settings
group/section 的允许配对由现有 SettingsFeature 导出，准入不维护另一份列表。
内容目标的 `requested` 必须与该行的完整读取资源一致，比较包含 revision、
parent 和 anchor。`resolved` 保留原 resolve 实际返回的资源。原型不生成读取
或原 Open ID，也不将这些观察命名为核心 Query Session。

功能导航保留原本地 handler 的序号，独立于内容 `opens`。原 Gate 记录点击前帧、
原身份、原导航目标及同次设置页截图；失败、旧序号和换身份不能签发目标。
`search-replay-functions.ts` 通过既有字节加载器核验原导航与点击前 owner，
准入结果仍在 `search-replay-common.ts` 的同一份 WeakMap 中，准备后修改输入即失效。
当前只接通原 `security` → 原型 `general/privacy` 的明确映射；其他功能导航
仍未证明，不能仅因 Settings 允许某组与节的组合就当作原操作。

`search-replay-schema.ts` 逐槽校验闭合字段与引用；`search-replay.ts` 再校验关系。
`search-replay-reads.ts` 核对原读取范围、逐行关联及动作响应；相同原 ID 的
范围与 source vector 不能被重新签发。普通 demo 没有这些 Native 读取槽，
旧查询会话字段在闭合 schema 中拒绝。
帧按实际观察顺序保存，只有此前已经记录的读取才能作为缓存输入；
已经记录的读取不能再声明为新调用。`prepareCommonFixture` 验证写入前共同输入、
原身份、回执和读回后，才安装 no-store 行及内容目标的正文。未经过该路径的
no-store 行返回 `COMMON_FIXTURE_REQUIRED`；Messaging 和 Social 目标分别返回
`COMMON_MESSAGING_FIXTURE_REQUIRED` 和 `COMMON_SOCIAL_FIXTURE_REQUIRED`。
`commonFixture.objects` 使用同一 `CommonContentObject` 类型，将每次原 Open
的目标观察及完整正文窗口关联到共同输入，不另建正文或证明状态库。

Messaging 分支在 `search-replay-chat-common.ts` 核对原 Open、逐行读取、
目标作用域、原写入回执、正文摘要、线程父对象和完整已加载顺序，再安装
原型所需字段。正文与会话预览来自共同输入；发送者来自实际原身份投影。
头像颜色、未读和置顶保留原 Chat DOM 观察。消息时间另由原
`chatMessageModel.formatChatMessageTime(sentAtMs, surface)` 唯一维护；
main 与 thread 保留原本不同的零值判断及 locale 参数，不改变显示规则。
DOM `at` 仍区分 acquired/unknown；`timeEvidence` 保存 formatter 的来源、
分面、消息 ID、发送者、原投影时间戳、完整标签、挂载分类及同次 DOM 值。
只有正确唯一的当前 owner 已建立，且该面没有该行时才记 not-mounted；
线程面板关闭时原 renderer 卸载节点；所有已挂载面板 marker 都必须为 open，
空值、closed 或非法 marker 在 owner 判定前拒绝，不能从采集范围中筛掉。
主面原本排除的线程回复记 not-on-surface。重复、隐藏、错归属或缺时间节点
明确失败，mounted 标签必须与 formatter 一致，0 必须是已知空串。
观察与所有分类进入原 Harness 的摘要 await 前后快照；期间任何变化均拒绝。

`originalMessagingFields` 是组装与准备共同消费的唯一验证/映射。
每个原 Open 独立保存 main、thread root 与 replies 的 `timeEvidence`，
闭合 schema 和既有 prepared fingerprint 共同约束；原型不导入 Desktop
formatter，不从 ts 重算或用种子补时间。原型 ThreadSheet 不展示根时间，
根的 thread 证据仍独立保存与比较，不加入 replies 或复制正文回执。
根与回复直接消费原 `buildChatThreadSurface`；已加载根优先、回复排除根，
没有已加载回复才使用主窗口回复。原已加载线程顺序另存 `loadedMessageIds`，
`replySource` 保留实际选择来源；原根正文仍只有既有回执。
所有原始线程行进入前后摘要检查，跨窗口同 ID 的完整投影不一致在采集前拒绝。
Portal 同一映射核对完整已加载顺序和来源，拒绝根作为回复以及未挂载根证据。
此证据不证明未挂载行的像素、裁剪或焦点；原生目标/Return Journey 仍必需。
当前预览绑定原 owner 从已加载主消息中选中的确切 ID；窗口外的缓存预览
保持未绑定。每次原 Open 的窗口独立按该操作准入和安装，不以一页历史替换
另一页并声明完整。

原 Search runtime 在现有 store 中保留一次当前动作及其真实开始的调用；
调用失败和 no-store 重建的中间页同样保留，缓存命中则没有新调用。
原 Harness 只观察该记录，不能从显示读取集合的差值推断请求。
动作序号只区分原 handler，不冒充 Native UUID；晚到完成、换身份及截断记录
不能成为回放来源。后台重验不归到上一条用户动作。

原 Gate 在明确记录的输入、筛选、提交和翻页步骤前后采集显示帧。动作引用绑定
这两份帧及 owner；More 的 continuation 直接取同次点击前 owner 的值。
`prepareCommonFixture` 复用原字节加载器核验动作、帧和 owner 引用，
`search-replay-actions.ts` 核对完整动作区间及身份，再绑定当前回放输入。
未经准备或准备后修改的输入返回 `ORIGINAL_ACTION_REQUIRED`。
`search-replay-reads.ts` 逐项核对实际调用与成功、失败、取消结果；成功的中间页
保留完整读取向量，即使它没有发布显示帧。取消调用不能供给显示行，缓存命中
不能冒充新调用，显示帧的读取向量也不能改变原完成响应。

这些准入检查不独自完成 Native 对照。完整回放组装、其他功能导航目标及两个
实际入口的同脚本对照仍需完成。源码反例通过不代表当前源码已完成原生 Journey。
`search-replay-loader.ts` 在解析前限量读取清单（4 KiB）及数据（8 MiB）。
原 JSON 传输使用 `search-replay-transport.json` 声明的唯一公开字段表：
对象、行和样本标识分别传为 `objectId`、`rowId`、`sampleId`，
共享 model 的分组 `key` 只在 `model.groups` 槽传为 `groupId`。
`search-replay-transport` 的闭合外层包含原 payload；原 Gate 在写入前编码，
Portal 在核验实际字节 SHA-256 后解码，再执行原字段和关系准入。
脱敏、凭证值扫描与写入后完整比较继续生效；未声明的敏感字段、被改写的值、
冲突字段或混用内存/传输字段均不能签发回放。旧的无外层 JSON 不再由加载器接收。
可空显示字段按观察语义省略；原文件不变。加载失败显示具体诊断，不转入 seed 数据。

## 3. IdentityProfileCard（后续候选）

### 3.1 视图模型（三态判别联合）

```ts
export type ProfileVariant = 'self' | 'author' | 'sheet';

export interface IdentityTechnicalDetail {
  id: string;
  label: string;
  value: string;
  copyLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
}

export interface IdentityMoment {
  id: string;
  text: string;
  image?: string;
  at?: string;
}

export interface IdentityProfileModel {
  displayName: string;
  avatarSlot: ReactNode;            // CMP-D06：native 头像不进包
  handle?: { localPart: string; home?: string };
  stationLines?: string[];
  bio?: string;
  relation?: { label: string; tone?: 'success' | 'warning' | 'processing' | 'default' };
  badges?: { label: string; tone?: string }[];
  stats?: { label: string; value: number }[];
  tags?: string[];
  links?: { label?: string; url: string }[];
  joined?: string;
  region?: string;
  headerImage?: string;             // self banner
  technicalDetails?: IdentityTechnicalDetail[];
  technicalDetailsLabel?: string;
  /** author 态：最近动态条；self/sheet 不传。 */
  moments?: IdentityMoment[];
  isSelf: boolean;
}

export interface IdentityProfileIntents {
  onCopyTechnical?(detailId: string): void;   // 反馈由宿主 toast
  onOpenMoment?(momentId: string): void;
  onOpenProfile?(): void;
}

export interface IdentityProfileCardProps {
  variant: ProfileVariant;
  profile: IdentityProfileModel;
  /** 关系动作区（关注/发消息/拉黑/好友请求处理）整体由宿主拥有。 */
  actionsSlot?: ReactNode;
  intents: IdentityProfileIntents;
  t: CompositeTranslate;
  hooks?: SurfaceHooks<IdentityRegionKey>;
}
```

`IdentityRegionKey`: `'card' | 'banner' | 'avatar' | 'handle' | 'bio' |
'relation' | 'stats' | 'links' | 'actions' | 'technicalDetails' |
'technicalDetail' | 'copyButton' | 'moments' | 'momentTile'`。

### 3.2 必须保全的选择器

| 宿主 | 选择器/钩子 | 来源 |
|---|---|---|
| 生产 | `data-chat-profile-card`、`data-chat-avatar-ptid`、`data-chat-avatar-src`、`data-chat-profile-banner`、`data-profile-identity`、`data-chat-profile-relation`、`data-chat-profile-technical-details`、`data-chat-profile-technical-detail`、`data-chat-profile-copy`；类 `.pp-card--self/--author/--sheet` | profileCardAlignment.test、native_product_closure 等 gates |
| 生产动作 | `data-chat-profile-manage/requested/accept/add-friend`、`data-chat-contact-message`（留 ProfilePrimaryAction，actionsSlot 整体注入，钩子天然保留） | 同上 |
| 原型 | `data-author-name/self/seeded`、`data-author-moments`、`data-author-moment`、`data-author-follow/message/block/open`、`.sk-author-card` 等 | moments AuthorCard、chat ChatIdentity 消费方 + suite 间接断言 |

硬编码中文（粉丝/互相关注/最近动态/已关注/关注/发消息/拉黑/取消拉黑/
查看主页/查看我的主页）全部转 i18n key：生产进 `packages/locales`，
原型进 `prefs.ts` STRINGS。

## 4. ConversationRail 与 ConversationRow

### 4.1 范围切分

- **进复合件**：轨头（chats/contacts 分段、搜索瓦片展开/收起、plus 菜单槽）、
  Recent 标题、会话行单元（头像槽、presence、未读角标、置顶/静音标记、
  预览、时间、hover 快捷动作、行菜单/右键菜单）、空态/错误态容器。
- **留宿主**：contacts 面板（`contactsSlot`）、`ChatSearchDropdown`
  （`railExtraSlot`）、CreateGroup/FindPeople 弹窗、store 投影与排序、
  `OverlayCommitProfiler` 包裹、宽度样式（并行工作流敏感区）。

### 4.2 视图模型

```ts
export interface ConversationRowModel {
  id: string;
  kind: 'friend' | 'group';
  name: string;
  preview?: string;
  latestAt?: number;                         // 时间格式化由宿主完成后传字符串
  timeLabel: string;
  unread: number;
  muted: boolean;
  pinned: boolean;
  online?: boolean;
  selfDirect?: boolean;
  avatarSlot: ReactNode;                     // UserSquareAvatar / GroupSquareAvatar
  rowActions: MenuAction[];                  // 复用 @peers-touch/ui Menu 合同
  quickActions: { id: string; iconId: string; labelKey: string }[];
  hooks?: Record<string, string | boolean>;  // 行级 gate 钩子透传
}

export interface ConversationRailModel {
  tab: 'chats' | 'contacts';
  searchOpen: boolean;
  searchValue: string;
  recentLabelKey: string;
  rows: ConversationRowModel[];              // 宿主完成 pin-first 排序与过滤
  selectedRowKey: string | null;
  emptyKey?: string;
  error?: { titleKey: string; retryLabelKey: string } | null;
  plusMenuActions: MenuAction[];
}

export interface ConversationRailIntents {
  onTabChange(tab: 'chats' | 'contacts'): void;
  onOpenSearch(): void;
  onCloseSearch(): void;
  onSearchChange(value: string): void;
  onSelectRow(rowKey: string): void;
  onQuickAction(rowKey: string, actionId: string): void;
  onRowAction(rowKey: string, actionId: string): void;
  onRetry?(): void;
}

export interface ConversationRailSlots {
  contactsSlot?: ReactNode;                  // tab=contacts 时整体替换
  railExtraSlot?: ReactNode;                 // 生产 ChatSearchDropdown
}
```

### 4.3 区域键

`'pane' | 'header' | 'tabs' | 'searchTile' | 'searchField' | 'plusMenu' |
'title' | 'scroll' | 'row' | 'avatar' | 'unread' | 'presence' | 'preview' |
'rowActions' | 'empty' | 'error'`。

### 4.4 必须保全的选择器

| 宿主 | 选择器/钩子 | 来源 |
|---|---|---|
| 生产 | `.sc-sessions`（`data-chat-conversation-pane`，gates 40 处）、`data-rail-tab`、`data-rail-search`、`data-chat-session-search`、`data-rail-search-value`、`data-rail-search-trigger`、`data-chat-new-menu`、`data-pt-conversation-item`、`data-chat-conversation-kind`、`data-chat-session-ulid`、`data-chat-group-ulid`、`data-chat-conversation-preview/latest-at/unread`、`data-chat-session-unread(-lane)`、`data-chat-avatar-ptid/src`、`data-chat-identity-*`、`data-presence`、`data-pt-context-menu-*`、`data-chat-session-list-error(-mode)` | lifecycle_presence_layout、native_product_closure、chatRailAlignment 等 |
| 原型 | `.sk-conv-rail`、`.sk-rail-header`、`.sk-conv-list`、`.sk-conv-row`、`.sk-conv-item`、`data-conversation-kind`、`data-self-direct`、`data-pinned`、`data-muted`、`data-presence`、`data-unread`、`data-row-action`、`data-rail-search-value`、`data-session-count`、`.sk-unread-badge` | north-star.suite `conversation-rail/select` 等场景 |

### 4.5 不进试点的相邻合同（显式排除）

- `data-contact-section`、`data-contact-id`、`data-contact-group-id`、
  `data-request-*`、`data-self-direct-entry`：属 ContactsPane，留宿主。
- `data-session-delete-confirm`：原型删除确认 Dialog 留原型宿主；生产当前无
  删除菜单项（hide only），不新增功能。

## 5. 钩子保全的验证方式

- 复合包测试用 jsdom 挂载，断言 `surfaceHooks` 映射后每个清单内选择器可查询。
- Desktop 接线测试断言宿主传入的 hooks 常量与 gate 清单一致（常量集中在
  宿主适配文件，单一登记处）。
- 原生搜索 Gate 和原型原场景从真实入口执行；选择器保持原语义，不能通过
  删除动作、绕过入口或放宽断言获得通过。
