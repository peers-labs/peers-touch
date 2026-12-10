---
kind: pitfall
title: 媒体撤销不能重入权限 SQLite 连接
status: active
owns:
  - apps/station/app/subserver/groupcall/
  - apps/station/app/conf/store.sqlite.yml
  - apps/station/frame/core/facility/session/
  - apps/station/frame/core/plugin/native/store/
  - tooling/acceptance/fixtures/chat_native_reset.py
referenced-by: []
related:
  - docs/architecture/domains/chat/calling/group/decisions.md
detected: 2026-12-06
owner: Station Team
review-cadence: on-change
---

# 媒体撤销不能重入权限 SQLite 连接

## Symptom

原生客户端重启后的 Session takeover 到达 Station，但未完成；
后续 access/start 也超时。原 Session DBStore 与原媒体 fixture 的组合在
单连接下增加池 WaitCount，并在期限结束后回滚 Session。

## Root cause

权限事务等待媒体同步撤销，而媒体独立查询等待该事务持有的唯一连接。
增加同文件连接也不能提供独立写提交。仅拆分媒体库仍会留下本机
Authority/Home 检查的媒体池重入以及 Session/Conversation 嵌套事务。

## Mitigation

### What was done in code

- groupcall 使用独立 SQLite 文件；初始化完整迁移两侧 grant 与邀请记录，
  目标提交后才移除源表，迁移重试不覆盖目标更晚状态。
- Home 在真实 Session/Device fence 内保存 grant，再进入 Authority fence。
- 本机 Home 检查复用当前媒体事务，依赖完整绑定、期限与单调 tombstone。
- 所有权限降低仍在原 fence 内确认 eject；失败保持权限未变，
  独立 tombstone 留存。原 reset owner 清理同 Profile 的媒体文件及 WAL/SHM。
- SQLite Store 在 BEGIN 保留 writer lock，避免读取事务下的跨连接竞态；
  Session 缩短期限沿同一撤销 port 处理。

### What guards against regression

原 groupcall 测试组合真实 Session DBStore、真实 Device 检查和两个单连接池。
覆盖 takeover、替换、删除、账号/设备登出、过期清理、失败回滚、
本机签发/admission、撤销重放以及迁移故障恢复。
权限数据库占用的测试 fence 只证明连接组合；原 Conversation 授权与
真实 SFU 媒体仍须各自的功能/Acceptance 证明。

## How to detect a recurrence

从 `apps/station/app` 执行：

```bash
go test ./subserver/groupcall -count=1 -timeout=60s
```

`TestOriginalSessionMediaRevocationWithSingleConnections` 的失败分支必须
保留原 Session 与两侧 tombstone；成功分支必须确认 eject 后才完成。
`TestSameStationHomeIssueAndAdmissionWithSingleConnections` 必须在原期限内完成。
原 CLI 原生 Journey 的 restart/login、cancel、reset 和 credential revocation
仍须通过；源码回归不能代替产品证明。

## Crosswalks

- GC-D04：原权限 fence 内同步确认媒体撤销。
- GC-D06：媒体独立提交与本机事务重入边界。
