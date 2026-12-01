# 0.4 可操作任务复核

> 历史记录：本页“Dashboard 管理/Desktop 使用”前提已由 [0.6 继承基线](../inheritance-baseline.md) 纠正，旧源码指纹/截图不证明当前原型。

> **Status**: drafting · NA-20261115 / 0.4  
> **Scope**: `packages/prototypes/desktop/features/next-agent/` 与对应产品设计  
> **Baseline**: `feat/peers-agent` / `78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a` + 下列未提交源码  
> **Evidence class**: SOURCE_CHECK / UX_REVIEW / FUNCTIONAL_CHECK。非生产 Acceptance，非用户确认。

本轮将“理解设计”变成实际操作：资料进入原任务，回答改变约束，计划与费用/回归协作产出进入成果，选段和人工稿继续修订，条件核查后明确采用。使用与管理边界保持，生产 Runtime 未修改。

## 修正的承接关系

| 0.3 断点 | 0.4 可操作行为 | 浏览器检查 |
| --- | --- | --- |
| F01 旧编辑稿无出口 | 核对双方稿；无重叠修改合入当前稿；同段冲突保留；明确另存或放弃 | Concurrent revision / Non-overlapping draft；补充的三个冲突出口检查 |
| F02 继续跳过原轮 | 继续先完成原轮，之后才准入队列；两版结果不同并各自保留 | Resume retains original turn / Both completed turns |
| F03 移除资料抹掉历史 | 下一轮资料选择与本版快照分开；从成果打开已移除来源 | Removing next-turn source / Removed source is still readable |
| F04 普通续改丢人工稿 | 更新未编辑的模板段和具体条件字段，保留人工段落；旧版字节保留 | Ordinary continuation / separate draft followed by field edit |
| F05 检查不消费条件 | 核对人数、预算、时长和来源；新增预算可 FAIL；其他条件明确需人工确认 | Changed criteria / Repair against changed criteria |
| F06 队列编辑刷新丢稿 | 编辑草稿属于任务并持久保存；未保存草稿阻止下一轮准入 | Queue edit draft survives refresh |
| F07 偏好无相关性/排除 | 仅用于相关资料任务，开始前可排除；本轮采用记录独立 | Relevant memory opt-out / confirmed relevant memory |
| F08 未解析资料被算读取 | 大文件/不支持类型保留选择与原因，不进入成果来源快照 | Unread large file never becomes consumed |
| F09 “采用”没有消费 | 统一消费补充，改变约束和成果；超出场景能力明确拒绝并保留原文 | Steering applied receipt / Unsupported steering |
| Todo、子结果仅装饰 | 条件生成计划；费用和回归子结果回到本任务，能在成果核对 | Todo collaboration output |
| 动态 UI 无实际后继 | 可编辑人数/预算/时长/交流方式；原任务继续，正文与费用改变 | Edited source numbers / causally different results |

补测发现并修正两个额外断点：代码任务开始时没有工具入口；以人工草稿另存后，整段保护导致下一次人数变更未进入该段。前者补齐任务选定的文件与验证页，后者按实际变化字段更新，费用行随约束重新计算。人工正文与历史版本保持。

## 验证

最终源码通过 `verify-v04.mjs` 的 25 项和 `verify-v04-exits.mjs` 的 4 项真实 Chromium 原型检查，两组均无页面运行错误。覆盖两条完整任务、上述九个反例修正、同段冲突保护、另存、放弃及相关偏好采用。原型类型检查、Portal build、primitive-layer guard（zero new）、`git diff --check` 通过。

驱动和证据：`/tmp/peers-next-agent-review-20261115/verify-v04.mjs`、`verify-v04-exits.mjs`、`v04-checks.json`、`v04-exits-checks.json`、`v04-build.log`。

已实际查看空态、原任务动态表单、成果并读、长文比较、冲突操作、代码成果、390×844 亮暗输入与返回截图。宽窗深色以 `v04-wide-dark-stable.png` 为准：等待主题动画完成后正文 `rgb(236, 238, 237)`、阅读背景 `rgb(20, 22, 21)`；早期 `v04-wide-dark.png` 是过渡帧，不作为终态证据。Portal 的预览栏不是终态产品 chrome；产品内保持单一 60px 竖轨，窄窗不转水平导航。截图文件统一为同目录 `v04-*.png`。

