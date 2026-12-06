# 原型统一入口（Prototypes Portal & Ledger）

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-06-22 | **Updated**: 2026-10-29
> **Owner**: Architecture Team

---

## 1. Document Scope

本文档定义：

- 全项目所有架构原型的**统一登记表**（单点真源）
- 「原型确认门」的状态流转与落地准入规则
- Prototype Portal（统一可运行原型入口）的演进计划与导航

本文档不定义：

- 原型的编写规范与技术栈约束（见 [`global/architecture-document-standard.md` §5.8](../../../global/architecture-document-standard.md)）
- 各原型的具体设计内容（见各模块 `architecture/<taxonomy>/<module>/prototype/README.md`）

---

## 1.1 Prototype Portal 目标

原型体系的目标形态不是只有文档总账，而是一个随时可运行的统一前端入口：

- 各原型模块各自维护代码，通过 manifest 注入统一入口。
- 统一入口按 `desktop` / `mobile` / `dashboard` / `control` / `frontend-eles` 一级站点聚合原型：
  `dashboard` 指 Station Dashboard，`control` 指独立云控管理面，`frontend-eles` 是共享元素与风格审阅入口。
- Frontend Eles 当前默认展示 Quiet Internet 风格北极星 Draft V2，旧基础/表达样本作为元素库保留。
- 当前 worktree 内的 `prototype.manifest.ts` 由 Portal 自动发现并展示。
- 不同 worktree / branch 的原型版本可在同一个入口中切换预览。
- 所有一级站点的选中原型都通过统一预览壳层提供全屏查看；远端 worktree
  iframe 使用相同入口。
- 一级站点支持 `?site=desktop|mobile|dashboard|control|frontend-eles` 深链，便于直接打开目标
  原型分区；切换站点时 URL 同步更新。
- 当前总账继续负责确认门、状态和正式落地准入。

执行计划见：[Prototype Portal — 统一原型入口执行计划](./execution-plans/20260622-prototype-portal.md)。

---

## 2. 为什么要有总账

原型（指交付给 Owner 确认的可交互界面 demo / mockup）过去跟着每个 `architecture/<taxonomy>/<module>/prototype/` 各自走、源码也散落在各落地工程，导致：

- 无法统一追踪——不知道全项目有哪些原型、各处于什么状态。
- 重复造基础件——每个需求各搭一套脚手架/基础组件，AI 实施时没有可直接复用的基准。
- 落地无门槛——原型未经确认就被当作落地依据，跑偏后返工。

总账负责统一追踪、复用基准和先确认后落地。原型宿主集中在
`packages/prototypes/<site>/<area>/<id>/`；同为 React Web 的原型和产品
共用 `packages/ui/` 中的完整界面实现，宿主只接数据和动作。跨运行时的
适配须遵守已确认的行为合同，并在目标运行时重新验证。

---

## 3. 登记表

| 站点 | 原型 ID | 归属层级 | 原型路径 | 落地目标 | 对应设计版本 | 状态 | 入口文档 |
|------|---------|----------|---------|---------|------------|------|---------|
| desktop | `desktop-shell` | Desktop 一级站点外壳 | `packages/prototypes/desktop/shell/` | Desktop 容器外壳（apps/desktop）；原型为 React web 展示 | runtime/desktop-runtime-architecture | drafting | [prototype/README.md](./desktop-shell/README.md) |
| frontend-eles | `ui-system` | Frontend Eles 独立风格/元素审阅入口 | `packages/prototypes/shared/ui-system/` | Quiet Internet Draft V2、130项能力目录、基础/表达样本；`agent/` 子模块以纯 peers-ui 一比一覆盖 Agent 对话/工作面六 dock/Profile/Atelier/Settings AI 八节（peer-only 门禁 + 无头探针验证）；不代表生产主题或业务 runtime | platform/client/ui-system | drafting | [prototype/README.md](../../platform/client/ui-system/prototype/README.md) |
| desktop | `next-agent` | 已撤出 Desktop Shell；hidden，候选源码仅保留 | `packages/prototypes/desktop/features/next-agent/` | 用户否定体验并要求恢复；原 AgentFeature / Composer / Workbench 已恢复，生产内核未变更 | agent/next-agent 20261116 撤回 | superseded | [prototype/README.md](../../domains/agent/next-agent/prototype/README.md) |
| desktop | `agent-canvas` | Desktop Agent 页内编排入口 | `packages/prototypes/agent-canvas/` | Agent 页内编排入口（由 `packages/prototypes/desktop/shell/` 的 Agent 页图标打开）；原型为 React web 展示 | agent/agent-canvas-orchestration | drafting | [agent-canvas-orchestration.md](../../domains/agent/agent-canvas-orchestration.md) |
| desktop | `cron-toolbar` | Cron 标题与局部工具栏 | `packages/prototypes/desktop/features/cron-toolbar/` | Desktop Cron 工具栏；任务及创建使用本地示例 | cron-toolbar-contract | drafting | [工具栏合同](../../../client/desktop/cron-toolbar-contract.md) |
| desktop | `atelier` | Desktop 内的 applet 原型，不是一级模块 | `packages/prototypes/desktop/applets/atelier/` | Applet（Lynx），运行在 Desktop 容器内；原型为 React+LobeUI web 展示 | atelier/functional-modules §1 | drafting | [prototype/README.md](../../domains/applets/atelier/prototype/README.md) |
| desktop | `applet-lifecycle` | Desktop Applet Box 极简 launcher 原型，不是一级模块 | `packages/prototypes/desktop/features/applet-lifecycle/` | Desktop Applet Box 安装包导入、展示、打开、运行、通知、退出、卸载；原型为 React web 展示 | applet-runtime/official-applet-architecture-contract + applet-launcher-ux-contract | landed | [prototype/README.md](../../platform/applet-runtime/prototype/README.md) |
| desktop | `applet-workspace` | Desktop Applet 多实例容器原型，不是一级模块 | `packages/prototypes/desktop/features/applet-workspace/` | Desktop Applet Workspace：固定 Home tab、多实例小程序 tabs、Pin to System、detach、immersive；原型为 React web 展示 | applet-runtime/browser-like-workspace + applet-launcher-ux-contract + frontend-runtime/AppletContainerShell | drafting | [prototype/README.md](../../platform/applet-runtime/prototype/README.md) |
| desktop | `modern-chat-agent` | Desktop Agent 产品原型，不是一级模块 | `packages/prototypes/desktop/features/modern-chat-agent/` | Peers Touch Modern Chat Agent；由 Desktop Shell 的 Agent 页面承载 | agent/modern-chat-agent | confirmed | [prototype/README.md](../../domains/agent/modern-chat-agent/prototype/README.md) |
| desktop | `call` | Desktop Chat/通话能力历史原型，不是一级模块 | `packages/prototypes/desktop/features/call/` | 已由 `social-chat` 中的 Call UX 接替 | voice-video-calls | superseded | [prototype/README.md](../../domains/chat/calling/prototype/README.md)（历史路径，归属 desktop） |
| desktop | `social-chat` | Desktop Chat 能力原型，不是一级模块 | `packages/prototypes/desktop/features/social-chat/` | Desktop 私聊 / 群聊体验；原型为 React web 展示 | client/chat + social-runtime | confirmed | [prototype/README.md](../../domains/social/core/prototype/README.md) |
| desktop | `bot-inbox` | Desktop Bot/驻留能力原型，不是一级模块，hidden 由 Shell 接入 | `packages/prototypes/desktop/features/bot-inbox/` | Coding-agent webhook Bot：Bot 会话事件卡片（接入 social-chat ChatArea）、全局 Bots 设置、菜单栏 tray 驻留与 OS 通知；原型为 React web 展示 | domains/bot | confirmed | [prototype/README.md](../../domains/bot/prototype/README.md) |
| mobile | `mobile-chat` | Mobile Shell 一级站点基准 | `packages/prototypes/mobile/chat/` | Mobile Shell / unified device Search / message-thread return / Access Gate / Chat / Call / Social / Contacts / Settings / recovery；搜索基准已确认；一级页连续性、「我的」封面、消息布局及文件分页样本待审；原型为 React web 展示 | apps/mobile MobileShell + client/chat + search + mobile-social-parity + social-runtime | pending-review | [prototype/README.md](../../platform/client/mobile/prototype/README.md) |
| dashboard | `station-dashboard` | Station Dashboard 一级站点运维台体验基准 | `packages/prototypes/dashboard/station-dashboard/` | Relay Operator 邀请/撤销与 Station Operator 接受/续期/迁移/卸载的双边挂载生命周期 | relay-attachment v0.1 | pending-review | [prototype/README.md](../../platform/runtime/node-connectivity/relay-attachment/prototype/README.md) |
| control | `x-config` | X Config 一级站点管理台 | `packages/prototypes/control/x-config/` | 官方 Relay/公开 Station 候选与升级配置、草稿校验、直接发布和恢复 | x-config v2.0 | confirmed | [prototype/README.md](../../platform/client/control-plane/prototype/README.md) |

