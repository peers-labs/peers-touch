# Hook 产品合同摘要续审

仅在 `/home/shuxian/peers-some/peers-lark`，沿用同一反馈
`feedback-e177326d7d33f5e3417cdff5`。V123 原 Native 启动时被
`UI_SURFACE_CONFIRMATION_STALE` 拒绝：Hook 界面合同由设计目标更新为
本分支的实际实现状态及尚未通过的产品证明，原确认摘要因此失效。
客户端没有启动，没有模型点击、Turn 或截图；不得把这轮记作产品失败或通过。

本轮重新核对原型和生产两个 `AgentHooksSection`：两者仍只接入同一个
`HookManagementSurface`。设计合同仍要求同一规则快照、原权限及审批、
唯一执行位置和动作账本；会话 Hook 可以没有 Turn，重复交付不重复执行，
未执行、失败、结果未知保留不同状态。新增实现状态文字未新增界面或动作。

已重新查看此前真实捕获的
[宽窗](./cli-session-hook-pending-1440-v102.png)、
[窄窗](./cli-session-hook-pending-560-v102.png)，并读取
[原审批与拒绝交互](./cli-session-hook-refresh-prototype-v102.json)。
待审批动作完整可见，仍在原记录中处理；这是未变呈现的旧 UX_REVIEW，
不是本轮新渲染。V122 原 Native 已完成会话 Hook、管理及审批，
随后停在模型切换，不代表整项 CLI 验收通过。

按现行设计哲学 §2 的公共呈现与实际证据要求、公共组件合同和 Agent
生命周期合同，原型继续描述同一目标；续记 Agent 准入仅用于原 Native 重跑。
不记录用户确认，不宣称 Linux 整项产品证明或 macOS/Windows 实机证明。
