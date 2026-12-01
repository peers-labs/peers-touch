# 对照能力取舍

> **Status**: proposed · NA-20261115 / 0.6  
> 对照是固定源码事实，证据来自[报告与索引](../../../../context/implementation-reports/20261115-agent-opencode-lifecycle.md)。没有双产品同题体验实测，不作 CER 体验胜负结论。

| 对照行为与证据 | 用户价值 | 取舍 | Peers 产品与实现要求 |
|---|---|---|---|
| Agent registry、规则、主/子 Agent（O01–O04） | 可定制角色与探索/修改工作方式 | adapt | Desktop 用户创建/配置/使用，保留 Actor/version/bindings；Dashboard 仅模型基座 |
| 参考产品的角色模型字段 | 角色专属模型偏好 | reject placement | Peers 普通 Chat 已接受 Settings/Topic 模型 Owner，保留完整 pair；不因对齐新增 Profile 默认模型 |
| 原生协议适配与重试（O11/O12） | 同一模型能用工具并处理暂时失败 | adopt | 统一内容块与协议 conformance，模型目录按实际能力筛选 |
| Session serial coordinator/inbox（O05/O07/O08） | 连续工作、排队和重启续接 | adapt | 复用现有 ChatTask/Turn/outbox，补输入箱和 claim，不另建 Session DB |
| steer/queue-next（O08） | 执行中纠偏与下一轮意图明确 | adopt | 安全边界消费、回执、队列 revision；Stop 暂停队列 |
| stream tools/并发 fiber（O06） | 工具反馈尽快进入执行循环 | adapt | 参数完整即校验/执行；授权、资源依赖决定并发 |
| persistent compaction（O14/O15） | 长会话不中断、不反复处理全部历史 | adopt | 摘要 + effective window 持久、未决决定/工具保持完整 |
| Code Mode / lazy catalog（O18/O19） | 程序组合工具、减少无效往返 | adapt | 基础闭环之后加入受限 VM；每次嵌套调用都受准入约束 |
| daemon/PTY（O20/O21） | 持续 shell、stdin、后台结果 | adapt | 本机/Station 资源 Owner，模型和用户共享相同 PTY 投影 |
| 子会话/depth limit（O22） | 并行调查与独立验证 | adapt | 用既有委派，隔离写目录/预算；主任务接收引用及承担完成判定 |
| Skill lazy load/resource（O23/O24） | 可复用工作法 | adapt | 保留不可变资源、版本和来源；绑定不等于实际消费 |
| Plugin/Hook 生命周期（O25–O28） | 按任务扩展行为、诊断和自动化 | adapt | 类型化 Hook、权限不提升；先闭合受治理 Static/HTTP 和 MCP |
| MCP pool/tools/resources/prompts（O29–O31） | 外部工具能持续连接 | adopt | 双 execution owner 的完整会话协议；Station 唯一配置目录 |
| Browser DOM/CDP/image（O32–O34） | 观察页面并完成操作 | adapt | 真实图像回流、接管、账号隔离、原设备权限；无 OS Computer Use 冒称 |
| 多问题/Form/Todo（O35–O37） | 阻塞可以解决，进展可跟踪 | adopt | 内联可验证输入、持久 request/answer；统一清单与执行投影 |
| GUI contributions（O38） | 动态 UI/专用结果控件 | adapt | 共享原生 schema 控件 + 隔离 HTML；动作回统一工具通路 |
| file snapshot/rollback（O40） | 查看修改、恢复错误版本 | adapt | 不可变 artifact/真实 diff；回滚需检查当前修改冲突与权限 |
| hard deny precedes Hook（O41） | 拒绝不会被扩展绕过 | adopt | 统一 authority 守住设备与 Station 边界 |
| idle Goal（O09/O10） | 长期目标自动继续 | adapt，optional-advertised | 用户显式开启，有预算/停止条件和持久唤醒；先做单任务闭环 |
| 任意插件生态规模与完整 OS 控制 | 不是本报告可证明的内置闭环 | defer | 不把理论可扩展能力作为本版已完成指标 |

Peers 保留的特色不是额外首屏菜单：身份在共享/接收时生效；设备授权在本机动作前生效；Memory 在下一任务召回时生效；Skill 版本在执行复用时生效；artifact/check 在结果采用时生效。每项都必须能解释真实收益。

按用户最新方向，Dashboard 只提供 Provider/Model；Desktop 用户管理自己的 Agent、Skill/MCP/Plugin/Hooks、知识、记忆和可选引擎。默认任务直接可用，个人定制按需展开，公共能力仅预留。TRAE 仍是交互参考，未新增源码或实测对照。

增量以[九能力域继承基线](./inheritance-baseline.md)为起点。现成 Skill/MCP/Memory/Provider 服务只补缺口；Plugins/Hooks、委派、Goal 重开原 deferred 范围时明确列为候选，不能按“全部新功能”再实现一次。
