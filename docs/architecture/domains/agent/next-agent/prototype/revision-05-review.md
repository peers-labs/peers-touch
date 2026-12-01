# 0.5 个人能力与模型基座复核

> **Status**: drafting · NA-20261115 / 0.5  
> 历史记录：Profile 模型与平行个人管理入口已由 [0.6 继承基线](../inheritance-baseline.md) 纠正；本页不代表当前原型或验证结果。
> **Target**: `peers-agent` 中 next-agent 设计与原型，用户最新所有权修正  
> **Evidence class**: SOURCE_CHECK / UX_REVIEW / FUNCTIONAL_CHECK；非生产 Acceptance，非独立 reviewer 接受，非用户确认。

最新边界以 [surface-boundary.md](../surface-boundary.md) 为准。Dashboard 只提供 Provider/Model；个人 Agent/扩展/Hooks/知识/记忆在 Desktop。原型管理入口、配置保存到任务使用、消费快照和下一轮更新已接入有界场景；公共能力仅预留。

## 交付与覆盖

| 用户要求 | 当前设计/原型 |
|---|---|
| 能看模块和功能点 | [可展开地图](./agent-prototype-map/agent-prototype-map.html)：17 Desktop、2 Dashboard、9 原始能力域；每模块有入口、后继和失败返回 |
| Desktop 用户创建自己的 Agent | 我的助手创建、配置、复制、草稿刷新、模型/能力/知识/记忆绑定；保存后直接开始任务 |
| 用户自己管理扩展与 Hooks | 我的能力中 Skill/MCP/Plugin/Hooks 分类、添加、配置、启停；绑定影响下一轮目录；MCP 地址错误给具体原因 |
| 知识与记忆也在 Desktop | 我的知识正文增改/移除、绑定；我的记忆确认/纠正/停用/忘记、本次排除与助手参考开关 |
| 功能之间有承接 | 个人助手/模型 → 任务；知识正文 → 活动条件；支持规则 → 活动方式；Hook → 成果提醒；纠正记忆 → 下一任务 |
| Dashboard 仅底层模型 | 地图与候选合同仅 Provider/Model 管理；模型目录在原型为 fixture，不伪造真实 Dashboard 调用 |
| 通用给各用户的能力预留 | 提供方/版本/可见范围/显式选用与更新边界仅设计；无公共管理页、发布流程或共享 API |

## 当前验证

- 类型检查、primitive-layer guard、Portal build 通过；共享控件零新增覆盖。Portal 保留既有 shared CSS 警告，不宣称全仓无告警。
- `verify-v05.mjs` 在真实 headless Chromium 通过 27 条断言，覆盖创建、保存、复制、绑定、配置草稿刷新、原任务草稿返回、MCP 无效配置、模型工具不匹配、扩展停用、知识/记忆更新、当前/下一轮版本和宽窄亮暗。
- 原有任务 Journey 用同一 `verify-v04.mjs` 驱动改为 `.05` 状态与 3274 入口，在当前源码通过 25 条回归断言：资料/表单/计划/子结果、介入/队列/停止、成果修订/冲突/检查、拒绝授权、浏览器交还与未知副作用暂停。合计 52 条模拟原型检查通过；结果为 `v05-regression-checks.json`。
- 当前结构审查的 9 个 authored TS/TSX 文件沿同一个 prototype 状态 Owner；4 个 JSX 嵌套信号已逐项核查，没有具体的结构阻塞。机器记录由 `code_structure_decision.py` 生成，未手写 verdict 或 source digest。
- 实际截图为内部临时证据，现已移至仓库外 `/tmp/peers-next-agent-review-20261115/screenshots/`：`personal-agents.png`、`personal-agent-editor.png`、`personal-task-context.png`、`personal-hooks.png`、`personal-agents-dark.png`、`personal-agents-narrow.png`、`desktop-map.png`、`dashboard-map.png`，不纳入 Git。

验证驱动与结果保存 `/tmp/peers-next-agent-review-20261115/verify-v05.mjs`、`v05-checks.json`、`v05-regression-checks.json`、`v05-build.log`；不加入生产依赖。上述截图已实际查看；创建表单下方知识绑定位于可滚动区域，窄屏按列排列并能返回原任务。

当前源码 SHA-256（路径相对 `packages/prototypes/desktop/features/next-agent/src/`）：

| 文件 | 指纹 |
|---|---|
| `capabilities.ts` | `5be9692fbd71f91280613e9ed5144eb1c8b28a9e742452c9042f891b60145547` |
| `LibraryView.tsx` | `b05b8d64f36c7a04f82f47a2d1a76a32e49fdcf9168dbf0ede9e5deaa2b34dea` |
| `useWorkspace.ts` | `928c653d8d26d6b7d64670d958251117e8c131beeeccac931e6a3a7c656239cf` |
| `state.ts` | `f27b4830ca37b6be726798d707b1cc37833c6422b3d5098e28a20055d68eadd3` |

结构决定位于 `/tmp/peers-next-agent-review-20261115/87ccfd45e75377ea/code-structure-review/20261115T102406598385Z-2f39371896327332aa2b3a75f20b0af7/reports/code-structure-decision.json`。它绑定当时 workspace digest；随后仅补充文档，以上原型源码未变，不将它冒充最终全仓 accepted receipt。

## 已纠正的反例与限制

旧版要求管理员定义/发布个人助手，与用户最新边界冲突；现已完整撤出当前候选合同。知识修改与忘记记忆影响后续任务，不能覆盖已采用的历史快照。助手配置草稿不会污染已提交版本，当前轮仍读自己的快照；下一轮重新解析。

原型仅有一个浏览器用户 fixture，localStorage 并不证明真实 Actor 私有资源隔离。模型目录为模拟，没有密钥、MCP 网络、任意 plugin 运行、完整 Hook 生命周期、真实模型循环或外部引擎。Agent 任意规则只能记录，场景仅理解已有的预算/人数/时长/交流方式等有限语义；不把保存配置称为真正可执行。

模块地图是完整候选范围；可操作原型尚未把电脑操作、全协议 MCP/Plugin、外部引擎、知识解析/索引和全部状态做成真实能力。它们属于后续原型/生产覆盖，不能以这 27 条证明已实现。默认开箱即用与个人管理的真实 A17、双用户隔离/撤权、native AT/触摸/性能仍 UNPROVEN。

## 完成审查与资源

本轮仅交付设计和模拟原型，所有生产实现与发布均 OUT OF SCOPE。当前核心所有权修正与创建/绑定/使用表达 DONE；全功能生产证明 UNPROVEN。无新增网络/真实进程执行、无底层凭据存储、无用户进程停止；独立预览为本轮启动并保留，端口 3274。

`no_growth_needed`：此次是候选产品所有权修正，规则集中在 Agent 架构边界文档；现有 UI Identity/primitive invariants 已覆盖原型修改，不再复制成知识层第二真源。
