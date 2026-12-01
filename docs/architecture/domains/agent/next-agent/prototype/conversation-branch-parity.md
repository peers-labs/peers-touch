# 对话分支：OpenCode 功能对照

本次目标是接通当前 `state=agent` 原型的分叉与后续操作，视觉沿 Peers
UI Identity 和 `@peers-touch/ui`；不采用外部界面，也不恢复被用户撤回的
`next-agent` 候选页面。旧 Dock 的静态“已取代 / 替代延续”和本地卡片
选中状态已移除。

对照源码固定在本机 OpenCode `024a1462f55aa64243b859729b2d0816b42b17e3`
（2.3.0），路径相对于 `/home/shuxian/some-projects/opencode`：

| 功能 | OpenCode 依据 | 当前 Peers 原型 |
| --- | --- | --- |
| 从历史用户提问分叉 | `packages/app/src/session/fork.ts`，调用 `session.fork({sessionID,before:messageID})` 后恢复提问与资料并导航 | 每条用户消息有分叉入口；边界之前历史进入新 Topic，提问与附件进入新草稿 |
| 搜索和选择历史边界 | `packages/app/src/session/commands/fork-dialog.tsx`，用户消息倒序搜索 | Workbench 的创建入口打开搜索历史提问/附件的 Dialog，最近消息优先 |
| 完整历史复制 | `packages/core/src/session.ts`，省略 `before` 复制至末尾 | Picker 的完整复制入口建立独立闲置 Topic，空草稿 |
| 独立历史和身份 | `packages/core/src/session/projector.ts`，新消息 ID、`parent_id=null`、`fork_session_id=source` | 新 Topic 和 message/turn/tool/line/attachment 身份，复制对象无共享写引用，源 draft/queue/running 不变 |
| 继续、切换与管理 | `fork.ts` 导航到新 Session；`fork-machine.ts` 串行化创建及失败/取消 | 修改后实际进入该 Topic 的发送队列，产生独立模拟回答；切换历史/草稿、回源、重命名、置顶、单独删除 |
| 多级分叉和删除来源 | 核心保留 fork 来源，独立 Session | 保存直接来源及根家族，删除祖先不级联，已复制内容仍可继续 |
| 刷新后保留 | OpenCode Session 使用核心持久层 | 原型浏览器本机存储保留历史/草稿/附件/选中 Topic；中断回答取消、队列暂停，不自动重放 |

唯一原型状态 Owner 是
`packages/prototypes/shared/ui-system/agent/conversation/useConversations.ts`，
纯状态操作在 `workspace-state.ts`。TopicRail、ConversationPane、
BranchesDock 消费同一 Owner；Workbench 的统计读取实时 session 消息，
不再按 Topic ID 回退到固定种子。新建对话与分叉空历史没有种子回填。

有效功能证据包含纯状态边界与隔离测试，以及浏览器中
“附资料发送 → 从提问分叉 → 修改并发送 → 返回源 → 再开分支”的完整
路径、搜索、取消、管理、多级分支、刷新、空对话、窄屏及深色模式。
本机验证脚本与截图放在 `/tmp/peers-next-agent-review-20261115/`，
不进入 Git。用户入口：
`http://10.37.246.80:3274/?site=frontend-eles&eles=desktop&state=agent`，
点“全屏预览”后选择 Agent 和对话。

这次对齐的是原型中的分叉功能。继续生成回答沿既有模拟器，尚无真实
Station fork API、模型/工具执行、Actor 授权、跨设备持久性、文件/Git
snapshot 恢复；不能据此宣布生产 Agent 与 OpenCode 等价。
