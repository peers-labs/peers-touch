# Composite Promotion Pilot — Decisions

> **Status**: 搜索所需方案已确认；P2/P3 候选仍待评审
> 父模块已接受决策 UI-D01…D04 继续生效；本文件不重复定义，只引用。

## CMP-D09: 互动对照沿用原 Journey、Portal 和 Feature owner

静态搜索捕获在原型只能显示，不能打开其不透明对象 ID，也不包含操作响应。
因此把互动输入合同放在原型 host，原 Journey 在原 owner 授权打开后导出有限
呈现上下文，Portal 只准入并分发。共享 Search 继续只接收 model 和 intents；
业务身份、读取和权限仍在原 owner。

目标 Feature 接住对象、定位和焦点后才结束搜索，返回复用原 adapter 状态。
缺数据与未录动作失败，不替换为 seed，不缩小验收矩阵。静态诊断、普通原型
示例和当前源码原生互动证据是不同输入，不能相互提升。

代价是多一个有资源预算的 host 数据合同、逐字段转换和关系校验维护面。
不接受另建 replay 服务、状态数据库或独立启动流程。合同若不能表达某个原
Journey 要求的 owner，应扩展该 owner 的显式投影并复审；不得在组件内偷读
业务或绕过准入。原生导出沿用原 Chat/Social 记录器：完整捕获观察先经公共
字段格式和标准脱敏写入，全部观察与 journal 保存后再缩为报告引用。写入
失败保留内嵌观察，原清理流程始终执行；不调整 8 MiB 文件与 32 MiB 集合
预算。端口与记录器接线不等于通过，正式对照以当前源码的实际入口证据为准。

## CMP-D01: 复合层独立成包 `packages/ui/composite`

**Context**：registry 已登记 CommandSurface/ConversationRow 复合缺口；父模块
module-layout 现状写明「新 Pattern 留在原业务 Owner」「不为每个控件新增一个包」。
复合件既不是原语（持有产品级槽位结构与内部 UI 状态），也不是业务 Pattern
（不含业务真源与副作用），需要独立的归属与可机械执行的依赖边界。

**Decision**：新增 workspace 包 `packages/ui/composite`，包名
`@peers-touch/ui-composite`，与 `packages/ui/web`（`@peers-touch/ui` 原语层）
平级。依赖白名单：`@peers-touch/ui`、react/react-dom（peerDependencies）、
vitest/jsdom（devDependencies）。禁止任何其他运行时依赖。

执行检查由 `tooling/scripts/ui-system/composite-layer-guard.mjs` 负责，
既有 `review/run.sh` 调用它和对应回归。检查复用界面准入的 TypeScript/CSS
解析器，覆盖静态导入、re-export、require、动态导入和 CSS @import；
不能解析的动态来源拒绝准入。相对依赖必须解析到复合包 `src` 内的真实文件，
绝对路径和越界 symlink 均拒绝。vitest/jsdom 只允许出现在测试文件。
测试文件（`*.test.*`、`*.spec.*` 或 `__tests__/` 内源码）还可按完整模块名
使用 `node:fs`、`node:path`、`node:url`，供本地源码与样式检查读取文件。
这些许可不扩展到其他 Node 模块、模块子路径或普通辅助文件，也不随测试
导入传播；生产源码不得导入测试辅助文件取得这些权限。
源码锚点和父目录不得经 symlink 重定向到宿主。遍历必须继续检查每个可达的
本地依赖，不能因目录名为 build/coverage 等而漏过其导入。
生产源码不能通过测试辅助文件取得开发依赖权限。解析器按实际 TS/JS/JSX
扩展名选择语法，并检查 TypeScript import-equals 与 CommonJS loader。

**Rationale**：包边界是唯一能在 tsc/pnpm 层面阻断「复合件偷 import store/seed」
的机制；放进 web 包会让原语入口混入业务组合体，削弱 UI-D01 的公共入口语义。

