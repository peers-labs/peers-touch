# GlobalSearchOverlay · 全局搜索浮层（增量 24）

> **Status**: 完整搜索同源接入试点执行中；必需证据未齐前不声明晋升完成
> **Created**: 2026-11-01
> **Owner**: Client Platform / UI System
> **Specimen**: `packages/prototypes/shared/ui-system/search/GlobalSearchOverlay.tsx` · `search/global-search.css`
> **Shared implementation**: `packages/ui/composite/src/search/GlobalSearchSurface.tsx` · `search.css`
> **Host**: `packages/prototypes/shared/ui-system/DesignDirections.tsx`
> **Parity source**: `packages/prototypes/desktop/shell/src/search/SearchOverlay.tsx`（⌘K 唤起、永不独立成页、封闭域）
> **Gate**: `tooling/scripts/ui-system/suites/north-star.suite.json`（`global-search-*` 场景）

## 1. 产品用途与边界（先于视觉）

- **用于**：从左轨搜索钮或 `⌘K / ⌘F / Ctrl+K` 唤起的**顶置命令浮层**；在 Peers
  封闭域内搜索邻居、会话、消息、动态与设置功能，选中结果**路由回对象所在面**。
- **不用于**：公网搜索、本机文件、外部连接器、任何业务写请求；它不是页面，
  窗框内不存在「搜索 tab」（旧 SearchField 训练台随增量 24 移除）。
- **封闭域契约**：来源范围在结果滚动区内可读，完整说明从输入区按需展开，
  不设常驻 footer 或底部工具条；默认种子场景的结果只来自
  真实原型 seed（`PEOPLE` / `CONVERSATIONS` / `SEED_MESSAGES` / `MOMENT_SEEDS`
  / 21 项真实设置 IA），无第三方来源行。
- **空查询契约**：展示「最近」（4 条固定 seed）与「功能直达」（新会话/新动态
  + 2 个设置功能），不渲染任何 `data-search-result` 行。

## 2. 路由契约（opener owns routing）

浮层只产出 `GlobalSearchTarget`，由宿主 `DesignDirections` 执行路由并关闭浮层：

2026-11-17 高级设置核对：设置中的命令入口也使用这个全局浮层的 renderer，
以 `mode=commands` 展示页面/助手/话题/操作。搜索仍使用 Cmd/Ctrl+K，
命令使用 Desktop 既有的 Cmd/Ctrl+Shift+K；两者保留不同语义和索引。
命令目录由 AgentFeature 提供只读身份与 Topic 投影，Topic 按更新时间取最近
20 条；没有复制可写 Agent/Topic store。选择通过 nonce 导航回现有 Owner，
创建助手仍打开原 Profile 创建流程，关闭设置与往返不清除 Agent 草稿。
该复用仅属于网页原型，不重写原生 Desktop 的搜索和命令 store。

| target | 宿主动作 |
|---|---|
| `conversation {conversationId, messageId?}` | 切消息轨，下发 `ChatNavigationRequest`（nonce 去重）打开会话；messageId 当前只定位会话，消息滚动定位 UNPROVEN |
| `person {personId}` | 切消息轨，复用 ChatFeature 的 openPerson（已有会话直接开，否则新建） |
| `moment {momentId}` | 切动态轨（动态详情路由 UNPROVEN，先落 feed） |
| `settings {group, section}` | 切设置轨，下发 `SettingsNavigationRequest` 直达分区 |
| `action new-chat / new-moment` | 切消息轨 / 动态轨 |
| `page {page}` | 切当前原型已有的消息/Agent/动态/设置面 |
| `agent {agentId, topicId?}` | 下发显式 Agent/Topic 导航，Topic 选择使用目标 Agent 的作用域 |
| `action create-agent` | 打开现有 Agent Profile 创建流程并保留未提交草稿 |

## 3. 六维定义

| 维度 | 定义 |
|---|---|
| 文字 | 输入 15.5px `--sk-text`；组标题 10.5px/0.09em 大写字距三级文字；行标题 13.5px/550，副行 11.5px 三级文字；结果区来源说明 11px |
| 几何 | 面板宽 `min(660px,100%)`，顶置（距顶 12vh），圆角 18；viewport 内固定 600px 上限，结果体独立滚动；行内边距 8/10、圆角 11；图标砖 28×28 圆角 9 |
| 色彩 | 面板 `--sk-overlay` + 发丝边 `--sk-card-border`；scrim 墨绿 30% + 6px 模糊；hover/键盘 wash 为 `--sk-primary` 8%；命中高亮 `--sk-accent` 32%；无紫、无卡片阴影堆叠 |
| 图标 | 前导 Search 17；行图标按类型（人 Users/会话 Hash/消息 MessageCircle/动态 Sparkles/功能用该设置分区的真实图标，扳手仅回退）；最近行统一 Clock3 |
| 表面 | 单一面板：固定输入/筛选轨道与独立滚动结果体（发丝分组）；来源范围随结果滚动，无常驻 footer、刷新钮或底部键盘徽章；组间仅发丝，无卡片套卡片 |
| 布局 | `fixed` 全屏 flex 居中顶对齐；面板高度受 viewport 约束且不随状态改变，输入/筛选不收缩，结果占剩余空间并独立滚动；≤560px 边距 10、隐藏右侧 tag |

