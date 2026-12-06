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
        "by": "agent:recovery-interaction-review",
        "request": "用户已确认交互方案；依据已查看的现行原型与状态合同，放行真实数据和命令接线。",
        "evidence": ".local/evidence/recovery-interaction/preview-results.json; actual Portal Chromium/WebKit 760/1200 light/dark: empty, pending upload, pending protection, status failure with retained backup, fresh-device Restore and ready. Real clicks verified acknowledgment, unchanged retry identity, resolved notices and Restore admission. Opened chromium-1200-light-keys.png, webkit-760-dark-upload.png and chromium-760-light-empty.png. Fixture evidence only, no real backup/restore.",
        "sourceDigest": "6577175f48dfbb2337af9c3563f0eaefe9a22df31e2d383c9837abefc07eb898",
        "feedbackId": "feedback-2a2a0ddb893c0f6c25193698",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/recovery-interaction-contract.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md"
          ],
          "sourceDigest": "7c5aa2b5a34eb7e0906a47f4b6a371827ef211e235a2433cbda1aa9f2b3c3547",
          "judgment": "状态由实际业务事实驱动，上传成功不等于保护完成；中性空态不误报故障，失败保留具体阶段和原因。已查看宽窄浅深渲染，主动作唯一且明确；六场景真实点击验证保存确认、原备份重试、错误消失和fresh Restore。原型与产品消费同一完整UI，允许生产验证，未宣称用户已验收或真实加密操作通过。"
        }
      },
      "feedback": {
        "id": "feedback-2a2a0ddb893c0f6c25193698",
        "revision": 9,
        "request": "按已确认方案区分上传与保护就绪、按失败步骤重试、清理已解决错误、明确保存短语确认与恢复门禁。",
        "requestRef": "user:20261206-recovery-approved-interaction-repair",
        "review": {
          "sourceDigest": "6577175f48dfbb2337af9c3563f0eaefe9a22df31e2d383c9837abefc07eb898",
          "evidence": ".local/evidence/recovery-interaction/preview-results.json; actual Portal Chromium/WebKit 760/1200 light/dark: empty, pending upload, pending protection, status failure with retained backup, fresh-device Restore and ready. Real clicks verified acknowledgment, unchanged retry identity, resolved notices and Restore admission. Opened chromium-1200-light-keys.png, webkit-760-dark-upload.png and chromium-760-light-empty.png. Fixture evidence only, no real backup/restore.",
          "target": "按用户确认方案分开上传与恢复保护状态，保留具体失败步骤，重试原备份，成功清理错误；确认保存短语再上传，本机待完成备份禁用恢复，新设备无引擎可恢复。"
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
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "/tmp/pt-cron-preview/results.json; four actual Portal cases at760/1200px light/dark. Collapsed/search/+ heights are36px and plus position is unchanged; no toolbar overflow. Click/input/filter/no-result/close/Escape/focus restoration and fixture create passed. All eight screenshots opened or represented by the four opened layout states. Three IME/keyboard/action tests passed. This is prototype proof; native installed Desktop and real scheduler are not proved.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
        "feedbackId": "feedback-2fea2e0c1c6cf50b3b2e8f76",
        "prototypeId": "cron-toolbar",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/specs/action.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "be124bea0401c50a5e793d814b9696208dbc5773c0dbd7a2b37255321c71b850",
          "judgment": "Cron页已指明操作对象，搜索与新增使用公共quiet图标且不重复文字。搜索按现行语法默认收起，在原轨展开实时过滤；关闭和Escape恢复全列表与触发器焦点，IME期间不收起。实测36px同高、plus不位移、宽窄浅深四布局无工具栏溢出。共享TextField修正normal高度在UI owner内，公共焦点和160ms显现动效继续由原语拥有。原型与产品只接入一份完整工具栏；数据、15秒轮询、操作后读取、调度及创建由原有Cron业务owner保留。允许继续产品接线；这些原型和单元测试不构成已安装版原生或真实调度验收。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
        }
      },
      "feedback": {
        "id": "feedback-2fea2e0c1c6cf50b3b2e8f76",
        "revision": 9,
        "request": "Cron搜索默认收起，在同一工具栏就地展开；删除刷新和重复新增入口，新建只显示quiet加号，保留可访问名称。",
        "requestRef": "user:cron-inline-search-plus-only-20261206",
        "review": {
          "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
          "evidence": "/tmp/pt-cron-preview/results.json; four actual Portal cases at760/1200px light/dark. Collapsed/search/+ heights are36px and plus position is unchanged; no toolbar overflow. Click/input/filter/no-result/close/Escape/focus restoration and fixture create passed. All eight screenshots opened or represented by the four opened layout states. Three IME/keyboard/action tests passed. This is prototype proof; native installed Desktop and real scheduler are not proved.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "Cron搜索默认收起，在同一工具栏就地展开；删除刷新和重复新增入口，新建只显示quiet加号，保留可访问名称。"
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
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": ".local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "b4251bf55f557638abaf981d74e8f9367f8791f0156ca34b46cf0c74aaf9e380",
        "feedbackId": "feedback-991765e629978b20e70c8808",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "496b2dbc77c098a24b1b35b0d3204d2f6896934fe0d91f5bb779ba253029b8cf",
          "judgment": "标题属于原内容面，整行悬停灰底没有额外语义。公共UI owner移除三个同源填充，保留文字颜色、14px箭头和焦点。Portal两引擎四宽/theme组合实测透明、左右内距相同、标题位置不变，Enter/Space与焦点可用。基础样本的Accordion、紧凑内联草稿与独立标题激活实测通过；独立标题不改变箭头展开状态。此处允许继续生产验证，不代表Native与正式Acceptance通过。\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
        }
      },
      "feedback": {
        "id": "feedback-991765e629978b20e70c8808",
        "revision": 24,
        "request": "移除网络折叠标题整行灰色悬停背景，检查普通、紧凑与标题操作同源状态，保持左右对称和键盘焦点。",
        "requestRef": "user:20261206-network-disclosure-gray:5a2c6768-ca55-4c5b-850b-12a38ce0a9dc_image.png",
        "review": {
          "sourceDigest": "b4251bf55f557638abaf981d74e8f9367f8791f0156ca34b46cf0c74aaf9e380",
          "evidence": ".local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "公共折叠标题在悬停、按下与展开时透明；普通、紧凑、内联、独立标题与Accordion一致，左右内距相等；保留箭头、键盘焦点、开合与内容状态。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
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
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": "/tmp/pr199-profile-browser/result.json; /tmp/pr199-profile-browser/profile-1360.png; /tmp/pr199-profile-browser/profile-390.png. Current shared prototype: optional labels; AvatarEdit rest/hover/touch/focus/blur and Enter picker; links add/edit/remove. Screenshots opened for review. Native persistence is not re-proven.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
        "feedbackId": "pr199-public-profile-preservation",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "6e1875fa9f97d87e39d1152c1f005ab1ce5405fcfe30b056551bc25957d07d95",
          "judgment": "已查看1360与390宽度的真实原型截图，字段保持同组布局和公共控件边界；地区、时区的可选状态可读。实际增删编辑链接可用且只出现一次链接标题。头像静息隐藏、触摸/悬停/键盘聚焦显示并可打开选图器，失焦收起，边界不变。Links空态段落按现行settings-general合同有意移除；不恢复旧hover:none常显或旧专属样式。仅放行共享呈现和生产翻译接线，未宣称原生自动保存本轮通过。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
        }
      },
      "feedback": {
        "id": "pr199-public-profile-preservation",
        "revision": 34,
        "request": "合并复审：共享公开资料表单恢复地区与时区的可选标记；保持已接受的紧凑字段布局和只显示一次的链接标题，不恢复旧空态段落。",
        "requestRef": "pr199:bilateral-profile-standards-review",
        "review": {
          "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
          "evidence": "/tmp/pr199-profile-browser/result.json; /tmp/pr199-profile-browser/profile-1360.png; /tmp/pr199-profile-browser/profile-390.png. Current shared prototype: optional labels; AvatarEdit rest/hover/touch/focus/blur and Enter picker; links add/edit/remove. Screenshots opened for review. Native persistence is not re-proven.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "保留紧凑共享公开资料表单，地区与时区显示可选；头像静息隐藏、触摸聚焦显示、失焦收起，链接可增删且不重复空态说明。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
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
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "b788c4a1e3dc49d783c10d12dc43db8880575fa406e90a46b9cffaeb1a224cb7",
        "feedbackId": "feedback-abdd3b60767dcf96eed2ceb8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/domains/bot/integration.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "92dcef9d1402229298d82548d90fe8a3e887d733d774fbecbda3d1eb8e11d547",
          "judgment": "本次只调整Bot与Lark名单的身份对齐。公共ListRow拥有meaning区布局，新增start轴由原语CSS执行；两个消费者通过公开icon槽表达实体身份，不在应用层覆写pt类。真实宽窄及浅深原型截图和矩形测量证明头像与完整名称/说明块同顶，Bot长名称和多行元信息不改变头像起点；原有尺寸、尾部状态与动作保持原有数据和生命周期owner。两份产品合同限定本次规则，未改变无关封面哲学或确认。原型头像hover/选图及弹窗操作支持进入Desktop呈现验证；不将这些证据当作真实连接、新建发布、原生或正式Acceptance证明。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
        }
      },
      "feedback": {
        "id": "feedback-abdd3b60767dcf96eed2ceb8",
        "revision": 43,
        "request": "bot和lark头像，不要垂直居中，居上部分去。Bot 列表头像与身份文字块顶部对齐。",
        "requestRef": "chat:20261206-bot-lark-avatar-top",
        "review": {
          "sourceDigest": "b788c4a1e3dc49d783c10d12dc43db8880575fa406e90a46b9cffaeb1a224cb7",
          "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "Bot和Lark名单头像均使用公共ListRow.icon槽与iconAlign=start；头像与名称/说明文字块顶部对齐，说明增长不使头像下移，尾部动作沿原轨道。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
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
        "id": "feedback-64eabfe4c13254c890f5547e",
        "revision": 29,
        "request": "Settings 底部太靠近窗口边缘；统一宽窄窗口及长短内容的底部留白。",
        "requestRef": "user:android-settings-bottom-20261203",
        "review": {
          "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
          "evidence": "worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy re-read after master reconciliation; presentation bytes and prior source digest unchanged; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "Settings共用单一滚动组件；长页面按自然高度滚动，宽窄窗口底部均留48px。短内容不拉伸卡片，切换时外框与侧栏稳定。SectionHost只负责挂载与缓存。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy re-read after master reconciliation; presentation bytes and prior source digest unchanged; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
        "feedbackId": "feedback-64eabfe4c13254c890f5547e",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/navigation-and-settings-ownership.md",
            "docs/client/common/ui-identity/layout.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "7250abe97211f4e40f1fd1e1b1bd8a61f2c67e5c613ec49a18a97bfa81499805",
          "judgment": "按宪章§2.7与Settings合同，外框固定、内容自然流动；宽窄明暗四组中长页底部47.77–48.08px，短页不拉伸卡片，切换外框坐标相同且无横向溢出。已查看长短页截图。Agent放行只用于接入和Native验证，不代表用户验收。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。 本轮复核当前设计哲学：头像触摸点击后显出而非常显；输入及Dialog共用公共组件；锚点、内部滚动和简洁表达与原已评审目标一致。合并仅更新规则引用的内容摘要，专属呈现未变。复用原证据的原来源与范围，不将其当作新原生验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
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
        "id": "feedback-b621beae5d8eb8596f9871ba",
        "revision": 23,
        "request": "恢复头像原来的上下重叠，只修左边界与封面边线重合；空态虚线、上传中、已上传都保持同一关系。",
        "requestRef": "user:restore-vertical-overlap-fix-left-edge-20261206",
        "review": {
          "sourceDigest": "1b138601a36ef96a280ad7e93958c51ef3ec942ddf4021d0ec4c26903dee69f3",
          "evidence": ".local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "保留账号头像原来的-38px上下重叠，只修横向左边界：头像从封面外区左起边内缩24px，外圈与图片区左边线错开至少8px；空态虚线、上传中、正式图片关系一致。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": ".local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "1b138601a36ef96a280ad7e93958c51ef3ec942ddf4021d0ec4c26903dee69f3",
        "feedbackId": "feedback-b621beae5d8eb8596f9871ba",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md"
          ],
          "sourceDigest": "3e62690d5f762d028b948e69e01ea943608cc8f3ff2739058230987eca1db47c",
          "judgment": "本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 已打开宽窄、浅深、空态与完成态矩阵；头像与封面下缘保持26px视觉交叠，原-38px位置恢复，左外圈与图片区边线至少8px错开；真实图片状态切换布局稳定。正式原生尚待更新核对。"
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
        "id": "feedback-c819463be29da3d25f730cf4",
        "revision": 80,
        "request": "bot和lark头像，不要垂直居中，居上部分去。Lark 连接列表头像进入公共 leading 槽，与身份文字块顶部对齐。",
        "requestRef": "chat:20261206-bot-lark-avatar-top",
        "review": {
          "sourceDigest": "7e093d37a5440e168e4e3b5a76b3f61e5849ee83ebec87b216175908c7bdba26",
          "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "Bot和Lark名单头像均使用公共ListRow.icon槽与iconAlign=start；头像与名称/说明文字块顶部对齐，说明增长不使头像下移，尾部动作沿原轨道。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "7e093d37a5440e168e4e3b5a76b3f61e5849ee83ebec87b216175908c7bdba26",
        "feedbackId": "feedback-c819463be29da3d25f730cf4",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/domains/agent/lark/experience-contract.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "3b673d65c385c92c28e5b159ff9634990d24dec256c177c92af51c04c7bdf994",
          "judgment": "本次只调整Bot与Lark名单的身份对齐。公共ListRow拥有meaning区布局，新增start轴由原语CSS执行；两个消费者通过公开icon槽表达实体身份，不在应用层覆写pt类。真实宽窄及浅深原型截图和矩形测量证明头像与完整名称/说明块同顶，Bot长名称和多行元信息不改变头像起点；原有尺寸、尾部状态与动作保持原有数据和生命周期owner。两份产品合同限定本次规则，未改变无关封面哲学或确认。原型头像hover/选图及弹窗操作支持进入Desktop呈现验证；不将这些证据当作真实连接、新建发布、原生或正式Acceptance证明。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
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
        "id": "feedback-e1c5c96a10dfe87b116c5187",
        "revision": 110,
        "request": "启动失败页的空白和边缘无法拖动窗口；恢复启动与失败状态的原生拖动，保留 Reload、Diagnostics 和诊断文本交互。",
        "requestRef": "user-feedback:boot-window-drag:c55d76f2-49e2-4c4a-afcf-bc7e4f1d2d43",
        "review": {
          "sourceDigest": "193304ff63154335bc0adac06e99753db104c5368ba7f30cfcff143481d5f73d",
          "evidence": ".local/review/boot-drag/preview.json；已查看light-360-error.png与dark-320-loading.png。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "启动与失败状态的空白和边缘沿既有 Tauri deep region 移动窗口，错误内容区阻止祖先拖动；Logo、几何、按钮和文本选择保持现有呈现。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": ".local/review/boot-drag/preview.json；已查看light-360-error.png与dark-320-loading.png。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "193304ff63154335bc0adac06e99753db104c5368ba7f30cfcff143481d5f73d",
        "feedbackId": "feedback-e1c5c96a10dfe87b116c5187",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md",
            "docs/client/desktop/window-chrome.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "12aa01922119f369db90230e57be50fab9a1ddc44c6337c58ceded9cfb39808a",
          "judgment": "实际共享HTML在亮暗主题和两种窗口尺寸下保留96px中心Logo及独立加载环，错误内容几何未变。背景四边命中原生拖动命令，诊断展开、真实浏览器鼠标文本选择、Reload仍正常；错误内容显式阻止拖动符合阅读区域合同。仅补原生声明，不复制呈现或安装监听器。Agent放行供生产验证，真实NSWindow移动未证明。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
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
        "id": "server-sync-20261205-desktop-agent-thread",
        "revision": 81,
        "request": "合并复查：Thread 原有回执文件链接和 URL 沿会话既有打开动作生效；保留线程只读呈现和真实消息身份。",
        "requestRef": "local-server-sync-20261205:independent-ui-review",
        "review": {
          "sourceDigest": "8491c74399feab7ae08b421ea46432d3441562d9594e2b03cdf0afb5e43634ab",
          "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; /tmp/pt-server-sync-export-final.log; /tmp/pt-server-sync-export-browser-final.log; /tmp/pt-server-sync-browser/direct-turn-export.md; /tmp/pt-server-sync-browser/menu-turn-export.md; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "合并复查：Thread 原有回执文件链接和 URL 沿会话既有打开动作生效；保留线程只读呈现和真实消息身份。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; /tmp/pt-server-sync-export-final.log; /tmp/pt-server-sync-export-browser-final.log; /tmp/pt-server-sync-browser/direct-turn-export.md; /tmp/pt-server-sync-browser/menu-turn-export.md; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "8491c74399feab7ae08b421ea46432d3441562d9594e2b03cdf0afb5e43634ab",
        "feedbackId": "server-sync-20261205-desktop-agent-thread",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "3b566c80cad5c03c10ed81024f64cb2a68494ce21f806e665f4bfc6412b7071e",
          "judgment": "已查看本轮1440/760渲染与真实点击结果：请求轨/列表共用选择，Escape后关闭和方向键重开；搜索沿右轨公共输入；Thread回执链接打开既有FileDock到精确路径。Copy按可见answer parts取值；实际直接/菜单下载的UTF-8文件保留原过程順序、工具回执、部分输出，答案不重复。共享组件保留原边界、摘要及可访问名。原型文件仍为种子预览，不等于真实文件系统证明；本次Agent准入不等于用户验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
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
        "id": "pr199-provenance-desktop-global-search",
        "revision": 171,
        "request": "保留紧凑结果、键盘选择、查询分类、无结果具体引导、关闭与父聊天草稿；Network目标保持高级只读页面。原Search证据及QR/封面/Settings滚动/Chat的各自依赖范围分别保留，不将Network或头像证明替代Search业务证明。",
        "requestRef": "pr199:independent-provenance-correction; original:user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "e78a4fc5f8b4e739f70b9256613ef9481a9549b39bcd14f7f9389ad5486d7ff0",
          "evidence": "Original parent efccd21a7ea27e25a08a46e748c0753b257f7dca; feedback pr194-merge-20261202-desktop-global-search; requestRef user:resolve-conflicts-and-validate-only-changes-20261202; sourceDigest 17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d; original evidence (inherited reference, not reopened or rerun here): ~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nCurrent branch dependency evidence and limits: Unchanged surface presentation retained from HEAD; prior evidence retains original source/scope: .local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nBilateral provenance correction: /tmp/pr199-profile-independent.md findings P1. Unavailable original artifacts remain unavailable; no new Native/external integration proof is claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "保留紧凑结果、键盘选择、查询分类、无结果具体引导、关闭与父聊天草稿；Network目标保持高级只读页面。原Search证据及QR/封面/Settings滚动/Chat的各自依赖范围分别保留，不将Network或头像证明替代Search业务证明。\nOriginal accepted target with original limits: 当前Portal实际唤起Search并输入项目，已查看搜索无结果状态截图；查询、分类、关闭和具体引导保持，没有常驻操作栏。原内容和右侧元数据规则未改动，本次无结果样本不新增结果行的证明。Thread新增规则不改变Search的原始来源、读取准入和恢复合同，源码及原呈现沿用。此处仅刷新现行哲学绑定，不新增Native或跨机器证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。Search引用的Lark共享依赖已按本轮四视口真实原型重验；Search自身源码和动作未改动。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮只改变Settings原型的滚动依赖；Search共享呈现、数据、动作及定位ref保持原样。刷新依赖绑定并沿用原始Search证据，不重跑或提升无关Native证明。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency.。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": "Original parent efccd21a7ea27e25a08a46e748c0753b257f7dca; feedback pr194-merge-20261202-desktop-global-search; requestRef user:resolve-conflicts-and-validate-only-changes-20261202; sourceDigest 17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d; original evidence (inherited reference, not reopened or rerun here): ~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nCurrent branch dependency evidence and limits: Unchanged surface presentation retained from HEAD; prior evidence retains original source/scope: .local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nBilateral provenance correction: /tmp/pr199-profile-independent.md findings P1. Unavailable original artifacts remain unavailable; no new Native/external integration proof is claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "e78a4fc5f8b4e739f70b9256613ef9481a9549b39bcd14f7f9389ad5486d7ff0",
        "feedbackId": "pr199-provenance-desktop-global-search",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/search-experience-contract.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
            "docs/client/common/ui-identity/components.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "f94f6b99b958d8145e76b8874f1119b918aa4c14299175d290ba06296dd683b7",
          "judgment": "保留紧凑结果、键盘选择、查询分类、无结果具体引导、关闭与父聊天草稿；Network目标保持高级只读页面。原Search证据及QR/封面/Settings滚动/Chat的各自依赖范围分别保留，不将Network或头像证明替代Search业务证明。 本次只修正总账证据归属，不改变呈现源码或数据动作。当前合同保留公共组件、统一边界和原业务恢复能力；双方原始证据、源码摘要与引用各自标明，不以哈希匹配证明遗漏场景，也不把历史截图写成本次已打开。旧原型阶段尺寸被现行480px固定母面板取代；该旧几何证据不扩大到当前终态。用户未在本轮亲自验收，本次为Agent基于现行哲学的准入；完整Integration仍UNPROVEN。\n本轮依赖复核：专属呈现、数据和动作未改；新增公共CSS仅匹配显式start身份行，Agent公共控件没有声明该轴。Search的Lark原型依赖由本轮真实名单截图和交互证明覆盖。保留原目标与原证据来源，只更新这项依赖的当前源码绑定；不将头像证明扩大成Search或Agent业务、原生或正式Acceptance通过。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：专属呈现未改，追踪到的公共样式/Account预览依赖变更仅为上述两项UI修复；实际Portal证明这些新共享效果。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 追踪到的依赖变更仅是Account原型宿主的上下重叠恢复与左内缩。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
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
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "worktree:peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. worktree:peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. worktree:peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "7e216796c9db2272489d36b99ac4ead53ee8733354f21381131939a2ef765406",
        "feedbackId": "feedback-95382a9fbe797b0a1a8d59ad",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/chat-layout-contract.md",
            "docs/client/common/ui-identity/components.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "c93f6927b3ca2fb13c9fa381eb7861d49503b5a6b605403d9a7b69d9943f3123",
          "judgment": "原型实测两态共用文字槽、相邻内容无位移且字体相同。原生持久化命令及权限留在原宿主，不增加顶部入口；公共字段持有焦点样式，页面不画第二套边框。 本轮复核当前设计哲学：头像触摸点击后显出而非常显；输入及Dialog共用公共组件；锚点、内部滚动和简洁表达与原已评审目标一致。合并仅更新规则引用的内容摘要，专属呈现未变。复用原证据的原来源与范围，不将其当作新原生验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
        }
      },
      "feedback": {
        "id": "feedback-95382a9fbe797b0a1a8d59ad",
        "revision": 35,
        "request": "编辑态挤压下方且风格不符；统一同类快捷编辑的稳定几何、字体与公共焦点效果",
        "requestRef": "user:quick-edit:c42db9a7-97d3-4477-96fd-d9050a227b50",
        "review": {
          "sourceDigest": "7e216796c9db2272489d36b99ac4ead53ee8733354f21381131939a2ef765406",
          "evidence": "worktree:peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. worktree:peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. worktree:peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "同类快捷编辑沿用读态文字槽的宽高、字体、对齐，保留图标、动作槽和相邻元数据；长草稿在槽内滚动，统一公共inline-edit圆角焦点；聊天顶部保持只读。"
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
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
        "feedbackId": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "e69bce1df6dd0f8c6016029c5ca7cc670ea9e987719f95bdac1ed8c402b4124d",
          "judgment": "当前Portal实际打开消息、选择原聊天并打开详情，已查看1440px和1000px叶面截图。原共享外框沿同一父工作湾分配，保留中性边线和单一内容边界；本次Thread哲学修订仅适用于Agent阅读刻度，不改变Social内叶的分配、焦点及草稿合同。重新放行未改变的叶面，既有跨端功能证明不扩展为本轮新证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。 本轮复核当前设计哲学：头像触摸点击后显出而非常显；输入及Dialog共用公共组件；锚点、内部滚动和简洁表达与原已评审目标一致。合并仅更新规则引用的内容摘要，专属呈现未变。复用原证据的原来源与范围，不将其当作新原生验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
        }
      },
      "feedback": {
        "id": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "revision": 36,
        "request": "合并后保留单一共享内叶外框；宽窗停靠时父聊天可输入，窄窗详情与线程收在父工作湾内，回程保留草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "当前Portal实际打开消息、选择原聊天并打开详情，已查看1440px和1000px叶面截图。原共享外框沿同一父工作湾分配，保留中性边线和单一内容边界；本次Thread哲学修订仅适用于Agent阅读刻度，不改变Social内叶的分配、焦点及草稿合同。重新放行未改变的叶面，既有跨端功能证明不扩展为本轮新证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "id": "server-sync-20261205-desktop-agent-request-index",
        "revision": 78,
        "request": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。",
        "requestRef": "local-server-sync-20261205:independent-ui-review",
        "review": {
          "sourceDigest": "9c5890db6e2449e5d350387708b374461721ceb76f03d7c414d84ba14eb31049",
          "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency."
        }
      },
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "9c5890db6e2449e5d350387708b374461721ceb76f03d7c414d84ba14eb31049",
        "feedbackId": "server-sync-20261205-desktop-agent-request-index",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "90b2fea40a4002e8906c47d6d4396b83ee150de48da085aac4e73f5d056ce5df",
          "judgment": "已查看本轮1440/760渲染与真实点击结果：请求轨/列表共用选择，Escape后关闭和方向键重开；搜索沿右轨公共输入；Thread回执链接打开既有FileDock到精确路径。共享组件保留原边界、摘要及可访问名。原型文件仍为种子预览，不等于真实文件系统证明；本次Agent准入不等于用户验收。\n本轮依赖复核：专属呈现、数据和动作未改；新增公共CSS仅匹配显式start身份行，Agent公共控件没有声明该轴。Search的Lark原型依赖由本轮真实名单截图和交互证明覆盖。保留原目标与原证据来源，只更新这项依赖的当前源码绑定；不将头像证明扩大成Search或Agent业务、原生或正式Acceptance通过。\n本轮复核：专属呈现未改；唯一新CSS依赖只匹配normal公共搜索外框，原位展开采用同密度控件高度，维持焦点与动效owner。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：专属呈现未改，追踪到的公共样式/Account预览依赖变更仅为上述两项UI修复；实际Portal证明这些新共享效果。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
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
        "id": "feedback-9f530c8630edd3e970c030f8",
        "revision": 46,
        "request": "原生 Browser 接管卡片已正确渲染但落在视口下方。恢复新会话默认跟随消息尾部，未测量估算不得判定用户已上滚；真实上滚和请求定位继续保持阅读位置。",
        "requestRef": "native-e2ba-browser-handoff-below-viewport",
        "review": {
          "sourceDigest": "0a0b4591770937c576a2f0b348b666a469bc907bcf56ff2bdff1e17205962d5b",
          "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "Only fields.tsx in this presentation dependency set changes during auth integration. BrowserSurface consumes TextField, whose implementation, ref forwarding and input-event semantics are unchanged; the changed PasswordField wrapper is not invoked here. Current Portal clicks/keys verify an empty address, retained per-tab draft, new/closed/reopened tab draft continuity and Escape, with the address still visible at 1000px. The wide/narrow screenshots preserve the inherited two-track Browser anatomy. No real webpage or CDP result is claimed; this refresh covers only shared input compatibility.\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      },
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "0a0b4591770937c576a2f0b348b666a469bc907bcf56ff2bdff1e17205962d5b",
        "feedbackId": "feedback-9f530c8630edd3e970c030f8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "3b566c80cad5c03c10ed81024f64cb2a68494ce21f806e665f4bfc6412b7071e",
          "judgment": "Only fields.tsx in this presentation dependency set changes during auth integration. BrowserSurface consumes TextField, whose implementation, ref forwarding and input-event semantics are unchanged; the changed PasswordField wrapper is not invoked here. Current Portal clicks/keys verify an empty address, retained per-tab draft, new/closed/reopened tab draft continuity and Escape, with the address still visible at 1000px. The wide/narrow screenshots preserve the inherited two-track Browser anatomy. No real webpage or CDP result is claimed; this refresh covers only shared input compatibility.\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。 本轮复核当前设计哲学：头像触摸点击后显出而非常显；输入及Dialog共用公共组件；锚点、内部滚动和简洁表达与原已评审目标一致。合并仅更新规则引用的内容摘要，专属呈现未变。复用原证据的原来源与范围，不将其当作新原生验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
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
        "id": "feedback-6fb26c5e2fee13662b277d44",
        "revision": 41,
        "request": "删斜杠按钮，单独 / 保留，只展示匹配命令，保持输入焦点。",
        "requestRef": "user-20261202-slash",
        "review": {
          "sourceDigest": "c6eb2615ebcdf28a84ac96c95a2d4522df67c0be60d959f5f05839cfdc5de0cd",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "当前Portal重新执行单独/、未知命令、匹配前缀保留焦点、主会话34px紧凑列表、Escape后键盘重开、Browser空地址和每页草稿/重开场景。已查看相应截图。Thread刻度的新规则仅约束Agent子线程；原主会话、Composer及Browser的既有目标保持。批准当前同源呈现继续原生验证，不以原型回放替代当前Native证据。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "c6eb2615ebcdf28a84ac96c95a2d4522df67c0be60d959f5f05839cfdc5de0cd",
        "feedbackId": "feedback-6fb26c5e2fee13662b277d44",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "3b566c80cad5c03c10ed81024f64cb2a68494ce21f806e665f4bfc6412b7071e",
          "judgment": "当前Portal重新执行单独/、未知命令、匹配前缀保留焦点、主会话34px紧凑列表、Escape后键盘重开、Browser空地址和每页草稿/重开场景。已查看相应截图。Thread刻度的新规则仅约束Agent子线程；原主会话、Composer及Browser的既有目标保持。批准当前同源呈现继续原生验证，不以原型回放替代当前Native证据。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。 本轮复核当前设计哲学：头像触摸点击后显出而非常显；输入及Dialog共用公共组件；锚点、内部滚动和简洁表达与原已评审目标一致。合并仅更新规则引用的内容摘要，专属呈现未变。复用原证据的原来源与范围，不将其当作新原生验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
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
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; /tmp/pt-server-sync-export-final.log; /tmp/pt-server-sync-export-browser-final.log; /tmp/pt-server-sync-browser/direct-turn-export.md; /tmp/pt-server-sync-browser/menu-turn-export.md; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "478cae29543e2880c491680b7896dd6bc3ca129b1746093731b25f2d1e8b7be8",
        "feedbackId": "server-sync-export-20261205",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "3b566c80cad5c03c10ed81024f64cb2a68494ce21f806e665f4bfc6412b7071e",
          "judgment": "已查看本轮1440/760渲染与真实点击结果：请求轨/列表共用选择，Escape后关闭和方向键重开；搜索沿右轨公共输入；Thread回执链接打开既有FileDock到精确路径。Copy按可见answer parts取值；实际直接/菜单下载的UTF-8文件保留原过程順序、工具回执、部分输出，答案不重复。共享组件保留原边界、摘要及可访问名。原型文件仍为种子预览，不等于真实文件系统证明；本次Agent准入不等于用户验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
        }
      },
      "feedback": {
        "id": "server-sync-export-20261205",
        "revision": 38,
        "request": "落实用户确认的复制最终回答、导出完整Turn过程；原型导出保留记录顺序、工具回执和失败事实。",
        "requestRef": "user:copy-final-export-entire-turn-20261205",
        "review": {
          "sourceDigest": "478cae29543e2880c491680b7896dd6bc3ca129b1746093731b25f2d1e8b7be8",
          "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; /tmp/pt-server-sync-export-final.log; /tmp/pt-server-sync-export-browser-final.log; /tmp/pt-server-sync-browser/direct-turn-export.md; /tmp/pt-server-sync-browser/menu-turn-export.md; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "落实用户确认的复制最终回答、导出完整Turn过程；原型导出保留记录顺序、工具回执和失败事实。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。"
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
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "8824cd500d30bfe5997f172f1c8ef423fbc5a69b470d0e053b2e5f9fca3e0ccc",
        "feedbackId": "server-sync-20261205-desktop-agent-composer-model",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "90b2fea40a4002e8906c47d6d4396b83ee150de48da085aac4e73f5d056ce5df",
          "judgment": "已按当前设计哲学复核原目标及单一共享实现。与MERGE_HEAD相比，专属呈现未因本次合并被替换；已有原型证据保留原来源、原范围。共享依赖变化按合并审查核对，未重跑已通过产品场景，未将历史证据改写为当前原生证明。只放行已保全目标的生产加载，不代替用户验收。\n本轮依赖复核：专属呈现、数据和动作未改；新增公共CSS仅匹配显式start身份行，Agent公共控件没有声明该轴。Search的Lark原型依赖由本轮真实名单截图和交互证明覆盖。保留原目标与原证据来源，只更新这项依赖的当前源码绑定；不将头像证明扩大成Search或Agent业务、原生或正式Acceptance通过。\n本轮复核：专属呈现未改；唯一新CSS依赖只匹配normal公共搜索外框，原位展开采用同密度控件高度，维持焦点与动效owner。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：专属呈现未改，追踪到的公共样式/Account预览依赖变更仅为上述两项UI修复；实际Portal证明这些新共享效果。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
        }
      },
      "feedback": {
        "id": "server-sync-20261205-desktop-agent-composer-model",
        "revision": 60,
        "request": "保留 desktop-agent-composer-model 现有目标；其组件零改动，刷新Agent合同及共享文案依赖快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "8824cd500d30bfe5997f172f1c8ef423fbc5a69b470d0e053b2e5f9fca3e0ccc",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "ComposerModelPicker 目标保持不变；本轮五块布局改动不涉及该表面呈现源，仅刷新合同摘要。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency.。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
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
        "by": "agent:account-left-boundary-review",
        "request": "已核对Recovery限定的依赖差异，保留原有业务与原生证据范围。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
        "sourceDigest": "794ceb6501ae6a5ff615ab9d085646786eb7effc9f7ff74f6270ef811dd81c7f",
        "feedbackId": "server-sync-20261205-desktop-agent-composer-resources",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "90b2fea40a4002e8906c47d6d4396b83ee150de48da085aac4e73f5d056ce5df",
          "judgment": "已按当前设计哲学复核原目标及单一共享实现。与MERGE_HEAD相比，专属呈现未因本次合并被替换；已有原型证据保留原来源、原范围。共享依赖变化按合并审查核对，未重跑已通过产品场景，未将历史证据改写为当前原生证明。只放行已保全目标的生产加载，不代替用户验收。\n本轮依赖复核：专属呈现、数据和动作未改；新增公共CSS仅匹配显式start身份行，Agent公共控件没有声明该轴。Search的Lark原型依赖由本轮真实名单截图和交互证明覆盖。保留原目标与原证据来源，只更新这项依赖的当前源码绑定；不将头像证明扩大成Search或Agent业务、原生或正式Acceptance通过。\n本轮复核：专属呈现未改；唯一新CSS依赖只匹配normal公共搜索外框，原位展开采用同密度控件高度，维持焦点与动效owner。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：专属呈现未改，追踪到的公共样式/Account预览依赖变更仅为上述两项UI修复；实际Portal证明这些新共享效果。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。 本轮依赖复核：设置文档只更新Recovery段落；Recovery旧选择器删除且相关渲染改为共享RecoverySurface，不改变本面自己的布局、动作或状态。原有证据限度保留，不新增其他Journey或原生证明。"
        }
      },
      "feedback": {
        "id": "server-sync-20261205-desktop-agent-composer-resources",
        "revision": 69,
        "request": "保留 desktop-agent-composer-resources 专属表面现有目标；五块布局改动不涉及该表面呈现源，仅同步合同摘要与哲学快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "794ceb6501ae6a5ff615ab9d085646786eb7effc9f7ff74f6270ef811dd81c7f",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.",
          "target": "desktop-agent-composer-resources 目标保持不变；本轮改动不涉及该表面呈现源，仅刷新合同摘要。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency.。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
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
        "id": "server-sync-20261205-desktop-agent-conversation-tools",
        "revision": 59,
        "request": "工具栏改为有内边距、阴影和边缘间距的悬浮卡片；滚动条只在溢出且操作时显示；移除输入区顶部横线。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "2dbfb572245a56e13fc64a7ebcda6333a38189fc85f06d2dc5e64fbd590b1d33",
          "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "用户消息、回答和工具结果的HTTP/HTTPS链接都打开同一右侧Browser；保持已验证的文件定位、标题生命周期和对称卡片布局。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency."
        }
      },
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "2dbfb572245a56e13fc64a7ebcda6333a38189fc85f06d2dc5e64fbd590b1d33",
        "feedbackId": "server-sync-20261205-desktop-agent-conversation-tools",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/specs/input.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "90b2fea40a4002e8906c47d6d4396b83ee150de48da085aac4e73f5d056ce5df",
          "judgment": "已查看本轮1440/760渲染与真实点击结果：请求轨/列表共用选择，Escape后关闭和方向键重开；搜索沿右轨公共输入；Thread回执链接打开既有FileDock到精确路径。共享组件保留原边界、摘要及可访问名。原型文件仍为种子预览，不等于真实文件系统证明；本次Agent准入不等于用户验收。\n本轮依赖复核：专属呈现、数据和动作未改；新增公共CSS仅匹配显式start身份行，Agent公共控件没有声明该轴。Search的Lark原型依赖由本轮真实名单截图和交互证明覆盖。保留原目标与原证据来源，只更新这项依赖的当前源码绑定；不将头像证明扩大成Search或Agent业务、原生或正式Acceptance通过。\n本轮复核：专属呈现未改；唯一新CSS依赖只匹配normal公共搜索外框，原位展开采用同密度控件高度，维持焦点与动效owner。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：专属呈现未改，追踪到的公共样式/Account预览依赖变更仅为上述两项UI修复；实际Portal证明这些新共享效果。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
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
        "id": "server-sync-20261205-desktop-agent-workbench",
        "revision": 42,
        "request": "小屏布局不合格：文件元数据与工具标签被挤碎，长路径竖着断行，代码和计数被裁掉；按TRAE Agent模式校正内部可读宽度、紧凑文件行及窄窗机制，并验证真实内容。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "82620823eecf55d532543c726dc2881eec3b19d167fe14c1cad1daafdeeeab6e",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
          "target": "520px阅读卡片预算；更窄工作区使用完整覆盖的同框面板。文件名与工具长路径单行截断，行数、状态和操作完整可见；去掉消息重复缩进，但保留内联展开箭头的14px+space.xs占位。原型箭头已可点，真实客户端恢复此原型目标。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。"
        }
      },
      "confirmation": {
        "by": "agent:account-left-boundary-review",
        "request": "依据用户明确的左边界纠正和已查看的当前原型，恢复原上下重叠并只修左边线。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.",
        "sourceDigest": "82620823eecf55d532543c726dc2881eec3b19d167fe14c1cad1daafdeeeab6e",
        "feedbackId": "server-sync-20261205-desktop-agent-workbench",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "3b566c80cad5c03c10ed81024f64cb2a68494ce21f806e665f4bfc6412b7071e",
          "judgment": "已按当前设计哲学复核原目标及单一共享实现。与MERGE_HEAD相比，专属呈现未因本次合并被替换；已有原型证据保留原来源、原范围。共享依赖变化按合并审查核对，未重跑已通过产品场景，未将历史证据改写为当前原生证明。只放行已保全目标的生产加载，不代替用户验收。\n本轮复核：当前完整呈现摘要与原准入相同；新增Cron图标、就地搜索和自动更新规则不改变该面原有职责与状态。保留原合同、目标和原证据限度。Cron四视口实测只证明本轮公共搜索高度与工具栏，不证明无关产品、原生或外部集成Journey。此处复核现行哲学与已核对依赖，允许原呈现继续加载，不新增业务验收结论。\n本轮依赖复核：完整呈现摘要保持原值；规则变更只限制折叠标题填充与Desktop账号头像交叠，不改变本面的原有职责。2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。 本面的完整呈现摘要不变。原有业务和运行时证据仍保留原范围，未冒充重跑。"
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