**Alternatives**：
- 在 `packages/ui/web/src` 下开 `composites/` 目录：无依赖隔离，原语包体积与
  职责膨胀，拒绝。
- 继续留在各宿主：维持双写漂移现状，拒绝。
- 为每个复合件单独建包：过度切分，违背「不按 DOM 深度一层一包」，拒绝。

**Consequences**：新增一个 check/test/build 单元；pnpm workspace 与模块登记需
同步；正面是复合件合同可独立验证、独立评审。
**Reversal trigger**：试点结束后若三个组件均无法在端口闭合，包保留为空壳
或整体删除，不产生半截消费者。

## CMP-D02: 纯展示 + 端口契约，内部状态仅限 UI 瞬时态

**Context**：UI-D03 已接受业务与资源真源保留在既有 Owner；生产
`SearchOverlay`/`ChatSessionList` 当前把 store 投影、action 调用与渲染混在
单文件；原型 specimen 直接 import seed。

**Decision**：复合组件只允许持有：roving focus 光标、弹层开合与进出相位、
折叠展开、受控输入草稿等**不跨会话存活的 UI 瞬时态**。所有实体数据经 view
model props 进入；所有副作用经 intent callbacks 外发；组件不 import seed、
zustand、`desktop_api`、proto 运行时类、任何 fetch/IPC。

**Rationale**：同源的前提是同一份代码对两个宿主都成立；只要组件内残留一个
业务真源引用，另一宿主就无法消费。

**Alternatives**：在复合包内定义 repository 接口由宿主实现（Hexagonal Port）：
对当前三个组件属于过度设计，props+callbacks 已闭合；若后续出现跨组件共享的
数据获取需求再升级，拒绝提前抽象。

**Consequences**：宿主适配层代码量增加（装配职责显式化）；副作用可测试性提升。
**Reversal trigger**：某组件证明需要组件内数据获取才能满足产品交互（如
combobox 远程搜索内聚），回到评审新增 port 类型，不得静默引入。

## CMP-D03: 双宿主 DOM 契约经类型化 surface hooks 保全

**Context**：native gates 锁定 `pt-search-*`、`data-chat-conversation-pane`
（40 处引用）、`data-chat-profile-*`、`data-chat-session-*` 等；north-star
suite 锁定 `sk-*`、`data-search-open`、`data-global-search`、`data-pinned`
等。任务明确禁止改 gate 变绿。

**Decision**：复合组件渲染规范类名 `ptc-*` 与规范钩子 `data-ui-*`，同时接收
两类宿主注入：

```ts
interface SurfaceHooks {
  classNames?: Partial<Record<RegionKey, string>>;
  dataAttributes?: Partial<Record<RegionKey, Record<string, string | boolean | undefined>>>;
}
```

宿主在适配层把 legacy 类名/数据属性映射到对应区域节点。data-model.md 附全量
选择器清单与区域映射，作为不可破坏的合同附件。

**Rationale**：gate 选择器是当前唯一的机器证据，先保全再演进；规范钩子给
未来 gate/suite 收敛提供单一目标。

**Alternatives**：在复合组件内硬编码双份类名：把宿主命名空间污染进共享包，
永久化双真源，拒绝。直接重写 gate 选择器：违反任务约束且 native gate 无法
在试点环境复验，拒绝。

**Consequences**：并存期每个节点带两套标识；宿主适配层成为 legacy 钩子的
唯一登记处。退役条件：gate 与 suite 全部迁移到 `data-ui-*` 后删除注入映射。

## CMP-D04: 样式单一真源随组件迁入，只消费 pt token

**Context**：原型用 `--sk-*` 私有变量 + `sk-*` 类，生产用 `--pt-*` +
`pt-/pp-/sc-*` 类；invariant 禁止 app 层重绘 `.pt-*`；原型已有
PT_BRIDGE 把 pt token 桥接到 sk 变量。

