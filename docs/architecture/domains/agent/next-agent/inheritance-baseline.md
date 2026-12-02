# 继承基线与本轮增量

> **Status**: proposed · NA-20261115 / 0.6  
> 核对工作区：`peers-agent`，HEAD `78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`。  
> 本页记录设计输入与增量，不把源码存在、历史门禁或模拟原型等同于当前生产证明。

本轮是在既有 Agent 上补齐执行与体验闭环。0.2–0.4 将个人能力搬到 Dashboard 的解释作废；0.5 虽改回 Desktop，仍误把模型放进 Profile，并另造“我的能力”管理体系。本版纠正这两点，继承原 Settings、Profile、Conversation/Topic、Turn 和工作对象。

## 约束来源及优先级

1. 用户明确要求：Dashboard 仅 Provider/Model；Desktop 具体用户创建 Agent，管理 Skill/MCP/Plugin/Hooks、知识与记忆；公共能力仅预留。
2. [Provider 控制面](../provider-control-plane.md)：Dashboard 管接入、凭据、安装与授权；Desktop 只消费模型目录与账户默认。
3. [根设计](../design.md)与[根数据模型](../data-model.md)：Profile 持有身份、SOUL/AGENTS 和能力；普通 Chat 模型归 Settings 默认与 Topic 完整 Provider/Model 对覆盖。
4. [已接受持续任务产品合同](../task-workbench/product-definition.md)与[体验合同](../task-workbench/experience-contract.md)：原入口、跨角色任务、自定义标签、原位搜索、一个目标一段对话、对象阅读与版本接收、Settings→Profile→轮次消费、返回保留现场。
5. [Modern Chat Agent](../modern-chat-agent/README.md)、[工作环境](../workspace-execution/README.md)及 MCA-D15/D16A、WE-D01–08：Station 单一权威，显式绑定/就绪，MCP 双执行位置，原终端与沙盒 owner。

旧 task-workbench C14 将“Dashboard 安装/连接”写得过宽时，按用户明确指令及较专门的 Provider 控制面解释为 **Provider/Model 安装与连接**。Profile 内角色范围记忆与 Settings 全局记忆使用同一 Memory Owner。本版不修改已接受上游；新增能力仅为待确认修订案。

## 用户最初九个能力域逐项承接

| 能力域 | 已有合同和源码锚点 | 本轮保留 | 本轮补齐或新增 | 证据边界 |
|---|---|---|---|---|
| Agent 定义 | `apps/desktop/src/pages/AgentProfilePage.tsx:296–522, 681–754`；根 design §1 | 用户创建、身份、独立 SOUL.md/AGENTS.md、扩展绑定与版本；Profile 属于 Chat | 安装/绑定/就绪/本轮消费之间的修复返回；Plugin/Hooks 引用 | 已有页面与服务；新增管理不称已上线 |
| Agent 驱动模型 | `provider-control-plane.md`；`modules/model-service.ts:1–12`；根 data-model §1；报告 P39/P40 | Provider/Model 基座、账户默认、Topic 覆盖、原生/外部执行互斥 | 原生协议 conformance、工具/图像内容、重试；模型变更后保留旧轮快照 | 不新增 Agent 默认模型；原型目录模拟 |
| Task/Turn 执行单元 | task-workbench 产品/体验合同；`components/agent/workbench/AgentWorkbench.tsx:12–181`；报告 P03/P04/P07 | Conversation/Topic 与连续对话、Turn、准入 FIFO、停止及恢复 | 当前补充回执、队列编辑/排序、有效压缩窗口、预算解释 | UI 候选不创建第二任务库 |
| Skill/MCP/Plugin | `modules/{skills,mcp}.ts:1–12`；`components/{SkillsTab,MCPTab}.tsx`；`service/skill_service.go:109–196`；MCA-D15/D16A；报告 P23–28 | Settings 目录→Profile 绑定→readiness→原 ToolCall；Skill 资源与双位置 MCP | MCP 持久会话/动态目录失效；Plugin 默认装配和同一工具链可达 | Plugin Static/HTTP 基础存在，完整闭环未证明 |
| Computer use | WE-D04/D07；报告 P14–22 | 当前设备权限、FullAccess 显式选择、fenced receipt | 截图真实内容回模型、观察→动作→重新观察、人工控制 | 原 C07 deferred，本版重开候选；无生产宣称 |
| 记忆与知识 | `modules/{knowledge,memory}.ts`；`components/settings/{KnowledgeSettings,MemorySettingsTab,MemorySettingsSection}.tsx`；可用性设计 V07/V08 | Station Knowledge/Memory，来源、范围、确认/纠正/忘记，Profile 参考范围 | 本次排除、有效版本召回、索引失效与第二任务消费；consolidation 单列 | 无第二客户端知识/记忆库；embedding 使用底层 Provider/Model |
| 会话、动态 UI、User Asks、Todo、队列、终端 | 根 design §3 ask_user；task-workbench J03/J06；报告 P08/P12/P13/P34 | 原决定工具与 continuation、Todo、终端对象/PTY、队列 | 结构化回答消费、可达子委派与父结果采用、持久输入编辑 | 子协作原 C16 deferred；本版重开有界只读委派候选 |
| 浏览器 | task-workbench C06/J05；报告 P16–19 | 任务绑定 browser、页面/账号隔离、接管→归还→重新观察 | 可消费图像、工具结果回模型、断连核对 | 实际网页执行未由本原型证明 |
| Hooks | 报告 §15/P33；可用性设计 §6 | 开发宿主 Hooks 与产品 Agent Runtime Hooks 分清；权限 deny 保留 | 用户 Settings 配置→Profile 绑定→生命周期消费→影响/错误回执 | Plugins/Hooks CRUD 曾 deferred，本版明确提议重开，不伪称继承现成实现 |

