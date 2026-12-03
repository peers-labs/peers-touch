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
        "revision": 17,
        "request": "Settings 底部太靠近窗口边缘；统一宽窄窗口及长短内容的底部留白。",
        "requestRef": "user:android-settings-bottom-20261203",
        "review": {
          "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
          "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "Settings共用单一滚动组件；长页面按自然高度滚动，宽窄窗口底部均留48px。短内容不拉伸卡片，切换时外框与侧栏稳定。SectionHost只负责挂载与缓存。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
        "feedbackId": "feedback-64eabfe4c13254c890f5547e",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/navigation-and-settings-ownership.md",
            "docs/client/common/ui-identity/layout.md"
          ],
          "sourceDigest": "ee7b1fd3ec835e70f7ea31571c69c68a79095fb031104fef9bf4f047431c1b44",
          "judgment": "按宪章§2.7与Settings合同，外框固定、内容自然流动；宽窄明暗四组中长页底部47.77–48.08px，短页不拉伸卡片，切换外框坐标相同且无横向溢出。已查看长短页截图。Agent放行只用于接入和Native验证，不代表用户验收。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "revision": 9,
        "request": "身份封面顶部边角贴到卡片顶边；未上传虚线与上传完成图片边界不重合。统一空态、上传中、完成态的12px内边距和圆角。",
        "requestRef": "user:android-profile-cover-insets-20261203",
        "review": {
          "sourceDigest": "30240c6a856c14a65650636ad35be8736f8fb3295d5132b9e4cfeb8a31bad1fd",
          "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; actual wide/narrow light/dark empty/uploading/uploaded screenshots opened; four cases measure equal 12px insets and identical media bounds. Prototype evidence only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "封面120px外区内四边均留12px；空态虚线、上传预览、最终图片共用同一圆角与裁切区域。保留头像重叠及内部编辑动作；真实上传、保存和恢复仍由AccountTab与Native Journey验证。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; actual wide/narrow light/dark empty/uploading/uploaded screenshots opened; four cases measure equal 12px insets and identical media bounds. Prototype evidence only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "30240c6a856c14a65650636ad35be8736f8fb3295d5132b9e4cfeb8a31bad1fd",
        "feedbackId": "feedback-b5adbd690eb298402faeeda6",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/client/common/ui-identity/layout.md"
          ],
          "sourceDigest": "bceb8729a75d30d8aab3604ea2fc7957a133ddcf5b23e42904b7938231ad08d6",
          "judgment": "按宪章§2.7和Settings合同，媒体状态不改变边界；真实渲染四种组合中外区120px，四边12px，三态坐标与尺寸相同。已查看截图，圆角和顶部留白一致，未增加装饰边框；这次Agent放行不代表用户验收或Native上传通过。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "revision": 37,
        "request": "用户要求二维码浮层与母弹窗底边对齐，小窗口完整可用；真实扫码仍失败，启动与扫码修复统一落在 peers-android。",
        "requestRef": "user:android-qr-parent-bottom-20261203",
        "review": {
          "sourceDigest": "cc866d8fb67b54cd9ef99a59a088d2a4ef5d7f934fec1d477a8574c69906666c",
          "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "母 Dialog 右侧的二维码浮层共底边，四个视口差不超过1px。320×440内二维码完整，无横向溢出；尺寸和滚动保持定位。Escape只关闭扫码展示，键盘重开沿用同一码并恢复按钮焦点；手机确认后旧码隐藏，账号就绪后收起。公共原语分开定位锚点与触发按钮，共享呈现为唯一owner。原表单和同级阶段尺寸合同保留；本轮不重新证明原有无改动应用Tab/认证项，也不将原型推进当作真实扫码、开通、认证或消息投递。\n本轮仅增加身份封面三态共边界规则与原型上传进度的中英文文案；本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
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
          "sourceDigest": "98f607c92e492e7137e7eb8890c259532a354ee093dd6f77c16bae7112a0e0b2",
          "judgment": "母 Dialog 右侧的二维码浮层共底边，四个视口差不超过1px。320×440内二维码完整，无横向溢出；尺寸和滚动保持定位。Escape只关闭扫码展示，键盘重开沿用同一码并恢复按钮焦点；手机确认后旧码隐藏，账号就绪后收起。公共原语分开定位锚点与触发按钮，共享呈现为唯一owner。原表单和同级阶段尺寸合同保留；本轮不重新证明原有无改动应用Tab/认证项，也不将原型推进当作真实扫码、开通、认证或消息投递。\n本轮仅增加身份封面三态共边界规则与原型上传进度的中英文文案；本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "id": "feedback-5803ebd789f496935827c9a3",
        "revision": 58,
        "request": "用户否决启动动画：必须沿用原有 Logo 并保持其中心位置，查明实际卡住原因；启动与唤醒均须在真实原生路径验证。",
        "requestRef": "desktop-boot-logo-rejection-20261203",
        "review": {
          "sourceDigest": "efd09149b6f6ab0a5b8b7e7cadfd2ca5dba8e01fcb4b393bb61969fd7ca0182e",
          "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/boot-preview/result.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; /tmp/pt-android-authority-cache-tests.log; /tmp/pt-android-authority-cache-tests.log; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/first-logo-document/result.json; /tmp/pt-android-first-logo-document.log; /tmp/pt-android-integration/v9/scoped-hash-tests.log; /tmp/pt-android-integration/v9/module-default-cache/browser.json; /tmp/pt-android-integration/v9/module-lazy-ready/browser.json; /tmp/pt-android-integration/v9/module-default-cache/browser.json; /tmp/pt-android-integration/v9/module-lazy-ready/browser.json; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "真实渲染显示原有白色圆角 Logo，96×96，360×640 与320×440两轴中心误差0。亮暗主题保持原图；圆环实测20×20，连续相位不重置；减少动态效果时无旋转。启动呈现是共享 HTML，原型只供应资产与主题，不复制布局，不代表身份和原生生命周期已通过。先修正既有遮罩释放和唤醒兼容性，再完成真实 make Desktop Journey。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n独立审查补齐当前合同已有的卡住恢复：原生命令五秒无结果显示原有失败重试，仍保留同一遮罩，不暴露未确认界面；重试忽略旧结果。Logo布局没有改变，沿用已检查的原型图片；真实恢复的早期DOM观察与原生Journey随后单独取证。\n启动排查确认完整门禁依赖图读取132份源码，128份AST缓存每次淘汰后重复解析112份。既有内容绑定缓存扩至256，并按当前内容复用CSS import语法结果；仍逐次读取当前源码、核对目录与import解析，不缓存放行结论。42项原始门禁及新增完整依赖图/CSS回归通过，同尺寸同时间戳修改、链接替换与新目录仍被拒绝。Auth共享HTML、Logo、连续旋转与PIN交互均未改动，沿用本轮已打开的完整原型证据；上轮原生仍在30.4秒触发超时，本轮继续原生复验，未升级旧证明。\n原生冷恢复已通过登录、PIN决策、扩展中心和记忆尺寸；首帧观测发现76ms时原Logo尚未加载，后续1833帧正常。现由既有Vite接线将同一PNG原始字节直接放入初始HTML和preload，仍调用唯一共享bootSurfaceHtml；不改尺寸、位置、节点或动画。当前Vite配置真实产出的文档在360×640、1100×760亮色及320×440暗色的全部首帧中，原图已加载、96×96且两轴居中。已打开两张截图；PNG字节逐字节相同。完整源码门禁、30秒watchdog、原生输入和被动焦点观察均未改动。此证据仅证明初始呈现，冷恢复、重载、重定位、减少动态与退出仍须按原始原生Journey取证。\n本轮仅消除完整同步门禁内重复的内容摘要计算：呈现源码与哲学文档共用现有单次读取作用域，同一文件只读取和计算一次，成功或失败后全部释放，下一请求重新读取当前字节。没有缓存放行结论，没有并行线程、监听通知代替字节检查、缩小范围或延长期限。共享HTML、Logo、动画、登录和窗口代码未改，沿用本轮已打开的原型证据。43项原始及新增门禁回归通过；新增用同尺寸同时间戳哲学修改检查成功后、失败后和恢复后的重读。此处只放行源码性能修复，真实启动及扫码仍待当前源码复验。\n本轮修复实测的启动加载归属：App 静态引入 ReadyView 导致登录前拉取整个登录后树。现有完整同步门禁和默认缓存下原始 React 挂载27.303秒；仅诊断性延后 ReadyView 后16.37秒。撤回无实际收益的摘要计算实验，完整同步门禁保持原样。由 App 的启动 hook 在身份进入 ready 后加载唯一 ReadyView；代码未就绪时向现有 useWindowSurface 投影 resuming，不提前选择原生窗口或释放原始HTML。失败和30秒模块加载期限使用原有错误/重试表面，退出身份或超时的旧结果不得进入新表面。Logo、动画、布局、身份状态机、运行时、PageHost 与页面 alive 策略不变。沿用本轮已打开的原型证据，真实启动及扫码仍待当前源码复验。\n本轮修复实测的启动加载归属：App 静态引入 ReadyView 导致登录前拉取整个登录后树。现有完整同步门禁和默认缓存下原始 React 挂载27.303秒；仅诊断性延后 ReadyView 后16.37秒。撤回无实际收益的摘要计算实验，完整同步门禁保持原样。由 App 的启动 hook 在身份进入 ready 后加载唯一 ReadyView；代码未就绪时向现有 useWindowSurface 投影 resuming，不提前选择原生窗口或释放原始HTML。失败和30秒模块加载期限使用原有错误/重试表面，退出身份或超时的旧结果不得进入新表面。Logo、动画、布局、身份状态机、运行时、PageHost 与页面 alive 策略不变。沿用本轮已打开的原型证据，真实启动及扫码仍待当前源码复验。\n本轮仅增加身份封面三态共边界规则与原型上传进度的中英文文案；本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/boot-preview/result.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; /tmp/pt-android-authority-cache-tests.log; /tmp/pt-android-authority-cache-tests.log; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/first-logo-document/result.json; /tmp/pt-android-first-logo-document.log; /tmp/pt-android-integration/v9/scoped-hash-tests.log; /tmp/pt-android-integration/v9/module-default-cache/browser.json; /tmp/pt-android-integration/v9/module-lazy-ready/browser.json; /tmp/pt-android-integration/v9/module-default-cache/browser.json; /tmp/pt-android-integration/v9/module-lazy-ready/browser.json; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "efd09149b6f6ab0a5b8b7e7cadfd2ca5dba8e01fcb4b393bb61969fd7ca0182e",
        "feedbackId": "feedback-5803ebd789f496935827c9a3",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md"
          ],
          "sourceDigest": "6f5a207a719f5e17d0115a3ecb57266012902b667d89dd54578bbb22758b9c19",
          "judgment": "真实渲染显示原有白色圆角 Logo，96×96，360×640 与320×440两轴中心误差0。亮暗主题保持原图；圆环实测20×20，连续相位不重置；减少动态效果时无旋转。启动呈现是共享 HTML，原型只供应资产与主题，不复制布局，不代表身份和原生生命周期已通过。先修正既有遮罩释放和唤醒兼容性，再完成真实 make Desktop Journey。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n独立审查补齐当前合同已有的卡住恢复：原生命令五秒无结果显示原有失败重试，仍保留同一遮罩，不暴露未确认界面；重试忽略旧结果。Logo布局没有改变，沿用已检查的原型图片；真实恢复的早期DOM观察与原生Journey随后单独取证。\n启动排查确认完整门禁依赖图读取132份源码，128份AST缓存每次淘汰后重复解析112份。既有内容绑定缓存扩至256，并按当前内容复用CSS import语法结果；仍逐次读取当前源码、核对目录与import解析，不缓存放行结论。42项原始门禁及新增完整依赖图/CSS回归通过，同尺寸同时间戳修改、链接替换与新目录仍被拒绝。Auth共享HTML、Logo、连续旋转与PIN交互均未改动，沿用本轮已打开的完整原型证据；上轮原生仍在30.4秒触发超时，本轮继续原生复验，未升级旧证明。\n原生冷恢复已通过登录、PIN决策、扩展中心和记忆尺寸；首帧观测发现76ms时原Logo尚未加载，后续1833帧正常。现由既有Vite接线将同一PNG原始字节直接放入初始HTML和preload，仍调用唯一共享bootSurfaceHtml；不改尺寸、位置、节点或动画。当前Vite配置真实产出的文档在360×640、1100×760亮色及320×440暗色的全部首帧中，原图已加载、96×96且两轴居中。已打开两张截图；PNG字节逐字节相同。完整源码门禁、30秒watchdog、原生输入和被动焦点观察均未改动。此证据仅证明初始呈现，冷恢复、重载、重定位、减少动态与退出仍须按原始原生Journey取证。\n本轮仅消除完整同步门禁内重复的内容摘要计算：呈现源码与哲学文档共用现有单次读取作用域，同一文件只读取和计算一次，成功或失败后全部释放，下一请求重新读取当前字节。没有缓存放行结论，没有并行线程、监听通知代替字节检查、缩小范围或延长期限。共享HTML、Logo、动画、登录和窗口代码未改，沿用本轮已打开的原型证据。43项原始及新增门禁回归通过；新增用同尺寸同时间戳哲学修改检查成功后、失败后和恢复后的重读。此处只放行源码性能修复，真实启动及扫码仍待当前源码复验。\n本轮修复实测的启动加载归属：App 静态引入 ReadyView 导致登录前拉取整个登录后树。现有完整同步门禁和默认缓存下原始 React 挂载27.303秒；仅诊断性延后 ReadyView 后16.37秒。撤回无实际收益的摘要计算实验，完整同步门禁保持原样。由 App 的启动 hook 在身份进入 ready 后加载唯一 ReadyView；代码未就绪时向现有 useWindowSurface 投影 resuming，不提前选择原生窗口或释放原始HTML。失败和30秒模块加载期限使用原有错误/重试表面，退出身份或超时的旧结果不得进入新表面。Logo、动画、布局、身份状态机、运行时、PageHost 与页面 alive 策略不变。沿用本轮已打开的原型证据，真实启动及扫码仍待当前源码复验。\n本轮修复实测的启动加载归属：App 静态引入 ReadyView 导致登录前拉取整个登录后树。现有完整同步门禁和默认缓存下原始 React 挂载27.303秒；仅诊断性延后 ReadyView 后16.37秒。撤回无实际收益的摘要计算实验，完整同步门禁保持原样。由 App 的启动 hook 在身份进入 ready 后加载唯一 ReadyView；代码未就绪时向现有 useWindowSurface 投影 resuming，不提前选择原生窗口或释放原始HTML。失败和30秒模块加载期限使用原有错误/重试表面，退出身份或超时的旧结果不得进入新表面。Logo、动画、布局、身份状态机、运行时、PageHost 与页面 alive 策略不变。沿用本轮已打开的原型证据，真实启动及扫码仍待当前源码复验。\n本轮仅增加身份封面三态共边界规则与原型上传进度的中英文文案；本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "revision": 23,
        "request": "Thread 按截图展示贯穿阅读区的细横刻度；悬停只显示一条问题、回答摘要与时间，点击和键盘定位原请求。",
        "requestRef": "user:thread-screenshot-20261203:1e4609c1-3c2e-4b6c-8c7f-0a77f9ed930e",
        "review": {
          "sourceDigest": "ec89d52b76621def1814179d805494689062c60aaee2b5894a4c03fc10249034",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-prototype/evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "已实际打开宽窗与1000px窄窗截图。细横刻度保留阅读起边，当前项更长更深；悬停只显示单条截断问题、三行以内原回答和来源时间，没有列表按钮或常驻卡片。点击原请求及End/Escape/Home/Enter定位已执行，单一共享组件供Portal与Desktop数据适配。遵守宪章§2.3、§2.6及Agent Thread合同。主会话紧凑列表不变；此次放行不是用户验收，原生Thread、真实会话及Browser复验仍须执行。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮仅增加身份封面三态共边界规则与原型上传进度的中英文文案；本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-prototype/evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "ec89d52b76621def1814179d805494689062c60aaee2b5894a4c03fc10249034",
        "feedbackId": "feedback-18fc6d4c3948ea9cc1c92e5c",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e7739d33d1baf610abb6112ba7aff85740d414766c4b6790c3de4d5072d98921",
          "judgment": "已实际打开宽窗与1000px窄窗截图。细横刻度保留阅读起边，当前项更长更深；悬停只显示单条截断问题、三行以内原回答和来源时间，没有列表按钮或常驻卡片。点击原请求及End/Escape/Home/Enter定位已执行，单一共享组件供Portal与Desktop数据适配。遵守宪章§2.3、§2.6及Agent Thread合同。主会话紧凑列表不变；此次放行不是用户验收，原生Thread、真实会话及Browser复验仍须执行。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮仅增加身份封面三态共边界规则与原型上传进度的中英文文案；本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "revision": 121,
        "request": "合并后复核共享Search原型；保持现有紧凑结果、键盘选择、关闭及父聊天草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "当前Portal实际唤起Search并输入项目，已查看搜索无结果状态截图；查询、分类、关闭和具体引导保持，没有常驻操作栏。原内容和右侧元数据规则未改动，本次无结果样本不新增结果行的证明。Thread新增规则不改变Search的原始来源、读取准入和恢复合同，源码及原呈现沿用。此处仅刷新现行哲学绑定，不新增Native或跨机器证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。Search引用的Lark共享依赖已按本轮四视口真实原型重验；Search自身源码和动作未改动。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮只改变Settings原型的滚动依赖；Search共享呈现、数据、动作及定位ref保持原样。刷新依赖绑定并沿用原始Search证据，不重跑或提升无关Native证明。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d",
        "feedbackId": "pr194-merge-20261202-desktop-global-search",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/search-experience-contract.md"
          ],
          "sourceDigest": "d7f586682e3a2ba203b6d8e69f22f36ded96c3f237c5a4b0668b9a9ddc94b78e",
          "judgment": "原Search判断和证据边界保持；本轮仅刷新其Settings原型的实际依赖。共享滚动组件保持原搜索定位ref与data钩子，原型渲染中固定外框不变；不声称本轮重验Search全流程或外部集成。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "by": "agent:GPT6",
        "request": "同类快捷编辑沿用读态文字槽的宽高、字体、对齐，保留图标、动作槽和相邻元数据；长草稿在槽内滚动，统一公共inline-edit圆角焦点；聊天顶部保持只读。",
        "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.",
        "sourceDigest": "9c6a41a15047c6158a94eb9b5fee4efb106d8b8035d852b3a399fbe8b035f78d",
        "feedbackId": "feedback-95382a9fbe797b0a1a8d59ad",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/chat-layout-contract.md",
            "docs/client/common/ui-identity/components.md"
          ],
          "sourceDigest": "5e4aba3147d592c18c6414b674cc14cfcdce17af83098032a9b6fe80aea77754",
          "judgment": "原型实测两态共用文字槽、相邻内容无位移且字体相同。原生持久化命令及权限留在原宿主，不增加顶部入口；公共字段持有焦点样式，页面不画第二套边框。"
        }
      },
      "feedback": {
        "id": "feedback-95382a9fbe797b0a1a8d59ad",
        "revision": 21,
        "request": "编辑态挤压下方且风格不符；统一同类快捷编辑的稳定几何、字体与公共焦点效果",
        "requestRef": "user:quick-edit:c42db9a7-97d3-4477-96fd-d9050a227b50",
        "review": {
          "sourceDigest": "9c6a41a15047c6158a94eb9b5fee4efb106d8b8035d852b3a399fbe8b035f78d",
          "evidence": "/Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.",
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
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "a3b1b5d297741e2e1b7041e049f65771b01a8842818536c907a8f91526cbcae4",
        "feedbackId": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md"
          ],
          "sourceDigest": "f45cc2928f7887007a3c4dc62296158b71fcf37a2a0a93cac2a027efd76832a2",
          "judgment": "当前Portal实际打开消息、选择原聊天并打开详情，已查看1440px和1000px叶面截图。原共享外框沿同一父工作湾分配，保留中性边线和单一内容边界；本次Thread哲学修订仅适用于Agent阅读刻度，不改变Social内叶的分配、焦点及草稿合同。重新放行未改变的叶面，既有跨端功能证明不扩展为本轮新证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "feedback": {
        "id": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "revision": 24,
        "request": "合并后保留单一共享内叶外框；宽窗停靠时父聊天可输入，窄窗详情与线程收在父工作湾内，回程保留草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "a3b1b5d297741e2e1b7041e049f65771b01a8842818536c907a8f91526cbcae4",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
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
        "id": "feedback-c28a0e3e3f2d1f87d7cb5458",
        "revision": 33,
        "request": "修复同一请求轨按 Escape 关闭后仍保持焦点时，方向键不能重新打开原列表；保留悬停、34px单行列表和原消息定位。",
        "requestRef": "native-6a8b6da-escape-arrow-reopen",
        "review": {
          "sourceDigest": "833f52535d2529609cfe02c1fedb5664b247262acc83288918f0ec5082e13c82",
          "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "Only overlays.tsx in this presentation dependency set changes during auth integration. Independent source inspection confirms Popover still supplies no ID, so it uses the original generated-ID registration, positioning, dismissal and focus path; the Tooltip description change is not invoked by RequestIndex. The current Portal verifies 34px single-line list rows, hover, Escape then ArrowDown while still focused, and Enter navigation/close. No separate list button or new navigation owner is introduced. The consumer presentation is unchanged; refresh its complete source binding after integrating the shared file. This review does not renew unrelated Agent runtime acceptance.\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。原语overlays.tsx的完整文件摘要变化；RequestIndex未传positionAnchor，默认触发按钮定位、hover/关闭/焦点逻辑不变。当前真实浏览器已复验hover、34px行高、Escape收起、ArrowDown重开和Enter定位。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "833f52535d2529609cfe02c1fedb5664b247262acc83288918f0ec5082e13c82",
        "feedbackId": "feedback-c28a0e3e3f2d1f87d7cb5458",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e7739d33d1baf610abb6112ba7aff85740d414766c4b6790c3de4d5072d98921",
          "judgment": "Only overlays.tsx in this presentation dependency set changes during auth integration. Independent source inspection confirms Popover still supplies no ID, so it uses the original generated-ID registration, positioning, dismissal and focus path; the Tooltip description change is not invoked by RequestIndex. The current Portal verifies 34px single-line list rows, hover, Escape then ArrowDown while still focused, and Enter navigation/close. No separate list button or new navigation owner is introduced. The consumer presentation is unchanged; refresh its complete source binding after integrating the shared file. This review does not renew unrelated Agent runtime acceptance.\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。原语overlays.tsx的完整文件摘要变化；RequestIndex未传positionAnchor，默认触发按钮定位、hover/关闭/焦点逻辑不变。当前真实浏览器已复验hover、34px行高、Escape收起、ArrowDown重开和Enter定位。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "revision": 32,
        "request": "原生 Browser 接管卡片已正确渲染但落在视口下方。恢复新会话默认跟随消息尾部，未测量估算不得判定用户已上滚；真实上滚和请求定位继续保持阅读位置。",
        "requestRef": "native-e2ba-browser-handoff-below-viewport",
        "review": {
          "sourceDigest": "3e95cb37d877a706c8cfea432e0c819959661842f7d886ec00ecf08a76148889",
          "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "Only fields.tsx in this presentation dependency set changes during auth integration. BrowserSurface consumes TextField, whose implementation, ref forwarding and input-event semantics are unchanged; the changed PasswordField wrapper is not invoked here. Current Portal clicks/keys verify an empty address, retained per-tab draft, new/closed/reopened tab draft continuity and Escape, with the address still visible at 1000px. The wide/narrow screenshots preserve the inherited two-track Browser anatomy. No real webpage or CDP result is claimed; this refresh covers only shared input compatibility.\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "3e95cb37d877a706c8cfea432e0c819959661842f7d886ec00ecf08a76148889",
        "feedbackId": "feedback-9f530c8630edd3e970c030f8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e7739d33d1baf610abb6112ba7aff85740d414766c4b6790c3de4d5072d98921",
          "judgment": "Only fields.tsx in this presentation dependency set changes during auth integration. BrowserSurface consumes TextField, whose implementation, ref forwarding and input-event semantics are unchanged; the changed PasswordField wrapper is not invoked here. Current Portal clicks/keys verify an empty address, retained per-tab draft, new/closed/reopened tab draft continuity and Escape, with the address still visible at 1000px. The wide/narrow screenshots preserve the inherited two-track Browser anatomy. No real webpage or CDP result is claimed; this refresh covers only shared input compatibility.\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
        "revision": 29,
        "request": "删斜杠按钮，单独 / 保留，只展示匹配命令，保持输入焦点。",
        "requestRef": "user-20261202-slash",
        "review": {
          "sourceDigest": "b9a3a28afb4af9fe7d0cea4e3c58cb1c3cf7e92c7abbccf85b6de1086a6cf9d4",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
          "target": "当前Portal重新执行单独/、未知命令、匹配前缀保留焦点、主会话34px紧凑列表、Escape后键盘重开、Browser空地址和每页草稿/重开场景。已查看相应截图。Thread刻度的新规则仅约束Agent子线程；原主会话、Composer及Browser的既有目标保持。批准当前同源呈现继续原生验证，不以原型回放替代当前Native证据。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "confirmation": {
        "by": "agent:GPT6",
        "request": "设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: /Users/bytedance/Documents/Projects/peers-touch/peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。",
        "sourceDigest": "b9a3a28afb4af9fe7d0cea4e3c58cb1c3cf7e92c7abbccf85b6de1086a6cf9d4",
        "feedbackId": "feedback-6fb26c5e2fee13662b277d44",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e7739d33d1baf610abb6112ba7aff85740d414766c4b6790c3de4d5072d98921",
          "judgment": "当前Portal重新执行单独/、未知命令、匹配前缀保留焦点、主会话34px紧凑列表、Escape后键盘重开、Browser空地址和每页草稿/重开场景。已查看相应截图。Thread刻度的新规则仅约束Agent子线程；原主会话、Composer及Browser的既有目标保持。批准当前同源呈现继续原生验证，不以原型回放替代当前Native证据。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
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