> 状态取值：`drafting`（搭建中）· `pending-review`（待确认）· `confirmed`（已确认，可落地）· `landed`（已落地）· `superseded`（已废弃）。
> 登记表的一级维度是原型站点；`frontend-eles` 承载共享元素/风格，applet、通话、聊天等仍挂在所属产品站点下。
`mobile-chat` 的 Social 长评论滚动边界于 2026-11-28 获 Owner 确认，
该修正为 `confirmed`；整体原型仍为 `pending-review`。
源码摘要、截图及 Native owner 见
[本次确认](../../platform/client/mobile/prototype/README.md#2026-11-28-social-长评论滚动边界确认)。
该次确认仅覆盖安全区、工具栏与列表裁切。
2026-11-29 Owner 另以「同意」确认恢复提示及表情回复的本次目标；
范围与生产 owner 见
[本次确认](../../platform/client/mobile/prototype/README.md#2026-11-29-恢复提示与表情回复目标确认)。
整体原型仍为 `pending-review`，未执行的 Native 证明不提升为通过。
2026-11-29 原生截图复核新增反馈 `mobile-social-reaction-placement-20261129`：
表情弹层越过内容边界，顶到状态栏。本次反馈经过原型核对和共享组件候选验证，
候选展示后，Owner 要求「提交到PR，然后检查直到通过然后merge」，
本次位置目标据该指令进入 `confirmed`；原生与正式复验仍须完成。
之前的确认描述控件形态与表情目录，本次指令补充位置目标的落地授权。
目标、共享源码摘要及已查看的 Web 证据见
[弹层位置核对](../../platform/client/mobile/prototype/README.md#2026-11-29-表情弹层位置核对)。
> 登记表的一级维度是原型站点；`frontend-eles` 承载共享元素/风格，applet、通话、聊天等仍挂在所属产品站点下。

Desktop Shell 与 Station Dashboard 内新增的模型服务生命周期候选保持
`drafting`，不增加独立入口卡片，也不提升既有原型确认状态。
对应设计、运行深链与缺失证明见
[CLI 账号连接线框](../../domains/agent/provider-cli-authentication/wireflow.md)。

---

## 4. 原型确认门

历史证据中的 `worktree:peers-android/` 表示原采集 worktree 下的相对路径。
解析时使用该 worktree 的根目录；它不表示文件已复制到当前分支或本次重新执行。
原父提交、源码摘要、证据文件后缀与未证明范围继续约束对应记录。

```
drafting → pending-review → confirmed → landed
                                  │
                                  └── 设计变更 → superseded（新原型重新走流程）
```

规则：

1. 新原型登记进本表，初始状态 `drafting`。
2. 原型「能跑能点」、可对回设计编号，并完成 L1 Static + 必要 L2 Visual 截图证据后，置 `pending-review`，提请 Owner 确认。
3. 经 Owner 确认且无 L2 阻断项后置 `confirmed`——**只有 `confirmed` 的原型才允许进入对应功能的实现落地**。
4. 功能落地后置 `landed`；设计大改导致原型失效时置 `superseded`，并新建原型重新走门。

未登记或未 `confirmed` 的原型，不得作为落地依据。

### 4.1 LobeHub-style Visual Evidence Gate

客户端 UI 原型确认门借鉴 LobeHub `ux-audit` 的 L1/L2/L3 分层：

| Layer | 证据 | 可判定内容 | 准入规则 |
|------|------|------------|----------|
| L1 Static | 源码 / `file:line` | 组件选型、状态分支、token role、empty/loading/error/retry 是否存在 | 每个客户端 UI 原型必须完成 |
| L2 Visual | 已打开确认过的截图 | 主按钮是否真为视觉主操作、边距/密度/对齐、层级、截断、dark/light、窄宽度表现 | 进入 `pending-review` 前必须提供；进入 `confirmed` 前必须无阻断项 |
| L3 Dynamic | 真实点击 / 录屏 / runtime capture | focus/keyboard、流程推进、错误态注入、动效与卡顿 | 复杂交互流或 Owner 对行为有疑问时必跑 |

L2 截图要求：

- 截图必须来自 Prototype Portal 或目标原型页面的真实渲染。
- 截图必须被 agent 实际打开确认后才能作为 Evidence；只保存路径不算证据。
- 默认覆盖 default、关键 empty/loading/error 态、desktop 宽度、窄宽度或 mobile 宽度；如支持 dark/light，至少覆盖两种主题。
- Evidence 必须记录截图路径、状态、视口、主题、判定项。
- 按钮主次、按钮类型、边距、密度、视觉层级、截断、空/加载/错误态等视觉结论必须来自 L2，不得只从代码推断。
- 无法触达的视觉状态必须标记 `L2 blocked` 或 `L3 required`，不得默认为通过。

**版本快照随开发分支**：原型本质是一个前端工程，"当时版本快照"由 git 仓库本身承载——与当前开发分支保持一致即可，不另堆 tag、也不复制 `v1/ v2/` 目录副本。回看历史形态用 git 历史；本表只记当前对应的设计版本与状态。

---

### 4.2 完整界面的确认与生产准入

研发人员要求调整界面，或反馈“UI 不对”“这里样式有问题”等可见缺陷时，
先按目标文件定位本节的完整界面记录，读取产品合同并在原型中核对。
即使判断为实现缺陷，也须先展示原型并按下列规则评审、放行本次修复目标。
原型已经正确时，可评审后沿用现有原型；原型不正确时，先调整共享 UI 再评审。
共享源码只有一份；草稿
由 Prototype Portal 展示，Desktop 的 Vite 启动、热更新和构建拒绝使用
未确认或摘要不匹配的版本。既有已运行客户端仍展示其已加载版本；
新草稿不能通过生产模块加载进入客户端。历史形态留在 Git 中，
不复制 `v1/v2`，不保留另一套生产 DOM/CSS。

生产模块的每次准入仍读取当前总账、源码、依赖和 CSS 文件集合，并核对路径范围。
同一路径的 TypeScript 语法树与绑定可按刚读取的完整内容复用；
CSS 只复用内容和受保护类前缀均相同的成功解析结果。两类缓存均有数量上限，
不缓存整体准入结论，不以文件时间戳或大小替代内容检查。
同大小、同时间戳的改动、新增 CSS、前缀变化和越界路径仍须即时阻断。
一次同步准入内，同一文件、路径和目录只读取一次；结束或失败后释放这些读取结果，
同一文件的内容摘要也只计算一次，呈现源码与哲学文档共用这次读取；
下一次准入重新读取并计算摘要。适配器检查只复用当前语法树及相同组件、槽位和受保护类合同的结果。
CSS 发现每次遍历目录，先拒绝符号链接，再按扩展名选择普通文件；
无需逐个访问无关的非 CSS 普通文件。

执行顺序：

1. 在修改前运行既有 `module-governance.mjs context`，读取 `uiSurfaces` 中的
   界面 ID、原型入口、源码角色、当前摘要与确认摘要。未覆盖的界面须先
   补映射和合同；不能把“无匹配”解释成允许直接改产品 UI。
2. 通过现有 dev Intake 登记本次 UI 反馈。登记直接将本总账置为 `drafting`
   并清除此前确认；在原型入口核对布局、状态、
   文字和动效。需要调整时先改共享 UI；原型已正确时保留其源码并展示
   对应场景。不得以“实现缺陷”“小修”或“数据/动作接线”为由先改生产。
3. 完成该原型的渲染和交互证据后运行 dev 的 `ui-review`，保存送审目标、
   证据和源码摘要，置 `pending-review`。此前的 `confirmed` 不能代替本轮评审。
4. Agent 依据现行设计哲学与产品合同判断目标可接受时，运行 dev 的 `ui-admit`，
   记录 `agent:<名称>`、判断理由、渲染证据及所读规则的引用和摘要，先放行生产验证。
   这不是用户已验收。若用户已经明确确认，运行 `ui-confirm` 记录
   `user:<确认者>`、原话和证据；不得再次索要同一确认。用户明确要求亲自评审时，
   Intake 带 `--require-user-confirmation true`，该轮拒绝 Agent 代替确认。
   两种记录都由同一写入者核对当前轮次、原型 ID 和源码摘要后置 `confirmed`，
   `confirmation.by` 区分决定者；本地脚本核验记录结构，不鉴别自然语言真实性。
5. 运行 dev 的 `before-implement --surface <id>`，再修生产数据/动作接线或接入已确认
   的共享呈现。实现缺陷应恢复该目标，不改变原型来迁就错误。通过原始
   Native Journey 后才报告产品行为已验证。正式 Acceptance 单独记录。
6. 用户验收不通过时，将新的具体反馈交回同一 Intake，立即撤销原放行。
   Agent 对照问题场景与预期修订设计哲学和原型，再评审、修复和复验。
   只改判定依据缺失或错误之处，不将一次反馈机械扩大为全产品规则。

机器真源只有下面的 Markdown 代码块。Portal manifest 的 `status` 是入口
导航信息，不授予完整界面的落地资格；能力目录的 `vetted` 也不替代确认。
每条记录的 `presentationRoots` 包含完整呈现源码与公共类型；摘要沿共享呈现
和原型 adapter 的实际本地运行时 import 追踪专属依赖，包含 CSS import，
并绑定产品合同、公开导出和映射。外部 package 的共享原语仍由自己的合同负责；
纯类型 import 不将另一个界面的实现纳入本界面。声明或这些源码变化都会使旧确认失效。
Agent 放行另绑定 `philosophyReview { refs, sourceDigest, judgment }`；
`refs` 必须包含现行 `self-training-methodology.md`，并列出所依赖的产品/UI 合同。
规则文件变化会使 Agent 放行失效，用户确认记录仍按其原型源码摘要核验。
共享原语、主题和宿主数据的可见效果仍受其 UI 合同及原始 Journey 检查；
此摘要不是整个产品的视觉或业务证明。

`entryChain` 从实际宿主入口到 adapter。结构守卫解析 TSX，要求 adapter
直接返回公开共享组件，通过 TypeScript 符号识别实际 import，拒绝同名参数
冒充、私写 DOM、样式和断开的导出/入口。中间宿主不能注入样式；生产构建
还检查这些入口真的进入输出。所有 app/prototype CSS 都禁止重绘记录中的
共享类及其旧宿主钩子，包括转义类和 class 属性选择器。宿主钩子类必须是
受保护前缀下的显式字符串，不能注入新样式命名空间。修改路径提示属于读取上下文，不是写权限。
开发请求逐次核对总账、当前源码、目录和 import 解析。相同内容的 AST、
import 列表及样式语法检查可以复用；检查结果绑定实际内容和适用的宿主角色，
不能复用整次放行结论。目录遍历从已检查的根开始，逐层读取并拒绝符号链接，
读取源码时再次检查路径；新增目录、替换链接及同尺寸同时间戳修改仍须被发现。

宿主的 `resources` 可登记初始 HTML、构建接线等不经过 React adapter 的输入。
这些文件进入同一源码摘要和改动映射；其中的呈现仍由 `packages/ui/` 提供。
启动画面在 Auth 原型中直接渲染共享 HTML，不能用登录页截图代替启动证据。

命令由现有 dev 入口提供，全部操作本页同一代码块，不建立 UI Task 或状态库：

```bash
node tooling/scripts/local-dev/dev-work.mjs intake --kind ui-feedback \
  --surface <surface-id> --expected-revision <current-feedback-revision> \
  --request '<本次反馈摘要>' --request-ref '<本次反馈证据引用>'
node tooling/scripts/local-dev/dev-work.mjs ui-review \
  --surface <surface-id> --feedback <intake返回的feedback.id> \
  --expected-revision <intake返回的feedback.revision> \
  --target '<本次修复目标>' --evidence '<原型渲染和交互证据>'
node tooling/scripts/local-dev/dev-work.mjs ui-confirm \
  --surface <surface-id> --feedback <feedback.id> \
  --expected-revision <review返回的feedback.revision> \
  --source-digest <review返回的feedback.review.sourceDigest> \
  --by user:<确认者> --request '<用户确认原话>' --evidence '<用户确认引用>'
node tooling/scripts/local-dev/dev-work.mjs before-implement --surface <surface-id>
```

Agent 放行使用同一 `ui-review` 返回值，随后以 `ui-admit` 替代 `ui-confirm`：

```bash
node tooling/scripts/local-dev/dev-work.mjs ui-admit \
  --surface <surface-id> --feedback <feedback.id> \
  --expected-revision <review返回的feedback.revision> \
  --source-digest <review返回的feedback.review.sourceDigest> \
  --by agent:<名称> --request '<继续实现的判断>' --evidence '<实际渲染和评审证据>' \
  --philosophy-review '<包含refs、sourceDigest、judgment的JSON>'
```

`sourceDigest` 使用既有 review 模块 `ui-surface-philosophy.mjs` 的
`philosophySourceDigest(root, refs)` 计算；`judgment` 说明该场景如何符合所读规则、
实际证据及仍需生产验证的行为，不以“测试全绿”或笼统自评分代替判断。

Intake 也可用 `--scope-paths <目标路径>` 定位唯一界面。缺失或多匹配时明确
返回选择缺口。`feedback.id` 默认从界面 ID 和请求引用派生，重复当前请求
不会撤销已完成确认；同一 ID 内容不同、旧 revision 或旧轮次确认均被拒绝。
没有历史反馈时 revision 为 0。总账更新使用短写锁和原子替换，其他界面状态
保持不变；冲突重读后再提交，不能盲目覆盖。异常退出遗留锁时，先核对持有者
已结束及总账结果，再清理该锁，不按时间自动删除活跃锁。

普通需求不进入这些状态。自然语言反馈的识别、调用者是否如实记录用户确认、
任意 Shell 是否直接改文件仍由协作规则约束；机器保证从已登记的反馈开始。
旧确认迁移保留原摘要，扩大源码覆盖后旧摘要会失效，不能自动补写用户确认。

```json ui-surface-authority
{
  "schemaVersion": 1,
  "surfaces": [
    {
      "id": "application-feedback",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/specs/feedback.md",
      "component": "FeedbackHost",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/application-feedback.tsx",
        "packages/ui/web/src/feedback.tsx",
        "packages/ui/web/src/feedback.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/FeedbackPreview.tsx",
        "symbol": "FeedbackPreview",
        "entryChain": [
          "packages/prototypes/shared/ui-system/ElementSamples.tsx",
          "packages/prototypes/shared/ui-system/FeedbackPreview.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/shell/AppFeedbackHost.tsx",
        "symbol": "AppFeedbackHost",
        "entryChain": [
          "apps/desktop/src/App.tsx",
          "apps/desktop/src/components/shell/AppFeedbackHost.tsx"
        ],
        "resources": [
          "apps/desktop/src/hooks/useAppFeedback.tsx",
          "apps/desktop/src/pages/moments/MomentsApp.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-toast"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Current FeedbackPreview renders the shared dialog; cancellation resolves false and removes the dialog.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "8051354560403317f93ee2d10d06ce86c17ecff31896e9660e9fef222efb7843",
        "feedbackId": "feedback-256d4168e583251a0b1865fd",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/specs/feedback.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "72ad94544f2b3a062373b073a97d25cdf1a4c0d9dca095065948f254b6306ce6",
          "judgment": "Preserve this surface's recorded target: Current FeedbackPreview renders the shared dialog; cancellation resolves false and removes the dialog.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-256d4168e583251a0b1865fd",
        "revision": 26,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:application-feedback",
        "review": {
          "sourceDigest": "8051354560403317f93ee2d10d06ce86c17ecff31896e9660e9fef222efb7843",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Current FeedbackPreview renders the shared dialog; cancellation resolves false and removes the dialog.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery."
        }
      }
    },
    {
      "id": "desktop-settings-scroll",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/navigation-and-settings-ownership.md",
      "component": "SettingsScrollSurface",
      "package": "@peers-touch/ui-composite/settings",
      "exportFile": "packages/ui/composite/src/settings/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/settings/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/SettingsScrollPrototype.tsx",
        "symbol": "SettingsScrollPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/SettingsFeature.tsx",
          "packages/prototypes/shared/ui-system/settings/SettingsScrollPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/SettingsScrollPresentation.tsx",
        "symbol": "SettingsScrollPresentation",
        "entryChain": [
          "apps/desktop/src/pages/SettingsPage.tsx",
          "apps/desktop/src/components/settings/SettingsScrollPresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-settings-scroll",
        "sc-settings__scroll",
        "sk-settings-scroll"
      ],
      "feedback": {
        "id": "feedback-6cd22170afadd013da2f06d3",
        "revision": 28,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-settings-scroll",
        "review": {
          "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "One Settings document scroll owner, 48px bottom clearance, natural card height and stable shell/sidebar. All five owner-enumerated files match incoming, including the owning placement contract. The current philosophy retains fixed parent bounds, meaningful short-page spacing and internal scrolling; this surface does not own authentication or external-control overlays. Retain incoming short/long wide/narrow evidence without claiming new scrolling or hidden-utility lifecycle proof. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: One Settings document scroll owner, 48px bottom clearance, natural card height and stable shell/sidebar. All five owner-enumerated files match incoming, including the owning placement contract. The current philosophy retains fixed parent bounds, meaningful short-page spacing and internal scrolling; this surface does not own authentication or external-control overlays. Retain incoming short/long wide/narrow evidence without claiming new scrolling or hidden-utility lifecycle proof. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
        "feedbackId": "feedback-6cd22170afadd013da2f06d3",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/navigation-and-settings-ownership.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "5114705d7f6a6920b3d0431ea360600ab5a4dc1f7872c13288ca9f902f79887e",
          "judgment": "Preserve this surface's recorded target: One Settings document scroll owner, 48px bottom clearance, natural card height and stable shell/sidebar. All five owner-enumerated files match incoming, including the owning placement contract. The current philosophy retains fixed parent bounds, meaningful short-page spacing and internal scrolling; this surface does not own authentication or external-control overlays. Retain incoming short/long wide/narrow evidence without claiming new scrolling or hidden-utility lifecycle proof. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-profile-cover",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
      "component": "ProfileCoverSurface",
      "package": "@peers-touch/ui-composite/profile",
      "exportFile": "packages/ui/composite/src/profile/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/profile/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/ProfileCoverPrototype.tsx",
        "symbol": "ProfileCoverPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/AccountSection.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/ProfileCoverPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/HeaderCoverPresentation.tsx",
        "symbol": "HeaderCoverPresentation",
        "entryChain": [
          "apps/desktop/src/components/settings/AccountTab.tsx",
          "apps/desktop/src/components/settings/HeaderCoverPresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-profile-cover",
        "sc-account-banner",
        "sk-banner"
      ],
      "feedback": {
        "id": "feedback-787f171cff434170549c0c11",
        "revision": 25,
        "request": "Restore retained exact geometry at the shared desktop-profile-cover owner.",
        "requestRef": "/tmp/pt-pr198-checks-20261206/review/exact-geometry-current/owner-resolution.md",
        "review": {
          "sourceDigest": "4ba29163cdf3bc043eff8ba13544a1892696bcc125b6ebf18175afc5b218fc2a",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Actual shared renderer and nested-control bounds were inspected in both themes.\nRetain the accepted rounded 12px cover frame and restore the inner action right/bottom12, measured relative to that actual frame.\nShared AvatarEdit retains 6px placement, touch-to-focus and keyboard/FilePicker delegation;\nits retained 3px/240ms reveal is a component role, leaving global fast motion unchanged.\nThis follows the independent exact-value review and the active original corner geometry.\nThe after rendered evidence verifies the restored values.\nThis is Agent admission for scoped preservation, not user acceptance or native Account delivery."
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Actual shared renderer and nested-control bounds were inspected in both themes.\nRetain the accepted rounded 12px cover frame and restore the inner action right/bottom12, measured relative to that actual frame.\nShared AvatarEdit retains 6px placement, touch-to-focus and keyboard/FilePicker delegation;\nits retained 3px/240ms reveal is a component role, leaving global fast motion unchanged.\nThis follows the independent exact-value review and the active original corner geometry.\nThe after rendered evidence verifies the restored values.\nThis is Agent admission for scoped preservation, not user acceptance or native Account delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "4ba29163cdf3bc043eff8ba13544a1892696bcc125b6ebf18175afc5b218fc2a",
        "feedbackId": "feedback-787f171cff434170549c0c11",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/client/common/ui-identity/interaction.md"
          ],
          "sourceDigest": "4ce53d80f6f5e31727b8d6bef7631d9b4e709de3edd60b9854d8c44f17378f3b",
          "judgment": "Preserve this surface's recorded target: Actual shared renderer and nested-control bounds were inspected in both themes.\nRetain the accepted rounded 12px cover frame and restore the inner action right/bottom12, measured relative to that actual frame.\nShared AvatarEdit retains 6px placement, touch-to-focus and keyboard/FilePicker delegation;\nits retained 3px/240ms reveal is a component role, leaving global fast motion unchanged.\nThis follows the independent exact-value review and the active original corner geometry.\nThe after rendered evidence verifies the restored values.\nThis is Agent admission for scoped preservation, not user acceptance or native Account delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-lark-binding",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/lark/experience-contract.md",
      "component": "LarkBindingSurface",
      "package": "@peers-touch/ui-composite/channels",
      "exportFile": "packages/ui/composite/src/channels/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/channels/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/LarkBindingPrototype.tsx",
        "symbol": "LarkBindingPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/ChannelsSections.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/LarkBindingPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/channels/ChannelProvisioningPanel.tsx",
        "symbol": "ChannelProvisioningPanel",
        "entryChain": [
          "apps/desktop/src/components/settings/channels/LarkChannelsSettings.tsx",
          "apps/desktop/src/components/settings/channels/ChannelManagementPanels.tsx",
          "apps/desktop/src/components/settings/channels/ChannelProvisioningPanel.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-lark-binding"
      ],
      "feedback": {
        "id": "feedback-489306006ad3e9e835b55f35",
        "revision": 92,
        "request": "Preserve explicit QR dismissal when the same pending login request supplies a late QR.",
        "requestRef": "/tmp/pt-pr198-checks-20261206/review/final-source-delta/analysis.md",
        "review": {
          "sourceDigest": "c0010ce51cfff605a7b539c6b4ad3f37e2c5c24c8867efbed1814ac5ee3d61b8",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "The sole shared presentation change narrows the help key in the non-pending form branch to account_loadingHelp. This preserves exactly the same strings, pending companion, dismissal, focus, QR phase, 480px Dialog and silent saved-account restore. Both actual TypeScript projects pass. Current 1280px and 760px rendered pending/dismiss/reopen checks retain the original host fixture and production renderer. This admits the exact type-only correction under the existing experience contract and philosophy; it is not native or real-account delivery proof."
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: The sole shared presentation change narrows the help key in the non-pending form branch to account_loadingHelp. This preserves exactly the same strings, pending companion, dismissal, focus, QR phase, 480px Dialog and silent saved-account restore. Both actual TypeScript projects pass. Current 1280px and 760px rendered pending/dismiss/reopen checks retain the original host fixture and production renderer. This admits the exact type-only correction under the existing experience contract and philosophy; it is not native or real-account delivery proof.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "c0010ce51cfff605a7b539c6b4ad3f37e2c5c24c8867efbed1814ac5ee3d61b8",
        "feedbackId": "feedback-489306006ad3e9e835b55f35",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/lark/experience-contract.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "f32be750a9399d7fcc1ddb0186003ccd7ba31d30b29f7197d9caed0996de9186",
          "judgment": "Preserve this surface's recorded target: The sole shared presentation change narrows the help key in the non-pending form branch to account_loadingHelp. This preserves exactly the same strings, pending companion, dismissal, focus, QR phase, 480px Dialog and silent saved-account restore. Both actual TypeScript projects pass. Current 1280px and 760px rendered pending/dismiss/reopen checks retain the original host fixture and production renderer. This admits the exact type-only correction under the existing experience contract and philosophy; it is not native or real-account delivery proof.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-computer-use",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md",
      "component": "ComputerUseSurface",
      "package": "@peers-touch/ui-composite/computer-use",
      "exportFile": "packages/ui/composite/src/computer-use/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/computer-use/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/desktop/shell/src/computer-use/ComputerUsePrototypeSurface.tsx",
        "symbol": "ComputerUsePrototypeSurface",
        "entryChain": [
          "packages/prototypes/desktop/shell/src/computer-use/ComputerUsePrototypeScene.tsx",
          "packages/prototypes/desktop/shell/src/computer-use/ComputerUsePrototypeSurface.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/computer-use/ComputerUseSurfaceHost.tsx",
        "symbol": "ComputerUseSurfaceHost",
        "entryChain": [
          "apps/desktop/src/components/agent/computer-use/ComputerUseWindowEntry.tsx",
          "apps/desktop/src/components/agent/computer-use/ComputerUseSurfaceHost.tsx"
        ],
        "resources": [
          "apps/desktop/src/services/computerUseControl.ts",
          "apps/desktop/src/main.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-computer-"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: 当前原型的共享呈现、样式、菜单和适配器逐文件等于 HEAD。依赖摘要中的两处变化是迟到业务响应的会话边界修复：已关闭的 Lark Dialog 不再重新发起强制登录，旧话题文件结果不再影响新话题。已查看本轮 light 与 dark 长标题截图，并在本 worktree 的 Portal 执行原有草稿保留、镜像隐藏恢复、失效清图、角标键盘与菜单动作。外部应用仍为主体，状态与动作按需展开，隐藏镜像不取消任务；呈现目标无需改变。该放行仅恢复当前依赖摘要，不代表原生 Journey、Lark 登录或正式验收通过。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "eb95fce93569b5815918aa1f39e793a4ca6aa4c75f75d0bbd34d49ddd7a591b5",
        "feedbackId": "feedback-d16b40b6e20984de2454b47c",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "1c9067a843c8039fe879908a4238b23540ff7439173fb271976c168864156cf4",
          "judgment": "Preserve this surface's recorded target: 当前原型的共享呈现、样式、菜单和适配器逐文件等于 HEAD。依赖摘要中的两处变化是迟到业务响应的会话边界修复：已关闭的 Lark Dialog 不再重新发起强制登录，旧话题文件结果不再影响新话题。已查看本轮 light 与 dark 长标题截图，并在本 worktree 的 Portal 执行原有草稿保留、镜像隐藏恢复、失效清图、角标键盘与菜单动作。外部应用仍为主体，状态与动作按需展开，隐藏镜像不取消任务；呈现目标无需改变。该放行仅恢复当前依赖摘要，不代表原生 Journey、Lark 登录或正式验收通过。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-d16b40b6e20984de2454b47c",
        "revision": 135,
        "request": "合入审查修复迟到业务响应，保持现有 Computer Use 完整呈现",
        "requestRef": "review:pr198-current-ui-retirement-20261206",
        "review": {
          "sourceDigest": "eb95fce93569b5815918aa1f39e793a4ca6aa4c75f75d0bbd34d49ddd7a591b5",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "当前原型的共享呈现、样式、菜单和适配器逐文件等于 HEAD。依赖摘要中的两处变化是迟到业务响应的会话边界修复：已关闭的 Lark Dialog 不再重新发起强制登录，旧话题文件结果不再影响新话题。已查看本轮 light 与 dark 长标题截图，并在本 worktree 的 Portal 执行原有草稿保留、镜像隐藏恢复、失效清图、角标键盘与菜单动作。外部应用仍为主体，状态与动作按需展开，隐藏镜像不取消任务；呈现目标无需改变。该放行仅恢复当前依赖摘要，不代表原生 Journey、Lark 登录或正式验收通过。"
        }
      }
    },
    {
      "id": "desktop-auth",
      "prototypeId": "desktop-shell",
      "contract": "docs/client/common/ui-identity/modules/auth/desktop.md",
      "component": "AuthSurface",
      "package": "@peers-touch/ui-composite/auth",
      "exportFile": "packages/ui/composite/src/auth/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/auth/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/desktop/shell/src/auth/AuthPrototypeSurface.tsx",
        "symbol": "AuthPrototypeSurface",
        "entryChain": [
          "packages/prototypes/desktop/shell/src/OAuthLoginPrototype.tsx",
          "packages/prototypes/desktop/shell/src/auth/AuthPrototypeSurface.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/pages/login/LoginPage.tsx",
        "symbol": "LoginPage",
        "entryChain": [
          "apps/desktop/src/views/OnboardingView.tsx",
          "apps/desktop/src/pages/login/LoginPage.tsx"
        ],
        "allowedSlotTags": [],
        "resources": [
          "apps/desktop/index.html",
          "apps/desktop/vite.config.ts",
          "apps/desktop/src/assets/peers-app-icon.png",
          "apps/desktop/src/hooks/useWindowSurface.ts",
          "apps/desktop/src-tauri/src/application/window_sizing.rs",
          "apps/desktop/src-tauri/src/application/window_frame.rs",
          "apps/desktop/src-tauri/src/application/window_presentation.rs"
        ]
      },
      "protectedClasses": [
        "ptc-auth-",
        "pt-auth-",
        "pt-station-panel"
      ],
      "feedback": {
        "id": "feedback-914e1ddbf7d390a175c52870",
        "revision": 109,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-auth",
        "review": {
          "sourceDigest": "85d5d62191d8f6c3f395bd6d30b3422a9ddd6d16dc36c67727c35f7425ec72b7",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Account-gate Auth uses a fixed 96x96 original icon anchor and token contour, shared full-bleed surface, stable method/PIN/Station states and reachable footer; motion-loading retains its separate centered live veil. AuthSurface, auth.css, auth.types, authCopy and prototype adapter match ours, not the older incoming layout. Incoming resources for window_sizing/frame/presentation and bootSurface are preserved and reviewed as native/loading dependencies, not original prototype screenshots. Current docs/client/common/ui-identity/modules/auth/desktop.md requires 96px and token contour; desktop_oauth_native_e2e.py:88-141 validates 96px, top64 and intermediate stability. Requirement-change decision: preserve original incoming 26-case run with one FAIL in test_auth_layout_accepts_the_original_centered_logo_and_shared_edges, log /tmp/pt-wrapper-master-checkpoint/focused-original-baselines/baseline-3.log. Parent reports ours29/current29 PASS; this reviewer did not rerun them and does not claim all-parent auth standards equivalent. Original old-size fixture acceptance is superseded by current owning 96px/contour contract. Separate desktop_loading_motion.py measures the 76px painted tile inside the transparent margins of the 96px PNG; that oracle is not weakened or reinterpreted as Auth DOM dimensions. Native window paint, motion, dragging and current merged login journey remain UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Account-gate Auth uses a fixed 96x96 original icon anchor and token contour, shared full-bleed surface, stable method/PIN/Station states and reachable footer; motion-loading retains its separate centered live veil. AuthSurface, auth.css, auth.types, authCopy and prototype adapter match ours, not the older incoming layout. Incoming resources for window_sizing/frame/presentation and bootSurface are preserved and reviewed as native/loading dependencies, not original prototype screenshots. Current docs/client/common/ui-identity/modules/auth/desktop.md requires 96px and token contour; desktop_oauth_native_e2e.py:88-141 validates 96px, top64 and intermediate stability. Requirement-change decision: preserve original incoming 26-case run with one FAIL in test_auth_layout_accepts_the_original_centered_logo_and_shared_edges, log /tmp/pt-wrapper-master-checkpoint/focused-original-baselines/baseline-3.log. Parent reports ours29/current29 PASS; this reviewer did not rerun them and does not claim all-parent auth standards equivalent. Original old-size fixture acceptance is superseded by current owning 96px/contour contract. Separate desktop_loading_motion.py measures the 76px painted tile inside the transparent margins of the 96px PNG; that oracle is not weakened or reinterpreted as Auth DOM dimensions. Native window paint, motion, dragging and current merged login journey remain UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "85d5d62191d8f6c3f395bd6d30b3422a9ddd6d16dc36c67727c35f7425ec72b7",
        "feedbackId": "feedback-914e1ddbf7d390a175c52870",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "54391d548fa101ebbda522fff06df7f3f216db41d1d8dce32b649b9060146629",
          "judgment": "Preserve this surface's recorded target: Account-gate Auth uses a fixed 96x96 original icon anchor and token contour, shared full-bleed surface, stable method/PIN/Station states and reachable footer; motion-loading retains its separate centered live veil. AuthSurface, auth.css, auth.types, authCopy and prototype adapter match ours, not the older incoming layout. Incoming resources for window_sizing/frame/presentation and bootSurface are preserved and reviewed as native/loading dependencies, not original prototype screenshots. Current docs/client/common/ui-identity/modules/auth/desktop.md requires 96px and token contour; desktop_oauth_native_e2e.py:88-141 validates 96px, top64 and intermediate stability. Requirement-change decision: preserve original incoming 26-case run with one FAIL in test_auth_layout_accepts_the_original_centered_logo_and_shared_edges, log /tmp/pt-wrapper-master-checkpoint/focused-original-baselines/baseline-3.log. Parent reports ours29/current29 PASS; this reviewer did not rerun them and does not claim all-parent auth standards equivalent. Original old-size fixture acceptance is superseded by current owning 96px/contour contract. Separate desktop_loading_motion.py measures the 76px painted tile inside the transparent margins of the 96px PNG; that oracle is not weakened or reinterpreted as Auth DOM dimensions. Native window paint, motion, dragging and current merged login journey remain UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-agent-thread",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ThreadConversationSurface",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ThreadPreview.tsx",
        "symbol": "ThreadPreview",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ThreadPreview.tsx"
        ],
        "allowedSlotTags": [
          "MessageBubble"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/portal/views/ThreadPresentation.tsx",
        "symbol": "ThreadPresentation",
        "entryChain": [
          "apps/desktop/src/components/portal/PortalPanel.tsx",
          "apps/desktop/src/components/portal/views/ThreadView.tsx",
          "apps/desktop/src/components/portal/views/ThreadPresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-agent-thread"
      ],
      "feedback": {
        "id": "feedback-5395ecc2f879e05fe0ba7246",
        "revision": 78,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-agent-thread",
        "review": {
          "sourceDigest": "8491c74399feab7ae08b421ea46432d3441562d9594e2b03cdf0afb5e43634ab",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Read-only Thread keeps original message identity and receipt-derived links, shared presentation and host-owned file/open actions. All 21 dedicated dependencies including ThreadConversationSurface, prototype composition, locale and owning Agent contract match incoming. Current philosophy retains one Turn disclosure, visible final output, accessible decisions and evidence-backed file hrefs; no cloned renderer is introduced. Original preview links, copy/export evidence retain original provenance; seed files do not prove actual filesystem or current native data. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Read-only Thread keeps original message identity and receipt-derived links, shared presentation and host-owned file/open actions. All 21 dedicated dependencies including ThreadConversationSurface, prototype composition, locale and owning Agent contract match incoming. Current philosophy retains one Turn disclosure, visible final output, accessible decisions and evidence-backed file hrefs; no cloned renderer is introduced. Original preview links, copy/export evidence retain original provenance; seed files do not prove actual filesystem or current native data. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "8491c74399feab7ae08b421ea46432d3441562d9594e2b03cdf0afb5e43634ab",
        "feedbackId": "feedback-5395ecc2f879e05fe0ba7246",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: Read-only Thread keeps original message identity and receipt-derived links, shared presentation and host-owned file/open actions. All 21 dedicated dependencies including ThreadConversationSurface, prototype composition, locale and owning Agent contract match incoming. Current philosophy retains one Turn disclosure, visible final output, accessible decisions and evidence-backed file hrefs; no cloned renderer is introduced. Original preview links, copy/export evidence retain original provenance; seed files do not prove actual filesystem or current native data. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-global-search",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/search-experience-contract.md",
      "component": "GlobalSearchSurface",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/search/",
        "packages/ui/composite/src/hooks.ts",
        "packages/ui/composite/src/i18n.ts"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/search/GlobalSearchOverlay.tsx",
        "symbol": "GlobalSearchOverlay",
        "entryChain": [
          "packages/prototypes/shared/ui-system/DesignDirections.tsx",
          "packages/prototypes/shared/ui-system/search/GlobalSearchOverlay.tsx"
        ],
        "allowedSlotTags": [
          "Icon"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/search/SearchOverlay.tsx",
        "symbol": "SearchOverlay",
        "entryChain": [
          "apps/desktop/src/views/ReadyView.tsx",
          "apps/desktop/src/components/search/SearchHost.tsx",
          "apps/desktop/src/components/search/SearchOverlay.tsx"
        ],
        "allowedSlotTags": [
          "Icon",
          "SearchResultMeta"
        ]
      },
      "protectedClasses": [
        "ptc-",
        "pt-search-",
        "sk-search-"
      ],
      "feedback": {
        "id": "feedback-7f965a01a36669630395afe3",
        "revision": 164,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-global-search",
        "review": {
          "sourceDigest": "afe58d87a58e754a3d5ac75aec97003e3899060a5b68f0c58767b53cc0c04077",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Preserve one temporary Shell search overlay: retained draft/results, compact metadata, classified sources, keyboard selection, explicit empty/error and original navigation. All 62 dedicated files match incoming. Owning contract requires a viewport-bounded stable panel and qualified native reads. Philosophy retains no permanent footer/Refresh, concrete recovery and compact single-owner metadata; inherited Lark/Network/Settings preview dependencies are not substituted for Search business evidence. No new Search query, read-scope, expiry, permission or native destination result is claimed. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Preserve one temporary Shell search overlay: retained draft/results, compact metadata, classified sources, keyboard selection, explicit empty/error and original navigation. All 62 dedicated files match incoming. Owning contract requires a viewport-bounded stable panel and qualified native reads. Philosophy retains no permanent footer/Refresh, concrete recovery and compact single-owner metadata; inherited Lark/Network/Settings preview dependencies are not substituted for Search business evidence. No new Search query, read-scope, expiry, permission or native destination result is claimed. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "afe58d87a58e754a3d5ac75aec97003e3899060a5b68f0c58767b53cc0c04077",
        "feedbackId": "feedback-7f965a01a36669630395afe3",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/search-experience-contract.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "20b7a4f9ba5f3cca0c11e4157c9f431e8aa910a5eded612da18f61e674af60c2",
          "judgment": "Preserve this surface's recorded target: Preserve one temporary Shell search overlay: retained draft/results, compact metadata, classified sources, keyboard selection, explicit empty/error and original navigation. All 62 dedicated files match incoming. Owning contract requires a viewport-bounded stable panel and qualified native reads. Philosophy retains no permanent footer/Refresh, concrete recovery and compact single-owner metadata; inherited Lark/Network/Settings preview dependencies are not substituted for Search business evidence. No new Search query, read-scope, expiry, permission or native destination result is claimed. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-chat-text-editor",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/chat-layout-contract.md",
      "component": "ChatTextEditorSurface",
      "package": "@peers-touch/ui-composite/chat",
      "exportFile": "packages/ui/composite/src/chat/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/chat/ChatTextEditorSurface.tsx",
        "packages/ui/composite/src/chat/chat-text-editor.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/chat/ChatTextEditor.tsx",
        "symbol": "ChatTextEditor",
        "entryChain": [
          "packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx",
          "packages/prototypes/shared/ui-system/chat/ChatTextEditor.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/chat/ChatTextEditor.tsx",
        "symbol": "ChatTextEditor",
        "entryChain": [
          "apps/desktop/src/components/chat/ChatDetailPanel.tsx",
          "apps/desktop/src/components/chat/ChatTextEditor.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-chat-text"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Read and edit share the same text slot, font and dimensions; Escape cancels without blur-save, long drafts scroll internally, header rename remains removed. All five dedicated files match incoming. Public inline-edit fields and IconButton retain the current Chat contract; current philosophy requires stable adjacent metadata and no second focus/border implementation. Retain original read/edit evidence; no new persistence, permission or native save result. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "7e216796c9db2272489d36b99ac4ead53ee8733354f21381131939a2ef765406",
        "feedbackId": "feedback-625e4732114360da152aab00",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/chat-layout-contract.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "a0e9c6191400fe11d0992d29430fa3ae503e35c9c3c0e89a52dc5cb61963d9db",
          "judgment": "Preserve this surface's recorded target: Read and edit share the same text slot, font and dimensions; Escape cancels without blur-save, long drafts scroll internally, header rename remains removed. All five dedicated files match incoming. Public inline-edit fields and IconButton retain the current Chat contract; current philosophy requires stable adjacent metadata and no second focus/border implementation. Retain original read/edit evidence; no new persistence, permission or native save result. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-625e4732114360da152aab00",
        "revision": 34,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-chat-text-editor",
        "review": {
          "sourceDigest": "7e216796c9db2272489d36b99ac4ead53ee8733354f21381131939a2ef765406",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Read and edit share the same text slot, font and dimensions; Escape cancels without blur-save, long drafts scroll internally, header rename remains removed. All five dedicated files match incoming. Public inline-edit fields and IconButton retain the current Chat contract; current philosophy requires stable adjacent metadata and no second focus/border implementation. Retain original read/edit evidence; no new persistence, permission or native save result. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      }
    },
    {
      "id": "desktop-chat-leaf-frame",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md",
      "component": "ChatLeafSurface",
      "package": "@peers-touch/ui-composite/chat",
      "exportFile": "packages/ui/composite/src/chat/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/chat/ChatLeafSurface.tsx",
        "packages/ui/composite/src/chat/chat-leaf.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/chat/ChatLeafFrame.tsx",
        "symbol": "ChatLeafFrame",
        "entryChain": [
          "packages/prototypes/shared/ui-system/chat/ConversationView.tsx",
          "packages/prototypes/shared/ui-system/chat/ChatLeafFrame.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/chat/ChatLeafFrame.tsx",
        "symbol": "ChatLeafFrame",
        "entryChain": [
          "apps/desktop/src/pages/SocialChatPage.tsx",
          "apps/desktop/src/components/chat/ChatLeafFrame.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-chat-leaf"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: The shared leaf fills or docks inside its original work bay, with one continuous neutral boundary and preserved parent draft/focus. All five dedicated files match incoming, including drawer-assembly contract. Current philosophy distinguishes this structural divider from forbidden decorative frames and keeps same-bay space allocation/covered-parent input policy. Original frame evidence is inherited; no new native drag, motion or parent lifecycle verification. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
        "feedbackId": "feedback-a5ba8add46ffb2231ff40e66",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "2e0e291514c3b9c753b473e93139759dba97b2e1832c4f305c3e1a89aeecacd5",
          "judgment": "Preserve this surface's recorded target: The shared leaf fills or docks inside its original work bay, with one continuous neutral boundary and preserved parent draft/focus. All five dedicated files match incoming, including drawer-assembly contract. Current philosophy distinguishes this structural divider from forbidden decorative frames and keeps same-bay space allocation/covered-parent input policy. Original frame evidence is inherited; no new native drag, motion or parent lifecycle verification. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-a5ba8add46ffb2231ff40e66",
        "revision": 35,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-chat-leaf-frame",
        "review": {
          "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "The shared leaf fills or docks inside its original work bay, with one continuous neutral boundary and preserved parent draft/focus. All five dedicated files match incoming, including drawer-assembly contract. Current philosophy distinguishes this structural divider from forbidden decorative frames and keeps same-bay space allocation/covered-parent input policy. Original frame evidence is inherited; no new native drag, motion or parent lifecycle verification. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      }
    },
    {
      "id": "desktop-agent-request-index",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ConversationIndex",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/conversation-index.tsx",
        "packages/ui/web/src/conversation-index.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/RequestIndex.tsx",
        "symbol": "RequestIndex",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/RequestIndex.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/chat/RequestIndex.tsx",
        "symbol": "RequestIndex",
        "entryChain": [
          "apps/desktop/src/pages/ChatPage.tsx",
          "apps/desktop/src/components/chat/RequestIndex.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-conversation-index"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-35fbfdc81ca63addd6b6f441",
        "revision": 77,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-agent-request-index",
        "review": {
          "sourceDigest": "13b12a6cac6a257e6b147ea8b5e18075bde7a0e482c586b598a84c3c913585bb",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Current RequestIndex renders the bounded shared rail/list; keyboard navigation locates the second request.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery."
        }
      },
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Current RequestIndex renders the bounded shared rail/list; keyboard navigation locates the second request.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "13b12a6cac6a257e6b147ea8b5e18075bde7a0e482c586b598a84c3c913585bb",
        "feedbackId": "feedback-35fbfdc81ca63addd6b6f441",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: Current RequestIndex renders the bounded shared rail/list; keyboard navigation locates the second request.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-agent-browser",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "BrowserSurface",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/browser-surface.tsx",
        "packages/ui/web/src/browser-surface.css",
        "packages/ui/web/src/browser-address.ts"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/workbench/docks/BrowserDock.tsx",
        "symbol": "BrowserDock",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/workbench/Workbench.tsx",
          "packages/prototypes/shared/ui-system/agent/workbench/docks/BrowserDock.tsx"
        ],
        "allowedSlotTags": [
          "BrowserPreview"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/workbench/browser/BrowserDock.tsx",
        "symbol": "BrowserPanel",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/WorkbenchPanel.tsx",
          "apps/desktop/src/components/agent/workbench/browser/BrowserDock.tsx"
        ],
        "allowedSlotTags": [
          "BrowserPanel",
          "BrowserViewport"
        ]
      },
      "protectedClasses": [
        "pt-browser-surface",
        "wb-browser__",
        "pa-wb-browser"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-e3889a60cf84b819cba60bd1",
        "revision": 43,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-agent-browser",
        "review": {
          "sourceDigest": "369afb52ed9f1d472f5a9627bd15825083b8d1920af6f677283a8bd57aa846af",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "An empty address stays empty; Enter submits address/search, per-tab drafts stay host-owned, normal back/forward/reload remain visible. Dedicated Browser source/CSS/state/prototype/fields match incoming. The changed IconButton forwarding only affects explicitly non-control appearance; every BrowserSurface invocation omits it and Button resolves control in both parents. Export changes do not replace BrowserSurface. No address, tab, focus or callback logic changed. Use original browser-preview evidence only; current native page/CDP/history behavior remains UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      },
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: An empty address stays empty; Enter submits address/search, per-tab drafts stay host-owned, normal back/forward/reload remain visible. Dedicated Browser source/CSS/state/prototype/fields match incoming. The changed IconButton forwarding only affects explicitly non-control appearance; every BrowserSurface invocation omits it and Button resolves control in both parents. Export changes do not replace BrowserSurface. No address, tab, focus or callback logic changed. Use original browser-preview evidence only; current native page/CDP/history behavior remains UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "369afb52ed9f1d472f5a9627bd15825083b8d1920af6f677283a8bd57aa846af",
        "feedbackId": "feedback-e3889a60cf84b819cba60bd1",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: An empty address stays empty; Enter submits address/search, per-tab drafts stay host-owned, normal back/forward/reload remain visible. Dedicated Browser source/CSS/state/prototype/fields match incoming. The changed IconButton forwarding only affects explicitly non-control appearance; every BrowserSurface invocation omits it and Button resolves control in both parents. Export changes do not replace BrowserSurface. No address, tab, focus or callback logic changed. Use original browser-preview evidence only; current native page/CDP/history behavior remains UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-agent-command-suggestions",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "AgentCommandSuggestions",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/command-suggestions.tsx",
        "packages/ui/web/src/command-suggestions.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/CommandSuggestions.tsx",
        "symbol": "CommandSuggestions",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/Composer.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/CommandSuggestions.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/AgentCommandPalette.tsx",
        "symbol": "AgentCommandPalette",
        "entryChain": [
          "apps/desktop/src/components/ChatInput.tsx",
          "apps/desktop/src/components/agent/AgentCommandPalette.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-command-suggestion"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-5ecf5e3701c3c23ec2abacc2",
        "revision": 40,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-agent-command-suggestions",
        "review": {
          "sourceDigest": "c57a98fc379a63f40edf8c1e896fa6a4e675d0278b2e37ccd5ac5443f85cf69e",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Bare slash, paths and unknown commands retain bytes and focus; only a nonempty matching prefix opens suggestions. All four rendered/contract files match incoming; only the aggregate export file changes unrelated feedback exports. Current philosophy forbids selecting a capability or deleting slash merely by showing suggestions. Original prefix/dismissal/keyboard evidence is inherited; current native command execution is outside this admission. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      },
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Bare slash, paths and unknown commands retain bytes and focus; only a nonempty matching prefix opens suggestions. All four rendered/contract files match incoming; only the aggregate export file changes unrelated feedback exports. Current philosophy forbids selecting a capability or deleting slash merely by showing suggestions. Original prefix/dismissal/keyboard evidence is inherited; current native command execution is outside this admission. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "c57a98fc379a63f40edf8c1e896fa6a4e675d0278b2e37ccd5ac5443f85cf69e",
        "feedbackId": "feedback-5ecf5e3701c3c23ec2abacc2",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: Bare slash, paths and unknown commands retain bytes and focus; only a nonempty matching prefix opens suggestions. All four rendered/contract files match incoming; only the aggregate export file changes unrelated feedback exports. Current philosophy forbids selecting a capability or deleting slash merely by showing suggestions. Original prefix/dismissal/keyboard evidence is inherited; current native command execution is outside this admission. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-network",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
      "component": "NetworkSurface",
      "package": "@peers-touch/ui-composite/network",
      "exportFile": "packages/ui/composite/src/network/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/network/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/NetworkPrototype.tsx",
        "symbol": "NetworkPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/SettingsFeature.tsx",
          "packages/prototypes/shared/ui-system/settings/NetworkPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/NetworkSettings.tsx",
        "symbol": "NetworkSettings",
        "entryChain": [
          "apps/desktop/src/pages/SettingsPage.tsx",
          "apps/desktop/src/components/settings/NetworkSettings.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-network"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Read-only Station, connection and federation groups keep independent loading/empty/error/stale states, actual-route origin and aligned expandable rows; no Refresh or management actions. All ten dedicated files match incoming. Current philosophy and contract agree on body-sized federation text, same-line arrow/name/status, unique spacing owner and retained same-scope content during refresh. Prototype copy/expand/layout evidence does not prove native projection, identity isolation, reconnect or federation health. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "b4251bf55f557638abaf981d74e8f9367f8791f0156ca34b46cf0c74aaf9e380",
        "feedbackId": "feedback-e0f6f07d4c3ed5f95e961bf7",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "788a5ddd0730a49f419365ae698715b04a33e817f3636e7d4ccc3e9c38c069c7",
          "judgment": "Preserve this surface's recorded target: Read-only Station, connection and federation groups keep independent loading/empty/error/stale states, actual-route origin and aligned expandable rows; no Refresh or management actions. All ten dedicated files match incoming. Current philosophy and contract agree on body-sized federation text, same-line arrow/name/status, unique spacing owner and retained same-scope content during refresh. Prototype copy/expand/layout evidence does not prove native projection, identity isolation, reconnect or federation health. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-e0f6f07d4c3ed5f95e961bf7",
        "revision": 20,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-network",
        "review": {
          "sourceDigest": "b4251bf55f557638abaf981d74e8f9367f8791f0156ca34b46cf0c74aaf9e380",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Read-only Station, connection and federation groups keep independent loading/empty/error/stale states, actual-route origin and aligned expandable rows; no Refresh or management actions. All ten dedicated files match incoming. Current philosophy and contract agree on body-sized federation text, same-line arrow/name/status, unique spacing owner and retained same-scope content during refresh. Prototype copy/expand/layout evidence does not prove native projection, identity isolation, reconnect or federation health. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      }
    },
    {
      "id": "desktop-public-profile",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md",
      "component": "PublicProfileSurface",
      "package": "@peers-touch/ui-composite/account",
      "exportFile": "packages/ui/composite/src/account/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/account/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/PublicProfilePrototype.tsx",
        "symbol": "PublicProfilePrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/AccountSection.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/PublicProfilePrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/PublicProfilePresentation.tsx",
        "symbol": "PublicProfilePresentation",
        "entryChain": [
          "apps/desktop/src/components/settings/AccountTab.tsx",
          "apps/desktop/src/components/settings/PublicProfilePresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-public-profile"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Compact shared Name/Region/Timezone, full-width three-row Bio, one Links title/add action and right-side deletion; no redundant empty paragraph. All seven dedicated files match incoming. Current philosophy preserves intent-only AvatarEdit and fixed field dimensions; existing optional Region/Timezone and native draft/save owners are not changed. Original 1360/390 preview references remain inherited, not opened in this review; current autosave/native upload is UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
        "feedbackId": "feedback-58ed578cbc963cc4e81cfc26",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "a00f8cae55c8b218cd63db942b8d628d9d337f08e1874484cfad29dcc78527ae",
          "judgment": "Preserve this surface's recorded target: Compact shared Name/Region/Timezone, full-width three-row Bio, one Links title/add action and right-side deletion; no redundant empty paragraph. All seven dedicated files match incoming. Current philosophy preserves intent-only AvatarEdit and fixed field dimensions; existing optional Region/Timezone and native draft/save owners are not changed. Original 1360/390 preview references remain inherited, not opened in this review; current autosave/native upload is UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-58ed578cbc963cc4e81cfc26",
        "revision": 29,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-public-profile",
        "review": {
          "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Compact shared Name/Region/Timezone, full-width three-row Bio, one Links title/add action and right-side deletion; no redundant empty paragraph. All seven dedicated files match incoming. Current philosophy preserves intent-only AvatarEdit and fixed field dimensions; existing optional Region/Timezone and native draft/save owners are not changed. Original 1360/390 preview references remain inherited, not opened in this review; current autosave/native upload is UNPROVEN. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      }
    },
    {
      "id": "desktop-bots",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/bot/integration.md",
      "component": "BotsSurface",
      "package": "@peers-touch/ui-composite/bots",
      "exportFile": "packages/ui/composite/src/bots/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/bots/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/BotsPrototype.tsx",
        "symbol": "BotsPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/ChannelsSections.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/BotsPrototype.tsx"
        ],
        "allowedSlotTags": [
          "AgentAvatar",
          "FilePickButton",
          "Icon"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/BotsSettings.tsx",
        "symbol": "BotsSettings",
        "entryChain": [
          "apps/desktop/src/modules/bots.ts",
          "apps/desktop/src/components/settings/BotsSettings.tsx"
        ],
        "allowedSlotTags": [
          "BotAvatar",
          "UserSquareAvatar"
        ]
      },
      "protectedClasses": [
        "ptc-bots",
        "sc-bots",
        "sk-bot"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Actual shared renderer and nested-control bounds were inspected in both themes.\nRetain the 10px/12px curl inset and 6%-ink hairline at BotsSurface; masked-secret and actual ingress semantics are unchanged.\nShared AvatarEdit retains 6px placement, touch-to-focus and keyboard/FilePicker delegation;\nits retained 3px/240ms reveal is a component role, leaving global fast motion unchanged.\nThis follows the independent exact-value review and the active original corner geometry.\nThe after rendered evidence verifies the restored values.\nThis is Agent admission for scoped preservation, not user acceptance or native Account delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "d333f89fa55064792db90ee33e0c353c5acedf9928bb75f415ab25701baed80b",
        "feedbackId": "feedback-e753abcbc5db4147aa162001",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/bot/integration.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "fac0fbbd94d9fcd7f2f47ed76b1755ae6241fecdf7daed1466caa1bcb15c9b6b",
          "judgment": "Preserve this surface's recorded target: Actual shared renderer and nested-control bounds were inspected in both themes.\nRetain the 10px/12px curl inset and 6%-ink hairline at BotsSurface; masked-secret and actual ingress semantics are unchanged.\nShared AvatarEdit retains 6px placement, touch-to-focus and keyboard/FilePicker delegation;\nits retained 3px/240ms reveal is a component role, leaving global fast motion unchanged.\nThis follows the independent exact-value review and the active original corner geometry.\nThe after rendered evidence verifies the restored values.\nThis is Agent admission for scoped preservation, not user acceptance or native Account delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-e753abcbc5db4147aa162001",
        "revision": 39,
        "request": "Restore retained exact geometry at the shared desktop-bots owner.",
        "requestRef": "/tmp/pt-pr198-checks-20261206/review/exact-geometry-current/owner-resolution.md",
        "review": {
          "sourceDigest": "d333f89fa55064792db90ee33e0c353c5acedf9928bb75f415ab25701baed80b",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Actual shared renderer and nested-control bounds were inspected in both themes.\nRetain the 10px/12px curl inset and 6%-ink hairline at BotsSurface; masked-secret and actual ingress semantics are unchanged.\nShared AvatarEdit retains 6px placement, touch-to-focus and keyboard/FilePicker delegation;\nits retained 3px/240ms reveal is a component role, leaving global fast motion unchanged.\nThis follows the independent exact-value review and the active original corner geometry.\nThe after rendered evidence verifies the restored values.\nThis is Agent admission for scoped preservation, not user acceptance or native Account delivery."
        }
      }
    },
    {
      "id": "desktop-agent-turn-transcript",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "TurnTranscript",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/turn-transcript.tsx",
        "packages/ui/web/src/turn-transcript.css",
        "packages/ui/web/src/layout.tsx",
        "packages/ui/web/src/scrollarea.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/TurnPresentation.tsx",
        "symbol": "TurnPresentation",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/MessageBubble.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/TurnPresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/messages/TurnPresentation.tsx",
        "symbol": "TurnPresentation",
        "entryChain": [
          "apps/desktop/src/components/messages/TurnOrderedReading.tsx",
          "apps/desktop/src/components/messages/TurnPresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-turn-transcript",
        "pt-message-actions"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: One duration/chevron disclosure, structural green divider, final output, actual artifact hrefs and hover actions; copy final answer, export original ordered full Turn. All seven rendered/contract files match incoming; aggregate exports change unrelated feedback exports. TurnTranscript/MessageActions symbols and original source/ordering ownership remain. Current philosophy rejects duplicate Turn record labels and standalone Memory actions. Original copy/export and visual references stay inherited; current native transcript policy is not proven by this admission. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "55ffa10123aea49975611053bbd97419c36ba0a434e01691f17ae7392e6e946a",
        "feedbackId": "feedback-77dbd78b5d55a79f194d6c8f",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: One duration/chevron disclosure, structural green divider, final output, actual artifact hrefs and hover actions; copy final answer, export original ordered full Turn. All seven rendered/contract files match incoming; aggregate exports change unrelated feedback exports. TurnTranscript/MessageActions symbols and original source/ordering ownership remain. Current philosophy rejects duplicate Turn record labels and standalone Memory actions. Original copy/export and visual references stay inherited; current native transcript policy is not proven by this admission. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-77dbd78b5d55a79f194d6c8f",
        "revision": 37,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-agent-turn-transcript",
        "review": {
          "sourceDigest": "55ffa10123aea49975611053bbd97419c36ba0a434e01691f17ae7392e6e946a",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "One duration/chevron disclosure, structural green divider, final output, actual artifact hrefs and hover actions; copy final answer, export original ordered full Turn. All seven rendered/contract files match incoming; aggregate exports change unrelated feedback exports. TurnTranscript/MessageActions symbols and original source/ordering ownership remain. Current philosophy rejects duplicate Turn record labels and standalone Memory actions. Original copy/export and visual references stay inherited; current native transcript policy is not proven by this admission. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      }
    },
    {
      "id": "desktop-agent-composer-model",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ComposerModelPicker",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/composer-model-picker.tsx",
        "packages/ui/web/src/composer-model-picker.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ComposerModelPicker.tsx",
        "symbol": "AgentModelPicker",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/Composer.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ComposerModelPicker.tsx"
        ],
        "allowedSlotTags": [
          "BrandMark"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/composer/ComposerModelPicker.tsx",
        "symbol": "AgentModelPicker",
        "entryChain": [
          "apps/desktop/src/components/ChatInput.tsx",
          "apps/desktop/src/components/composer/ComposerModelPicker.tsx"
        ],
        "allowedSlotTags": [
          "ProviderIcon"
        ]
      },
      "protectedClasses": [
        "pt-composer-model"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Current AgentModelPicker renders inherited selection and shared search; selecting a model preserves the actual provider/model pair.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "23c6f3cf70e3bac68e055f5ed5b4ba28b59436ec5021388a0869b1a0ab0013bb",
        "feedbackId": "feedback-75509e29b799792befb15222",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: Current AgentModelPicker renders inherited selection and shared search; selecting a model preserves the actual provider/model pair.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-75509e29b799792befb15222",
        "revision": 60,
        "request": "Original rendered replacement review reproduces long/narrow model rows overflowing and hiding the selected-mark slot; restore bounded single-line names with intact provider icon/mark at the shared presentation owner.",
        "requestRef": "/tmp/pt-auth-cua-integration/picker-render/second-run/test_narrow_viewport_preserves_icon_mark_and_page_width.png",
        "review": {
          "sourceDigest": "23c6f3cf70e3bac68e055f5ed5b4ba28b59436ec5021388a0869b1a0ab0013bb",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Current AgentModelPicker renders inherited selection and shared search; selecting a model preserves the actual provider/model pair.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery."
        }
      }
    },
    {
      "id": "desktop-agent-composer-resources",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ComposerResourceControls",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/composer-resource-controls.tsx",
        "packages/ui/web/src/composer-resource-controls.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ComposerMenu.tsx",
        "symbol": "ComposerMenu",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/Composer.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ComposerMenu.tsx"
        ],
        "allowedSlotTags": [
          "ComposerResourcePicker",
          "ExtensionPickerDialog"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/composer/ComposerAddMenu.tsx",
        "symbol": "ComposerAddMenu",
        "entryChain": [
          "apps/desktop/src/components/ChatInput.tsx",
          "apps/desktop/src/components/composer/ComposerAddMenu.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-composer-resources",
        "pt-composer-picker",
        "pt-composer-resource-strip",
        "pt-composer-space",
        "pa-addmenu",
        "pa-context-menu"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Current ComposerMenu renders shared resource controls; artifact selection forwards the actual host attachment id.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "07d230190b24a1a2a829ca37306e7ae54c5aa87044cc552797d66e44886e40fb",
        "feedbackId": "feedback-3889ef8993bb66bd22fd24f7",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: Current ComposerMenu renders shared resource controls; artifact selection forwards the actual host attachment id.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-3889ef8993bb66bd22fd24f7",
        "revision": 66,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-agent-composer-resources",
        "review": {
          "sourceDigest": "07d230190b24a1a2a829ca37306e7ae54c5aa87044cc552797d66e44886e40fb",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Current ComposerMenu renders shared resource controls; artifact selection forwards the actual host attachment id.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery."
        }
      }
    },
    {
      "id": "desktop-agent-conversation-tools",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ConversationTools",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/conversation-tools.tsx",
        "packages/ui/web/src/conversation-tools.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/workbench/WorkbenchRail.tsx",
        "symbol": "WorkbenchRail",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/ConversationPane.tsx",
          "packages/prototypes/shared/ui-system/agent/workbench/WorkbenchRail.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/workbench/WorkbenchRail.tsx",
        "symbol": "WorkbenchRail",
        "entryChain": [
          "apps/desktop/src/pages/ChatPage.tsx",
          "apps/desktop/src/components/agent/workbench/WorkbenchRail.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-conversation-tools",
        "pt-conversation-search"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-wrapper-tools-lane-20261205",
        "revision": 61,
        "request": "Keep the existing floating toolbar inside the finite reading region so queue editing controls remain reachable; retain native scrolling and all tools.",
        "requestRef": "integration:computer-use-wrapper-20261205:observed-toolbar-overlap",
        "review": {
          "sourceDigest": "837393862ccf9d1080d95fe15f26c4a981600408a5075c8b73bd8059fabacb52",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Current WorkbenchRail renders shared tools and search; query, result selection and close dispatch through the host intents.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery."
        }
      },
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Current WorkbenchRail renders shared tools and search; query, result selection and close dispatch through the host intents.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "837393862ccf9d1080d95fe15f26c4a981600408a5075c8b73bd8059fabacb52",
        "feedbackId": "feedback-wrapper-tools-lane-20261205",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: Current WorkbenchRail renders shared tools and search; query, result selection and close dispatch through the host intents.\nI inspected settled current light/dark images and the rendered interaction output.\nThe unchanged surface and prototype continue to delegate to the same public owners.\nOnly the transitive shared AvatarEdit geometry changed: retain 6px inset,\nrestore the original component 3px/240ms reveal and reduced-motion policy;\nglobal fast motion remains 100ms. No affected surface geometry or action contract is replaced.\nThe current-source review admits this exact unchanged consumer against those owner corrections.\nThis is scoped Agent admission with real browser rendering, not user confirmation or native delivery.\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-agent-workbench",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "WorkbenchLayout",
      "package": "@peers-touch/ui",
      "exportFile": "packages/ui/web/src/index.ts",
      "presentationRoots": [
        "packages/ui/web/src/workbench-layout.tsx",
        "packages/ui/web/src/workbench-layout.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/workbench/ConversationWorkspace.tsx",
        "symbol": "ConversationWorkspace",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/AgentFeature.tsx",
          "packages/prototypes/shared/ui-system/agent/workbench/ConversationWorkspace.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/workbench/ConversationWorkspace.tsx",
        "symbol": "ConversationWorkspace",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/ConversationRail.tsx",
          "apps/desktop/src/components/agent/workbench/ConversationWorkspace.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "pt-workbench-layout",
        "pt-workbench-reading",
        "pt-workbench-frame"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "feedback-88d0f1ef60d2dcf0944574e1",
        "revision": 41,
        "request": "Refresh the preserved prototype targets against the current merged philosophy and owning contracts; keep bilateral original evidence and requirement changes distinct from current product proof.",
        "requestRef": "agent-review:group2-bilateral-semantic-merge-20261205-final:desktop-agent-workbench",
        "review": {
          "sourceDigest": "78d61cccccd1efee915a5cdf0df05e5395ed5b04d6880b7555617b4a7e22914c",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Conversation and tools share aligned card edges/insets, reserve 520px reading and 260px tools at 804px, otherwise full-width same-frame overlay; all actions remain whole. All four dedicated rendered/contract files match incoming; only unrelated feedback exports change. WorkbenchLayout and ConversationWorkspace remain the same owner and geometry. Current philosophy preserves narrow single-line file/count/action visibility and retained draft/state on fold. Retain original width/fold evidence; new native host render/resize and integration are not claimed. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。"
        }
      },
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Conversation and tools share aligned card edges/insets, reserve 520px reading and 260px tools at 804px, otherwise full-width same-frame overlay; all actions remain whole. All four dedicated rendered/contract files match incoming; only unrelated feedback exports change. WorkbenchLayout and ConversationWorkspace remain the same owner and geometry. Current philosophy preserves narrow single-line file/count/action visibility and retained draft/state on fold. Retain original width/fold evidence; new native host render/resize and integration are not claimed. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "78d61cccccd1efee915a5cdf0df05e5395ed5b04d6880b7555617b4a7e22914c",
        "feedbackId": "feedback-88d0f1ef60d2dcf0944574e1",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "babc6d3f195c8c3c0f0247179ad92c345582e706adf87452de00207432314fc7",
          "judgment": "Preserve this surface's recorded target: Conversation and tools share aligned card edges/insets, reserve 520px reading and 260px tools at 804px, otherwise full-width same-frame overlay; all actions remain whole. All four dedicated rendered/contract files match incoming; only unrelated feedback exports change. WorkbenchLayout and ConversationWorkspace remain the same owner and geometry. Current philosophy preserves narrow single-line file/count/action visibility and retained draft/state on fold. Retain original width/fold evidence; new native host render/resize and integration are not claimed. Prototype admission to permit original-owner production verification only. No current screenshots, GUI interactions, native execution, external integrations, user acceptance or full-merge PASS. All inherited evidence retains its original source and limits. 本次再审只涉及 Computer Use 场景的三视图规则：角标不抢应用主体、macOS 菜单栏显示实际工具、镜像读取同一目标且失效清图。完整原呈现摘要与旧确认一致；以保存的索引字节重算全部哲学引用，与原快照精确一致，证明其他规则没有变化。该新增场景不改变本面的既有呈现合同，复用原证据，当前原生和全量证明仍按各自新运行结果判断。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      }
    },
    {
      "id": "desktop-recovery",
      "prototypeId": "ui-system",
      "contract": "docs/client/desktop/recovery-interaction-contract.md",
      "component": "RecoverySurface",
      "package": "@peers-touch/ui-composite/recovery",
      "exportFile": "packages/ui/composite/src/recovery/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/recovery/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/RecoveryPrototype.tsx",
        "symbol": "RecoveryPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/sections/GeneralSections.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/RecoveryPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/RecoveryPresentation.tsx",
        "symbol": "RecoveryPresentation",
        "entryChain": [
          "apps/desktop/src/components/settings/RecoverySettings.tsx",
          "apps/desktop/src/components/settings/RecoveryPresentation.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-recovery"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "user:owner",
        "request": "按公共规范使用浮层（推荐）",
        "evidence": "/tmp/pt-pr198-checks-20261206/owner-scoped-20261207/recovery-render-3/results.json; viewed recovery-760-light-failure.png and recovery-1200-dark-completed.png; prototype fixtures only, no native encrypted operation proof; user answered the explicit Recovery operation-failure placement question",
        "sourceDigest": "e4300774173416a934fe063c5694b12a7c78a9ac687a4818c9618ec8a1b62e06",
        "feedbackId": "feedback-731364226db778c8f5e1c2bf",
        "prototypeId": "ui-system"
      },
      "feedback": {
        "id": "feedback-731364226db778c8f5e1c2bf",
        "revision": 18,
        "request": "恢复流程的操作失败使用公共右下可关闭浮层，进度和输入校验仍留在控件旁。",
        "requestRef": "user:recovery-floating-feedback-choice",
        "review": {
          "sourceDigest": "e4300774173416a934fe063c5694b12a7c78a9ac687a4818c9618ec8a1b62e06",
          "evidence": "/tmp/pt-pr198-checks-20261206/owner-scoped-20261207/recovery-render-3/results.json; viewed recovery-760-light-failure.png and recovery-1200-dark-completed.png; prototype fixtures only, no native encrypted operation proof",
          "target": "公共右下可关闭浮层呈现操作失败；保留失败草稿、同一备份事实和控件旁进度；关闭、修正和提交完成按原作用域处理。"
        }
      }
    },
    {
      "id": "desktop-cron-toolbar",
      "prototypeId": "cron-toolbar",
      "contract": "docs/client/desktop/cron-toolbar-contract.md",
      "component": "CronToolbarSurface",
      "package": "@peers-touch/ui-composite/cron-toolbar",
      "exportFile": "packages/ui/composite/src/cron-toolbar/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/cron-toolbar/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/settings/sections/CronToolbarPrototype.tsx",
        "symbol": "CronToolbarPrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/settings/CronToolbarDemo.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/CronSection.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/CronToolbarPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/CronToolbar.tsx",
        "symbol": "CronToolbar",
        "entryChain": [
          "apps/desktop/src/components/settings/CronJobsSettings.tsx",
          "apps/desktop/src/components/settings/CronToolbar.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-cron-toolbar"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr198-merged-source-review",
        "request": "Preserve this surface's recorded target: Cron搜索默认收起，在同一工具栏就地展开；删除刷新和重复新增入口，新建只显示quiet加号，保留可访问名称。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance.",
        "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
        "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
        "feedbackId": "feedback-2fea2e0c1c6cf50b3b2e8f76",
        "prototypeId": "cron-toolbar",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/client/common/ui-identity/interaction.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "a7fc6e3de47edcc8bed76919a90345981c398869a65ffb23d09ed59436f49f9d",
          "judgment": "Preserve this surface's recorded target: Cron搜索默认收起，在同一工具栏就地展开；删除刷新和重复新增入口，新建只显示quiet加号，保留可访问名称。\nCurrent source compatibility was reviewed against the two merge parents. The shared controls retain one renderer and the original action owners. The current combined-source observations cover Computer Use controls, AvatarEdit 3px/240ms and reduced motion, cover 12px insets, curl 10px/12px and 6%-ink border, shared confirmation, request navigation, model/resource/tool controls, Agent thread navigation, global search, Network Disclosure, Bots and Lark.\nThe source audit records this surface's changed dependencies and own presentation paths. Unchanged own presentation retains its original behavioral obligations; shared dependency rendering supplies scoped compatibility evidence. New Recovery presentation follows the user's floating-failure choice. This Agent admission does not assert a rerun of this surface's complete business Journey, real account operations, native input or formal Acceptance."
        }
      },
      "feedback": {
        "id": "feedback-2fea2e0c1c6cf50b3b2e8f76",
        "revision": 11,
        "request": "Cron搜索默认收起，在同一工具栏就地展开；删除刷新和重复新增入口，新建只显示quiet加号，保留可访问名称。",
        "requestRef": "user:cron-inline-search-plus-only-20261206",
        "review": {
          "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
          "evidence": ".local/evidence/pr198-scoped-20261207/surface-admission-before.json retains both historical evidence sources and their old source digests; .local/evidence/pr198-scoped-20261207/cua-render/results.json; .local/evidence/pr198-scoped-20261207/geometry-render/observations.json; .local/evidence/pr198-scoped-20261207/consumer-render/observations.json; .local/evidence/pr198-scoped-20261207/agent-thread-render/results.json; .local/evidence/pr198-scoped-20261207/portal-render-final/evidence.json; viewed .local/evidence/pr198-scoped-20261207/merged-render-sheet-1.png and merged-render-sheet-2.png, Recovery failure/completion and CUA mirror. Scope: current shared rendering and source compatibility only. Full/native business Journeys remain UNPROVEN.",
          "target": "Cron搜索默认收起，在同一工具栏就地展开；删除刷新和重复新增入口，新建只显示quiet加号，保留可访问名称。"
        }
      }
    }
  ]
}
```

检查入口：`node tooling/scripts/review/ui-surface-authority.mjs context <目标路径>`、
`digest`、`verify`。本地 review 和 CI 的 `review/run.sh` 使用同一守卫。
本节覆盖 Desktop 完整 Search、Agent 请求导航、命令候选、Browser 和详情/线程的外框呈现；后者仅约束外框，
不声称覆盖其内部业务内容。其余界面须逐面登记，不能从 Search
的通过结果推导全项目已受到同样的机器保护。

## 5. 一级站点全屏预览

- `desktop`、`mobile`、`dashboard`、`control`、`frontend-eles` 的 Live Preview / Remote Preview 顶栏
  必须提供 `全屏查看` 图标按钮。
- 全屏只扩大当前选中原型的预览壳层，不改变原型状态、路由或 manifest 归属。
- 本地组件与远端 iframe 共用一个全屏 owner；各原型不得重复实现 Portal
  全屏按钮。
- 全屏覆盖整个 viewport，预览顶栏持续可见；本地内容区独立滚动，远端 iframe
  占满剩余空间。
- `Esc` 和顶栏 `退出全屏` 都能退出；退出后焦点回到原全屏按钮。
- 切换一级站点或 worktree 时自动退出全屏，避免预览归属与导航状态分离。
- 窄屏保留图标按钮和可访问名称，隐藏长按钮文字，不能压缩原型内容区。

## 6. 技术栈约束（摘要）

原型是**独立运行的 web 工程**（Vite + React + LobeUI/antd + CSS，浏览器直接看），只为展示终态产品的样子，**不绑定最终运行时**——不碰 Lynx / applet 容器 / SDK。完整约束见 [`global/architecture-document-standard.md` §5.8.2](../../../global/architecture-document-standard.md)。

| 维度 | 约定 |
|------|------|
| 技术栈 | React + Vite；Frontend Eles 使用 `@peers-touch/ui`，既有产品原型在迁移前可保留其登记的技术栈 |
| 运行 | 统一使用 `make run-prototype`；在 Prototype Portal 内切换 desktop / mobile / dashboard / control；`pnpm dev` / Vite 只作为 Makefile 内部实现细节 |
| 落地 | 同运行时共用完整 UI，生产宿主只接数据和动作；跨运行时按已确认合同适配并复验，见 §4.2 |
