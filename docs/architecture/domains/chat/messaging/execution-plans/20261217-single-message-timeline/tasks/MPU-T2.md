# MPU-T2：core 统一仓储与查询构造（吸收 ADR-2）

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T2",
  "workstreamId": "MPU-CORE",
  "title": "在 messaging-core 提供 messaging_messages 的准入插入/提交提升 UPSERT/状态重试更新/时间线 keyset 分页/判决分页/窄搜索/线程查询与统一行映射",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "mpu-j02-repository-query",
  "closureId": "mpu-t2-core-repository-query",
  "runtimeClass": "source-only",
  "writeSet": [
    "packages/messaging-core/src/store/projection.rs",
    "packages/messaging-core/src/store/repository.rs",
    "packages/messaging-core/src/store/mod.rs",
    "packages/messaging-core/src/contracts/mod.rs",
    "packages/messaging-core/tests/single_timeline_lifecycle.rs"
  ],
  "readSet": [
    "docs/architecture/domains/chat/messaging/projection-read-kernel.md",
    "packages/messaging-core/src/contracts/mod.rs",
    "apps/desktop/src-tauri/src/messaging/store.rs",
    "apps/mobile/src-tauri/src/messaging/adapter.rs"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 600, "cleanupSeconds": 300 },
  "checks": [
    { "id": "mpu-t2-core-tests", "command": "bash -lc 'cd packages/messaging-core && cargo test --features native-sqlite'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t2-clippy", "command": "bash -lc 'cd packages/messaging-core && cargo clippy --all-targets --features native-sqlite -- -D warnings'", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "新增 core repository（或在 projection.rs 内聚）提供具名函数：admit_message、promote_authoritative_event（提交提升 UPSERT）、update_delivery_verdict、mark_retry_state、fail_terminal、list_timeline_page、list_verdict_page、search_messages、list_thread",
    "promote 用单条 UPSERT 在同一行补 event_id/event_sequence/committed_at/权威 content/审核字段并把 delivery_state 归一，保留 attempt/last_error_code/send_intent；取代旧 insert-projection+delete-pending 两步",
    "时间线查询为单表 ORDER BY timeline_at=COALESCE(committed_at,created_at) + event_sequence tiebreak + message_id 的 keyset 分页；端差异（retention floor、actor scope、Mobile attachment_drafts、线程分区）以参数/可选谓词注入",
    "统一行结构复用 ConversationMessageProjection 契约并补齐传输字段读取；所有列按名读取，无下标",
    "真实 SQLite 生命周期测试：准入→提交提升（行不新增、传输字段保留）→判决→重试→终态失败；分页跨页顺序稳定；线程/搜索/撤回过滤正确；与 T1 迁移后的库直接兼容"
  ],
  "failureBehavior": [
    "不直接改 Desktop/Mobile 调用点（T3/T4 接入）；本切片函数可暂未被消费但必须有测试",
    "不实现 FTS 索引刷新的端侧 trigger 改造（沿用显式 refresh，T3/T4 接线）",
    "不引入泛型 ORM 或额外依赖；保持 rusqlite 直连风格"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

查询与写路径在 core 收敛为一套可测原语；双端切换（T3/T4）变成“接线 + 删重复 SQL”，
而不是各自重写，从结构上杜绝第三套查询漂移。
