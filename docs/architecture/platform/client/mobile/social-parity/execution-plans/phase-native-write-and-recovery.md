# Mobile Social 签名写入与自主备份：实施阶段

> **Status**: implementation sequencing · **Version**: v1.0
> **Created**: 2026-11-24 | **Updated**: 2026-11-24
> **Owner**: Native Social / Recovery / Station Key Exchange

本文件只细化[已确认的架构补充](../native-write-and-recovery-proposal.md)，不改写既有 V31 Plan Version 或 Android 验收要求。此次运行证据范围是 Desktop、一个现有 iOS Simulator 和 Four/FiveArm；完整 Mobile parity 仍按[原矩阵](../acceptance-matrix.md)判定。

| 阶段 | 可独立验证的结果与切换边界 | 拟验证的现有 Gate |
|---|---|---|
| J0 共用日志 | Desktop 原生签名、读回保持现有行为。把 SQL schema、journal 与已验证对象索引一并迁入 `packages/social-feed-journal`，删除 Desktop 原实现。Desktop 保留现有加密 DB 和 Session/Station 所有权。此阶段无可见功能变化。 | `social-public-feed-native-e2e`；另运行 package 测试及 Desktop 构建检查 |
| J1 iOS 公开内容 | J0 后接入同一 journal、签名授权、可信根及精确重放，Mobile facade 同次切换所有公开写入与已验证读取，删除 unsigned 写及 Mobile 平台拒绝。原有第二设备拒绝仍有效。 | `social-public-feed-native-e2e`、`mobile-social-feed-native` |
| R1 完整备份 | 在原 Recovery owner 内让版本回执、actor head CAS 和已提交 epoch 检查同次切换，Desktop/Mobile 共享完整归档验证与原生提交材料。原有密文仍可恢复；迁移须在确定已有 epoch 后拒绝并发旧写，不能假定旧归档没有池。 | `chat-native-recovery-e2e`、`mobile-social-recovery-native`；另运行 Recovery/Key Exchange 实库竞争与原生归档检查 |
| R2 私密互操作 | R1 产生的真实非零池必须被 Desktop/iOS 的私密收件、评论和撤销路径消费；同站和跨站各自验证。 | `mobile-social-cross-platform`、`mobile-social-recovery-native` |

J0 → J1 与 R1 → R2 可独立推进。原 Station Social、Actor Identity、Recovery 和 Key Exchange 各自拥有的事实不迁移到客户端。每次切换以同一版本的消费者、持久化和协议为单位；回退通过版本与部署管理，避免双写或运行时回退。备份迁移若不能保持已有归档与 epoch 证明，R1 保持未交付，旧数据保持可读。
