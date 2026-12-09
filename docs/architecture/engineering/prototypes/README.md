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
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "58dd24cdf9a0f1347e85873e3152941911ec007f9918cc0b890e8433f1fc1c51",
        "feedbackId": "local-lark-source-repair-desktop-computer-use",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md",
            "docs/architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md"
          ],
          "sourceDigest": "e07b82668d0f23d982dd2c46903ebfde0da73259356b89e00d7be91e6f569219",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
        }
      },
      "feedback": {
        "id": "local-lark-source-repair-desktop-computer-use",
        "revision": 143,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "58dd24cdf9a0f1347e85873e3152941911ec007f9918cc0b890e8433f1fc1c51",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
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
        "id": "local-lark-integration-20261207-desktop-auth",
        "revision": 112,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "f6eece9842340832fcdc1337ee87bda5c7462b6e3ee14f141042300fa9f2d445",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-auth-suggestion.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际建议先检查预览，显式添加后才进入已添加状态；离线 Station 使用禁用但移除可用，过期建议禁用。四次回放比较 Logo x/y/width/height 每项不超过 1px，已查看两种窗口和主题截图。沿用当前共享呈现；真实签名发现、OAuth、账号连续性及原生启动加载仍须原始 Journey。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-auth-suggestion.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "f6eece9842340832fcdc1337ee87bda5c7462b6e3ee14f141042300fa9f2d445",
        "feedbackId": "local-lark-integration-20261207-desktop-auth",
        "prototypeId": "desktop-shell",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/auth/desktop.md"
          ],
          "sourceDigest": "e034d310cade96fbc11fded287073e40b8261550d114ae38c7efff544f30b660",
          "judgment": "实际建议先检查预览，显式添加后才进入已添加状态；离线 Station 使用禁用但移除可用，过期建议禁用。四次回放比较 Logo x/y/width/height 每项不超过 1px，已查看两种窗口和主题截图。沿用当前共享呈现；真实签名发现、OAuth、账号连续性及原生启动加载仍须原始 Journey。"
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
        "allowedSlotTags": [],
        "contextPaths": [
          "apps/desktop/src/components/messages/TurnArtifactBar.tsx",
          "apps/desktop/src/components/messages/TurnOrderedReading.tsx",
          "apps/desktop/src/store/streaming/orderedTurnReading.ts",
          "apps/desktop/src/store/chatArtifacts.ts",
          "apps/desktop/src/services/desktop_api.ts",
          "apps/desktop/src-tauri/src/application/agent_turn/mod.rs"
        ]
      },
      "protectedClasses": [
        "ptc-agent-thread"
      ],
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-agent-thread",
        "revision": 81,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "d6956fe7ec63306b27ac243059d66445a545efa537a6b0229bec283f2584226c",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-thread-navigation.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际 Thread 阅读、Home/End 定位和返回保留原输入；刻度、单一摘要及正文在窄宽和浅深主题中可读。Thread 的展示导航不创建新请求或复制主会话列表；真实历史消息与原生键盘定位另验。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-thread-navigation.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "d6956fe7ec63306b27ac243059d66445a545efa537a6b0229bec283f2584226c",
        "feedbackId": "local-lark-integration-20261207-desktop-agent-thread",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e04ddbeb0c4a820229ea1e7a64d8395e31901832c0f201cf65ff14fb48eb1708",
          "judgment": "实际 Thread 阅读、Home/End 定位和返回保留原输入；刻度、单一摘要及正文在窄宽和浅深主题中可读。Thread 的展示导航不创建新请求或复制主会话列表；真实历史消息与原生键盘定位另验。"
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
        "id": "local-lark-integration-20261207-desktop-global-search",
        "revision": 167,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "a63881dcf72b68088327e5356766426da61dbd69af4cb29b7719811b881b27a1",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-global-search-empty.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际搜索输入、明确无匹配与 Escape 关闭；搜索在同一临时窗口内，输入与过滤轨固定，内容保留独立滚动路径。两主题和窄宽渲染已查看；本地样例不证明 Native 权限、过期、缓存或原消息目的地。"
        }
      },
      "status": "confirmed",
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-global-search-empty.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "a63881dcf72b68088327e5356766426da61dbd69af4cb29b7719811b881b27a1",
        "feedbackId": "local-lark-integration-20261207-desktop-global-search",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/search-experience-contract.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md",
            "docs/client/common/ui-identity/components.md"
          ],
          "sourceDigest": "5b18959f0468af483ed76e056f18cb176036dcc1da63b8f6137daf39a0776086",
          "judgment": "实际搜索输入、明确无匹配与 Escape 关闭；搜索在同一临时窗口内，输入与过滤轨固定，内容保留独立滚动路径。两主题和窄宽渲染已查看；本地样例不证明 Native 权限、过期、缓存或原消息目的地。"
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
        "id": "local-lark-source-repair-desktop-agent-request-index",
        "revision": 85,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "2941df1e68c675d4b24f5621dd8f95b3110e9be173cf7b1c9d7fc9f7d0336306",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "2941df1e68c675d4b24f5621dd8f95b3110e9be173cf7b1c9d7fc9f7d0336306",
        "feedbackId": "local-lark-source-repair-desktop-agent-request-index",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md"
          ],
          "sourceDigest": "be78104bbe1f7538810b76cd863df31a77e685fcde1bcdc49be397b62463d253",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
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
        "id": "local-lark-integration-20261207-desktop-agent-browser",
        "revision": 46,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "a0aaf18cf3cc99dbea94d2118f400aec4cfd584ddb17210cf8754e2b1c257119",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-browser.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际空地址不预填协议，输入 example.com 后回车提交为 https://example.com/；折叠再打开保留该页地址及原聊天草稿。窄窗口工具采用同一完整覆盖边界，折叠回到原会话。页内容诚实标记为原型页面，不能当作真实浏览器或已登录网站。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-browser.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "a0aaf18cf3cc99dbea94d2118f400aec4cfd584ddb17210cf8754e2b1c257119",
        "feedbackId": "local-lark-integration-20261207-desktop-agent-browser",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e04ddbeb0c4a820229ea1e7a64d8395e31901832c0f201cf65ff14fb48eb1708",
          "judgment": "实际空地址不预填协议，输入 example.com 后回车提交为 https://example.com/；折叠再打开保留该页地址及原聊天草稿。窄窗口工具采用同一完整覆盖边界，折叠回到原会话。页内容诚实标记为原型页面，不能当作真实浏览器或已登录网站。"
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
        "id": "local-lark-source-repair-desktop-agent-command-suggestions",
        "revision": 48,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "4ca41a3b9e08c74ee680ba6791f3c9c8f6fca2ee09068124d770c5bbe064ea3f",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "4ca41a3b9e08c74ee680ba6791f3c9c8f6fca2ee09068124d770c5bbe064ea3f",
        "feedbackId": "local-lark-source-repair-desktop-agent-command-suggestions",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md"
          ],
          "sourceDigest": "be78104bbe1f7538810b76cd863df31a77e685fcde1bcdc49be397b62463d253",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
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
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-network-expanded.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "d374e24df284d5108d8279f7f50a0fa5ac67b81674574f84bd7333e7aed2b20f",
        "feedbackId": "local-lark-integration-20261207-desktop-network",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-channels-ai-advanced.md"
          ],
          "sourceDigest": "fe9a230df387071dd5a0fd4f379a338f11fe8bb14d840f69a554b6cb1d3f214a",
          "judgment": "实际技术详情展开与折叠，名称、绑定、通道和联邦分别表达；只读 ID 与历史时间不冒充实时成功。宽窄文字与尾部状态可读且复制位置保留，浅深材料符合现行规则。真实投影、身份切换和自动恢复尚须生产验证。"
        }
      },
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-network",
        "revision": 23,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "d374e24df284d5108d8279f7f50a0fa5ac67b81674574f84bd7333e7aed2b20f",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-network-expanded.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际技术详情展开与折叠，名称、绑定、通道和联邦分别表达；只读 ID 与历史时间不冒充实时成功。宽窄文字与尾部状态可读且复制位置保留，浅深材料符合现行规则。真实投影、身份切换和自动恢复尚须生产验证。"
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
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-public-profile.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "b4f61b7180a979dece1b7239f9af263ee3a8a82eda5090db50969d5e29b42d5f",
        "feedbackId": "local-lark-integration-20261207-desktop-public-profile",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/platform/client/ui-system/prototype/components/settings-general.md"
          ],
          "sourceDigest": "5186a7dc1d424add4e6450475b5b0b75da418a47da13ca1d18d9d82dcf8a68ba",
          "judgment": "实际填写显示名称并回读当前值；宽区字段共用轨道，窄区自然排列，名称与说明左对齐。已查看浅深主题，Bio 与链接保留公共呈现和内部内容边界；原型本地编辑不证明自动保存或重开持久化。"
        }
      },
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-public-profile",
        "revision": 32,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "b4f61b7180a979dece1b7239f9af263ee3a8a82eda5090db50969d5e29b42d5f",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-public-profile.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际填写显示名称并回读当前值；宽区字段共用轨道，窄区自然排列，名称与说明左对齐。已查看浅深主题，Bio 与链接保留公共呈现和内部内容边界；原型本地编辑不证明自动保存或重开持久化。"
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
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-bots-create.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "317f8228f21d8fc99d00b09fbed028bb17e11453432054c5a6434e0842b40400",
        "feedbackId": "local-lark-integration-20261207-desktop-bots",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/architecture/domains/bot/integration.md"
          ],
          "sourceDigest": "34d5c1a24a9235e74683a54a44aeb79a4cc0dfd93fee790b80a9d143e36bb86a",
          "judgment": "实际名称空值时生成禁用，输入后可用；取消关闭且不发布。Bot 自有头像、身份、名称和动作沿同一呈现，浅深与宽窄 Dialog 可读。该回放未生成真实 Bot 或一次性密钥，创建与发布的生产流程仍需原始验证。"
        }
      },
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-bots",
        "revision": 42,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "317f8228f21d8fc99d00b09fbed028bb17e11453432054c5a6434e0842b40400",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-bots-create.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际名称空值时生成禁用，输入后可用；取消关闭且不发布。Bot 自有头像、身份、名称和动作沿同一呈现，浅深与宽窄 Dialog 可读。该回放未生成真实 Bot 或一次性密钥，创建与发布的生产流程仍需原始验证。"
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
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-conversation-search.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "b898e19b4a7222770e1af5ee2604bf8cd7bb167be2355c389d9a160af28ca76f",
        "feedbackId": "local-lark-integration-20261207-desktop-agent-turn-transcript",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e04ddbeb0c4a820229ea1e7a64d8395e31901832c0f201cf65ff14fb48eb1708",
          "judgment": "当前样例的原始工具、最终回答、失败、取消和澄清分别保留，实际跳过不丢已有回答，Thread 与原会话切换保留输入。过程披露不更改权限或原执行事实；真实事件顺序、持久回放和完整导出另验。"
        }
      },
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-agent-turn-transcript",
        "revision": 40,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "b898e19b4a7222770e1af5ee2604bf8cd7bb167be2355c389d9a160af28ca76f",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-conversation-search.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "当前样例的原始工具、最终回答、失败、取消和澄清分别保留，实际跳过不丢已有回答，Thread 与原会话切换保留输入。过程披露不更改权限或原执行事实；真实事件顺序、持久回放和完整导出另验。"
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
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "1e70c99bbfab64cbd36ca3e45dd4584858b783629e5f505ebe37b15268286020",
        "feedbackId": "local-lark-source-repair-desktop-agent-composer-model",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md"
          ],
          "sourceDigest": "be78104bbe1f7538810b76cd863df31a77e685fcde1bcdc49be397b62463d253",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
        }
      },
      "feedback": {
        "id": "local-lark-source-repair-desktop-agent-composer-model",
        "revision": 68,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "1e70c99bbfab64cbd36ca3e45dd4584858b783629e5f505ebe37b15268286020",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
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
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "42ffa4016d3fe0739d1b545330207a778acf9c3f1b79b4be9d86b0401a7b558e",
        "feedbackId": "local-lark-source-repair-desktop-agent-composer-resources",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md"
          ],
          "sourceDigest": "be78104bbe1f7538810b76cd863df31a77e685fcde1bcdc49be397b62463d253",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
        }
      },
      "feedback": {
        "id": "local-lark-source-repair-desktop-agent-composer-resources",
        "revision": 74,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "42ffa4016d3fe0739d1b545330207a778acf9c3f1b79b4be9d86b0401a7b558e",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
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
        "id": "local-lark-source-repair-desktop-agent-conversation-tools",
        "revision": 69,
        "request": "独立复审 F01/DR001/DR003：指针预览关闭保留独立输入焦点，普通提示填入退出本地命令查看，合法 CLI 默认身份可选择及读回；保留现有无模型执行约束。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/source-review-partitions",
        "review": {
          "sourceDigest": "57f5a8efb761e2f5c2eb308969b206b3d19c34d220d225756c289a4c0e706e8c",
          "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
          "target": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "按现行合同和实际原型回放放行生产修复验证，不代表用户验收。",
        "evidence": "Actual current shared prototype: /tmp/peers-touch-show-integration-20261207/ui-repair-render-verified-v3.log, 4 completed cases (1440/760 × light/dark), no page errors. Pointer request preview Escape preserves the independently focused draft after two animation frames; local /help opens and Escape returns to the same draft; grouped model/resources menus and conversation search actually open/close; original queued request edit/cancel preserves queued text and the pre-edit draft; one account-default picker opens its actual options; same-host toast dismisses; Computer Use sample pause waits for returned action and resumes with the original task draft.\nAfter production ChatInput/model-identity repairs, actually rerendered the same four interactions against current materialized source: /tmp/peers-touch-show-integration-20261207/ui-repair-production-source.log (4/4, no page errors), screenshots ui-repair-production-source/. The production dependency graph invalidated Computer Use's prior source digest; this re-review uses the original dev writer and current source, not a manual digest rewrite.\nActually opened screenshots: ui-repair-verified-v3/independent-focus-760-light.png, queue-edit-1440-dark.png, account-default-1440-light.png. Shared real UIProvider focus regression: standards-map/overlay-focus-after-fix.log, 7/7 cases, no skip; original strengthened test waits the scheduled focus frames.\nScope: shared presentation and prototype interaction only. Account-default prototype currently displays sample MODEL entries; it does not prove model-free CLI persistence. Production composerFill Send/Enter and typed CLI selection/readback are pending actual component regressions after admission; original native business Journeys and formal Acceptance remain separate.\nFailed attempts retained: ui-repair-render.log lacks Playwright in system Python; ui-repair-render-with-original-interpreter.log exposes the Portal fullscreen Escape return-to-fullscreen-button; ui-repair-render-scoped.log and verified/v2 logs expose test selectors reaching the Portal Worktree combobox/option or waiting for the idle Send label. The final actual replay uses the existing own-worktree interpreter, scopes MODEL options to their listbox, uses the original stable composer-send action and preserves all target assertions.",
        "sourceDigest": "57f5a8efb761e2f5c2eb308969b206b3d19c34d220d225756c289a4c0e706e8c",
        "feedbackId": "local-lark-source-repair-desktop-agent-conversation-tools",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md",
            "docs/architecture/domains/agent/modern-chat-agent/experience-contract.md",
            "docs/architecture/domains/agent/provider-station-ownership/decisions.md",
            "docs/architecture/platform/client/ui-system/specs/overlay.md"
          ],
          "sourceDigest": "be78104bbe1f7538810b76cd863df31a77e685fcde1bcdc49be397b62463d253",
          "judgment": "共享浮层指针预览的 Escape 不夺走独立输入焦点，键盘导航保留原返回目标；输入辅助查看可退出并保留草稿，快捷填入普通提示回到可发送态；模型与 CLI 共用目录及原有默认 owner，合法 CLI 原生默认不伪造模型 ID。 输入辅助保留文字及焦点、同一任务沿同一默认 owner、原型与实际能力区分符合现行哲学。原型回放及共享焦点回归覆盖呈现，生产快捷填入、默认保存读回和真实 Native Journey 仍单独验证。"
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
        "id": "local-lark-integration-20261207-desktop-agent-workbench",
        "revision": 44,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "f3c2838296e157c17a343b19a51f706e27ff6fa23e788c470f91de542929c313",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-browser.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际浏览器工具在宽窗并排、窄窗覆盖，同一上边、下边、圆角和 inset；折叠恢复原会话草稿与再次打开的地址。共享 WorkbenchLayout 保持唯一布局 owner，不以裁掉正文来适配；Native 其他 Dock 生命周期仍需原始 Journey。"
        }
      },
      "confirmation": {
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-browser.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "f3c2838296e157c17a343b19a51f706e27ff6fa23e788c470f91de542929c313",
        "feedbackId": "local-lark-integration-20261207-desktop-agent-workbench",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/common/ui-identity/modules/agent/README.md"
          ],
          "sourceDigest": "e04ddbeb0c4a820229ea1e7a64d8395e31901832c0f201cf65ff14fb48eb1708",
          "judgment": "实际浏览器工具在宽窗并排、窄窗覆盖，同一上边、下边、圆角和 inset；折叠恢复原会话草稿与再次打开的地址。共享 WorkbenchLayout 保持唯一布局 owner，不以裁掉正文来适配；Native 其他 Dock 生命周期仍需原始 Journey。"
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
        "by": "agent:Trae_GPT6",
        "request": "基于当前设计哲学、所读产品合同及实际原型渲染，放行当前共享呈现进入生产验证；不表示用户或 Native 验收通过。",
        "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-recovery-acknowledged.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
        "sourceDigest": "5746fe6fc0d8b1c6e01da5abeb0de6d06469e0fbc02847b06a5cc4986d90bb15",
        "feedbackId": "local-lark-integration-20261207-desktop-recovery",
        "prototypeId": "ui-system",
        "philosophyReview": {
          "refs": [
            "docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md",
            "docs/client/desktop/recovery-interaction-contract.md"
          ],
          "sourceDigest": "443e201793e9f06524a0a841048b5a17ec5aa8a3a8640ad2be214810b0545061",
          "judgment": "实际生成后短语仍隐藏，未明确确认离线保存时上传禁用；勾选后才启用。两事实（上传、保护）保持分离，窄宽和浅深呈现已查看；未上传、未读取或记录原型短语，不以浏览器样例证明真实加密备份或恢复。"
        }
      },
      "feedback": {
        "id": "local-lark-integration-20261207-desktop-recovery",
        "revision": 21,
        "request": "逐个本地分支合并：复核当前共享原型与合同，在实际回放后放行本候选的生产验证。",
        "requestRef": "/tmp/peers-touch-show-integration-20261207/progress.md",
        "review": {
          "sourceDigest": "5746fe6fc0d8b1c6e01da5abeb0de6d06469e0fbc02847b06a5cc4986d90bb15",
          "evidence": "/tmp/peers-touch-show-integration-20261207/ui-current/sheet-recovery-acknowledged.png (actually opened); /tmp/peers-touch-show-integration-20261207/lark-ui-current-all-replay.log (20 cases); /tmp/peers-touch-show-integration-20261207/lark-readers-settled-html-replay.log (4 cases); /tmp/peers-touch-show-integration-20261207/lark-auth-current-replay.log (4 cases). Prototype/source evidence only.",
          "target": "实际生成后短语仍隐藏，未明确确认离线保存时上传禁用；勾选后才启用。两事实（上传、保护）保持分离，窄宽和浅深呈现已查看；未上传、未读取或记录原型短语，不以浏览器样例证明真实加密备份或恢复。"
        }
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
    }
  ]
}
```

检查入口：`node tooling/scripts/review/ui-surface-authority.mjs context <目标路径>`、
`digest`、`verify`。本地 review 和 CI 的 `review/run.sh` 使用同一守卫。
本节当前登记 30 个唯一界面 ID。历史父分支登记为 master 21 条与 local 14 条
扣除共享 7 条；当前记录还包含后续补齐的界面。
范围包括 Desktop Auth、Recovery、Cron、Network、Public Profile、Bots、Settings
滚动、Profile 封面、Lark 绑定、Chat 编辑与内叶、Search、Agent Thread/请求导航/
Browser/命令候选/Turn 阅读/Composer/会话工具/Workbench/工具卡/Hooks、四类文档
阅读入口，以及 Dashboard Provider 设置。登记不等于当前源码准入或产品证明。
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
