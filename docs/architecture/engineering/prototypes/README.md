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
        "by": "user:shuxian",
        "request": "用户回复“可以，实现吧”，确认当前展示的Network原型并授权落地Desktop。此确认不扩大真实Relay链路或正式Acceptance的验证范围。",
        "evidence": ".local/review/network-layout/prototype-verification.json; .local/review/network-layout/native-verification.json; .local/review/network-layout/verification.json; user:network-implementation-approved-20261205",
        "sourceDigest": "2049ed2d4c9b87502fb8d65cf75a7a8b15b2a52a74bc8398762f41c7afb79194",
        "feedbackId": "feedback-617e28b78f625a026a5e0944",
        "prototypeId": "ui-system"
      },
      "feedback": {
        "id": "feedback-617e28b78f625a026a5e0944",
        "revision": 10,
        "request": "修正Network行布局、文字与折叠图标对齐，并明确当前Station接入是Direct还是Relay中继；先修共享原型再接线验证。",
        "requestRef": "user:network-layout-relay-feedback-20261204",
        "review": {
          "sourceDigest": "2049ed2d4c9b87502fb8d65cf75a7a8b15b2a52a74bc8398762f41c7afb79194",
          "evidence": ".local/review/network-layout/prototype-verification.json; .local/review/network-layout/native-verification.json; .local/review/network-layout/verification.json",
          "target": "用户已确认的Network字体、图标及状态行对齐，Station直连与Relay中继接入信息；Desktop已接入真实投影。"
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
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "5403485a701722ff5a64e857b45e4bff3df3a21e718ee9eca0d84d9452d97c98",
        "feedbackId": "feedback-798842fc171b218dab2a2347",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "47083b1aca9474b0a64fc18272ee591746dea7e84406c83ab8c8a41c3dcf3e3d",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
        }
      },
      "feedback": {
        "id": "feedback-798842fc171b218dab2a2347",
        "revision": 16,
        "request": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。",
        "requestRef": "user:avatar-hover-controls-20261204",
        "review": {
          "sourceDigest": "5403485a701722ff5a64e857b45e4bff3df3a21e718ee9eca0d84d9452d97c98",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。"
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
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "3de9617242c839a5e175fe6370a308183db28254ea47dcdeb6b9b46e78826964",
        "feedbackId": "feedback-043150868ed5e61048b9d7ac",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/bot/integration.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "127a07f537ae5e00e98a58cf87c05edd78117020817e7c0616e7b8543c23127a",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
        }
      },
      "feedback": {
        "id": "feedback-043150868ed5e61048b9d7ac",
        "revision": 21,
        "request": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。",
        "requestRef": "user:avatar-hover-controls-20261204",
        "review": {
          "sourceDigest": "3de9617242c839a5e175fe6370a308183db28254ea47dcdeb6b9b46e78826964",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。"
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
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "Shared avatar dependency and current philosophy snapshot reconciled; own presentation retained."
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
        "feedbackId": "feedback-64eabfe4c13254c890f5547e",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/navigation-and-settings-ownership.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "b977184d272a65b1c8aee86553247fa9fdc9538e820b2ac8ca0bbdc46c538145",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
        "id": "feedback-6042b3c4fd426f1c4999b138",
        "revision": 22,
        "request": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。",
        "requestRef": "user:avatar-hover-controls-20261204",
        "review": {
          "sourceDigest": "30240c6a856c14a65650636ad35be8736f8fb3295d5132b9e4cfeb8a31bad1fd",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "30240c6a856c14a65650636ad35be8736f8fb3295d5132b9e4cfeb8a31bad1fd",
        "feedbackId": "feedback-6042b3c4fd426f1c4999b138",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "c4838129cb35ddc3c419b6edc36e2710a68f9d5aca9bfd58447a6fef0a1c18f5",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
        "id": "feedback-d975777af88c34aa662b5045",
        "revision": 59,
        "request": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。",
        "requestRef": "user:avatar-hover-controls-20261204",
        "review": {
          "sourceDigest": "f5b6c71cd94237835c647984bf752761cbe5d1a103d64795bd78b7edb7ee0a33",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "f5b6c71cd94237835c647984bf752761cbe5d1a103d64795bd78b7edb7ee0a33",
        "feedbackId": "feedback-d975777af88c34aa662b5045",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/lark/experience-contract.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "0b5de104c599814bb36fdb0b1bda87573e4f97c477f71f757a783ed5af9ea8d2",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
        "id": "feedback-7e9fb49afa3df9628f506542",
        "revision": 96,
        "request": "登录小窗口进入正式大窗口时Logo偏移；保持现有96px图标、加载环相位与弹簧动效，在原生尺寸变化时保持原始WebView尺寸并居中，最终绘制确认后交回页面。",
        "requestRef": "logo-native-window-resize-20261204",
        "review": {
          "sourceDigest": "c47e2beef4be60ae152ddbad6c68b12d3b57702b4c1abe0170c37c5abadb90d7",
          "evidence": ".local/review/logo-resize/prototype/review.json; .local/review/logo-resize/prototype/; /tmp/pt-window-animation-probe/mirror/result.json",
          "target": "保持原型中同一96px Logo与加载环，原生缩放过程也保持内容中心，完成绘制后进入目标页面。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "已核对当前视觉锚点条款与Desktop Auth合同；同一HTML布局、96px Logo、亮暗背景与加载环继续由共享组件持有。窗口静止时在原始HTML完整画面下准备目标WebView尺寸，绘制确认后撤下准备画面再启动弹簧。动效期间原始WebView固定在原生容器内，AppKit只移动容器并等分四侧边距，加载环继续真实旋转，结束不再改变WebKit尺寸。尺寸、父视图恢复与代际清理仍由窗口流程持有。原型四种主题/尺寸证据复用；生产绘制待真实登录验证。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": ".local/review/logo-resize/prototype/review.json; .local/review/logo-resize/prototype/; /tmp/pt-window-animation-probe/mirror/result.json",
        "sourceDigest": "c47e2beef4be60ae152ddbad6c68b12d3b57702b4c1abe0170c37c5abadb90d7",
        "feedbackId": "feedback-7e9fb49afa3df9628f506542",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md"
          ],
          "sourceDigest": "06014651ad963eb41e1423518c512f32ef5da7fa28c707bcb6cd8131cd9c3d68",
          "judgment": "已核对当前视觉锚点条款与Desktop Auth合同；同一HTML布局、96px Logo、亮暗背景与加载环继续由共享组件持有。窗口静止时在原始HTML完整画面下准备目标WebView尺寸，绘制确认后撤下准备画面再启动弹簧。动效期间原始WebView固定在原生容器内，AppKit只移动容器并等分四侧边距，加载环继续真实旋转，结束不再改变WebKit尺寸。尺寸、父视图恢复与代际清理仍由窗口流程持有。原型四种主题/尺寸证据复用；生产绘制待真实登录验证。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
        "revision": 37,
        "request": "Thread 按截图展示贯穿阅读区的细横刻度；悬停只显示一条问题、回答摘要与时间，点击和键盘定位原请求。",
        "requestRef": "user:thread-screenshot-20261203:1e4609c1-3c2e-4b6c-8c7f-0a77f9ed930e",
        "review": {
          "sourceDigest": "25db3760b2e72d63e5d6da6ad41743e4d3c7d1d3f88dba8226ab263f145fc090",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "Shared avatar dependency and current philosophy snapshot reconciled; own presentation retained."
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "25db3760b2e72d63e5d6da6ad41743e4d3c7d1d3f88dba8226ab263f145fc090",
        "feedbackId": "feedback-18fc6d4c3948ea9cc1c92e5c",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "1667d044a1a977c524f5040b6cf17307c063b48b2c6033fd6781fe036059f659",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
        "id": "feedback-23f1398f1a5bbfc23235b4ea",
        "revision": 147,
        "request": "将原型中旧Network管理搜索入口收敛为高级Network只读页，产品联邦搜索跳转对应network分区。",
        "requestRef": "user:advanced-network-readonly-search-20261204",
        "review": {
          "sourceDigest": "169b180491cf0dc72e70634f7d3b2c123f4e36df934fedb7fa8f7d663a4c8b95",
          "evidence": ".local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json",
          "target": "高级Network只读信息和对应搜索导航；完整共享呈现不含管理动作。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:GPT6",
        "request": "依现行哲学，Network是高级中的只读查看分区，名称先于技术ID，绑定、实时连接和联邦启用不混用。全部呈现复用公共ListSection/ListRow/Tag/Collapsible/CopyButton，原型与产品共用单份源码。浏览实测1280/700/520浅深主题、加载/失败/空/长文案及搜索路由；键盘展开和真实剪贴板通过；同作用域失败恢复前后内容行与外框坐标完全一致。第一次失败不重复提示。独立有界Wireflow准入通过；本决定允许接线验证，不代表用户已验收或Native数据链路已证明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": ".local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json",
        "sourceDigest": "169b180491cf0dc72e70634f7d3b2c123f4e36df934fedb7fa8f7d663a4c8b95",
        "feedbackId": "feedback-23f1398f1a5bbfc23235b4ea",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
            "docs/client/common/ui-identity/components.md",
            "docs/client/desktop/search-experience-contract.md"
          ],
          "sourceDigest": "acf90cf7e1c0724bc47975a4c0506a1649ef91a910f622ba2745a5add5e9ec68",
          "judgment": "依现行哲学，Network是高级中的只读查看分区，名称先于技术ID，绑定、实时连接和联邦启用不混用。全部呈现复用公共ListSection/ListRow/Tag/Collapsible/CopyButton，原型与产品共用单份源码。浏览实测1280/700/520浅深主题、加载/失败/空/长文案及搜索路由；键盘展开和真实剪贴板通过；同作用域失败恢复前后内容行与外框坐标完全一致。第一次失败不重复提示。独立有界Wireflow准入通过；本决定允许接线验证，不代表用户已验收或Native数据链路已证明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "9c6a41a15047c6158a94eb9b5fee4efb106d8b8035d852b3a399fbe8b035f78d",
        "feedbackId": "feedback-61a884f3b1c5af57c371ba74",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/chat-layout-contract.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "4481f60351923df755c64849671c6e741ff54818cd7559c93e5a813e1dacdf58",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
        }
      },
      "feedback": {
        "id": "feedback-61a884f3b1c5af57c371ba74",
        "revision": 36,
        "request": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。",
        "requestRef": "user:avatar-hover-controls-20261204",
        "review": {
          "sourceDigest": "9c6a41a15047c6158a94eb9b5fee4efb106d8b8035d852b3a399fbe8b035f78d",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "头像编辑动作静息隐藏；悬停、点击聚焦或键盘焦点显示，离开后收起；共享 AvatarEdit 负责显隐，原上传动作、身份数据、边界与进度归属保持。"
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
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
        "feedbackId": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "79704c9142d23ed6252b30f91de07685667fe2b6bfd1c8fa74ee5ee5726ad4a3",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
        }
      },
      "feedback": {
        "id": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "revision": 36,
        "request": "合并后保留单一共享内叶外框；宽窗停靠时父聊天可输入，窄窗详情与线程收在父工作湾内，回程保留草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "Shared avatar dependency and current philosophy snapshot reconciled; own presentation retained."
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
        "revision": 45,
        "request": "修复同一请求轨按 Escape 关闭后仍保持焦点时，方向键不能重新打开原列表；保留悬停、34px单行列表和原消息定位。",
        "requestRef": "native-6a8b6da-escape-arrow-reopen",
        "review": {
          "sourceDigest": "39d0c16171a94ec6f217013304370826272554a1206cb8a8f2b48aa2b0c244f1",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "Shared avatar dependency and current philosophy snapshot reconciled; own presentation retained."
        }
      },
      "confirmation": {
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "39d0c16171a94ec6f217013304370826272554a1206cb8a8f2b48aa2b0c244f1",
        "feedbackId": "feedback-c28a0e3e3f2d1f87d7cb5458",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "1667d044a1a977c524f5040b6cf17307c063b48b2c6033fd6781fe036059f659",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
        "revision": 44,
        "request": "原生 Browser 接管卡片已正确渲染但落在视口下方。恢复新会话默认跟随消息尾部，未测量估算不得判定用户已上滚；真实上滚和请求定位继续保持阅读位置。",
        "requestRef": "native-e2ba-browser-handoff-below-viewport",
        "review": {
          "sourceDigest": "3e95cb37d877a706c8cfea432e0c819959661842f7d886ec00ecf08a76148889",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "Shared avatar dependency and current philosophy snapshot reconciled; own presentation retained."
        }
      },
      "confirmation": {
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "3e95cb37d877a706c8cfea432e0c819959661842f7d886ec00ecf08a76148889",
        "feedbackId": "feedback-9f530c8630edd3e970c030f8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "1667d044a1a977c524f5040b6cf17307c063b48b2c6033fd6781fe036059f659",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
          "sourceDigest": "b9a3a28afb4af9fe7d0cea4e3c58cb1c3cf7e92c7abbccf85b6de1086a6cf9d4",
          "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
          "target": "Shared avatar dependency and current philosophy snapshot reconciled; own presentation retained."
        }
      },
      "confirmation": {
        "by": "agent:GPT6",
        "request": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。",
        "evidence": "/tmp/pt-avatar-browser.json; .local/review/avatar-disclosure/; changed avatar disclosure only; prior evidence retains original source and scope.",
        "sourceDigest": "b9a3a28afb4af9fe7d0cea4e3c58cb1c3cf7e92c7abbccf85b6de1086a6cf9d4",
        "feedbackId": "feedback-6fb26c5e2fee13662b277d44",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/specs/identity.md"
          ],
          "sourceDigest": "1667d044a1a977c524f5040b6cf17307c063b48b2c6033fd6781fe036059f659",
          "judgment": "按现行头像编辑规则，公共组件静息不显示编辑钮，鼠标与键盘/触摸聚焦可达，失焦收起；默认与已选图片使用同一尺寸，动作不挤动布局，禁用仍遵循原权限。Chrome/WebKit实测和截图证明本次显隐行为；不代替Native上传或用户验收。 本次规则增量明确主要视觉锚点在原生窗口过渡中保持尺寸与定位；此面源码和目标未改动，沿用已记录证据，不新增验收通过声明。 本轮Network增量只校准只读折叠行字轴及间距；当前surface源码摘要与既有确认逐字节相同，复用原有准入与证据，仅更新哲学引用摘要，不扩大原有验收结论。"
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