**Decision**：复合包自带 `ptc-*.css`，全部值引用 `--pt-*`（含暗色变量，
暗色模式自动成立），禁止十六进制色值与 app 层覆盖。原型宿主经 UIProvider
PT_BRIDGE 换肤；生产宿主用默认主题。搬迁以「不改已接受像素」为默认原则；
已核实的搜索浮层规格冲突（660/r18/200ms vs 720/r12/160ms）按北星规格收敛，
但作为评审门显式确认项，未确认不合并组件一。

**Rationale**：样式与组件同源才能消除漂移；token 桥接是项目已接受的换肤机制。

**Alternatives**：两侧各留 CSS、组件只给结构：样式漂移根因不除，拒绝。
在包内同时维护 sk/pt 两套样式：双真源，拒绝。

**Consequences**：生产搜索浮层可能出现一次规格级像素微调（按原型总账 §4.2 评审放行）；
原型侧删除对应 sk CSS 后 import-guard baseline 与 craft 断言需同步更新。

**Resolution（2026-11-27）**：用户确认完整原型直接接入生产，并同意执行搜索
试点。采用原型 660px/r18/200ms，同一份 `search.css` 同时供两端消费。
旧 720px/r12/160ms 的延后方案停止生效。固定面板和 opacity-only 入场沿
Desktop 连续性合同保留；范围与依据见 design.md。
角色色使用 pt token，确认原型中的遮罩与动效值留在共享 CSS，宿主不覆盖。

**当前原型调整（2026-11-30，待确认）**：用户指出搜索短暂打开，底部整排
按钮属于过度设计。删除常驻刷新、方向键和回车提示以及固定 coverage/action
轨道。来源范围随结果滚动，完整说明在输入区按需展开，打开反馈复用输入区
状态槽；不改变原 owner 的刷新、重试、打开与返回语义。

## CMP-D05: i18n 注入 `CompositeTranslate`，包内无词典

**Context**：生产用 react-i18next + `packages/locales`，`check:locales`
强制 key 完备与 en/zh-CN 对等；原型用 `prefs.ts` 本地词典；`IdentityCard`
现存硬编码中文，违反 Iron Law。

**Decision**：复合包定义
`type CompositeTranslate = (key: string, options?: Record<string, unknown>) => string;`
每个复合组件必填 `t`。包内不依赖 react-i18next、不内置词典。Desktop 适配层
传绑定 namespace 的 i18next t，新 key 进 `packages/locales/{en,zh-CN}`；
原型适配层传 `makeTranslate` 包装，新 key 进 `prefs.ts` STRINGS。

**Rationale**：i18n 机制属于宿主基础设施；包只消费翻译函数这一最小端口。

**Alternatives**：包内依赖 react-i18next：把宿主框架选择强加给原型与未来
mobile/lynx 消费者，拒绝。

**Consequences**：IdentityCard 晋升需先补一批 locale key（原型与生产各一套
命名空间，允许同名不同前缀）。

## CMP-D06: 宿主专属能力一律走渲染插槽

**Context**：`UserSquareAvatar` 依赖 native 头像缓存与 actorPtid 解析；
feedback 通道（notifySuccess/notifyError）是 Desktop 内核；
`OverlayCommitProfiler` 是 Desktop 性能埋点；`FederatedHandle` 是纯展示
但物理位置在 app 层。

**Decision**：

- 头像：`avatarSlot: ReactNode` 注入，复合件不解析任何 ptid/图片缓存。
- 动作区：`actionsSlot: ReactNode` 注入（关系逻辑留 `ProfilePrimaryAction`
  等宿主 owner），复合件只负责布局容器。
- 复制反馈：复合件只发 `onCopy(value): void`，toast/失败提示由宿主决定。
- Handle：`@user@host` 是纯字符串拼接，复合件按 props（localPart/home）
  内部渲染，不 import Desktop 组件。
- Profiler/埋点：留在宿主包裹层，不进包。
- 联系人面板/搜索下拉/弹窗：`contactsSlot`、`extraSlot` 等区域插槽。

