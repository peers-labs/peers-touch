# 全范围审查后的修正

最终审查发现两个影响本次 DR 切换的 Desktop 调用方遗漏，已在相同 worktree
修正：Tauri 与开发 HTTP Gateway 的上传适配器仍写死 wire version 1；
`CryptoError::from(DrError)` 缺少新增 `InvalidDh` 分支，会导致非穷尽匹配编译错误。
上传读取共享 `WIRE_VERSION`，错误转为现有 malformed-peer 错误类型。
没有添加旧协议分支。源代码测试直接编译现有 Desktop error/ratchet 文件，
验证低阶 DH 拒绝及既有双向、乱序和重复消息行为。

这是 FH-04/FH-08 所需的调用方修正。冻结计划把 Native 目录列为只读，
原意是审计既有 host，不重构或运行它；审查揭示的这三个必要适配点纳入
用户已授权的完整加固实施范围。冻结 Plan 与 Planned Outcome 均不改写；
本记录明确实际改动超出原先列出的只读路径。未选择 Profile 或执行原生运行。

`wire-protocol.md` 同步消除旧草案与当前实现的矛盾：以真实 proto 作为字段真源，
记录实际治理 Actor 签名与 key 存储、已注册接口、当前 polling 和本地 SSE 提醒、
事务与 cursor 的不同 fork 状态。不存在的 peer SSE、dedup cache、固定数字错误表、
持久化 key-validity 表和自动 orphan 状态不再写成已实现能力。
数值指纹注释按已有算法修正为六组、每组五位，算法没有变化。

治理 Actor seed 当前仍由 Station 存储，名为 `encrypted_private_key` 的列没有在
adapter 内加密。这是既有机制，不属于本次 Messaging 客户端私钥加固，
也不应宣称为已有的静态加密保证。客户端签署治理请求与该存储保护分别后置。
