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
        "by": "agent:auth-cua-integration",
        "request": "本轮独立复审已审阅公共 IconButton 修正：appearance 传给既有 Button，默认 control 保持；应用反馈仍使用原有共享控件、反馈状态和恢复入口。以明确的既有审查 tree 还原三个已审依赖，完整摘要与旧确认精确一致，证明没有其他呈现变化。复用已完成的原型交互证据，按现行设计哲学重新放行；本次构建、宿主 Vitest 与原生功能仍以新的原始运行结果为准，不声明已通过。",
        "evidence": "/tmp/pt-feedback-visual-results.json; 本面共享源码摘要未变化。本轮登录任务层级规则适用于Auth完整任务；反馈层原有顶部功能错误/右下过程错误及关闭合同保持不变，复用已有通过证据。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/final-ui-structure-review.txt 公共 IconButton 增量审查；/tmp/pt-auth-cua-integration/feedback-dependency-proof.log 完整旧摘要与明确 tree 对照。",
        "sourceDigest": "733578fd8a22c63c548420d3ac1fe37734812fa1a18673b757180c4f91e24ab1",
        "feedbackId": "feedback-695b1d520a25b85eed341349",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/specs/feedback.md",
            "docs/client/common/ui-identity/interaction.md"
          ],
          "sourceDigest": "d0c5375de21a2c501bf7548074db82d466e40573443f4ec80c59156abc784a90",
          "judgment": "本轮独立复审已审阅公共 IconButton 修正：appearance 传给既有 Button，默认 control 保持；应用反馈仍使用原有共享控件、反馈状态和恢复入口。以明确的既有审查 tree 还原三个已审依赖，完整摘要与旧确认精确一致，证明没有其他呈现变化。复用已完成的原型交互证据，按现行设计哲学重新放行；本次构建、宿主 Vitest 与原生功能仍以新的原始运行结果为准，不声明已通过。"
        }
      },
      "feedback": {
        "id": "feedback-695b1d520a25b85eed341349",
        "revision": 15,
        "request": "过程错误使用右下浮层，功能错误使用顶部浮层；都能关闭，不挤压布局。旧数据直接删除，不加兼容。",
        "requestRef": "user:20261204-feedback-placement-and-no-legacy-compatibility",
        "review": {
          "sourceDigest": "733578fd8a22c63c548420d3ac1fe37734812fa1a18673b757180c4f91e24ab1",
          "evidence": "/tmp/pt-feedback-visual-results.json; 本面共享源码摘要未变化。本轮登录任务层级规则适用于Auth完整任务；反馈层原有顶部功能错误/右下过程错误及关闭合同保持不变，复用已有通过证据。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/final-ui-structure-review.txt 公共 IconButton 增量审查；/tmp/pt-auth-cua-integration/feedback-dependency-proof.log 完整旧摘要与明确 tree 对照。",
          "target": "本轮独立复审已审阅公共 IconButton 修正：appearance 传给既有 Button，默认 control 保持；应用反馈仍使用原有共享控件、反馈状态和恢复入口。以明确的既有审查 tree 还原三个已审依赖，完整摘要与旧确认精确一致，证明没有其他呈现变化。复用已完成的原型交互证据，按现行设计哲学重新放行；本次构建、宿主 Vitest 与原生功能仍以新的原始运行结果为准，不声明已通过。"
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
        "revision": 25,
        "request": "Settings 底部太靠近窗口边缘；统一宽窄窗口及长短内容的底部留白。",
        "requestRef": "user:android-settings-bottom-20261203",
        "review": {
          "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
          "evidence": ".local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-settings-scroll的共享呈现及宿主源码摘要与既有确认一致，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务，不改变本面的呈现。保留原确认的交互证据；当前复核只刷新本面设计规则判断，不表示新跑了原生或全业务验收。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-settings-scroll的共享呈现及宿主源码摘要与既有确认一致，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务，不改变本面的呈现。保留原确认的交互证据；当前复核只刷新本面设计规则判断，不表示新跑了原生或全业务验收。",
        "evidence": ".local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
        "feedbackId": "feedback-64eabfe4c13254c890f5547e",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/navigation-and-settings-ownership.md",
            "docs/client/common/ui-identity/layout.md"
          ],
          "sourceDigest": "14304141ffb37da88337cdcae899251a968fc01520647dfa47803993f85f24c9",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-settings-scroll的共享呈现及宿主源码摘要与既有确认一致，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务，不改变本面的呈现。保留原确认的交互证据；当前复核只刷新本面设计规则判断，不表示新跑了原生或全业务验收。"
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
        "id": "feedback-b5adbd690eb298402faeeda6",
        "revision": 17,
        "request": "身份封面顶部边角贴到卡片顶边；未上传虚线与上传完成图片边界不重合。统一空态、上传中、完成态的12px内边距和圆角。",
        "requestRef": "user:android-profile-cover-insets-20261203",
        "review": {
          "sourceDigest": "e287a0cf36a7934f6768fc4bef2882943400667c6cdde05ccfb1e187b0760409",
          "evidence": ".local/development/window-startup/cover-preview/result.json; actual wide/narrow light/dark empty/uploading/uploaded screenshots opened; four cases measure equal 12px insets and identical media bounds. Prototype evidence only.; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-profile-cover的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用旧合同字节重算的原摘要与确认一致，说明本面变化仅为已审合同修正。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-profile-cover的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用旧合同字节重算的原摘要与确认一致，说明本面变化仅为已审合同修正。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。",
        "evidence": ".local/development/window-startup/cover-preview/result.json; actual wide/narrow light/dark empty/uploading/uploaded screenshots opened; four cases measure equal 12px insets and identical media bounds. Prototype evidence only.; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "e287a0cf36a7934f6768fc4bef2882943400667c6cdde05ccfb1e187b0760409",
        "feedbackId": "feedback-b5adbd690eb298402faeeda6",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/client/common/ui-identity/layout.md"
          ],
          "sourceDigest": "3139ae4a4f4abc714152be6d0fde1af8bb2b0fc521e57752d82957f53eb16335",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-profile-cover的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用旧合同字节重算的原摘要与确认一致，说明本面变化仅为已审合同修正。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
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
        "id": "feedback-dde3d80b3635a09d848f86a1",
        "revision": 45,
        "request": "用户要求二维码浮层与母弹窗底边对齐，小窗口完整可用；真实扫码仍失败，启动与扫码修复统一落在 peers-android。",
        "requestRef": "user:android-qr-parent-bottom-20261203",
        "review": {
          "sourceDigest": "cc866d8fb67b54cd9ef99a59a088d2a4ef5d7f934fec1d477a8574c69906666c",
          "evidence": ".local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-lark-binding的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-lark-binding的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。",
        "evidence": ".local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "cc866d8fb67b54cd9ef99a59a088d2a4ef5d7f934fec1d477a8574c69906666c",
        "feedbackId": "feedback-dde3d80b3635a09d848f86a1",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/lark/experience-contract.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "58eea604f1625773fcb0faea4b2e653b21d1a9e5183981cd10b14f1872c5196c",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-lark-binding的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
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
          "apps/desktop/src/services/computerUseControl.ts"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-computer-"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "依据现行第3条和第7条：保持原任务、草稿、固定360×232控制窗及公共按钮语法；自动出现不改变OS焦点，显式重开才允许键盘控制。已查看共享原型和独立复审，无须视觉变更；生产订阅按当前会话、原生session、Turn与attempt约束响应。新操作或原生事件使旧轮询失效，迟到的操作回复不覆盖较新的原生状态；同一任务的Station取消确认仍可独立补齐并保持已确认事实。用户授权按原合同自行修复，保持唯一原生状态owner。复用原共享原型交互证据；当前回归与原生输入仍待验证，不宣称已通过。",
        "evidence": "/tmp/pt-cua-p1-prototype/result.json; inspected action-unavailable-720.png and no-session-1440.png; shared component regression 10/10 passed; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
        "sourceDigest": "283107a1ca365229780008a9b8c3220140ea33c74726399e46816d493016ac08",
        "feedbackId": "feedback-9f696c3b94064d07f7e4bf93",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md"
          ],
          "sourceDigest": "4fb74dab9293f057039e811ebc42a4b0c5c4aff9bc76c251f7cc805509cfa709",
          "judgment": "依据现行第3条和第7条：保持原任务、草稿、固定360×232控制窗及公共按钮语法；自动出现不改变OS焦点，显式重开才允许键盘控制。已查看共享原型和独立复审，无须视觉变更；生产订阅按当前会话、原生session、Turn与attempt约束响应。新操作或原生事件使旧轮询失效，迟到的操作回复不覆盖较新的原生状态；同一任务的Station取消确认仍可独立补齐并保持已确认事实。用户授权按原合同自行修复，保持唯一原生状态owner。复用原共享原型交互证据；当前回归与原生输入仍待验证，不宣称已通过。"
        }
      },
      "feedback": {
        "id": "feedback-9f696c3b94064d07f7e4bf93",
        "revision": 36,
        "request": "独立复审发现迟到的操作与状态轮询响应会覆盖新任务；用户要求按规范与架构合理性修复。保留已确认的共享原型，按原生资源身份及新发布版本约束响应。",
        "requestRef": "user:auth-cua-delayed-polling-20261204",
        "review": {
          "sourceDigest": "283107a1ca365229780008a9b8c3220140ea33c74726399e46816d493016ac08",
          "evidence": "/tmp/pt-cua-p1-prototype/result.json; inspected action-unavailable-720.png and no-session-1440.png; shared component regression 10/10 passed; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
          "target": "依据现行第3条和第7条：保持原任务、草稿、固定360×232控制窗及公共按钮语法；自动出现不改变OS焦点，显式重开才允许键盘控制。已查看共享原型和独立复审，无须视觉变更；生产订阅按当前会话、原生session、Turn与attempt约束响应。新操作或原生事件使旧轮询失效，迟到的操作回复不覆盖较新的原生状态；同一任务的Station取消确认仍可独立补齐并保持已确认事实。用户授权按原合同自行修复，保持唯一原生状态owner。复用原共享原型交互证据；当前回归与原生输入仍待验证，不宣称已通过。"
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
          "apps/desktop/src/assets/peers-app-icon.png"
        ]
      },
      "protectedClasses": [
        "ptc-auth-",
        "pt-auth-",
        "pt-station-panel"
      ],
      "feedback": {
        "id": "feedback-ca042b7cf2d44d79d701345c",
        "revision": 87,
        "request": "用户接受固定Logo原型，但浅色Logo白色边界与背景融为一体；增加沿原图轮廓的边界区分度，保持96×96与固定锚点，再落地实际客户端。",
        "requestRef": "desktop-auth-logo-boundary-20261204",
        "review": {
          "sourceDigest": "4c78219753efaf538bf32787c302cdb91252955d25c3414a516aee1802a16160",
          "evidence": ".local/deliverables/auth-logo-boundary-20261204/prototype-check.json；已查看 before-light.png、after-light.png 与 小窗口-暗色-signin.png，公共边界色沿原图alpha轮廓分隔白色tile与背景；三档窗口亮暗主题的实际切换及滚动保持Logo/footer几何。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "独立复审确认Auth共享呈现、96×96 y64锚点、原图轮廓阴影与本轮原型交互保持；变更的是原生资源/启动接线，main的BootstrapCommit继续覆盖App与Share并为独立CUA释放启动画面，认证校验保留原绑定owner。按现行第3条和第7条放行集成候选进行真实客户端验证。复用已查看的Logo/切换原型证据；本次原生登录与CUA证明仍待验。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "独立复审确认Auth共享呈现、96×96 y64锚点、原图轮廓阴影与本轮原型交互保持；变更的是原生资源/启动接线，main的BootstrapCommit继续覆盖App与Share并为独立CUA释放启动画面，认证校验保留原绑定owner。按现行第3条和第7条放行集成候选进行真实客户端验证。复用已查看的Logo/切换原型证据；本次原生登录与CUA证明仍待验。",
        "evidence": ".local/deliverables/auth-logo-boundary-20261204/prototype-check.json；已查看 before-light.png、after-light.png 与 小窗口-暗色-signin.png，公共边界色沿原图alpha轮廓分隔白色tile与背景；三档窗口亮暗主题的实际切换及滚动保持Logo/footer几何。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "4c78219753efaf538bf32787c302cdb91252955d25c3414a516aee1802a16160",
        "feedbackId": "feedback-ca042b7cf2d44d79d701345c",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md"
          ],
          "sourceDigest": "ee73ac33103245d49f92cc081ebb067d3edab6f42f45dc32b134ab4afbe166e8",
          "judgment": "独立复审确认Auth共享呈现、96×96 y64锚点、原图轮廓阴影与本轮原型交互保持；变更的是原生资源/启动接线，main的BootstrapCommit继续覆盖App与Share并为独立CUA释放启动画面，认证校验保留原绑定owner。按现行第3条和第7条放行集成候选进行真实客户端验证。复用已查看的Logo/切换原型证据；本次原生登录与CUA证明仍待验。"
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
        "id": "feedback-18fc6d4c3948ea9cc1c92e5c",
        "revision": 31,
        "request": "Thread 按截图展示贯穿阅读区的细横刻度；悬停只显示一条问题、回答摘要与时间，点击和键盘定位原请求。",
        "requestRef": "user:thread-screenshot-20261203:1e4609c1-3c2e-4b6c-8c7f-0a77f9ed930e",
        "review": {
          "sourceDigest": "ec89d52b76621def1814179d805494689062c60aaee2b5894a4c03fc10249034",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-prototype/evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-thread的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-thread的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-prototype/evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "ec89d52b76621def1814179d805494689062c60aaee2b5894a4c03fc10249034",
        "feedbackId": "feedback-18fc6d4c3948ea9cc1c92e5c",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "6266671970561354d28993333008a09a4bfc80105957d3fc1d66782d0a1eb89e",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-thread的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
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
        "id": "pr194-merge-20261202-desktop-global-search",
        "revision": 129,
        "request": "合并后复核共享Search原型；保持现有紧凑结果、键盘选择、关闭及父聊天草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Settings scroll dependency: .local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-global-search的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-global-search的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Settings scroll dependency: .local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d",
        "feedbackId": "pr194-merge-20261202-desktop-global-search",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/search-experience-contract.md"
          ],
          "sourceDigest": "b33ad9971640a7696e2ea45c7ccf019710155b27ff922417b9e5e387d6c79334",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-global-search的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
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
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-chat-text-editor的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。",
        "evidence": ".local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. .local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. .local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "9c6a41a15047c6158a94eb9b5fee4efb106d8b8035d852b3a399fbe8b035f78d",
        "feedbackId": "feedback-95382a9fbe797b0a1a8d59ad",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/chat-layout-contract.md",
            "docs/client/common/ui-identity/components.md"
          ],
          "sourceDigest": "d557136618d085ef13d11fe699fc70ce5f9a671fc94d954f21b412448fba4ae0",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-chat-text-editor的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
        }
      },
      "feedback": {
        "id": "feedback-95382a9fbe797b0a1a8d59ad",
        "revision": 31,
        "request": "编辑态挤压下方且风格不符；统一同类快捷编辑的稳定几何、字体与公共焦点效果",
        "requestRef": "user:quick-edit:c42db9a7-97d3-4477-96fd-d9050a227b50",
        "review": {
          "sourceDigest": "9c6a41a15047c6158a94eb9b5fee4efb106d8b8035d852b3a399fbe8b035f78d",
          "evidence": ".local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. .local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. .local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-chat-text-editor的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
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
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-chat-leaf-frame的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
        "sourceDigest": "a3b1b5d297741e2e1b7041e049f65771b01a8842818536c907a8f91526cbcae4",
        "feedbackId": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md"
          ],
          "sourceDigest": "75d2566305e2f96697f2c3deab05de2c1a0d1feda31777273b97895251cb03dc",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-chat-leaf-frame的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
        }
      },
      "feedback": {
        "id": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "revision": 32,
        "request": "合并后保留单一共享内叶外框；宽窗停靠时父聊天可输入，窄窗详情与线程收在父工作湾内，回程保留草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "a3b1b5d297741e2e1b7041e049f65771b01a8842818536c907a8f91526cbcae4",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-chat-leaf-frame的共享呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与设计规则判断，不表示新跑了原生或全业务验收。"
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
        "id": "feedback-c28a0e3e3f2d1f87d7cb5458",
        "revision": 43,
        "request": "修复同一请求轨按 Escape 关闭后仍保持焦点时，方向键不能重新打开原列表；保留悬停、34px单行列表和原消息定位。",
        "requestRef": "native-6a8b6da-escape-arrow-reopen",
        "review": {
          "sourceDigest": "c4655aa18457668518f34382319de9824bf983219352e160524c5ebce7a8f081",
          "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-request-index的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用已审修改项的原索引字节重算，完整原摘要与确认一致；变更仅限合同修正及公共IconButton样式参数传递。未指定appearance的默认control保持，原composer角色现正确传给Button；原始渲染断言已证明8px圆角及composer标记。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。"
        }
      },
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-request-index的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用已审修改项的原索引字节重算，完整原摘要与确认一致；变更仅限合同修正及公共IconButton样式参数传递。未指定appearance的默认control保持，原composer角色现正确传给Button；原始渲染断言已证明8px圆角及composer标记。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。",
        "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
        "sourceDigest": "c4655aa18457668518f34382319de9824bf983219352e160524c5ebce7a8f081",
        "feedbackId": "feedback-c28a0e3e3f2d1f87d7cb5458",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "6266671970561354d28993333008a09a4bfc80105957d3fc1d66782d0a1eb89e",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-request-index的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用已审修改项的原索引字节重算，完整原摘要与确认一致；变更仅限合同修正及公共IconButton样式参数传递。未指定appearance的默认control保持，原composer角色现正确传给Button；原始渲染断言已证明8px圆角及composer标记。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。"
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
        "revision": 40,
        "request": "原生 Browser 接管卡片已正确渲染但落在视口下方。恢复新会话默认跟随消息尾部，未测量估算不得判定用户已上滚；真实上滚和请求定位继续保持阅读位置。",
        "requestRef": "native-e2ba-browser-handoff-below-viewport",
        "review": {
          "sourceDigest": "200edee76557006a5f353914cb169a8ebf83039d014656b3bcdb786957f20387",
          "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-browser的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用已审修改项的原索引字节重算，完整原摘要与确认一致；变更仅限合同修正及公共IconButton样式参数传递。未指定appearance的默认control保持，原composer角色现正确传给Button；原始渲染断言已证明8px圆角及composer标记。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。"
        }
      },
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-browser的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用已审修改项的原索引字节重算，完整原摘要与确认一致；变更仅限合同修正及公共IconButton样式参数传递。未指定appearance的默认control保持，原composer角色现正确传给Button；原始渲染断言已证明8px圆角及composer标记。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。",
        "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
        "sourceDigest": "200edee76557006a5f353914cb169a8ebf83039d014656b3bcdb786957f20387",
        "feedbackId": "feedback-9f530c8630edd3e970c030f8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "6266671970561354d28993333008a09a4bfc80105957d3fc1d66782d0a1eb89e",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-browser的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。用已审修改项的原索引字节重算，完整原摘要与确认一致；变更仅限合同修正及公共IconButton样式参数传递。未指定appearance的默认control保持，原composer角色现正确传给Button；原始渲染断言已证明8px圆角及composer标记。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。"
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
        "revision": 37,
        "request": "删斜杠按钮，单独 / 保留，只展示匹配命令，保持输入焦点。",
        "requestRef": "user-20261202-slash",
        "review": {
          "sourceDigest": "ce90b59256222d1c054c69e941b9d0dd036fa19c27ad70334db97f4e27f4b6bb",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
          "target": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-command-suggestions的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。"
        }
      },
      "confirmation": {
        "by": "agent:auth-cua-integration",
        "request": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-command-suggestions的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; .local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: .local/development/window-startup/cover-preview/result.json; Chat dependency review: .local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; dependency review 2026-12-04: this surface's own presentation and adapter are unchanged. Shared feedback now owns top/function and bottom-right/process placement; its exported confirmation API is unchanged. Reuse the existing evidence above and /tmp/pt-feedback-visual-results.json for this dependency delta only. No new full-product or Native proof claimed.; 本轮只新增登录完整任务的层级、上下余量与恢复评审规则。此面的共享源码和产品合同未变化；复用已通过证据。规则适用于已有任务边界，不要求把Auth布局套入其他产品面，也不提升原生或全产品证明。; /tmp/pt-auth-cua-integration/advisory.txt 独立源代码与规则增量复审；既有交互证据复用，当前原生证明待验。; /tmp/pt-auth-cua-integration/repaired-ui-remaining/evidence.json 原始渲染结果：frame与composer已OBSERVED，Mobile查询身份断言修正后待验；无原生证明。",
        "sourceDigest": "ce90b59256222d1c054c69e941b9d0dd036fa19c27ad70334db97f4e27f4b6bb",
        "feedbackId": "feedback-6fb26c5e2fee13662b277d44",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "6266671970561354d28993333008a09a4bfc80105957d3fc1d66782d0a1eb89e",
          "judgment": "本轮复核现行第3条完整任务、公共控件与反馈，以及第7条稳定锚点、媒体边界和浮层规则：desktop-agent-command-suggestions的本面呈现和适配器保持，原有恢复入口、状态数据和公共组件归属保持。手机规则消除旧188px与data-immersive表述，明确当前宽度预算、固定状态栏安全区和封面接缝；它只作用于所属手机身份任务。保留原确认的交互证据；当前复核只刷新合同与已审公共依赖判断，不表示新跑了原生或全业务验收。"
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
