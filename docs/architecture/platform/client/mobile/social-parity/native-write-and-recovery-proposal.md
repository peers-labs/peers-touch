# Mobile Social 签名写入与自主备份

> **Status**: accepted target, pending product cutover
> **Version**: v1.0
> **Created**: 2026-11-24 | **Updated**: 2026-11-24
> **Owner**: Mobile / Social / Messaging Recovery
>
> 上游：[Mobile Social 产品定义](./product-definition.md) ·
> [MPS-D04、D09、D11、D13](./decisions.md) ·
> [Actor Feed Log AD-08](../../../../domains/social/federation/actor-feed-log.md)

## 已核实的缺口

| 依据 | 结论 |
|---|---|
| Four 上 Desktop 签名公开写入成功，iOS 能读回；iOS 发布被 AD-08 拒绝，旧公开评论写入返回 409。 | Mobile 当前没有等价的公开写入链；Station 的读投影不能证明 Native 内容验证或签名写。 |
| Desktop 的 Native 命令拥有会话和可信传输；`packages/social-feed-journal` 接管原 Desktop journal 与已验证读取，`packages/station-trust/src/feed_log.rs` 拥有签名协议。 | 沿用现行签名协议和 Station 接收权威；Mobile 切换直接接入共享 journal，不恢复公开直写。 |
| Four 上 iOS 使用已建 Circle 执行私密发布，`prepare-private` 返回 `SOCIAL_PRIVATE_RECIPIENT_KEY_UNAVAILABLE`，草稿和受众保持。Desktop 创建备份后读回非零 recovery PreKey。 | Mobile 必须能完成自主备份和原 PreKey 维护；有 endpoint key 或收到上传响应都不足以替代 recovery pool。 |
| Mobile 当前可读取并解码备份；共享 `messaging-core` 已有 Archive codec 和 KDF。 | 能解码或恢复身份不能证明可创建或完整恢复历史。 |

## 公开写入边界

Mobile Social facade 只下发受众互斥的意图。公开意图进入与 Desktop 共用的 Native journal；私密意图继续进入现有 E2EE。Desktop、Mobile 注入当前认证 Station、actor、device、生命周期 generation、本地加密存储和签名能力。共享 journal 是 grant 校验、分配日志序号、暂存精确签名字节、回执验证、重放和已验证读取的唯一客户端实现。Station 验证、接收、建投影和联邦复制的所有权不变。

同一 command ID 在确认前只允许重放原字节；丢回执先读回身份和内容再推进游标。授权、签名、目标对象、回执或链前缀不符时不推进。换站、退登或撤销通过现有 generation 冻结旧 scope，旧操作的回复不能发布到新 scope。搜索只返回定位，帖子和评论由同一 Native 验证路径读回。

切换完整迁走 Desktop journal 和 Mobile 公开直写的调用方，删除 Desktop 专用 journal、Mobile 平台拒绝及被替换的 unsigned 入口。禁止按 host 回退旧实现，禁止 Web 持有签名密钥。SQLCipher 保持一份 journal schema；两个 host 的 `rusqlite` 依赖须先收束到可共享的版本，不能复制 SQL 或引入第二个库。

两端从已验证的公开动态确认分享后追加 `POST_CREATED`（`REPOST`）。签名正文记录原动态的 `oss://<home-station>/post/<writer-id>`，不复制原文或媒体。接收站使用现有 Feed 对象索引解析本站投影 ID，并执行公开点读策略；客户端只有在返回完整引用完全一致且 Native 校验通过后，才用已有详情打开原动态。未知站点、不可读或删除的原动态保留分享并提供无法打开提示。私密动态没有这条分享入口。

**范围决策**：本切片应撤销 AD-08 仅限平台的公开写入拒绝，保留每 actor 单 writer；Desktop 与 iOS 都必须能作为各自 actor 的首个作者。同 actor 的第二设备保持可读及原有 typed 写拒绝。若要求两台设备在同一账号都能写，须单独完成 AFL-04 的授权、撤销、分叉与 checkpoint 语义；本切片不能宣称同账号移动写入已可用，也不能通过自动更换 writer 模拟成功。

## 自主备份边界

Settings 调用当前 Native recovery owner。24 词的生成、展示、确认、输入和清理只在现有 Native secure-input 边界发生，Web 仅接收操作状态。Mobile 和 Desktop 共用完整 Archive 读取、校验和生成规则；当前历史、authority head、消息、附件引用、保留水位和撤回证明不可丢失。授权上下文在归档开始、回执确认和本地提交前都要核对；不允许用种子档案覆盖已有历史。

