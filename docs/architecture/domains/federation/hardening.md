# 联邦账本与消息安全加固

本次工作以 Matrix/Element 的协议边界和验证方法为参考，强化 Peers-Touch 的现有实现。
用户已确认执行，并明确允许淘汰旧数据，不保留旧格式解码、迁移或双轨运行。
消息密码学仍由客户端共享核心拥有；联邦治理、排序与投影仍由 Station 的 Federation 域拥有。

## 接受的决策

- FH-D01：签名和哈希统一使用 Frame 的 `signedlog` 编码器。按字段号排序，拒绝未知字段、
  map、超限消息和非最短编码；proto3 隐式默认值省略，显式 presence 保留。
  `payload_hash` 直接哈希对应 EventType 的规范 payload，不再包装进 EventHashInput。
- FH-D02：重放、bootstrap 和增量复制共享同一个账本验证规则。先验证类型、身份、哈希、
  三层签名、序号和前驱，再改变信任状态和业务投影；错误不得被忽略。
- FH-D03：single_admin 下交接由当前排序节点和当前授权 Actor 签名，交接 payload
  明确承诺后继 Station 和 Actor 身份及验证公钥。后继必须是活跃成员，交接从下一序号生效。
  提交事务同时更新账本 head 和排序节点投影，旧节点不能在交接后继续写入。
  不引入自动选举、仲裁投票或伪造的 quorum。
- FH-D04：DR/X3DH 在现有共享核心收紧不贡献 DH、计数器和认证失败的行为。
  验证失败不能消耗密钥或改变可用会话；敏感值不得经 Debug 泄漏。
- FH-D05：复用现有 MLS、设备核对和恢复实现。通过真实算法实例验证加入、移除、
  离线恢复、设备 transcript 与恢复失败边界；仅修复证据支持的缺口。
- FH-D06：同步 cursor 只在验证与提交成功后推进；重试、重复与中断不能跳过未应用数据。
  共享核心通过存储端口保持算法可测试，不把 Station 治理搬进 Messaging Core。

## 账本投影与增量提交

`LedgerVerifier` 同时产出成员、当前签名权威和 Actor 治理角色。创始、授予、
撤销和交接只在这一个域状态机解释；repository 在账本事务内持久化变化的记录。
bootstrap 注册本 Station 的接收者到 `federation_local_actor`，该表没有角色或授权字段，
不能覆盖账本的管理员角色。SSE 接收者只取本地登记且 Station membership 活跃的 Actor。

历史包与已存事件不同时，先用该序号之前的验证历史确定当时权威，再检查候选包；
genesis 冲突还必须匹配原 genesis 的签名身份。未经认证的包不能报告为账本分叉。
分叉和网络异常属于同步 cursor；Federation 的 `active/archived` 生命周期只随有效账本改变。

committer 最多缓存 32 个 Federation 的已验证账本头，缓存仅在事务成功后发布。
匹配 head hash、seq、当前排序节点和生命周期时，使用同一验证器校验下一条事件，
在独立候选状态中改变投影。冷启动、淘汰或 head 不匹配时完整重放；回滚与验证失败
不推进缓存。缓存不持久化、不接受调用者提供的信任状态，也不替代独立账本审计。
每条正常增量事件只验该事件的三层签名，不重复写入未变的成员和角色。

MLS 使用已移除 AEAD 失败 debug assertion 的 OpenMLS 0.8.3，错误由正常 Result 返回。
共享核心直接调用该接口，删除按 panic 文本恢复的绕过逻辑，仍只在可丢弃候选会话中处理消息。

## 切换与验证

旧账本哈希格式直接退出，已有开发账本需重新创建；本任务不对任何现存数据库自动删除数据。
回滚依赖独立 cut commit 的 VCS revert。Go/Rust/TypeScript 使用同一批实际 proto
编码向量，恶意 wire 必须明确拒绝。算法测试使用真实密钥和算法、repository 测试使用临时数据库，
不模拟客户端与 Station 的业务 API。完整产品验收只按实际运行证据报告。

共享身份密钥只由 `packages/messaging-core/src/crypto/identity.rs` 实现。
Federation 和 Key Exchange 删除旧身份列与旧主键迁移，只安装当前 schema。
Key Exchange 的缺失或损坏 wire 版本不能退回旧版本，也不能先消耗 OPK。
这些边界的源码证据与未运行项见执行包的 `boundary-verification.md`。

执行包见 [20261207-security-hardening/plan.md](execution-plans/20261207-security-hardening/plan.md)。
Push Gateway、快照和外部 crate 发布不在本次交付范围。
