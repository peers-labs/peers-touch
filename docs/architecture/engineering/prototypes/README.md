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
| mobile | `mobile-chat` | Mobile Shell 一级站点基准 | `packages/prototypes/mobile/chat/` | Mobile Shell / Search / Chat / Call / Social / Contacts / Settings / recovery / single Agent；2026-12-06 Agent 候选保留 Tasks / Agents、全局内容搜索与＋的两条独立新增流程，对话及其阅读页面隐藏主导航，输入外侧8px、左对齐新会话引导、分层附件选择；消息输入栏已按当前 Mobile 源码对齐，证据见入口文档；未确认原生或逐像素一致性，原型为 React web 展示 | apps/mobile MobileShell + client/chat + search + mobile-social-parity + social-runtime + mobile/agent-capability-design §10.1 | drafting | [prototype/README.md](../../platform/client/mobile/prototype/README.md) |
| dashboard | `station-dashboard` | Station Dashboard 一级站点运维台体验基准 | `packages/prototypes/dashboard/station-dashboard/` | Relay Operator 邀请/撤销与 Station Operator 接受/续期/迁移/卸载的双边挂载生命周期 | relay-attachment v0.1 | pending-review | [prototype/README.md](../../platform/runtime/node-connectivity/relay-attachment/prototype/README.md) |
| control | `x-config` | X Config 一级站点管理台 | `packages/prototypes/control/x-config/` | 官方 Relay/公开 Station 候选与升级配置、草稿校验、直接发布和恢复 | x-config v2.0 | confirmed | [prototype/README.md](../../platform/client/control-plane/prototype/README.md) |

> 状态取值：`drafting`（搭建中）· `pending-review`（待确认）· `confirmed`（已确认，可落地）· `landed`（已落地）· `superseded`（已废弃）。
> 登记表的一级维度是原型站点；`frontend-eles` 承载共享元素/风格，applet、通话、聊天等仍挂在所属产品站点下。
`mobile-chat` 的 Social 长评论滚动边界于 2026-11-28 获 Owner 确认，
该修正为 `confirmed`；本轮 Agent 反馈使整体原型回到 `drafting`，
不撤销该项 Social 修正，也不据此推定 Agent 已获生产准入。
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
共享源码只有一份；Prototype Portal、开发客户端和试用包可以展示草稿，
供评审与交互验证。Desktop 开发服务器与本地开发构建不运行界面准入门禁；
`make desktop-install` 直接构建安装，`make package PRODUCT=desktop FLAVOR=dev`
生成开发安装包，不要求复审记录、submit 或 Acceptance 结果。
正式打包与 Release 在构建前严格核验当前确认记录，并保留正常验收链路。
源码编辑仍遵循下列设计评审规则；构建安装不代表用户已验收。
历史形态留在 Git 中，不复制 `v1/v2`，不保留另一套生产 DOM/CSS。

生产模块的每次准入仍读取当前总账、源码、依赖和 CSS 文件集合，并核对路径范围。
同一路径的 TypeScript 语法树与绑定可按刚读取的完整内容复用；
CSS import 列表只按完整内容复用，依赖路径仍逐次解析；样式检查只复用内容
和受保护类前缀均相同的成功结果。各缓存均有数量上限，
不缓存整体准入结论，不以文件时间戳或大小替代内容检查。
语法树缓存保留最多 256 个源码，覆盖当前 Desktop 多界面的实际检查集合，
避免每个模块请求都淘汰并重解析同一批源码，阻塞原生启动。
每次核对的路径约束使用 Node 原生 `realpathSync.native` 检查真实文件和根目录，
避免 JavaScript 逐段解析路径的重复开销；符号链接越界检查保持有效。
Hook 属性没有引用 const 声明时，没有绑定可能逃逸，省略无对象可检查的标识符遍历；
引用声明时仍核对整份源码中的使用位置。
Hook 属性校验只复用同一语法节点及相同受保护前缀的成功结果；源码变化会生成新节点。
一次同步核对多个界面时，共用该次实际读取的完整字节、路径检查、内容摘要和
依赖解析。同一文件不在这次检查中反复读取；语法检查和界面摘要消费同一份字节。
不同 import 来源归一到同一本地依赖路径时，该次只解析一次，避免重复查询同一候选文件。
成功或失败后都立即释放这些文件事实；下一次请求重新读取文件、遍历目录和解析
依赖，不从上一请求继承放行结论或路径状态。
同大小、同时间戳的改动仍须即时发现并重新检查；新增 CSS、前缀变化和
越界路径不能绕过结构检查。源码变化使确认失效，按当前入口提示或阻断。
一次同步准入内，同一文件、路径和目录只读取一次；结束或失败后释放这些读取结果，
同一文件的内容摘要也只计算一次，呈现源码与哲学文档共用这次读取；
下一次准入重新读取并计算摘要。适配器检查只复用当前语法树及相同 package、
组件、宿主 symbol、槽位和受保护类合同的成功结果；每次仍验证完整 `entryChain`，
不能让缓存遮住宿主入口变化。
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
   记录 `agent:<名称>`、判断理由、渲染证据及所读规则的引用和摘要，放行生产接线修改。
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

正式构建的 Vite 守卫按实际 root 和总账中的首个生产入口选择该宿主的界面，
只要求这些入口及共享实现进入该产物；Desktop 与 Dashboard 分别校验。
独立总账校验仍覆盖全部界面；`verify --host apps/desktop` 只核验 Desktop。
该守卫拒绝路径越界、私写呈现、样式越权、构建中源码变化和产物缺失入口，
草稿或待复审状态不能放宽这些结构约束。待复审提示按界面去重，解决后清除，
后续再次失效会重新提示。

正式 `make package`（非 `dev`）与 Desktop Release 使用同一严格检查，
要求该宿主的当前确认。`FLAVOR=dev` 和直接本地安装使用同一前端
`development` 模式，不运行界面准入守卫，并关闭 updater 资产。
给其他人试用也使用 `dev` 包，通过 `CHANNEL` 选择配置渠道，不再设独立构建开关。
`make package-dry-run` 只显示构建计划；`make review-ui-surfaces` 可单独检查
Desktop 的复审记录。submit 的 review framework 使用 `inspect` 检查结构并报告
待复审状态；正式发布使用 `verify` 严格核验。以上检查不代替 Native Journey
或正式 Acceptance。

`entryChain` 从实际宿主入口到 adapter。结构守卫解析 TSX，要求 adapter
直接返回公开共享组件，通过 TypeScript 符号识别实际 import，拒绝同名参数
冒充、私写 DOM、样式和断开的导出/入口。中间宿主不能注入样式；生产构建
还检查这些入口真的进入输出。所有 app/prototype CSS 都禁止重绘记录中的
共享类及其旧宿主钩子，包括转义类和 class 属性选择器。宿主钩子类必须是
受保护前缀下的显式字符串，不能注入新样式命名空间。修改路径提示属于读取上下文，不是写权限。
守卫请求逐次核对总账、当前源码、目录和 import 解析。相同内容的 AST、
import 列表及样式语法检查可以复用；检查结果绑定实际内容和适用的宿主角色，
不能复用整次放行结论。目录遍历从已检查的根开始，逐层读取并拒绝符号链接，
读取源码时再次检查路径；新增目录、替换链接及同尺寸同时间戳修改仍须被发现。
Desktop 将链接的公共库预打包以减少启动请求。
修改这些链接库后须按 Vite 的 `--force` 规则重启；现有 Desktop 启动入口
已使用该选项，每次启动重新生成当前源码的依赖产物。正式构建保留界面结构校验。

宿主 slot 中的数据、动作和阅读投影可在 `production.contextPaths` 声明，
使编辑上下文回到同一界面的评审轮次。它不替代 `entryChain`，不将业务投影
当成共享呈现 adapter 或呈现摘要输入，也不声称校验了其业务接线；
该字段仅限生产侧、不重复的 `apps/` 路径，原始 Journey 仍须证明接入。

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

#### 合入目标与历史证据边界

本次按 ID 合入固定 master `563a753649932382738a0571c8cf1b9388e32c38`
与 local `0d67f8bc36c4391f0ab78a45183acd017c9d0bcf` 的总账。
master 21 条、local 14 条、共享 7 条，合计 28 个唯一 ID。
独有记录保留各自完整合同、确认和反馈；共享记录保留 master 的历史确认及反馈，
并将 local 的生产投影映射补入 Thread。两端历史全文与证据均按上述固定提交中
本文件的同名 ID 回读，不能将历史记录里的 HEAD、MERGE_HEAD 或相对路径解释为
本次候选。下面的行为要求是两端合同的并集，不是新 `ui-review`、`ui-admit` 或
用户确认；所有历史 `sourceDigest`、决定者、轮次和证据保持原值。

