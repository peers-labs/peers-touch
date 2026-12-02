# 工具结果和子任务查看

本次改动落实 G10、G12 的生产路径。读取和目录展示消费原工具回执；
搜索保留实际 shell 命令、stdout、stderr、退出状态及资源引用。
文件位置经原 workspace Store 校验当前 Topic、设备与授权根后打开。
原文件快照仍由 Artifact Owner 查看，打开位置读取的是当前文件。
真实回执的路径由设备转换成授权资源标识。原目录读取现在从同一
`workspace_grants` ID 生成入口投影当前根的读取/目录标识，位置动作只解析
这个投影的相对路径，再进入原 root-bound reader；不在前端重算授权 ID。
原读取 Journey 同时核对新版卡片中的实际正文、路径、字节数和截断状态。

委派结果从 Station 原 Owner 带回已持久化的子 Conversation 和 Turn。
失败仍保留已创建的子记录；等待工具的子轮返回“仍在执行”，不填写结束
时间。原 Portal 校验父子关系后分页读取实际输入、输出与工具记录，
并接原 Turn diagnostics。父 Topic、草稿和执行状态不变。
诊断组件只读原回执；只有原 Portal Store 校验当前父 Topic 的原消息/Turn
后才显式提供回执处理动作，执行前再次核对视图和 Session。子执行诊断
没有该动作，不会终止其未知回执。

源码检查记录位于 `/tmp/agent-core-implementation-20261128/`：
`g10-tests.log`、`g10-types-final.log`、`g12-station-tests.log`、
`g12-desktop-tests.log`、`g10-g12-final-recheck-tests.log`、
`g10-g12-settled-tests.log`、`g10-g12-settled-types.log`。这些是 SOURCE_CHECK，
尚不能证明真实客户端操作或全部 G01–G13 已通过验收。

原型同步状态为 **UNSYNCED**。当前共享原型的
`conversation/ToolCallView.tsx`、`conversation/types.ts` 和
`conversation/MessageBubble.tsx` 都在本轮保护的既有 142 项改动内。
本轮保持这些原件，未覆盖其并行工作。负责此原型的 Client Platform
后续应在该工作收敛后，把读取正文、目录位置动作和子执行查看接回这些
原 Owner；不能以修改另一份原型或宣称源码测试通过代替视觉与交互证明。

真实 Native Journey、同一非 stable Profile 的可复用正式 Suite、
全项证据审查与任务资源清理仍需完成。本文不作整包完成声明。
