# 首轮评审与验证记录

> **Status**: proposed · NA-20261115 / 0.6  
> 工作树基线 `78f349a89`；本包及原型为未提交设计变更。验证类别：SOURCE_CHECK / UX_REVIEW / FUNCTIONAL_CHECK，不是 ACCEPTANCE_PROOF。

## 0.6 当前核查

本次先核对原 Provider 控制面、根 Agent 模型所有权、已接受 task-workbench 与实际 Desktop 页面。现有能力保留，增量及原 deferred 重开范围逐项记录在[继承基线](./inheritance-baseline.md)；地图的 19 模块、111 功能点各有继承/补齐/新增处置与当前缺口。

当前管理页接入全局 Settings → AI，并区分常用设置与默认折叠的高级能力；Profile 的扩展绑定也按需展开。当前观察见[普通/高级分层复核](./prototype/revision-06-settings-layers-review.md)。[Settings → AI 入口复核](./prototype/revision-06-settings-ai-review.md)及[0.6 早期复核](./prototype/revision-06-review.md)保留历史，不作为当前层次证明。

检查仅为有界模拟 FUNCTIONAL_CHECK 与 UX_REVIEW。原生模型/工具/索引、完整扩展、Native/多端与 EDX admission 未证明；当前保持 drafting。预览服务原 3274 已退出，本轮恢复至入口实际分配的 3200。

## 0.5 核查（历史，模型与入口已纠正）

按最新用户指令，Dashboard 本轮仅 Provider/Model；Desktop 用户创建自己的 Agent，管理扩展/Hooks、知识和记忆。当前地图是 17 个 Desktop 模块、2 个 Dashboard 模块，公共能力仅预留。产品、交互、Journey、状态、模块、准入与交付/验收合同已同步。

已在真实 Chromium 操作个人创建/草稿刷新/保存/复制/选模型/扩展添加与启停/绑定/知识更新/记忆纠正与忘记/直接使用。知识正文、支持的个人规则、Hook 提醒影响有界场景；当前轮快照与下一轮新配置分别验证。27 条新路径检查和 25 条原任务回归通过，类型与构建通过；当前结果见 [0.5 复核](./prototype/revision-05-review.md)。

这些是模拟原型的 FUNCTIONAL_CHECK。真实模型、扩展协议、Actor 隔离、持久索引与多设备未证明；公共共享未实现，也不计本轮退出门。旧轮次仅是历史。

## 0.4 核查（历史，旧管理边界已替代）

用户要求“从原型开始”，本轮将两条任务变成可以亲手改变结果的场景：资料 → 动态表单 → 条件驱动计划/协作 → 成果修订 → 检查采用；代码问答 → 授权 → 介入/排队 → 浏览器交还 → 回归与成果。管理留 Dashboard，Desktop 无技术配置。

最终源码 29 项真实 Chromium 原型检查、类型检查、Portal build、primitive-layer guard 和 diff 格式检查通过。冲突合并/另存/放弃、队列编辑刷新、原轮恢复顺序、资料历史快照、条件 FAIL 和偏好本次排除已实际操作。宽窄亮暗及长文截图已查看。完整作用范围、源码指纹、证据与未证明项见 [0.4 复核](./prototype/revision-04-review.md)。

原型保持 drafting，产品/架构 proposed，未获得用户认可。通过仅限模拟原型；没有生产 Acceptance 或独立 reviewer 对当前源码签署 accepted receipt。

## 0.3 核查（历史）

**后续功能承接自查发现断点**：见 [功能承接审查](./function-continuity-review.md)。九个反例已在相同原型源码复现；下方 33 条成功路径检查保持其原范围，不覆盖编辑冲突、普通续改、来源变更、队列编辑刷新等组合情况。当前整体审查为 changes required。

用户已否定 0.2，本轮重做交互。当前源码、实际点击、截图和 findings-first review 见 [0.3 复核记录](./prototype/revision-03-review.md)：33 条模拟原型浏览器断言、类型检查、primitive guard 和 Portal build 通过；候选仍 drafting，未获用户确认或生产验收。

以下为历史记录，不能证明重写后的界面。

## 0.2 使用/管理边界修订（历史）

按用户明确要求，Dashboard 管理，Desktop 开箱即用。已更新产品、Journey、状态、模块、发布/准入语义、交付路线、A17 和模块图；原型删除技术配置，保留已准备助手、当前任务决定与单条偏好确认。完整边界见 [surface-boundary.md](./surface-boundary.md)。

当时源码验证：

- 类型检查、primitive-layer guard、Portal build、`git diff --check` 通过。构建仍有已有 shared CSS 选择器警告，未在此原型变更扩展修复范围。
- 真实 headless Chromium 的 `check-surface-boundary.mjs`：18 条断言通过。覆盖无技术配置、任务上下文返回、不可用保留目标/附件、键盘不能绕过不可用、重检不伪造修复、恢复后明确提交、资料结果、拒绝与队列重新授权、偏好确认与下一任务快照、刷新、控制不支持、Stop 保留队列、未知结果恢复和窄屏发送动作命中。
- 1440×1000 light/dark 和 390×844 dark/reduced-motion 截图已实际查看。发送动作既测视口矩形，也测已启用按钮的 hit-test；未以 disabled 按钮不接收点击当成遮挡。
- 模块图用 canonical renderer 的 `validateLayoutScene`/`renderDiagram` 局部验证及生成，并渲染查看。本轮全仓发现入口遇到其他 diagram JSON 解析失败，未声明全仓图检查通过。