## 4. 状态与交互合同

| 状态/交互 | 表现 | 可观察断言 |
|---|---|---|
| 唤起（钮/⌘K） | 200ms opacity-only 入场，输入聚焦；后台或减少动态效果直接呈现已稳定面板；触发器 `aria-expanded=true` | `[data-search-open]` 存在；`[data-global-search]:focus` |
| 空查询 | 最近 + 功能直达两组；零结果行 | `[data-search-group='recent'/'quick']`；无 `[data-search-result]` |
| 查询 | 五分组（人/会话/消息/动态/功能，空组不渲染）+ 组计数；标题/副行命中高亮 | `[data-search-group=…]`、`.sk-search-hit` 计数 |
| 键盘 | ↑↓ 跨行（鼠标移入同步光标）、Enter 开当前光标、Esc 关；IME 合成中（keyCode 229）全让渡 | 中文输入不触发 Enter/Esc |
| 无命中 | 空态（查询词回显 + 封闭域说明），零结果行 | `[data-search-empty]`、结果行 = 0 |
| 关闭 | Esc / scrim / × / 选中后关闭；普通关闭焦点还触发器，导航交给目标 | 面板消失；触发器 `aria-expanded=false` |

全局快捷键监听挂 `window`，仅响应带 Meta/Ctrl 的 `k/f`；IME 守卫与浮层内一致。

## 5. DOM 契约（探针依赖）

共享根 `.ptc-search-overlay.sk-search-overlay[role=dialog][aria-modal][data-search-open]`
位于 `.sk-shell` 外；原探针继续使用 global scope。输入为
`input.sk-search-input[data-global-search][role=searchbox]`，结果体使用普通 list
和可操作 button；组计数、命中、空态及封闭域 hooks 保留。
最近/快捷行不带 `data-search-result`，真实结果行带 kind 与稳定
`data-search-row-key`；生产的资源 hooks 从宿主模型透传。完整区域定义见
[搜索端口合同](../../composite-promotion/data-model.md)。

原型还提供 `searchScenario=ready|blank|empty|loading|error|longText`，使用共享
样本展示加载、错误保留草稿及重试。`searchCapture=/@fs/<本地JSON>` 回放原生
Gate 已记录的数据和主题，通过相同左轨入口打开；这些开关只存在于原型。
coverage 位于结果滚动区，完整来源说明从输入区打开；打开反馈使用输入区既有状态槽，
错误重试紧邻错误。初始、加载、结果、空/错误、来源变化、刷新与打开反馈不得改变
面板、输入、筛选和结果 viewport 的几何；来源文本须能完整滚动阅读。
不保留固定 coverage/action 底轨，不恢复常驻刷新、方向键或回车提示。

## 6. 皮肤扩展性

共享 CSS 消费 `--pt-*` 角色变量，原型通过现有 PT_BRIDGE 映射 `--sk-*`，
三套皮肤改值不改规则；
松绿皮肤中 `--sk-primary` 即近黑墨，wash 是墨色 8%，禁止引入紫色/品牌蓝。
焦点表达在输入行底发丝变色，内嵌 input 的全局方形 `:focus-visible` outline
由共享 `.ptc-search-panel .ptc-search-input:focus-visible` 抑制。
来源说明使用 peers Popover；共享 `.ptc-search-explanation` 将它的控制圆角固定为
确认原型的 10px。这样即使说明被 Portal 渲染到另一个宿主区域，也不会继承该区域
的局部圆角而改变已确认的外观。

## 7. 门禁（机器）

```sh
node tooling/scripts/ui-system/evaluate-specimens.mjs \
  --suite tooling/scripts/ui-system/suites/north-star.suite.json
```

7 个 `global-search-*` 场景：钮唤起/⌘K 唤起/书架多分组/Enter 进会话/点消息进群/
通知跳设置/无命中空态；外加 frame 场景断言初始无浮层、默认落动态流。
1360/390 双宽溢出、craft battery（root=body，浮层在 shell 外）、0 console error。
设计准入沿 [原型总账 §4.2](../../../../../engineering/prototypes/README.md#42-完整界面的确认与生产准入)：
Agent 可按现行设计哲学、产品合同与实际渲染/交互证据记录判断、规则引用和摘要后
先放行；用户明确要求亲审时仍须确认。两种记录均绑定本轮反馈、原型 ID 与源码摘要；
Agent 放行不是用户已验收，不能替代原 Native Journey 或 UI-AC01/02/03。

## 8. 边界与 UNPROVEN

- 选中消息后的**消息级滚动定位/高亮**、动态详情路由、新会话/新动态的 composer 预聚焦；
- 搜索历史真实持久化（当前「最近」为固定 seed）、索引分词/拼音/容错（当前为小写 includes）；
- 读屏实测、触摸键盘、⌘F 与浏览器查找冲突的产品取舍、真实 Station 数据源；
- 以上是默认种子原型的能力边界；完整搜索的共享端口和 Native 实接证据按
  [搜索接入合同](../../composite-promotion/acceptance-contract.md)单独验证。