## 结构与边界

场景规则、输入消费、生成和检查集中于 `engine.ts`；React 控制器负责任务操作、计时、保存与恢复，UI 仅投影及派发操作。`state.ts` 定义原型数据；固定旧稿与旧样例路径已经删除。依赖为 UI → controller → engine/state，无生产模块反向引用。页面使用 peers-ui 公共 API，CSS 只安排页面区域，未增加原语覆盖。

本轮没有跨层协议或正式运行时变化，`no_growth_needed`：已有 UI Identity 和原语所有权知识覆盖；场景解析/合并规则不是可沉淀为生产 invariant 的实现。

## 完成范围

| 用户要求 | 状态 | 依据 / 限制 |
| --- | --- | --- |
| 用原型证明理解，能亲手改变后续结果 | DONE | 两条任务可从产品空态操作；资料、表单、选段与约束改变正文 |
| 功能承接、失败与恢复有后继 | DONE（原型范围） | 29 项实际操作；未知副作用保持暂停，冲突有明确出口 |
| Dashboard 管理，Desktop 开箱即用 | DONE（原型表达） | Desktop 无模型/MCP/引擎定义与配置页；实际管理发布仍未实现 |
| Peers 窗框和阅读工艺 | DONE（浏览器原型范围） | 单一竖轨；宽窄亮暗实看；零新增原语覆盖 |
| 用户确认本方向 | UNPROVEN | 没有将用户提出问题或测试通过当作设计认可 |
| 生产 Agent 能力、真实执行和 OpenCode 对齐 | OUT OF SCOPE / UNPROVEN | 本轮只修改原型与对应候选设计，未修改生产代码 |

本轮作者自行复核，没有未解决的阻塞性原型结构发现；不是独立签署。预览 3275 明确保留供用户评审；验证浏览器已退出，未停止用户进程。可交付本次原型，不能关闭 Agent 生产实现目标。

## 源码指纹

文件路径相对于 `packages/prototypes/desktop/features/next-agent/`，值为 SHA-256。

| 文件 | 指纹 |
| --- | --- |
| `src/engine.ts` | `270ac2495f3843b87c9b3b7e8bef2d06365dc69e08f0d94e811bdc5f575239e3` |
| `src/state.ts` | `0f143d79c40ea794afacff5ed5d559c2d2d8e0f1104d15cbffceb36339310ef0` |
| `src/useWorkspace.ts` | `449edc01c4558ec9f240150e4e7dd7cc266e591a1c56adf3a751e6ec1b84affd` |
| `src/Composer.tsx` | `c997c17533053aed75cf667177e776f59468b255b69f8431441d3140d4c6e8c3` |
| `src/Conversation.tsx` | `67302e056027473e98ecccc85850f35eae76bd76fb184465959bbd79d4316368` |
| `src/NextAgentWorkspace.tsx` | `5ce7b83f59170977facaf1d2ec6de0534749f3e99f566ca2586f6883aad90e5a` |
| `src/ObjectView.tsx` | `64027b17cf01fd10f85f0dc822322a8402b847ff9e15af21adf5760ce0d93b0a` |
| `src/workspace.css` | `0e4d72ff37276f6d5afcf5263843edb4d3d46661636879a3605bbaeafc2a51ab` |
| `prototype.manifest.ts` | `eea3b664c9dd89730bfcea16a730084c203a9e9fa7adceb5805b694fe967e040` |

## 对齐边界

两条任务的因果链可在原型操作。人数/预算/时长/交流方式和明确段落替换由有界规则支持；其他请求明确未执行。Markdown、表单和资料为真实浏览器界面，模型、工具、子 Agent、代码检查、浏览器登录与终端执行均为模拟。

段落/字段合并不等于通用协同算法。任意生成 UI、真实并发子 Agent、模型/扩展、Dashboard 发布、持久上下文、双设备、原生 AT/触摸及性能验收仍 UNPROVEN。结论只允许“可供亲手对齐的原型”，不允许“Agent 已对齐 OpenCode”或“生产可用”。
