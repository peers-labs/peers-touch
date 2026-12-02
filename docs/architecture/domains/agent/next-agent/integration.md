# 集成与迁移边界

> **Status**: proposed · NA-20261115 / 0.6

首轮产品确认后，冻结 Product/Experience/State 与架构合同，正式任务沿既有 Development Workflow 推进。各切片复用模型目录、角色目录、Conversation/Topic、ChatTask/Turn、ToolRegistry、Memory/Skill 和 artifact 原 Owner。

新增 proto 由原 Agent Owner 承接，更新所有生成消费者与 gateway；不让 Desktop/Mobile 用手写 unknown envelope 先接一版，再等待 Station 对齐。大的内容经资源引用读写，类型化控制流保持有界。

工作区/设备选择沿既有 workspace-execution 合同。Station 沙箱通过独立 provisioner，不把容器管理特权塞进 Station；沙箱失败不能回退到本机任意执行。Client 本机操作经当前执行准入与 receipt，Web UI 不直接调用 shell。

模型适配与目录 declaration/conformance 同片更新；Dashboard 仅维护 Provider/Model。Desktop 用户选择模型、绑定个人扩展、配置可选引擎与自动执行策略。外部引擎能力矩阵属于 External Runtime；FullAccess、schema 提示和真实权限由同一准入策略投影，个人配置不能绕过设备/资源授权。

插件/MCP secret 在声明执行位置，目录/绑定/readiness 在 Station；Memory/Skill 资源、审核与生命周期仍是原业务真源。跨端同步的是授权对象，不同步 Cookie、本机凭据或任意文件。

生产沿已有 Settings→Profile→Turn 闭合；模型沿账户默认/Topic 完整 pair，不新增 Profile 模型回退。Dashboard 复用 Provider/Model 控制面。新增 Plugins/Hooks 等只在原 owner 补缺，不重新实现现有 Skill/MCP/Memory。A17 证明创建/绑定/消费、模型默认与覆盖、Actor 隔离及修复返回。依据见[继承基线](./inheritance-baseline.md)。

每次职责迁移都是有界完整替换：改消费者、删旧分支、更新原治理文档与相关知识、补模块验收。最终生产树不能同时保留新 runner 和旧 permissive loop。新协议在构建/准入时拒绝不支持的客户端，不使用永久兼容影子通路。

通过 S1–S8 不等于产品发布。公开/分享/提交/发布操作需要原有明确授权；当前设计工作只生成文档和原型，没有执行这些操作。
