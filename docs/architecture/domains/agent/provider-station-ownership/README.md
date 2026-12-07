# Model Provider 与 CLI Agent

Status: accepted. Owner: Agent domain. Updated: 2026-12-02.

本方案已确认。当前分支已沿统一管理和选择入口实现 HTTP Provider 的最小合同、
完整 CLI Runtime 分派及旧模型包装/转发链退出。资源、多绑定、成果与 Hook
已有源码接入和增量合同检查；本机 Linux 原生产品 Journey 尚未完整通过。

Model Provider 提供一次模型调用，由 Peers Runner 组织工具与后续调用。
CLI Agent 通过 Agent Runtime 接入，保留原生模型/工具循环、会话和恢复。
Conversation、Turn、历史和持久事件仍属于同一 Agent 服务。

二者复用既有 Dashboard、资源授权、安装与进程治理。CLI 的内部 HTTP 模型
连接和账号由 CLI 提供方管理。我们交付获准的项目规则、完整 Skills、资料和
工作区引用，并将真实输出接入既有 Artifact 版本、反馈和接受链。

模型连接与 CLI Agent 分别配置。会话使用一个执行选择器、一条时间线和一份
Agent Hook 配置；原生差异在具体适配器中映射，不生成第二套用户操作流程。
现有会话选择列表包含获准 HTTP 与 CLI 条目；有类型的执行合同、时间线扩展
与 Hook 链已沿既有 Owner 接入。Hooks 使用同一事件表，区分会话生命周期、
每轮输入、工具执行与停止判定；实际支持事件与厂商能力分别验证。
先前修订已补齐 Gemini HTTP 调用适配。

CLI 配置保留原有 record ID 与 Grant，完整任务只进入 Runtime；旧模型包装和转发
退出该链路。启动前固定资源与执行身份，原生会话 ID 按真实回执时点补入。
Conversation 按执行器、目标和配置版本保存绑定，切回时重新授权并以新 epoch 恢复。

- [Design](design.md)：五张架构图、统一使用与 Hooks、最小合同及失败语义。
- [Data Model](data-model.md)：资源快照、原生会话和成果版本的身份与归属。
- [Integration](integration.md)：当前源码接入点、目标映射和证明条件。
- [Decisions](decisions.md)：本次提出的边界与取舍。
- [Provider Control Plane](../provider-control-plane.md)：既有共享管理合同。
- [Managed CLI Installation](../provider-managed-cli-install.md)：既有安装与隔离合同。

图归现有 Agent 根模块所有，JSON 与 SVG 位于上一级目录；官网与 Markdown
引用同一份视图源，不登记与 Agent 重叠的新模块。网页读者从同一 SVG 生成，
提供中文和英文版本、缩放与全屏查看。本文修订替代旧的 HTTP/CLI 并列 Provider
设计表述；历史执行计划不表示本次 CLI 收敛已完成。