| 共享 ID | 两端须保留的目标 |
|---------|----------------|
| `desktop-auth` | 保留 master 共享启动 HTML、Logo、加载/失败状态、窗口几何和原生拖动；空白及边缘可拖动，错误内容阻止祖先拖动，Reload、Diagnostics 和文本选择不受影响。保留 local Station 建议的显式检测、签名预览和确认后添加；Enter 检测、失败保留地址；离线保存项可查看/移除，激活保留具体禁用原因，当前 Station 不可移除；标准/窄窗、明暗及英文保持居中 Logo、固定窗口、内部滚动且无横向溢出。旧登录截图不证明新增启动、拖动或动效，签名发现、回调和原 Native Journey 仍须原始证明。 |
| `desktop-agent-thread` | master 回执文件链接和 URL 走同会话既有打开动作，保留只读呈现和真实消息身份；local 原生活动保留真实 session/item，不补造缺失 native Turn，AFTER 属最终节点、OUTPUT 属原生 item，待回收沿原事件重新获取且不改执行状态。完整工具卡的说明、有效期、精确版本和决定控件共用同一阅读/滚动边界；`contextPaths` 只映射活动与 capture 投影，不替代其业务证明。 |
| `desktop-global-search` | 保留 master 搜索生命周期、静默更新和原定位/focus ref；local 说明就地浮出、无常驻操作栏，Escape 关闭后输入保持焦点；既有 OverlayLayer `returnFocus` 只消费调用方恢复目标，不增加第二焦点、浮层或状态 owner。 |
| `desktop-chat-leaf-frame` | master 两个精确呈现 root 保留，TextEditor 由独立 owning surface 管理；宽窗停靠父聊天仍可输入，窄窗详情/线程收于父工作湾，返回保留草稿。local 叶任务、分隔、关闭入口及详情关闭后的 inert、搜索焦点、重开详情和再次搜索均保留，不改变抽屉生命周期或重画边界。 |
| `desktop-agent-request-index` | master 25 字素摘要、无装饰边框、rail/list 同一选择、Escape 恢复焦点后保持关闭及方向键重开全部保留；local pointer-overlay Escape/focus 合同仍由既有 Popover 与选择 owner 提供，不新增列表、状态或导航机制。 |
| `desktop-agent-browser` | master 新会话默认跟随尾部，未测量估算不算用户上滚，真实上滚和请求定位保留阅读位置；local 空地址、Enter 提交、切换工具保留地址、每页签草稿、新页签为空及当前页签横向进入可见区均保留。共享浮层退出不新增 Browser 滚动或进程 owner；原型不是真实网页/CDP 证明。 |
| `desktop-agent-command-suggestions` | master 删除斜杠按钮，单独 `/` 保留、只显示匹配命令且保持输入焦点；local help/tools/skills 保留前缀、话题数量、可读快照和不可用原因，Escape 同时退出鼠标预览和命令面板，在原建议 owner 中抑制未变文本的普通候选，不清空输入。 |

源码、依赖、`resources` 或声明变化后，原确认可能 stale；合入不会自动更新摘要
或继承准入。父流程须在完整候选上逐面核对当前摘要与原摘要，不匹配时仍拒绝生产
准入，并沿原轮次完成必要的渲染/交互评审。本次仅处理文档冲突，不宣称已重跑
原型、Native Journey、真实 CLI、外部集成或正式 Acceptance。