证据：`/tmp/peers-next-agent-review-20261115/boundary-checks.json`、`check-surface-boundary.mjs`、`boundary-01-question.png` 至 `boundary-07-narrow.png`、`boundary-module-map.png`。已查看空任务、不可用、资料结果、恢复、亮暗与窄屏；截图在短暂反馈消失后采集。

Dashboard 真实准备/检查/发布、管理权限隔离和撤权/版本更新尚未生产验证；仍是 proposed/drafting。本次未新增独立 reviewer accepted receipt。

## 0.1 历史评审

独立产品评审指出 8 个合同问题，修订后复审为 4 closed、4 partial；随后重点修正模拟中的 5 个控制/保存问题。该轮修订由当前作者依据真实浏览器断言复核，不能冒称独立 reviewer 对最后源码签署了 accepted receipt。以下 31 条检查与旧截图为 0.1 记录；本轮只按上方 18 条及对应变化复测。

| 发现 | 已修正表达 | 当前证据 |
|---|---|---|
| 队列绕过拒绝、成功后不准入 | 未决授权仍阻塞；正常结束重新准入下一项并获取该轮授权 | Queue cannot bypass denied permission；normal completion re-admits |
| Stop屏障时点/未知结果不明确 | Stop 接受时暂停输入箱；三类中断、三种核对结果与安全退出 | stop/reconcile/device/station 浏览器断言；data-model 的同事务准入屏障 |
| 覆盖旧成果、人工修订增加轮数 | 旧字节/检查/采用与条件快照保留；执行轮与版本分离 | old bytes preserved；manual revision does not create a turn |
| 编辑稿/对象串任务 | draft 绑定任务与基础版本，对象选择与正文同源 | task switch and returning draft；selected opened object |
| steer提交即采用 | pending→采用/拒绝/过时/撤销；不支持方式保留下一轮 | pending/stale/applied browser assertions |

## 0.1 已执行

- `pnpm --filter @peers-touch/prototype-next-agent run check`：通过。
- `pnpm --filter @peers-touch/prototype-portal run build`：通过；保留已有 Portal/shared CSS 警告，不把它包装成生产主题验证。
- `node tooling/scripts/review/primitive-layer-guard.mjs`：通过，zero new overrides。
- 设计链接与 `git diff --check`：通过；不存在缺失的本包内部文件链接。
- 当前模块图由 canonical diagram renderer 生成；实际渲染后查看，标题、模块和边界可读。
- 真实 headless Chromium 原型操作：代码/控制 23 项、资料 5 项、稳定主题与宽窄布局 3 项断言通过。成功来自真实点击、字段输入、文件选择、刷新与 DOM readback；模型/工具结果仍是模拟。

证据保存位置：`/tmp/peers-next-agent-review-20261115/`，包括 `current-prototype-checks.json`、`writing-checks.json`、`visual-checks.json` 和对应验证驱动。这里只记录结果，不把测试工具加入产品依赖。

## 0.1 已查看截图

| 文件（同一证据目录） | 状态 / 视口 / 主题 | 核查点 |
|---|---|---|
| `01-question.png` | 等待回答 / 1440×1000 / light | 决定在会话内、停止与输入分离、执行轨迹 |
| `02-approval.png` | 等待授权 / 1440×1000 / light | 动作、范围、批准与拒绝 |
| `03-result-diff.png` | 代码结果 / 1440×1000 / light | 对象标签、变更、检查与采用分层 |
| `04-browser.png` | 浏览器场景 / 1440×1000 / light | 控制者、接管与交还 |
| `05-offline.png`、`06-failed.png` | 中断/检查失败 / 1440×1000 / light | 输入保留、恢复与未验证结果 |
| `07-dark.png`、`09-wide-dark.png` | 稳定主题 / 1440/1280 宽 / dark | 等主题过渡稳定后读取，避免把中间帧当终态 |
| `08-narrow.png` | 390×844 / dark / reduced motion | 标题在头部内、输入完整可见、无横向溢出 |
| `10-writing.png`、`11-empty.png` | 资料结果/首次任务 / 1440×1000 / light | 新任务与阅读/修订关系 |
| `module-map.png` | 模块图 / 1440×840 | 职责边界和外部执行 Owner 可辨 |

## 未证明与状态

生产模型与工具、MCP完整协议、Actor 私有资源隔离、持久压缩/索引、真实副作用恢复、外部引擎、双设备、原生 AT/触摸/性能、任意可编程 UI 全部 **UNPROVEN**。0.6 沿既有入口表达个人配置到消费，旧 0.2–0.5 的错误归属及 Profile 模型不再是当前设计。

首轮 EDX 包在修订前被拒绝准入，后续变更不能续用旧 SourceFence；未生成 current independent accepted receipt。原型保持 drafting，只供第一轮产品/交互对齐。未提交、推送、部署或实现生产代码。原型服务保留在本轮独立端口供审阅，用户启动的服务未被操作。
