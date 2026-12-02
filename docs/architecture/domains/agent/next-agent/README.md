# 下一版 Agent — 既有基线上的增量设计

> **Status**: proposed · 首轮待对齐  
> **Version**: NA-20261115 / 0.7  
> **Owner**: Peers-Touch Agent Product & Architecture  
> 本包是产品和架构候选，不修改已接受的持续任务合同，不授权生产实现。

**2026-11-16 当前状态：用户已否定候选原型体验，要求先恢复。** 原型接线已撤回，预览使用原 Agent 页面及右侧 Workbench。本文档包保留为预研与 proposed 设计，未通过产品确认，也未落地生产内核。旧原型检查、功能覆盖数和图示均不能作为当前可用性结论。

2026-11-17 当前 UI-system Agent 的对话分支已按 OpenCode 的独立会话语义接线；
功能、源码对照与生产边界见[对话分支对照](./prototype/conversation-branch-parity.md)。
这项修正作用于 `state=agent` 原页面，不恢复被撤回的候选页面。

**产品承诺：把目标交给 Agent，在同一工作空间观察、介入和继续，最终拿到能打开、能验证、能再次使用的结果。**

2026-11-16 用户要求的完整逐项对比与调整，已沿[15 项连续计划](./prototype/comparison-plan.md)完成候选原型的逐项配置、使用与再次复核；[本轮结论](./prototype/revision-07-opencode-comparison-review.md)记录完整用户路径与剩余生产缺口。

**继承既定边界与现有实现：Dashboard 仅 Provider/Model；Desktop 个人能力在全局 Settings → AI 管理、沿 Agent Profile 绑定；普通 Chat 模型沿账户默认与 Topic 覆盖。公共能力仅预留。** 本版不重新划所有权，先看[继承基线与九能力域增量](./inheritance-baseline.md)。

Agent 资料（名称、描述、头像、说明文档）和能力绑定统一归现有 Agent
Profile，以同一个 Agent 身份维护；通用设置不再提供重复的 Agent 管理。
“投入度”移除。共享范围在真实共享与授权能力具备后再进入 Profile
高级配置，当前原型不展示该选项。

请按以下顺序评审：

1. 先看[模块与功能地图](./prototype/agent-prototype-map/agent-prototype-map.html)：17 个 Desktop 功能模块、2 个 Dashboard 模块，逐项标记继承/补齐/新增，附上游合同、源码基础、入口、功能、可点击后继和缺口。再打开[可操作原型](http://10.37.246.80:3274/?site=frontend-eles&eles=desktop&state=next-agent)，点“全屏预览”，从名册进入 Profile、从 Settings 准备能力并返回绑定；另走账户默认→Topic 覆盖→恢复继承。路线见[原型入口](./prototype/README.md)。
2. [产品定义](./product-definition.md)、[个人能力/模型基座边界](./surface-boundary.md)、[交互合同](./experience-contract.md)和[逐步 Journey](./journeys.md)：确定个人管理、任务使用与底层模型管理各自的路径。
3. [状态与恢复](./product-state-model.md)：确定排队、纠偏、停止和继续的真实含义。
4. [模块设计](./design.md)、[内部执行语义](./data-model.md)：产品行为由哪个模块负责。
5. [交付路线](./delivery-blueprint.md)、[验收矩阵](./acceptance-matrix.md)：如何逐条做成并证明。
6. [取舍与首轮决策](./decisions.md)、[对照取舍](./benchmark-disposition.md)：需要确认的产品选择及其代价。
7. [评审与验证记录](./review-and-verification.md)：原型已证明什么、生产还需要证明什么。

当前层次修订见[普通设置与高级能力复核](./prototype/revision-06-settings-layers-review.md)。从外层左下齿轮进入 Settings → AI，默认展示模型、知识、记忆等常用设置；Skills、MCP、Plugins、Hooks、定时任务收进默认折叠的“高级能力”。Profile 默认描述角色和工作要求，扩展绑定按需展开；管理链接跳到同一个设置页。Agent 内没有独立设置页。

MCP 配置原型以 OpenCode `024a1462f55aa64243b859729b2d0816b42b17e3`
的当前 `packages/schema/src/mcp.ts` 为基线。新增和编辑共用 Dialog：
本地是可执行命令 + 独立 argv，另有 cwd/environment；远程是 URL、
headers、自动/关闭/自定义 OAuth，含 client_id、client_secret、scope、
callback_port、redirect_uri、auth_server_metadata_url。共同高级项是
startup/catalog/execution 三种正整数毫秒超时、disabled、codemode、
legacy/auto/2026-07-28 协议及 pool。默认 legacy；启用 pool 选择 auto，
只有新版协议协商成功才复用。基本字段先显示，高级项默认折叠；切换类型
保留草稿，保存只提交当前类型。配置修改清掉示例工具目录。

这里证明配置可创建、编辑和原样回读；并未证明真实 stdio 启动、
HTTP/SSE 连接、OAuth 跳转、工具发现或连接池。原型不再用定时器伪造
测试成功，连接测试明确等待执行服务。生产 `MCPServerRecord` 已有
command/args/env/url/headers/auth 字段，但表单尚不完整暴露这些字段，
cwd、上述完整 OAuth、分阶段超时、protocol/pool/codemode 仍需端到端
合同与运行验证。保留的 Agent 设置样本引用同一 Skills/MCP 表单，
不再维护第二套内联添加、旧 seed 或两字段 MCP 模型。

历史自查：[0.3 功能承接审查](./function-continuity-review.md)、[0.5 复核](./prototype/revision-05-review.md)及[0.6 早期复核](./prototype/revision-06-review.md)仅作历史。旧内嵌设置截图与旧导航脚本不证明当前入口。

研究输入：[固定源码比较报告](../../../../context/implementation-reports/20261115-agent-opencode-lifecycle.md)。Peers 基线 `78f349a89`；OpenCode 基线 `024a1462f`。报告未执行产品对照实验；本包也不把原型模拟当成生产成功。

本版沿用 Agent 名册、跨角色任务、连续对话、Settings/Profile 与按需工作对象。自定义标签只管寻找；角色规则、模型选择和扩展安装不混成一份配置。模型、委派、视觉反馈、上下文恢复等增量来自固定源码对比；原 deferred 范围若重开必须明确列为提案。未被本包修订的已接受合同仍有效。

首轮确认应先选择产品方向与关键 Journey，再冻结架构并生成正式执行计划。版本号、时间与人力估算待范围确认，不以“V3 已可用”命名本候选。