```json ui-surface-authority
{
  "schemaVersion": 1,
  "surfaces": [
    {
      "id": "desktop-agent-topic-rail",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "AgentTopicRail",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent/AgentTopicRail.tsx",
        "packages/ui/composite/src/agent/agent-topic-rail.css"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/TopicRail.tsx",
        "symbol": "TopicRail",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/AgentFeature.tsx",
          "packages/prototypes/shared/ui-system/agent/TopicRail.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/AgentSidebar.tsx",
        "symbol": "AgentSidebar",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/TopicRail.tsx",
          "apps/desktop/src/components/AgentSidebar.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-agent-topic",
        "pa-topic",
        "pa-date-group"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-original-rail",
        "request": "V11 原型与桌面共用话题列表，读取原 Conversation 完整分区顺序；后台回复不重排，保留搜索、Pin、改名与删除。",
        "evidence": "/tmp/mobile-agent-v11-rail-review/report.json; opened unpinned.png, delete-preview.png, default.png, narrow.png and dark.png. Actual original Portal Pin/Unpin position, rename cancel, empty search, select-all and delete cancel checked. Original Station and installed Native remain UNPROVEN.",
        "sourceDigest": "e98d86ff846451f783faede9a02a367326e9baa0a5199841d88b8deda03026bb",
        "feedbackId": "feedback-ea5a92de59011eb772a956ea",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "2bc4a4cb0e57afe4b78006707a6c8c4bee82490b850f77a693529a0e0a354b8d",
          "judgment": "已确认V11要求原偏好跨端一致。将原型既有TopicRail提升为唯一AgentTopicRail，保持固定44px顶栏、紧凑行与共享Menu/TextField/Checkbox。固定位置、继承位置与append统一比较；已排序分区不用日期桶改写位置，未排序按创建日期。截图已查看亮暗及窄窗，无操作堆叠或原语覆写；实际取消改名、搜索空态、Pin/Unpin和删除取消均通。原服务失败保留编辑与确认，权限及写入不由呈现判断。准入仅允许当前共享接线，不声称Station、真实手机或跨端验收。"
        }
      },
      "feedback": {
        "id": "feedback-ea5a92de59011eb772a956ea",
        "revision": 5,
        "request": "V11 原型与桌面共用话题列表，读取原 Conversation 完整分区顺序；后台回复不重排，保留搜索、Pin、改名与删除。",
        "requestRef": "docs/architecture/platform/client/mobile/proposals/20261207-agent-production-preparation/execution-model.md",
        "review": {
          "sourceDigest": "e98d86ff846451f783faede9a02a367326e9baa0a5199841d88b8deda03026bb",
          "evidence": "/tmp/mobile-agent-v11-rail-review/report.json; opened unpinned.png, delete-preview.png, default.png, narrow.png and dark.png. Actual original Portal Pin/Unpin position, rename cancel, empty search, select-all and delete cancel checked. Original Station and installed Native remain UNPROVEN.",
          "target": "V11 原型与桌面共用话题列表，读取原 Conversation 完整分区顺序；后台回复不重排，保留搜索、Pin、改名与删除。"
        }
      }
    },
    {
      "id": "mobile-agent",
      "prototypeId": "mobile-chat",
      "contract": "docs/architecture/platform/client/mobile/agent-capability-design.md",
      "component": "MobileAgentSurface",
      "package": "@peers-touch/ui-composite",
      "exportFile": "packages/ui/composite/src/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/mobile-agent/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/mobile/chat/src/app/AgentScreen.tsx",
        "symbol": "AgentScreen",
        "entryChain": [
          "packages/prototypes/mobile/chat/src/app/MobileAppView.tsx",
          "packages/prototypes/mobile/chat/src/app/AgentScreen.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/mobile/src/features/agent/AgentPresentation.tsx",
        "symbol": "AgentPresentation",
        "entryChain": [
          "apps/mobile/src/components/MobileShell.tsx",
          "apps/mobile/src/pages/AgentPage.tsx",
          "apps/mobile/src/features/agent/AgentPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "resources": [
          "apps/mobile/src/features/agent/agentViewStore.ts"
        ]
      },
      "protectedClasses": [
        "ptc-mobile-agent"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:pr2-mobile-integration-review",
        "request": "复核本地 PR2 合并后的 Mobile Agent 原呈现；共享生成协议新增定时字段，保持原设备、过程、审批与只读边界。",
        "evidence": "/tmp/peers-agent-pr2-browser/current-flow/report.json; inspected light.png and original-process.png; /tmp/peers-agent-pr2-browser/attachment/results.json; browser fixtures only, native acceptance remains deferred.",
        "sourceDigest": "1dd42b83a46a16760f1798fb396a5e2f2ff1bad3839c8ba05d73c31579177a65",
        "feedbackId": "pr2-mobile-protocol-integration-20261209",
        "prototypeId": "mobile-chat",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/mobile/agent-capability-design.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "840fc8bd8c94ba0ebc23c38fce74c769db17797d47f0774bca4b87da9c7e6828",
          "judgment": "共享生成协议的新增字段触发摘要变化；实际检查当前 390px 原型的过程展开、原设备详情、批准后唯一本轮、离线保持原设备等待、只读不可提交、深浅主题，以及附件选取保留草稿和缩放后的 8px 入口定位。原呈现继续满足手机读取进展及处理原请求的边界。本记录为 Agent 对当前原型与接线的复核，不声称用户重新确认，不替代原生平台与实模验收。"
        }
      },
      "feedback": {
        "id": "pr2-mobile-protocol-integration-20261209",
        "revision": 79,
        "request": "复核本地 PR2 合并后的 Mobile Agent 原呈现；共享生成协议新增定时字段，保持原设备、过程、审批与只读边界。",
        "requestRef": "user-local-pr2-merge-before-native-acceptance",
        "review": {
          "sourceDigest": "1dd42b83a46a16760f1798fb396a5e2f2ff1bad3839c8ba05d73c31579177a65",
          "evidence": "/tmp/peers-agent-pr2-browser/current-flow/report.json; inspected light.png and original-process.png; /tmp/peers-agent-pr2-browser/attachment/results.json; browser fixtures only, native acceptance remains deferred.",
          "target": "原设备与唯一本轮、过程详情、只读审批限制、深浅主题和随入口定位的附件弹层。"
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
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "External local evidence recovery-background-20261206: before.json reproduces the inherited default-well mismatch; preview-results.json measures theme card equality, 1px border and 12px radius in Chromium/WebKit at 760/1200px light/dark. 604 actual refresh frames retain geometry, styles, nodes and focus. Viewed chromium-1200-light-after.png and webkit-760-dark-after.png. This is shared Portal fixture proof, not Native encrypted operations.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "d8572d9b5e42ccb354ad5cc005c956053fd7d72a984428aa13887ef1955c8354",
        "feedbackId": "feedback-ed951cffe883ba7923eb03b7",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/recovery-interaction-contract.md",
            "docs/client/common/ui-identity/interaction.md"
          ],
          "sourceDigest": "d7f6b0fbf333f20a9c44d9a2d01287c18e190600a91c70da5c7c13f584a43459",
          "judgment": "本次只评审 desktop-recovery 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-ed951cffe883ba7923eb03b7",
        "revision": 17,
        "request": "恢复区背景应与其它设置的卡片底色一致；浅色使用白色卡片，深色跟随主题，保留已修复的后台状态刷新稳定性。",
        "requestRef": "user:20261206-recovery-background",
        "review": {
          "sourceDigest": "d8572d9b5e42ccb354ad5cc005c956053fd7d72a984428aa13887ef1955c8354",
          "evidence": "External local evidence recovery-background-20261206: before.json reproduces the inherited default-well mismatch; preview-results.json measures theme card equality, 1px border and 12px radius in Chromium/WebKit at 760/1200px light/dark. 604 actual refresh frames retain geometry, styles, nodes and focus. Viewed chromium-1200-light-after.png and webkit-760-dark-after.png. This is shared Portal fixture proof, not Native encrypted operations.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "Recovery declares the same themed white/dark card material and fine border as other Settings groups; automatic read continuity remains unchanged."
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
        "by": "agent:scheduled-wake",
        "request": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof.",
        "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
        "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
        "feedbackId": "feedback-8fbc4f3b830881a0cc140389",
        "prototypeId": "cron-toolbar",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/scheduled-wake-contract.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "581246cad5ca50cfba71dc0e99c65bbfe2f8d2974e6a49a207f91785d737fea8",
          "judgment": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      },
      "feedback": {
        "id": "feedback-8fbc4f3b830881a0cc140389",
        "revision": 20,
        "request": "补齐定时唤醒；保留原就地搜索与quiet加号工具栏",
        "requestRef": "user:scheduled-wake-implementation-20261208",
        "review": {
          "sourceDigest": "296df802367f8bca8a3048811233dd078cf5707ab292afdf95a84aa4b29e65a5",
          "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
          "target": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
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
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
          "sourceDigest": "9047a8b15f7d7f70b38c6738751c2ead68a4deebc922d172ad40c0729db3a349",
          "judgment": "本次只评审 desktop-network 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-991765e629978b20e70c8808",
        "revision": 26,
        "request": "移除网络折叠标题整行灰色悬停背景，检查普通、紧凑与标题操作同源状态，保持左右对称和键盘焦点。",
        "requestRef": "user:20261206-network-disclosure-gray:5a2c6768-ca55-4c5b-850b-12a38ce0a9dc_image.png",
        "review": {
          "sourceDigest": "b4251bf55f557638abaf981d74e8f9367f8791f0156ca34b46cf0c74aaf9e380",
          "evidence": ".local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "/tmp/pr199-profile-browser/result.json; /tmp/pr199-profile-browser/profile-1360.png; /tmp/pr199-profile-browser/profile-390.png. Current shared prototype: optional labels; AvatarEdit rest/hover/touch/focus/blur and Enter picker; links add/edit/remove. Screenshots opened for review. Native persistence is not re-proven.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
        "feedbackId": "pr199-public-profile-preservation",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "b3bbcaf9ce5addca1aeffcb5d1f5269b8b6ff1ca1f14f3b9e88349d18a5fa99e",
          "judgment": "本次只评审 desktop-public-profile 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "pr199-public-profile-preservation",
        "revision": 36,
        "request": "合并复审：共享公开资料表单恢复地区与时区的可选标记；保持已接受的紧凑字段布局和只显示一次的链接标题，不恢复旧空态段落。",
        "requestRef": "pr199:bilateral-profile-standards-review",
        "review": {
          "sourceDigest": "9ee3c6a99210345f052ed7e21ed27b496b19fcdb80ae36f2202e07401a837d31",
          "evidence": "/tmp/pr199-profile-browser/result.json; /tmp/pr199-profile-browser/profile-1360.png; /tmp/pr199-profile-browser/profile-390.png. Current shared prototype: optional labels; AvatarEdit rest/hover/touch/focus/blur and Enter picker; links add/edit/remove. Screenshots opened for review. Native persistence is not re-proven.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "b788c4a1e3dc49d783c10d12dc43db8880575fa406e90a46b9cffaeb1a224cb7",
        "feedbackId": "feedback-abdd3b60767dcf96eed2ceb8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/bot/integration.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "99f92c3698e919e98324d0379fe523e7c80705aef15b0e07c6caa2a11ce79a9a",
          "judgment": "本次只评审 desktop-bots 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-abdd3b60767dcf96eed2ceb8",
        "revision": 45,
        "request": "bot和lark头像，不要垂直居中，居上部分去。Bot 列表头像与身份文字块顶部对齐。",
        "requestRef": "chat:20261206-bot-lark-avatar-top",
        "review": {
          "sourceDigest": "b788c4a1e3dc49d783c10d12dc43db8880575fa406e90a46b9cffaeb1a224cb7",
          "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
        "revision": 31,
        "request": "Settings 底部太靠近窗口边缘；统一宽窄窗口及长短内容的底部留白。",
        "requestRef": "user:android-settings-bottom-20261203",
        "review": {
          "sourceDigest": "c2e461379e9094b4cf87db7d2a951c96410c760dbe40dc6f35780b39dbf2b09a",
          "evidence": "worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy re-read after master reconciliation; presentation bytes and prior source digest unchanged; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "Settings共用单一滚动组件；长页面按自然高度滚动，宽窄窗口底部均留48px。短内容不拉伸卡片，切换时外框与侧栏稳定。SectionHost只负责挂载与缓存。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy re-read after master reconciliation; presentation bytes and prior source digest unchanged; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
          "sourceDigest": "71e3e7722ab1985d306f1a1135a58a561370d53ffdf66171edf533ca514d730e",
          "judgment": "本次只评审 desktop-settings-scroll 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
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
        "revision": 25,
        "request": "恢复头像原来的上下重叠，只修左边界与封面边线重合；空态虚线、上传中、已上传都保持同一关系。",
        "requestRef": "user:restore-vertical-overlap-fix-left-edge-20261206",
        "review": {
          "sourceDigest": "1b138601a36ef96a280ad7e93958c51ef3ec942ddf4021d0ec4c26903dee69f3",
          "evidence": ".local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "保留账号头像原来的-38px上下重叠，只修横向左边界：头像从封面外区左起边内缩24px，外圈与图片区左边线错开至少8px；空态虚线、上传中、正式图片关系一致。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "1b138601a36ef96a280ad7e93958c51ef3ec942ddf4021d0ec4c26903dee69f3",
        "feedbackId": "feedback-b621beae5d8eb8596f9871ba",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md",
            "docs/architecture/platform/client/ui-system/specs/disclosure.md"
          ],
          "sourceDigest": "56faefcc30fc1355b8d595ec4e166d0ceb70929842b933aae65e018591aded23",
          "judgment": "本次只评审 desktop-profile-cover 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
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
        "revision": 82,
        "request": "bot和lark头像，不要垂直居中，居上部分去。Lark 连接列表头像进入公共 leading 槽，与身份文字块顶部对齐。",
        "requestRef": "chat:20261206-bot-lark-avatar-top",
        "review": {
          "sourceDigest": "7e093d37a5440e168e4e3b5a76b3f61e5849ee83ebec87b216175908c7bdba26",
          "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
          "target": "Bot和Lark名单头像均使用公共ListRow.icon槽与iconAlign=start；头像与名称/说明文字块顶部对齐，说明增长不使头像下移，尾部动作沿原轨道。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": ".local/evidence/avatar-top/prototype-results.json；已打开760/1200px浅色/深色Bot长名称及Lark标准名单截图。8个原型场景的所有身份行icon与完整text块topDelta=0，无信息轨道横向溢出。真实hover打开Bot头像选择并上传、新建取消、Lark新增Escape及删除取消均通过。8项既有Bot行为测试、公共UI与composite类型检查、原型构建和primitive ownership检查通过。Lark长文案和最终Desktop原生渲染未证明；本记录不是用户或正式Acceptance验收。\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "7e093d37a5440e168e4e3b5a76b3f61e5849ee83ebec87b216175908c7bdba26",
        "feedbackId": "feedback-c819463be29da3d25f730cf4",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/lark/experience-contract.md",
            "docs/architecture/platform/client/ui-system/specs/content.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "ae33df6b17a77f5e4adda48b7888370aeaa5751403ec9df5f195a10333bfca52",
          "judgment": "本次只评审 desktop-lark-binding 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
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
        "revision": 122,
        "request": "启动失败页的空白和边缘无法拖动窗口；恢复启动与失败状态的原生拖动，保留 Reload、Diagnostics 和诊断文本交互。",
        "requestRef": "user-feedback:boot-window-drag:c55d76f2-49e2-4c4a-afcf-bc7e4f1d2d43",
        "review": {
          "sourceDigest": "8f0e9a035c8fa7f3251e4950513540aa975bad7198795f7532bc47b85b640cba",
          "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.",
          "target": "启动失败页的空白和边缘无法拖动窗口；恢复启动与失败状态的原生拖动，保留 Reload、Diagnostics 和诊断文本交互。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V13-auth-dependency",
        "request": "继续已确认 Mobile Agent 接线，复核 Agent 协议依赖导致的当前 Desktop Auth 摘要变化。",
        "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.\n2026-12-07 current dependency review: /tmp/mobile-agent-v13-auth-review/report.json; auth-boot.png, auth-signin.png, auth-registry.png were opened and inspected. Current original shared rendering has one calm surface, the actual brand icon, fixed reading measure, original provider actions and footer alignment. Generated Agent protocol/read adapter dependencies changed the Auth source closure; Auth presentation itself is unchanged. This is UX_REVIEW of the current controlled Portal states only; original native startup/sizing/PIN/OAuth/runtime evidence retains its source and limitations.",
        "sourceDigest": "8f0e9a035c8fa7f3251e4950513540aa975bad7198795f7532bc47b85b640cba",
        "feedbackId": "feedback-e1c5c96a10dfe87b116c5187",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md"
          ],
          "sourceDigest": "6b7391bc5a401c8e91070498ac282a0de9e11b086a1369f294c9aace79a407b1",
          "judgment": "已复读原 Auth 合同和现行 self-training 规则，并打开当前 boot/signin/registry 截图。保留原单一背景、品牌图标、336px 阅读尺度、provider 操作和等高底部控件；页面没有另加颜色、装饰面或私有控件。当前源闭包的 Agent proto 和 desktop_api 接线变化不改变这些呈现目标。本次只准入当前依赖继续生产验证，没有重新定义 Auth，也不把受控 Web 状态提升为原生加载连续性、窗口运动、OAuth、PIN 或真实账户证明。"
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
        "revision": 87,
        "request": "合并复查：Thread 原有回执文件链接和 URL 沿会话既有打开动作生效；保留线程只读呈现和真实消息身份。",
        "requestRef": "local-server-sync-20261205:independent-ui-review",
        "review": {
          "sourceDigest": "a2b1bebd945e43b0d7ab178f40b997ac3209f980c8fd2e632113078ed2d1db4c",
          "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "合并复查：Thread 原有回执文件链接和 URL 沿会话既有打开动作生效；保留线程只读呈现和真实消息身份。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "合并复查：Thread 原有回执文件链接和 URL 沿会话既有打开动作生效；保留线程只读呈现和真实消息身份。",
        "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "a2b1bebd945e43b0d7ab178f40b997ac3209f980c8fd2e632113078ed2d1db4c",
        "feedbackId": "server-sync-20261205-desktop-agent-thread",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "2bc4a4cb0e57afe4b78006707a6c8c4bee82490b850f77a693529a0e0a354b8d",
          "judgment": "已核对desktop-agent-thread现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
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
        "id": "feedback-f4b75831421f66429a4a9612",
        "revision": 178,
        "request": "Retain the admitted Search target; review the revised Recovery fixture dependency.",
        "requestRef": "user:20261206-recovery-refresh-dependency",
        "review": {
          "sourceDigest": "1939296bd84377219d14174ad56804f438cd52fcb8a5a44fb9d921062f240b40",
          "evidence": "Original parent efccd21a7ea27e25a08a46e748c0753b257f7dca; feedback pr194-merge-20261202-desktop-global-search; requestRef user:resolve-conflicts-and-validate-only-changes-20261202; sourceDigest 17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d; original evidence (inherited reference, not reopened or rerun here): ~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nCurrent branch dependency evidence and limits: Unchanged surface presentation retained from HEAD; prior evidence retains original source/scope: .local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nBilateral provenance correction: /tmp/pr199-profile-independent.md findings P1. Unavailable original artifacts remain unavailable; no new Native/external integration proof is claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\nRecovery refresh dependency review: .local/evidence/recovery-refresh/preview-results.json and dependency-admission.json. The only changed input in this Search source closure is RecoveryPrototype.tsx, whose accelerated unchanged-read fixture and manual read callback were reviewed in four Portal cases. Search presentation, contract and business actions are byte-identical to HEAD. Prior evidence retains its original source/scope; no new Search Native Journey or formal Acceptance is claimed.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "保留紧凑结果、键盘选择、查询分类、无结果具体引导、关闭与父聊天草稿；Network目标保持高级只读页面。原Search证据及QR/封面/Settings滚动/Chat的各自依赖范围分别保留，不将Network或头像证明替代Search业务证明。\nOriginal accepted target with original limits: 当前Portal实际唤起Search并输入项目，已查看搜索无结果状态截图；查询、分类、关闭和具体引导保持，没有常驻操作栏。原内容和右侧元数据规则未改动，本次无结果样本不新增结果行的证明。Thread新增规则不改变Search的原始来源、读取准入和恢复合同，源码及原呈现沿用。此处仅刷新现行哲学绑定，不新增Native或跨机器证明。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。Search引用的Lark共享依赖已按本轮四视口真实原型重验；Search自身源码和动作未改动。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮只改变Settings原型的滚动依赖；Search共享呈现、数据、动作及定位ref保持原样。刷新依赖绑定并沿用原始Search证据，不重跑或提升无关Native证明。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency.。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "Retain the admitted Search target; review the revised Recovery fixture dependency.",
        "evidence": "Original parent efccd21a7ea27e25a08a46e748c0753b257f7dca; feedback pr194-merge-20261202-desktop-global-search; requestRef user:resolve-conflicts-and-validate-only-changes-20261202; sourceDigest 17cf8b4d641d36fb79a07bdabdcdac7559fd2b28547671d2315aa86e0145319d; original evidence (inherited reference, not reopened or rerun here): ~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Settings scroll dependency: worktree:peers-android/.local/development/window-startup/settings-bottom-preview/result.json; 1200/760 light/dark actual prototype screenshots opened; account/notifications/privacy/appearance and reentry geometry checked. Long pages end within 1px of 48px; short content retains >=48px. Prototype only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。\nCurrent branch dependency evidence and limits: Unchanged surface presentation retained from HEAD; prior evidence retains original source/scope: .local/review/network/prototype/verification.json; .local/review/network/prototype/; .local/review/network/canonical/; .local/review/network/experience/review-admission.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nBilateral provenance correction: /tmp/pr199-profile-independent.md findings P1. Unavailable original artifacts remain unavailable; no new Native/external integration proof is claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\nRecovery refresh dependency review: .local/evidence/recovery-refresh/preview-results.json and dependency-admission.json. The only changed input in this Search source closure is RecoveryPrototype.tsx, whose accelerated unchanged-read fixture and manual read callback were reviewed in four Portal cases. Search presentation, contract and business actions are byte-identical to HEAD. Prior evidence retains its original source/scope; no new Search Native Journey or formal Acceptance is claimed.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "1939296bd84377219d14174ad56804f438cd52fcb8a5a44fb9d921062f240b40",
        "feedbackId": "feedback-f4b75831421f66429a4a9612",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/search-experience-contract.md",
            "docs/client/common/ui-identity/interaction.md"
          ],
          "sourceDigest": "fd4df5dbf6e20748602a8340cb7e34fb5a7493537dbc1b3a9d89d2d792144d41",
          "judgment": "已核对desktop-global-search现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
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
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "worktree:peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. worktree:peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. worktree:peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
          "sourceDigest": "f33b699654fde0af4e2f617d61219c9d1a4bd4cdec304070308a610112f03de2",
          "judgment": "本次只评审 desktop-chat-text-editor 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "feedback-95382a9fbe797b0a1a8d59ad",
        "revision": 37,
        "request": "编辑态挤压下方且风格不符；统一同类快捷编辑的稳定几何、字体与公共焦点效果",
        "requestRef": "user:quick-edit:c42db9a7-97d3-4477-96fd-d9050a227b50",
        "review": {
          "sourceDigest": "7e216796c9db2272489d36b99ac4ead53ee8733354f21381131939a2ef765406",
          "evidence": "worktree:peers-android/.local/development/window-startup/quick-edit-preview/after.json: four fields, 1200/760 light/dark, measured stable root/next-row rectangles, identical text size/weight, long draft, Escape, Enter, IME Enter and outside-click commit. worktree:peers-android/.local/development/window-startup/quick-edit-preview/topic.json: Topic rename at both widths/themes retains row/text coordinates, Escape, Enter and blur passed. worktree:peers-android/.local/development/window-startup/quick-edit-preview/profile.json: current public Profile fields retain 38/64px slots and tabs at 1200/760 light/dark. Current compact light group-name, dark description, dark Topic and compact dark Profile screenshots visually reviewed. Production adapters retain existing commands; Native interaction is separate evidence. Legacy Agent Profile is not registered as a complete shared presentation; this admission records the reviewed public primitive repair target and does not claim complete-surface enforcement there.; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
        "by": "agent:mobile-agent-V11-desktop-dependencies",
        "request": "继续已授权 Mobile Agent 的跨端接线；核对共享依赖并保留该界面原目标与原证据范围。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
        "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
        "feedbackId": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/drawer-assembly.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "8a8984d44ee846bdc021e43c51f93fb94eae3840d24a86924f8761d56b1281a3",
          "judgment": "本次只评审 desktop-chat-leaf-frame 的既有目标与当前共享依赖。呈现源码摘要与原确认相同，沿用原已查看的渲染证据；新 Mobile 导航及相邻触控热区规则不改变此目标。\n现行规则要求控件由公共 owner 提供、短菜单按实际内容收紧、过程折叠不授予权限、关闭不清草稿。共享 export 增加 Mobile 类型与 Mobile navbar/reorder 样式不构成另一套 Desktop 呈现。原界面的具体身份、布局及用户确认仍依其原产品合同；本次没有重新定义无关产品。这里只放行当前源码继续验证，不表示原生或业务 Journey 已通过。"
        }
      },
      "feedback": {
        "id": "pr194-merge-20261202-desktop-chat-leaf-frame",
        "revision": 38,
        "request": "合并后保留单一共享内叶外框；宽窗停靠时父聊天可输入，窄窗详情与线程收在父工作湾内，回程保留草稿。",
        "requestRef": "user:resolve-conflicts-and-validate-only-changes-20261202",
        "review": {
          "sourceDigest": "17ec26aabeb9b4a43afbabe0c47eb698a5a3b5ba429d149e9f737d12e82c762b",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.",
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
        "revision": 82,
        "request": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。",
        "requestRef": "local-server-sync-20261205:independent-ui-review",
        "review": {
          "sourceDigest": "2ff083a75d39269fe822eec252a183a4fed61a38585fb8e423eb892366065769",
          "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency."
        }
      },
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "合并复查：请求轨和弹出列表共用键盘选择；Escape 恢复焦点后保持关闭，方向键可重新打开；保留25字素摘要和无装饰边框。",
        "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "2ff083a75d39269fe822eec252a183a4fed61a38585fb8e423eb892366065769",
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
          "sourceDigest": "eef5b74dc6c297478acdfb458aaf4a1ae452931c71925a8e5e754e729772add8",
          "judgment": "已核对desktop-agent-request-index现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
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
        "revision": 50,
        "request": "原生 Browser 接管卡片已正确渲染但落在视口下方。恢复新会话默认跟随消息尾部，未测量估算不得判定用户已上滚；真实上滚和请求定位继续保持阅读位置。",
        "requestRef": "native-e2ba-browser-handoff-below-viewport",
        "review": {
          "sourceDigest": "4538acb5ba62a9d985523c861114c4b32e6c7dfbeb1ff237c57ac43a8373535a",
          "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "Only fields.tsx in this presentation dependency set changes during auth integration. BrowserSurface consumes TextField, whose implementation, ref forwarding and input-event semantics are unchanged; the changed PasswordField wrapper is not invoked here. Current Portal clicks/keys verify an empty address, retained per-tab draft, new/closed/reopened tab draft continuity and Escape, with the address still visible at 1000px. The wide/narrow screenshots preserve the inherited two-track Browser anatomy. No real webpage or CDP result is claimed; this refresh covers only shared input compatibility.\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。。本轮仅复核同一设置文件中Recovery合同与路由的依赖变更。"
        }
      },
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "原生 Browser 接管卡片已正确渲染但落在视口下方。恢复新会话默认跟随消息尾部，未测量估算不得判定用户已上滚；真实上滚和请求定位继续保持阅读位置。",
        "evidence": "/tmp/pt-auth-agent-shared-prototype/result.json; request-index-wide.png, browser-wide.png and browser-narrow.png opened and inspected. Current Portal real clicks/keys exercise request-list close/reopen/navigation and Browser blank-address, per-tab draft, close/reopen and Escape. This is bounded shared primitive compatibility, not new overall Agent or live-page proof.; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "4538acb5ba62a9d985523c861114c4b32e6c7dfbeb1ff237c57ac43a8373535a",
        "feedbackId": "feedback-9f530c8630edd3e970c030f8",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "af7f536dc6d902c1e06a705c37fc86494399d2bfe3b8a4113ca410ac8327c3e3",
          "judgment": "已核对desktop-agent-browser现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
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
        "revision": 45,
        "request": "删斜杠按钮，单独 / 保留，只展示匹配命令，保持输入焦点。",
        "requestRef": "user-20261202-slash",
        "review": {
          "sourceDigest": "7ad7954e4d3c37b8de84fcdb70e581b2564f8408ffda4586ac1dc11f11ffc0d1",
          "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "当前Portal重新执行单独/、未知命令、匹配前缀保留焦点、主会话34px紧凑列表、Escape后键盘重开、Browser空地址和每页草稿/重开场景。已查看相应截图。Thread刻度的新规则仅约束Agent子线程；原主会话、Composer及Browser的既有目标保持。批准当前同源呈现继续原生验证，不以原型回放替代当前Native证据。\n本轮新增规则仅约束启动Logo、加载画面及其进入目标页/恢复的验证。此消费面的完整源码摘要与原准入相同，不负责启动画面；新增规则不改变其既有职责、交互或呈现。保留原有证据及证明边界，仅更新当前哲学评审，不声称本轮重跑该消费面的原型、原生或外部集成。\n本轮扫码共底边规则仅约束拥有扫码辅助浮层的母弹窗，不改变本消费面的职责或呈现。完整呈现源码摘要未变。沿用原有证据边界，只更新当前规则及依赖绑定，不声称本轮重跑无关Journey或获得外部集成证明。\n本轮增加身份封面三态共边界规则与上传进度中英文文案，将Account封面接入已实测共享呈现并删除其专属sk-banner样式；变化仅在原型Account依赖与规则内，本消费面的共享实现、数据与动作未改。沿用原有呈现证据与证明边界，更新所读规则和局部依赖摘要；不声称重跑其Native或外部集成Journey。\n本轮补齐Chat编辑区并校准公共控件与实际边距规则；本消费面自身呈现与数据动作保持。仅复核其原型的Chat/翻译依赖和当前规则摘要；保留原业务证明边界，不声称重跑无关Journey。\n用户取消聊天顶部群名快捷改名；新规则只约束该入口，本消费面沿用原呈现和原证据，不声称新跑其业务流程。\n设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。"
        }
      },
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "删斜杠按钮，单独 / 保留，只展示匹配命令，保持输入焦点。",
        "evidence": "~/.local/state/peers-touch/git-handoffs/unified-tools-7368b5dc6/thread-current-baseline/prototype-feedback-evidence.json; worktree:peers-android/.local/development/window-startup/qr-preview/result.json; /tmp/pt-android-qr-preview.log; wide light and 320x440 screenshots opened. Five actual Playwright cases exercise clicks, Escape, Enter, resize, wheel, phone confirmation and account-ready closure; prototype only.; cover dependency review: worktree:peers-android/.local/development/window-startup/cover-preview/result.json; Chat dependency review: worktree:peers-android/.local/development/window-startup/chat-controls-preview/result.json; 1200/760 light/dark focused screenshots opened. Four real field flows each verify Escape cancellation, Enter or modified Enter save, outside-click save, one public focus boundary, no overflow. Introduction inset is 12px. Prototype evidence only.; user screenshot: 5282db03-c917-439e-8d26-44f75d67068b_image.png; packages/prototypes/shared/ui-system/chat/ConversationPanels.tsx#ConversationHeader has a static name and no rename control. Existing detail editor presentation is retained; /tmp/pt-android-header-shared-tests.log: 5 retained field behavior tests passed. This admission covers the requested removal and source alignment; no new Native or whole-product proof is claimed.; 设计哲学新增快捷编辑稳定位置规则；本面保持原有产品流程，保留先前业务证据，不声称新跑未改动流程。; /tmp/pr199-ui-review.md; /tmp/pr199-tooling-review.md. Current philosophy and merged owning contracts re-read; non-document source inputs byte-identical to HEAD except the reviewed PublicProfile optional-label dependency (/tmp/pr199-profile-browser/result.json), verified by git diff --exit-code with those two explicit exclusions. Source digest rebinds the resolved contract and retained declaration; historical proof keeps original scope.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "7ad7954e4d3c37b8de84fcdb70e581b2564f8408ffda4586ac1dc11f11ffc0d1",
        "feedbackId": "feedback-6fb26c5e2fee13662b277d44",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "af7f536dc6d902c1e06a705c37fc86494399d2bfe3b8a4113ca410ac8327c3e3",
          "judgment": "已核对desktop-agent-command-suggestions现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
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
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "落实已确认的跨端原消息ID精确定位：过程展开由共享组件公开接口负责，保留默认折叠与用户手动开合。",
        "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "1a3b6f841677c1f0f1fc599ef3691277114140d113833379e65f3722dea40b4d",
        "feedbackId": "mobile-agent-V11-exact-message",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "2bc4a4cb0e57afe4b78006707a6c8c4bee82490b850f77a693529a0e0a354b8d",
          "judgment": "已核对desktop-agent-turn-transcript现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      },
      "feedback": {
        "id": "mobile-agent-V11-exact-message",
        "revision": 45,
        "request": "落实已确认的跨端原消息ID精确定位：过程展开由共享组件公开接口负责，保留默认折叠与用户手动开合。",
        "requestRef": "user:mobile-agent-production-approved-V11",
        "review": {
          "sourceDigest": "1a3b6f841677c1f0f1fc599ef3691277114140d113833379e65f3722dea40b4d",
          "evidence": "/tmp/mobile-agent-v11-desktop-review/report.json; opened transcript-folded.png and transcript-expanded.png. Current Portal default folding and manual disclosure checked with zero page errors. Precise native original-ID focus remains UNPROVEN.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "落实已确认的跨端原消息ID精确定位：过程展开由共享组件公开接口负责，保留默认折叠与用户手动开合。"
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
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "保留 desktop-agent-composer-model 现有目标；其组件零改动，刷新Agent合同及共享文案依赖快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "ce95e37f5013d526d7c94e658ffe4a871160727a75d4959f879891333812f3e6",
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
          "sourceDigest": "eef5b74dc6c297478acdfb458aaf4a1ae452931c71925a8e5e754e729772add8",
          "judgment": "已核对desktop-agent-composer-model现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      },
      "feedback": {
        "id": "server-sync-20261205-desktop-agent-composer-model",
        "revision": 64,
        "request": "保留 desktop-agent-composer-model 现有目标；其组件零改动，刷新Agent合同及共享文案依赖快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "ce95e37f5013d526d7c94e658ffe4a871160727a75d4959f879891333812f3e6",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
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
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "保留 desktop-agent-composer-resources 专属表面现有目标；五块布局改动不涉及该表面呈现源，仅同步合同摘要与哲学快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "727489f9abfc5a3ef1a7485b498f6292ed929ea18ca4f048e83a22b486979c5c",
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
          "sourceDigest": "eef5b74dc6c297478acdfb458aaf4a1ae452931c71925a8e5e754e729772add8",
          "judgment": "已核对desktop-agent-composer-resources现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      },
      "feedback": {
        "id": "server-sync-20261205-desktop-agent-composer-resources",
        "revision": 73,
        "request": "保留 desktop-agent-composer-resources 专属表面现有目标；五块布局改动不涉及该表面呈现源，仅同步合同摘要与哲学快照。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "727489f9abfc5a3ef1a7485b498f6292ed929ea18ca4f048e83a22b486979c5c",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.; Recovery dependency review 2026-12-06: only the Recovery interaction paragraph and routing changed in settings-general/GeneralSections/SettingsFeature/DesignDirections; removed selectors are exclusively unused legacy Recovery selectors. Other surface presentation modules, contracts and business actions remain unchanged. Original evidence retains its original scope; unrelated native/business Journeys were not rerun.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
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
        "revision": 63,
        "request": "工具栏改为有内边距、阴影和边缘间距的悬浮卡片；滚动条只在溢出且操作时显示；移除输入区顶部横线。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "0dedcbdcb8f34c77029ea2da6858f3d704fd1e896823ed3acc88387e9d2adbdc",
          "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "用户消息、回答和工具结果的HTTP/HTTPS链接都打开同一右侧Browser；保持已验证的文件定位、标题生命周期和对称卡片布局。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。\nPreserve this surface's existing behavior; admit only the reviewed avatar alignment dependency."
        }
      },
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "工具栏改为有内边距、阴影和边缘间距的悬浮卡片；滚动条只在溢出且操作时显示；移除输入区顶部横线。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "evidence": "/tmp/pt-server-sync-browser/index-wide.png; /tmp/pt-server-sync-browser/index-narrow.png; /tmp/pt-server-sync-browser/conversation-search.png; /tmp/pt-server-sync-browser/thread-file.png; /tmp/pt-server-sync-index-final.log; /tmp/pt-server-sync-thread-link-final.log; /tmp/pt-server-sync-ime-final.log; prior evidence retains its original scope: .local/deliverables/turn-transcript/five-blocks-evidence.json\nAvatar dependency review 2026-12-06: .local/evidence/avatar-top/dependency-review.json and prototype-results.json. Only the reviewed Lark prototype identity row or the public CSS selector for data-icon-align=start changed in this source closure. Dedicated owning presentation remains byte-identical to HEAD. The new alignment selector is opt-in; existing Agent controls do not declare that axis. Avatar screenshots were opened at 760/1200px light/dark, all tops align and the full rendered settings craft battery has no offenders. This rebinds current shared dependencies and preserves the original target/evidence; it does not claim new Search/Agent native Journeys or formal Acceptance.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. The only new dependency change since the prior avatar admission is public normal-search frame height; owning presentation remains unchanged. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "0dedcbdcb8f34c77029ea2da6858f3d704fd1e896823ed3acc88387e9d2adbdc",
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
          "sourceDigest": "eef5b74dc6c297478acdfb458aaf4a1ae452931c71925a8e5e754e729772add8",
          "judgment": "已核对desktop-agent-conversation-tools现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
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
        "revision": 46,
        "request": "小屏布局不合格：文件元数据与工具标签被挤碎，长路径竖着断行，代码和计数被裁掉；按TRAE Agent模式校正内部可读宽度、紧凑文件行及窄窗机制，并验证真实内容。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "requestRef": "local-server-sync-20261205:bilateral-preservation-review",
        "review": {
          "sourceDigest": "677b4ca84c96e2cb6fa263591c771c5f541293450ed39d5a9f31ada8a3a9c25e",
          "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
          "target": "520px阅读卡片预算；更窄工作区使用完整覆盖的同框面板。文件名与工具长路径单行截断，行数、状态和操作完整可见；去掉消息重复缩进，但保留内联展开箭头的14px+space.xs占位。原型箭头已可点，真实客户端恢复此原型目标。；专属组件保持不变，更新合同及共享文案依赖快照。 合并后的目标保持单一共享 owner，不复制 DOM/CSS；仅重新核对本轮摘要。"
        }
      },
      "confirmation": {
        "by": "agent:mobile-agent-V11-rail-dependencies",
        "request": "小屏布局不合格：文件元数据与工具标签被挤碎，长路径竖着断行，代码和计数被裁掉；按TRAE Agent模式校正内部可读宽度、紧凑文件行及窄窗机制，并验证真实内容。 合并复查保留原目标，重新核对当前共享依赖与设计哲学。",
        "evidence": "Unchanged surface presentation retained from MERGE_HEAD; prior evidence retains original source/scope: .local/deliverables/turn-transcript/five-blocks-evidence.json; current dependency review: /tmp/pt-server-sync-surface-diff.json. No new native proof claimed.\nCron toolbar review 2026-12-06: /tmp/pt-cron-preview/results.json and /tmp/pt-cron-authority-dependencies.json. Current presentation digest is identical to its prior admission; only the shared philosophy snapshot changes. The new rule states that view plus icon may supply intent without redundant visible text, local search is collapsed inline, and automatic lists omit manual refresh and duplicate creation. Original surface target, business/native evidence and limitations retain their original source and scope. No unrelated Journey was rerun or promoted by this review.\n2026-12-06 review: shared Disclosure pointer fill removed; Account prototype host no longer overlaps the cover; current philosophy snapshot reviewed. Original per-surface target and original business/native evidence remain limited to their recorded source and scope. No unrelated Journey is claimed rerun.\nNew shared-effect proof: .local/evidence/disclosure-identity/preview-results.json; .local/evidence/disclosure-identity/sibling-results.json; opened account-matrix.png, network-matrix.png, disclosure-siblings.png. Actual Portal Chromium/WebKit 760/1200 light/dark Network and empty/uploading/uploaded account; public Accordion/compact/inline/title-action in the foundation light theme. Both original defect injections are rejected. Fixtures do not prove Station uploads or installed native rendering.\n本轮用户纠正：先前把左边界碰撞误解为取消上下重叠；历史证据中“头像完全在封面下方”的判断已被本轮明确取代。当前仅恢复原上下重叠并分开左边线，不修改其他业务Journey。\nCurrent shared Account geometry: .local/evidence/account-left/preview-results.json and opened account-matrix.png: actual Portal Chromium/WebKit, 760/1200px, light/dark, empty/uploading/uploaded. The original -38px vertical overlap is restored; the avatar ring is inset from the cover left edge. All image-state rectangles are stable; both left-edge collision and missing vertical-overlap injections are rejected. This is prototype proof, not native or Station upload proof.\n2026-12-07 dependency review: /tmp/mobile-agent-v11-desktop-review/report.json, auth-report.json; opened transcript-folded.png, transcript-expanded.png, model-menu.png, resources-menu.png, conversation-search.png, browser.png, thread.png, global-search.png, auth-boot.png, auth-signin.png. Original per-surface Journey evidence retains its original source, target and limitations. Unchanged presentation source reuses its existing rendered evidence. Current captures inspect shared export/CSS/contract dependencies and permit further source validation only; no Native boot, model, focus, file, Browser or cross-device proof is claimed.\nV11 original rail dependency review: /tmp/mobile-agent-v11-rail-review/report.json, /tmp/mobile-agent-v11-desktop-review/report.json and /tmp/mobile-agent-v11-ui/report.json. Opened current rail light/dark/narrow/delete screenshots, Mobile pinned.png and Desktop transcript-expanded.png. Shared public barrel now exports original AgentTopicRail and Agent contract defines its source order. Other component bodies retain their original targets and evidence limitations. Current Portal controls inspected; original native/product proof is not promoted by dependency admission.",
        "sourceDigest": "677b4ca84c96e2cb6fa263591c771c5f541293450ed39d5a9f31ada8a3a9c25e",
        "feedbackId": "server-sync-20261205-desktop-agent-workbench",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/platform/client/ui-system/prototype/north-star-frame.md"
          ],
          "sourceDigest": "af7f536dc6d902c1e06a705c37fc86494399d2bfe3b8a4113ca410ac8327c3e3",
          "judgment": "已核对desktop-agent-workbench现有目标与当前依赖。公共barrel增加原话题列表，原Agent合同补完整排序读取；其他控件主体保留原行为。当前Portal已操作相关搜索、菜单、disclosure和Mobile Pin。关闭层不丢草稿、公共原语不被宿主覆盖，松绿仍用于位置或轻操作。原型截图和源码接线只能作为UX_REVIEW/SOURCE_CHECK；不冒充原Station、模型、原生或跨端证明。原证据继续只覆盖其原始目标。"
        }
      }
    },
    {
      "id": "desktop-agent-tool-call",
      "prototypeId": "ui-system",
      "contract": "docs/client/common/ui-identity/modules/agent/README.md",
      "component": "ToolCallSurface",
      "package": "@peers-touch/ui-composite/agent-tool-call",
      "exportFile": "packages/ui/composite/src/agent-tool-call/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent-tool-call/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/ToolCallView.tsx",
        "symbol": "ToolCallView",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/MessageBubble.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/ToolCallView.tsx"
        ],
        "allowedSlotTags": [
          "ToolCallBody",
          "ToolCallView"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/messages/ToolCallPresentation.tsx",
        "symbol": "ToolCallPresentation",
        "entryChain": [
          "apps/desktop/src/components/messages/ToolCallCard.tsx",
          "apps/desktop/src/components/messages/ToolCallPresentation.tsx"
        ],
        "allowedSlotTags": [],
        "contextPaths": [
          "apps/desktop/src/components/messages/ToolCallCard.tsx",
          "apps/desktop/src/runtimes/toolRuntime.ts",
          "apps/desktop/src/store/chat.ts",
          "apps/desktop/src/storage/desktopAgentChatCache.ts"
        ]
      },
      "protectedClasses": [
        "ptc-agent-tool-call"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:scheduled-wake",
        "request": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof.",
        "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
        "sourceDigest": "23e25967cbde50dadd4623ab80251879de8f8177541ff30ec61707be54c22dd7",
        "feedbackId": "feedback-49fcf2269847008391c504d3",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/scheduled-wake-contract.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "581246cad5ca50cfba71dc0e99c65bbfe2f8d2974e6a49a207f91785d737fea8",
          "judgment": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      },
      "feedback": {
        "id": "feedback-49fcf2269847008391c504d3",
        "revision": 19,
        "request": "在原工具确认卡中显示定时任务的时间、会话和权限边界",
        "requestRef": "user:scheduled-wake-implementation-20261208",
        "review": {
          "sourceDigest": "23e25967cbde50dadd4623ab80251879de8f8177541ff30ec61707be54c22dd7",
          "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
          "target": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      }
    },
    {
      "id": "desktop-agent-hooks",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/provider-station-ownership/design.md",
      "component": "HookManagementSurface",
      "package": "@peers-touch/ui-composite/agent-hooks",
      "exportFile": "packages/ui/composite/src/agent-hooks/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/agent-hooks/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/settings/sections/AgentHooksSection.tsx",
        "symbol": "AgentHooksSection",
        "entryChain": [
          "packages/prototypes/shared/ui-system/settings/SettingsFeature.tsx",
          "packages/prototypes/shared/ui-system/settings/sections/AgentHooksSection.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/settings/AgentHooksSection.tsx",
        "symbol": "AgentHooksSection",
        "entryChain": [
          "apps/desktop/src/modules/agent-hooks.ts",
          "apps/desktop/src/components/settings/AgentHooksPanel.tsx",
          "apps/desktop/src/components/settings/AgentHooksSection.tsx"
        ],
        "contextPaths": [
          "apps/desktop/src/services/agentHooksProjection.ts",
          "apps/desktop/src/store/settingsHooks.ts",
          "apps/desktop/src/store/settings.ts",
          "apps/desktop/src/runtimes/settingsRuntime.ts",
          "apps/desktop/src/pages/SettingsPage.tsx",
          "apps/desktop/src/modules/index.ts"
        ],
        "allowedSlotTags": []
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "按现行合同与未变更的原型实际回放更新 Hooks 兼容性准入，不代表用户或真实 Hook 执行验收。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/o02-hooks-replay.log: actual four completed 1440/760 light/dark cases open the Hook editor, cancel it, search the existing rule and clear the search. The original source assertion and action selectors are retained. /tmp/peers-touch-show-integration-20261207/ui-current/verified-hooks-create-760-dark.png and other variant screenshots are supporting presentation evidence. Git comparison with the prior 3cd3 candidate shows no Hook presentation changes. The owning Provider design now clarifies existing shared UI supplier rules; Hook behavior, Tool owners and Hook persistence are unchanged. Real Hook execution and complete integration proof remain separate.",
        "sourceDigest": "2cd70dbdb752462e724c4668567f90d98ede6de831c857fa0eb9ab86135156b3",
        "feedbackId": "local-lark-o02-hooks-contract-refresh",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/provider-station-ownership/design.md"
          ],
          "sourceDigest": "2cb9d8ff61176314c485fdda53c79958d0b290141e5cd1fa2a323508213f35a7",
          "judgment": "实际新增与取消规则 Dialog、过滤规则列表；个人规则可编辑，Station 必需规则明确由 Dashboard 管理。字段、动作与取消沿公共呈现，取消不提交。Hook 实际执行、审批与持久化尚需生产验证。\n本次合同仅补充共享设置原语供应方及宿主浮层边界；实际 Hooks 原型动作保持，未改变 Hook 真源、执行权限、配置版本或失败语义。"
        }
      },
      "protectedClasses": [
        "ptc-agent-hooks"
      ],
      "feedback": {
        "id": "local-lark-o02-hooks-contract-refresh",
        "revision": 23,
        "request": "Provider 共享设置供应方规则的说明改变了同一合同指纹；复核未变化的 Hooks 呈现与原实际动作。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/o02-stale-surfaces.json",
        "review": {
          "sourceDigest": "2cd70dbdb752462e724c4668567f90d98ede6de831c857fa0eb9ab86135156b3",
          "evidence": "/tmp/peers-touch-show-integration-20261207/o02-hooks-replay.log: actual four completed 1440/760 light/dark cases open the Hook editor, cancel it, search the existing rule and clear the search. The original source assertion and action selectors are retained. /tmp/peers-touch-show-integration-20261207/ui-current/verified-hooks-create-760-dark.png and other variant screenshots are supporting presentation evidence. Git comparison with the prior 3cd3 candidate shows no Hook presentation changes. The owning Provider design now clarifies existing shared UI supplier rules; Hook behavior, Tool owners and Hook persistence are unchanged. Real Hook execution and complete integration proof remain separate.",
          "target": "实际新增与取消规则 Dialog、过滤规则列表；个人规则可编辑，Station 必需规则明确由 Dashboard 管理。字段、动作与取消沿公共呈现，取消不提交。Hook 实际执行、审批与持久化尚需生产验证。"
        }
      }
    },
    {
      "id": "desktop-tool-snapshot-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/agent/ToolSnapshotFeedback.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ]
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-tool-snapshot-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "6ac71293b070699eabcc86c2f5ffb6cf998639ecbf55d6728ee49ec9585ef456",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "6ac71293b070699eabcc86c2f5ffb6cf998639ecbf55d6728ee49ec9585ef456",
        "feedbackId": "local-lark-integration-20261207-desktop-tool-snapshot-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "desktop-workspace-document-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/file/WorkspaceFileContent.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ]
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-workspace-document-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "b00f9ad7be6be9c18c4ebb2691935173bc5db215b726850c6c689333b3c79543",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-code.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "b00f9ad7be6be9c18c4ebb2691935173bc5db215b726850c6c689333b3c79543",
        "feedbackId": "local-lark-integration-20261207-desktop-workspace-document-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "desktop-agent-artifact-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/agent/workbench/DocumentArtifactPanel.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ]
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-agent-artifact-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "50656e6c93e201ff25ce5df0409eee05fc0448f569d31984d64f93e52a10a82a",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-markdown.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-markdown.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "50656e6c93e201ff25ce5df0409eee05fc0448f569d31984d64f93e52a10a82a",
        "feedbackId": "local-lark-integration-20261207-desktop-agent-artifact-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "desktop-portal-artifact-reader",
      "prototypeId": "ui-system",
      "contract": "docs/architecture/domains/agent/task-workbench/design.md",
      "component": "DocumentReaderSurface",
      "package": "@peers-touch/ui-composite/document-reader",
      "exportFile": "packages/ui/composite/src/document-reader/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/document-reader/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx",
        "symbol": "OutputDocumentReader",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx",
          "packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "Markdown"
        ]
      },
      "production": {
        "adapter": "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx",
        "symbol": "ArtifactDocumentReader",
        "entryChain": [
          "apps/desktop/src/components/portal/views/ArtifactDetailView.tsx",
          "apps/desktop/src/components/agent/ArtifactDocumentReader.tsx"
        ],
        "allowedSlotTags": [
          "LazyMarkdown"
        ]
      },
      "protectedClasses": [
        "ptc-document-reader"
      ],
      "status": "confirmed",
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-portal-artifact-reader",
        "revision": 9,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "ad292538e1236260e2257066205d8930510f0b0029437fd1592a205cf64012b6",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-html.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-reader-out-html.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "ad292538e1236260e2257066205d8930510f0b0029437fd1592a205cf64012b6",
        "feedbackId": "local-lark-integration-20261207-desktop-portal-artifact-reader",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/agent/task-workbench/design.md"
          ],
          "sourceDigest": "ed29bd535bae14374a6eff7b722e0192e560544b4762c5f0d93149ba05e7fc46",
          "judgment": "实际打开 Markdown、代码与捕获 HTML 原文的同一共享 Reader；HTML iframe 已显示 Captured preview，三个命名 Dialog 可关闭返回原回答。宽窄窗口的阅读、原文和下载动作仍同轨，HTML 原内容保留自身样式。四个生产入口消费同一公开 Reader，数据来源仍由各宿主负责；Native 原文读取、保存和字节保全另由原始 Journey 证明。"
        }
      }
    },
    {
      "id": "dashboard-ai-provider-settings",
      "prototypeId": "station-dashboard",
      "contract": "docs/architecture/domains/agent/provider-station-ownership/design.md",
      "component": "AIProviderSettingsSurface",
      "package": "@peers-touch/ui-composite/ai-provider-settings",
      "exportFile": "packages/ui/composite/src/ai-provider-settings/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/ai-provider-settings/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/dashboard/station-dashboard/src/AIProviderSettingsPrototype.tsx",
        "symbol": "AIProviderSettingsPrototype",
        "entryChain": [
          "packages/prototypes/dashboard/station-dashboard/src/DashboardPrototype.tsx",
          "packages/prototypes/dashboard/station-dashboard/src/AIProviderSettingsPrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/station/app/subserver/dashboard/web/src/components/AIProviderSettingsAdapter.tsx",
        "symbol": "AIProviderSettingsAdapter",
        "entryChain": [
          "apps/station/app/subserver/dashboard/web/src/pages/AIPage.tsx",
          "apps/station/app/subserver/dashboard/web/src/components/AIProviderSettings.tsx",
          "apps/station/app/subserver/dashboard/web/src/components/AIProviderSettingsAdapter.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-ai-settings"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "依据现行共享控件合同和实际原型回放准入本次供应方修复；不代表真实登录或用户验收。",
        "evidence": "Actual current shared settings via the canonical Make prototype portal: o02-render-canvas.log, four completed cases at 1440/760 and light/dark, no page errors. Each case exercises native model typing/save/clear, duplicate account-file refusal, removing a duplicate and saving the original file, credential revision preserving an unsaved configuration draft, cancelling and confirming credential removal, HTTP URL validation, and API key save clearing the field. The test checks the real themed canvas and horizontal bounds. Screenshots and observations are in o02-render-canvas/. Actually viewed cli-account-draft-760-dark.png and the prior HTTP light screenshot.\nThe first actual replay o02-render-first.log passed its four interaction cases but visual inspection found dark text on an unthemed parent canvas. That evidence is retained. The final replay adds the real canvas assertion and observes the corrected current shared presentation. o02-composite-final-check.log and o02-prototype-final-check.log passed. The earlier prototype check caught a duplicate enabled spread in the original adapter; the corrected mapping retains the same required value.\nThis proves shared presentation and prototype action-port behavior. Real Station persistence, external authentication, native file chooser qualification and committed-source Journeys remain required separately. No user acceptance, real account or final integration admission is claimed.\nThe current host placement is also actually replayed in o02-render-host.log, four cases in 13 seconds with the same assertions. The original adapter guard correctly rejected putting UIProvider inside the data adapter. UIProvider now belongs to the existing host entry; the prototype adapter directly returns the shared surface. This preserves the existing guard and overlay ownership. The same host-level placement is applied to the production AIProviderSettings entry; its current type/build and source-authority verification remain separate.",
        "sourceDigest": "35d01bc501e427ef2f292e81efeef8b8759e522cbba4df852cde05022b351ff1",
        "feedbackId": "local-lark-o02-shared-settings",
        "prototypeId": "station-dashboard",
        "philosophyReview": {
          "refs": [
            "docs/architecture/domains/agent/provider-station-ownership/design.md",
            "docs/architecture/platform/client/ui-system/composite-promotion/README.md",
            "docs/architecture/platform/client/ui-system/composite-promotion/design.md",
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md"
          ],
          "sourceDigest": "a5922037a75692e34ad1278d546c65069205d63e05806343c774018895f53fd8",
          "judgment": "Provider 完整共享设置沿 @peers-touch/ui 公共表单、输入、文件选择和确认控件呈现；模型可选可输入并允许空默认，文件保留原始字节及原配置身份，凭据更新保留配置草稿，并发配置变化必须显式重新载入。 单一共享呈现、原语统一与权限真源保持符合当前哲学；实际回放与回归分别证明呈现和动作边界，真实账号认证及 Station 持久化仍保留原 Journey。"
        }
      },
      "feedback": {
        "id": "local-lark-o02-shared-settings",
        "revision": 23,
        "request": "独立复审 O02：完整共享 Provider 设置使用现有公共 UI 原语；保留原型和 Dashboard 同源、可输入原生模型、文件选择/移除、配置校验、草稿与凭据版本更新及删除确认。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions/shared-ui-output/findings.md",
        "review": {
          "sourceDigest": "35d01bc501e427ef2f292e81efeef8b8759e522cbba4df852cde05022b351ff1",
          "evidence": "Actual current shared settings via the canonical Make prototype portal: o02-render-canvas.log, four completed cases at 1440/760 and light/dark, no page errors. Each case exercises native model typing/save/clear, duplicate account-file refusal, removing a duplicate and saving the original file, credential revision preserving an unsaved configuration draft, cancelling and confirming credential removal, HTTP URL validation, and API key save clearing the field. The test checks the real themed canvas and horizontal bounds. Screenshots and observations are in o02-render-canvas/. Actually viewed cli-account-draft-760-dark.png and the prior HTTP light screenshot.\nThe first actual replay o02-render-first.log passed its four interaction cases but visual inspection found dark text on an unthemed parent canvas. That evidence is retained. The final replay adds the real canvas assertion and observes the corrected current shared presentation. o02-composite-final-check.log and o02-prototype-final-check.log passed. The earlier prototype check caught a duplicate enabled spread in the original adapter; the corrected mapping retains the same required value.\nThis proves shared presentation and prototype action-port behavior. Real Station persistence, external authentication, native file chooser qualification and committed-source Journeys remain required separately. No user acceptance, real account or final integration admission is claimed.\nThe current host placement is also actually replayed in o02-render-host.log, four cases in 13 seconds with the same assertions. The original adapter guard correctly rejected putting UIProvider inside the data adapter. UIProvider now belongs to the existing host entry; the prototype adapter directly returns the shared surface. This preserves the existing guard and overlay ownership. The same host-level placement is applied to the production AIProviderSettings entry; its current type/build and source-authority verification remain separate.",
          "target": "Provider 完整共享设置沿 @peers-touch/ui 公共表单、输入、文件选择和确认控件呈现；模型可选可输入并允许空默认，文件保留原始字节及原配置身份，凭据更新保留配置草稿，并发配置变化必须显式重新载入。"
        }
      }
    },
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
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "19676abba649fdfe0b673f7c2b757ef00d8d2934fa6df6b043f4a2a18e77dcb0",
        "feedbackId": "local-lark-source-repair-application-feedback",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md",
            "docs/architecture/platform/client/ui-system/specs/feedback.md"
          ],
          "sourceDigest": "da9d5b8846c94b3926ccaafe051c98c2b6f778412e476b47a4f939b0e1eddecc",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
        }
      },
      "feedback": {
        "id": "local-lark-source-repair-application-feedback",
        "revision": 35,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "19676abba649fdfe0b673f7c2b757ef00d8d2934fa6df6b043f4a2a18e77dcb0",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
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
      "status": "drafting",
      "confirmation": null,
      "feedback": {
        "id": "computer-use-active-stack-20261209",
        "revision": 144,
        "request": "活动卡片堆栈：每层为当前正在被 Computer Use 使用的对象；点击下层置顶仅改变查看顺序；停止使用自动移出，不保留历史卡片。macOS、Windows、Linux 对齐体验，本地 Ubuntu 与 sixwin Windows 要真实验收。",
        "requestRef": "conversation:6b18bc404cd7a9af16edfac6:computer-use-active-stack",
        "review": null
      }
    },
    {
      "id": "desktop-scheduled-wake",
      "prototypeId": "cron-toolbar",
      "contract": "docs/client/desktop/scheduled-wake-contract.md",
      "component": "ScheduledWakeSurface",
      "package": "@peers-touch/ui-composite/scheduled-wake",
      "exportFile": "packages/ui/composite/src/scheduled-wake/index.ts",
      "presentationRoots": [
        "packages/ui/composite/src/scheduled-wake/"
      ],
      "prototype": {
        "adapter": "packages/prototypes/shared/ui-system/agent/settings/sections/ScheduledWakePrototype.tsx",
        "symbol": "ScheduledWakePrototype",
        "entryChain": [
          "packages/prototypes/shared/ui-system/agent/settings/CronToolbarDemo.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/CronSection.tsx",
          "packages/prototypes/shared/ui-system/agent/settings/sections/ScheduledWakePrototype.tsx"
        ],
        "allowedSlotTags": []
      },
      "production": {
        "adapter": "apps/desktop/src/components/ScheduledWakeDetails.tsx",
        "symbol": "ScheduledWakeDetails",
        "entryChain": [
          "apps/desktop/src/components/settings/CronJobsSettings.tsx",
          "apps/desktop/src/components/ScheduledWakeDetails.tsx"
        ],
        "contextPaths": [
          "apps/desktop/src/components/CronJobDrawer.tsx",
          "apps/desktop/src/components/messages/ToolCallCard.tsx"
        ],
        "allowedSlotTags": []
      },
      "protectedClasses": [
        "ptc-scheduled-wake"
      ],
      "status": "confirmed",
      "confirmation": {
        "by": "agent:scheduled-wake",
        "request": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof.",
        "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
        "sourceDigest": "cac5785746eb2dc73910a229e6c29f0387feeb5f107a9c2f6e7685cf95bdc248",
        "feedbackId": "feedback-dd6f49b1d8c89d1108e4a97a",
        "prototypeId": "cron-toolbar",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/scheduled-wake-contract.md",
            "docs/client/desktop/cron-toolbar-contract.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "581246cad5ca50cfba71dc0e99c65bbfe2f8d2974e6a49a207f91785d737fea8",
          "judgment": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      },
      "feedback": {
        "id": "feedback-dd6f49b1d8c89d1108e4a97a",
        "revision": 12,
        "request": "定时创建、修改、取消与触发确认必须说明本次动作；取消参数不能被显示为创建或当前会话。",
        "requestRef": "review:scheduled-wake-action-preview-20261208",
        "review": {
          "sourceDigest": "cac5785746eb2dc73910a229e6c29f0387feeb5f107a9c2f6e7685cf95bdc248",
          "evidence": "/tmp/ssw-ui-review/action-preview.json; visually inspected action-preview.png; original prototype approve and reject callbacks verified. Product proof remains with native Journey.",
          "target": "Original scheduling card keeps shared quiet metadata and the original approve/skip actions. Create displays its time and current conversation; cancel displays the actual task identifier and cancellation/history effect, without fabricated time, timezone or current conversation. Update and trigger use their own action copy. The same shared primitive supplies prototype and product; the production mapper must consume the actual tool name. Existing toolbar and all other tool cards retain their owners. This is Agent admission of the reviewed correction, not user approval or native proof."
        }
      }
    }
  ]
}
```