**Rationale**：插槽把「平台能力」与「产品布局」分离，符合 UI-D03 与
invariant 的真源保留原则。

**Alternatives**：把 UserSquareAvatar 也晋升进 ui：它绑定 native 缓存生命周期，
不属于跨端纯展示，拒绝（后续可单独评估其纯展示内核的剥离）。

## CMP-D07: 复合包内置 vitest + jsdom 行为测试，对齐测试改为接线测试

**Context**：仓库无 @testing-library；已有 vitest@4 与 jsdom@26；现有
`*Alignment.test.ts` 全部是 `readFileSync` + 字符串包含断言，无法验证行为。

**Decision**：`packages/ui/composite` 加 vitest@4 + jsdom@26 devDependencies
（仓库已锁定版本，不引入新依赖族），用 `react-dom/client` + `act` 直接挂载，
断言：渲染后的 DOM 钩子/ARIA、键盘 roving、IME 让渡、回调触发、插槽渲染、
双 hook 映射。Desktop 侧 alignment 测试收缩为「宿主把正确 hooks/t/插槽
传给复合件」的接线检查。当前 6 项搜索 alignment 保留为源码/结构证据，
读取共享 CSS；实际行为由共享渲染测试、原型原场景和原 Native Journey 验证。

**Rationale**：行为测试跟随组件同源，才能在任一侧消费变更时拦截回归；
不引 @testing-library 避免新依赖族，先用官方 react-dom 原语。

**Alternatives**：引入 @testing-library/react：生态标准但仓库零存量，试点期
拒绝；若原语写法明显损害可维护性，再单独提依赖评审。

**Consequences**：复合包新增测试维护面；Desktop 测试数量可能减少但断言深度
增加，覆盖清单在 integration.md 登记。

## CMP-D08: 晋升与 registry/guard/模块登记联动，沿原型总账评审放行

**Context**：自训练方法论允许 Agent 依据现行设计哲学、产品合同与实际渲染/交互
证据先放行；用户验收用于校准判断，明确要求亲审时仍由用户确认。
两条准入路径统一由 [原型总账 §4.2](../../../../engineering/prototypes/README.md#42-完整界面的确认与生产准入)
记录当前反馈轮次、原型 ID、源码摘要、决定者与证据，不另建晋升状态库。
registry 三态（vetted/implemented/gap）与 import-guard baseline 仍是机器门禁，
不能替代本轮准入或产品证明。

**Decision**：每个组件先沿现有 Intake、`ui-review` 完成该轮目标和渲染/交互取证。
Agent 以 `ui-admit` 绑定判断、规则引用和摘要，用户以 `ui-confirm` 记录原话与证据；
显式 `require-user-confirmation` 拒绝 Agent 代替确认，既有用户确认不重复索要。
`before-implement` 核验当前准入后才接入生产；源码、新反馈或 Agent 所依赖规则
变化按总账使旧准入失效。Agent 放行不是用户已验收，用户否决回同一 Intake
修订设计哲学、原型并复验。
晋升仍须完成原始 Native Journey 及 UI-AC01/02/03，不能由准入、登记或源码测试
代填。每个组件晋升时同步完成：
1. `registry.ts` 对应 GAP（CommandSurface/ConversationRow 等）转 implemented
   并在原型真实消费后转 vetted；
2. `packages/ui/contracts/src/catalogue.ts` 登记复合能力与槽位；
3. `prototype-import-baseline.json` 只减不增，私写件删除如实反映；
4. `architecture-modules.json` 增加本模块正向投影；
5. north-star suite 场景保留，必要时仅把实现引用路径更新到复合包。

**Rationale**：晋升不是搬代码，是所有权转移；登记不联动等于制造无主代码。

**Alternatives**：代码先搬、登记后补：历史上已造成 registry 与实际脱节，拒绝。

**Consequences**：每个组件的提交必须同时含库、双宿主、测试、登记四类改动，
评审面变大但可按组件独立回滚。
