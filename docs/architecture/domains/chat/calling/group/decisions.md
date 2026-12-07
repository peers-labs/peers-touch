# 群媒体决策

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-11-13 | **Updated**: 2026-11-13
> **Owner**: Chat Product Team

## 决策索引

| ID | 决策 | 状态 |
|---|---|---|
| GC-D01 | 共享 Client Chat Core SDK 和生命周期，保留 Host auth/UI | accepted |
| GC-D02 | Direct/Group 共用设备 lease，取消后等待真实清理 | accepted |
| GC-D03 | device/session 绑定 grant 与初始无媒体权限 token | accepted |
| GC-D04 | 原权限 mutation fence 内完成 grant revoke 和 SFU eject | accepted |
| GC-D05 | 真实说明可信 SFU 传输保护；不伪称 MLS 媒体 E2EE | accepted |
| GC-D06 | 媒体独立提交与本机事务重入边界 | accepted |

## GC-D01: 单一 SDK 实现

**Status**: accepted
**Date**: 2026-11-13

### Context
Desktop 已有 SDK，Mobile 没有；这是源码事实。
### Decision
共享 provider/types/controller，Host 只注入原认证 join、ICE 和事件。
### Rationale
同一 SDK cleanup 与 track 语义不会跨客户端漂移。
### Alternatives Considered
复制 Desktop 实现会产生双 owner；自建 SFU 与既有合同冲突。
### Consequences
共享包增加 lazy media dependency；两端都要验证消费者。
Review condition：新平台不能实现现有 Provider 合同，应扩展原合同并全量验证。

## GC-D02: 媒体占用与取消

**Status**: accepted
**Date**: 2026-11-13

### Context
Direct 的 capture 可以在 reset 后迟到；Group 也会异步连接。
### Decision
先 reserve，失效 attempt 不能写新状态；清理完成后 release。
### Rationale
UI idle 必须意味着设备可重新捕获。
### Alternatives Considered
只检查 UI state 会在 pending capture 期间发生竞争。
### Consequences
清理慢时用户看到 leaving；不能强行显示成功。
Review condition：真实原生 cleanup 不能完成时保留失败与资源占用诊断。

## GC-D03: 媒体 admission

**Status**: accepted
**Date**: 2026-11-13

### Context
Actor-only 六小时 token 可以被移除端点重放。
### Decision
grant 绑定 canonical Session device；签名 token 初始无 publish/subscribe，
只有 Authority 验证 endpoint grant 后才通过 SFU 管理 API 开启权限。
### Rationale
token 可重放也不能自行恢复媒体权限。
### Alternatives Considered
TTL、客户端 heartbeat 或 unsigned webhook 无法证明授权。
### Consequences
grant 持久化及授权 callback 必需；callback 不可用时通话不能开始。
Review condition：SFU 实测若在初始禁权时仍能收发媒体，必须关闭该接入并修正 provider。

## GC-D04: 权限撤销

**Status**: accepted
**Date**: 2026-11-13

### Context
原 owner 有串行化权限 mutation 的事务 fence；现有 eject 无调用者。
### Decision
在这些 fence 内先撤销 grant 并确认 eject，再返回权限 mutation 成功。
### Rationale
现有连接与重放都受同一 permission truth 约束。
### Alternatives Considered
仅异步 outbox 或定时扫描会留出已撤销端点收听窗口。
### Consequences
SFU/Federation 不可达时撤销未成功并可重试；回滚可能保守断开合法端点。
Review condition：锁顺序竞争、restart、远端失败和 replay Gate 是必需证明。

## GC-D05: 隐私说明

**Status**: accepted
**Date**: 2026-11-13

### Context
原适配器没有 E2EE key provider；SFU transport 在 SFU 终止。
### Decision
UI 根据能力显示传输保护与可信 SFU 边界，不宣称 MLS 媒体 E2EE。
### Rationale
原型信任文案必须由真实能力驱动。
### Alternatives Considered
固定“已加密”会错误暗示服务端无法接触媒体。
### Consequences
SFU operator 是媒体信任边界；加密消息合同不受影响。
Review condition：后续启用客户端帧 E2EE 必须有 key/epoch/platform 独立合同与媒体证明。

## GC-D06: 媒体独立提交与本机事务重入

**Status**: accepted
**Date**: 2026-12-06

### Context
`verified_fact`：原生登录重启进入 Session takeover；原 Session 事务持有
SQLite 唯一连接，groupcall 撤销再次申请同池连接而超时。原 Session DBStore
与原 groupcall fixture 的组合重现了连接等待及权限回滚。
同池独立写入还出现在设备/群撤销、Home 签发和 Authority admission。

### Decision
SQLite 的 groupcall 使用独立文件与连接池；PostgreSQL 可复用支持并发事务的
原数据库。媒体 owner 保留独立提交，不将 tombstone 合入权限事务。
Home 在 Session/Actor Device fence 内创建 grant，释放该 fence 后请求 Authority；
Authority 在原 Conversation fence 内验证 Home 的单调 grant、签发或开启媒体。
本机 Home 检查使用当前媒体事务，不反向读取 Session 或再申请媒体连接。
Session 撤销、设备撤销、群变更仍须在原 fence 内确认 eject。
原 SQLite Store 在 BEGIN 保留 writer lock，因为 SQLite 不实现
`SELECT FOR UPDATE`；不能只靠读取事务证明跨连接串行化。
Session 缩短期限也属于权限降低，须先撤销已签发的媒体 grant。

### Rationale
Home grant 只可能由真实 Session/Device fence 签发，权限降低先持久化撤销再
确认 eject；失效时间绑定原 Session。撤销抢先于 Authority 签发时，
Authority tombstone 阻止迟到请求。这个单调媒体授权不复制权限 owner 的事实。
释放 Home fence 后才请求 Authority，避免同站点嵌套两个权限事务。

### Alternatives Considered
增加同文件 SQLite 连接只能将池等待转为写锁等待。将媒体写入原权限事务
会在回滚时丢失 tombstone。去掉同步 eject、忽略错误或延长登录期限均违反 GC-D04。

### Consequences
SQLite 增加一个由同一 Station runtime 管理的媒体数据库。
启动时将旧媒体表完整迁入新库；目标提交后才移除源表，失败不得开始服务。
重试不能覆盖已持久化的更晚状态；重启仍先撤销旧 grant。
原生媒体与跨站点 SFU 证明仍由 CHAT-G14 提供，源码测试不能替代它。
Review condition：原 owner 组合测试必须覆盖单连接、回滚保留 tombstone、
本机签发/admission、迁移失败与重试；原生 CLI restart Journey 必须通过。

### Architecture review
当前 Agent 的独立 findings-first pass 检查了 GC-A01/A05/A07、GC-D04、
Session/Device/Conversation 的原同步撤销调用及本机调用链。
修正了仅分离数据库仍会留下本机 Home 查询与嵌套权限事务的缺口；
保留所有权限 fence、独立 tombstone、未知 grant 拒绝和 SFU 成功确认。

## 架构评审记录

2026-11-13，当前 Agent 以独立 findings-first pass 评审：
发现原 token 重放、设备缺失、未等待 cleanup、伪 E2EE 声明、SSE 与 SDK owner 混淆；
上述决策分别约束这些问题。保留既有三导航与全量 M01–M15 North Star，
不生成新 Plan，不改变授权。目标设计已接受；实现、平台和权限竞争仍需实际 Gate。