检查入口：`node tooling/scripts/review/ui-surface-authority.mjs context <目标路径>`、
`digest`、`verify`。本地 review 和 CI 的 `review/run.sh` 使用同一守卫。
本节当前登记 32 个唯一界面 ID（两侧台账对象级并集；历史父分支登记为 master
21 条与 local 14 条扣除共享 7 条，当前记录还包含后续补齐的界面）。
范围包括 Desktop Auth、Recovery、Cron、Network、Public Profile、Bots、Settings
滚动、Profile 封面、Lark 绑定、Chat 编辑与内叶、Search、Agent Thread/请求导航/
Browser/命令候选/Turn 阅读/Composer（模型与资源）/会话工具/Workbench/工具卡/Hooks、
四类文档阅读入口（工具快照、工作区文档、Agent 成果、Portal 成果）、
Application Feedback、Desktop Computer Use、Dashboard Provider 设置，
以及 Mobile Chat 的 Mobile Agent 主表面（`mobile-agent`）与跨端 Agent 话题轨
（`desktop-agent-topic-rail`）。登记不等于当前源码准入或产品证明。
详情/线程外框及投影映射不证明内部业务接线；其余界面仍须逐面登记，不能从
Search 或某一宿主的通过结果推导全项目已受到同样保护。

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
