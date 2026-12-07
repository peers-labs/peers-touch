# Provider Runtime Strategy

Status: accepted. Owner: Agent domain. Updated: 2026-12-02.

Model Provider 的边界是一次模型调用，完整 CLI Agent 的边界是原生任务执行。
Peers Runner 调用 Model Provider 并组织工具循环；Agent Runtime 接入外部 CLI，
由 CLI 执行原生循环。Conversation、Turn、权限和持久事件仍由 Agent 服务拥有。

分类依据是责任，不是 HTTP 或子进程。只包装一次模型调用的 CLI 可实现 Model
Backend；Codex、Claude、OpenCode、TRAE 这类完整 Agent 不进入模型生成接口。

CLI 的内部 HTTP 模型连接、账号与模型选择由提供方管理，Agent Runtime 不绑定
我们的模型连接或建立转发器。Runtime 交付获准的 `AGENTS.md`、Skills、资料及
工作区引用，提供方负责原生接入。真实输出进入既有 Artifact 服务，和
Peers Runner 共用成果身份、版本、反馈与查看路径。

配置页分别管理模型连接与 CLI Agent；会话从一个获准目录选择 HTTP 模型或
CLI 配置，使用同一时间线。Agent Hooks 只有一个配置入口和规则 Owner，
使用同一生命周期事件表，执行器映射真实触发点与判定。会话开始/关闭与每轮输入
分别触发，工具执行前后按真实结果触发，正常结束在提交完成状态前经过 `Stop`；
切换执行方式只影响后续 Turn，重放不重复执行工具或 Hook。

完整提案见 [设计与架构图](provider-station-ownership/design.md)，
[数据合同](provider-station-ownership/data-model.md) 和
[源码接入](provider-station-ownership/integration.md)。HTTP 最小 SDK 已存在，
CLI Runtime、统一目录、会话绑定、资源、Hook 与成果已沿原 Owner 接入，
完整 CLI 的旧模型包装和 backend 转发已退出。本机 Linux 原生产品 Journey
尚未完整通过；源码与合同检查不代替真实执行证明。

CLI 执行器保留原有记录与授权，完整任务只分派到 Runtime；旧模型包装、平台
backend 绑定和转发退出完整 CLI 链。资源与执行身份在提交输入前准备，原生
session ID 按真实回执补入。Conversation 保存各执行器的可恢复绑定，切回时
分配新 epoch，原生恢复身份与事件归属分别约束。