继续使用现有加密 revision 上传和回执。同一 revision 的密文、摘要和身份绑定不可变；回执丢失时读回或精确重试。回执确认后才安装 recovery master，唤醒现有维护任务，查到相同 epoch 的非零池后才报 READY。恢复不转移其他设备私钥，使用现有 enrollment。归档和 KDF 在后台运行，取消直到不可逆阶段；未知响应明确保留为待对账。

**已核实的并发缺口**：`StoreRecoveryRevisionRequest` 只有 revision ID、格式、密文、摘要；Station `recovery/infrastructure/persistence/repository.go` 只在 `revision_id` 冲突时检查字节，按提交时间取 latest。Desktop `next_secure_content_recovery_epoch` 从本机读取；两台设备可以选择相同 epoch，而 Station 会接收两个不同 revision。这不能用客户端 `MAX(epoch)` 或先读后写处理。

**决策**：由现有 Recovery owner 提供 actor 级 head（revision、epoch）。生成归档使用读到的 head 和下一 epoch；提交在同一事务内校验有效设备以及 expected head，插入不可变 revision 并更新 head。相同 revision 的精确重放优先读回已提交结果，不再更新 head。另一设备已提交时，返回当前 head 和冲突；客户端保留旧可用历史，不自动用旧快照重试。Station 只比较必要的 revision/epoch 元数据和摘要；Native 保持加密 section 的 epoch 核验。PreKey 发布必须引用已提交 epoch，败方无权发布；保留历史 epoch 的解密能力，不在新上传时删除先前使用中的池。需单独验证新 revision 回执通过但 pool 未准备、旧 pool 刷新时新 revision 并发提交、提交失败及断线后回读。

`GET /recovery/head` 仅返回 revision、epoch 和写入冻结状态；
`POST /recovery/revision` 的 409 head 冲突也返回该类型。`GET /recovery/latest`
继续读取旧密文；迁移只在归档 epoch 无歧义且与已有池一致时开放写入。
Recovery 每次提交只递增一版。Key Exchange 在同一事务中读取 Recovery
head 再锁定库存，可从旧池直接切换到当前已提交 epoch，跨过尚未发布过的中间版本。
完成的 PreKey 命令可读回原回执；回执不能作为当前库存证明。
新发布的 actor-recovery PreKey 命令把 revision ID 纳入已签名的请求摘要；Station
锁定同一个 head 后同时判定 revision 与 epoch。只有经过回执确认或从 Station
读取并解码的已提交 revision 才能为本地 master 绑定发布资格。无法判定发布资格
的历史 master 可继续解密；不得因为当前库存碰巧同 epoch 而获得发布资格。

Mobile 在「设置 → 隐私与安全 → 恢复备份」发起。原生确认通过后，Messaging
在加密本地库为 Station／actor／device 保留同一份待确认请求及未发布的 master，
不保留助记词。`等待回执` 与 `等待恢复密钥` 可在重启后分别读回；重试先对账同一
revision，直到收到确切回执或确认另一份备份获胜。写入密钥库和展示就绪仍分别受
当前会话、已提交 head 和实际库存约束。

两端恢复通过 Home Station 查询会话权威历史。Home 仅使用本地 follower 找到
权威站，权威站按当前 Actor 与 Home Station 成员绑定校验请求，签出包含请求
nonce、head 和有界事件页的响应。Native 校验整条事件链到已验证的 head 后
才提交本地历史。Mobile 把由原生助记词解出的 master 和历史同事务暂存，
Social 于相同 Station／actor／device 的已验证会话激活时幂等导入，失败可重试。

## 可判定的验收

1. 既有公开 Feed Gate 增加 iOS 作者：Desktop↔iOS 两向发帖、编辑、删除、评论/回复、反应、分享、搜索与重启读回。分别验证 ACK 丢失、链校验拒绝和第二设备写拒绝，且明确证明未发普通公开写请求。
2. 在原 Native Recovery Journey 证明 iOS 独立生成、提交并读回完整备份：回执、相同 epoch 的非零 pool、历史内容和消息身份全部匹配；覆盖错词、取消、scope 切换、双端并发备份、旧 revision、替换设备与丢回执。
3. 既有私密 Social Gate 使用上述真实池，不注入恢复密钥；Desktop↔iOS 双向同站和跨站，受众、评论、媒体、撤销和非受众拒绝均由接收端验证。

用户已确认上述目标。运行中未升级的客户端仍受原平台限制。新实现的交付状态以
[分阶段执行](./execution-plans/phase-native-write-and-recovery.md)及各 Gate 的当前源码证据为准。