完整源码证据摘录与哈希复用[原比较索引](../../../../context/implementation-reports/20261115-agent-opencode-lifecycle.sources.md)，不重新构造一套对比。该报告是静态核查，未运行性能或同题成功率实验。

## 可见产品结构

```text
现有 Desktop Shell
  Agent / Chat
    Agent 名册 → Profile：身份 / SOUL / AGENTS / 绑定 / 角色记忆范围
    跨角色任务列表 → Topic：目标 / 资料 / 模型覆盖 / 连续对话
    当前任务工作对象：正文 / 差异 / 浏览器 / 终端 / 本轮依据
  Settings / AI
    Models（账户默认）
    Skills / MCP / Knowledge / Memory（已有）
    Plugins / Hooks（增量候选）
Dashboard
  Provider / Model（既有控制面）
  公共能力（仅设计预留）
```

默认助手直接使用；需要定制才进 Profile。能力配置仍在 Settings；Profile 仅保存角色选择和范围。返回后恢复原任务及草稿；普通 Chat 的模型选择不挤进角色定义。

## 本轮可走查范围

R01：名册创建→独立 SOUL/AGENTS→绑定→保存→原任务返回/新任务使用。  
R02：Settings 改账户默认→原任务继承→Topic 覆盖→新轮采用→清空恢复继承；旧轮快照不变。  
R03：Settings 添加 Skill→Profile 绑定→任务输入→可见消费；停用后下一轮移除。  
R04：知识修改/记忆纠正→相关新任务消费新内容→本次排除→历史依据保留。  
R05：资料问答→计划/Todo→正文→选段/人工修改→新版本→当前条件检查→采用。  
R06：代码问答→范围批准/拒绝→子协作回流→差异/终端/网页→停止、队列、恢复。

完整功能范围在[模块地图](./prototype/agent-prototype-map/agent-prototype-map.html)逐项标记继承、补齐和新增。地图中的规划范围大于当前有界模拟；每项注明缺口，不宣称每个功能已经可操作。

工艺沿唯一 north-star frame、peers-ui primitives 和现有模块语义。主对象是任务或正在编辑的 Profile/Settings 项；返回保留现场是本轮 signature。独立 EDX admission、生产模型/工具、Native/多端、辅助技术与性能证据继续 UNPROVEN；当前保持 drafting，不能作为生产实施冻结依据。
