# MPU-T4：Mobile 存储/查询切换到单表并统一排序

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T4",
  "workstreamId": "MPU-MOBILE",
  "title": "Mobile adapter/lifecycle/agent_action/attachment_stages/search 全部切换到 messaging_messages 并委托 core，移除 pending_rank 分组与重复 mapper，接入快照",
  "workClass": "refactor",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "mpu-j04-mobile-cutover",
  "closureId": "mpu-t4-mobile-cutover",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/mobile/src-tauri/src/messaging/adapter.rs",
    "apps/mobile/src-tauri/src/messaging/adapter",
    "apps/mobile/src-tauri/src/messaging/lifecycle.rs",
    "apps/mobile/src-tauri/src/messaging/storage_governance_test.rs"
  ],
  "readSet": [
    "packages/messaging-core/src/store/repository.rs",
    "apps/desktop/src-tauri/src/messaging/store.rs",
    "docs/architecture/domains/chat/messaging/projection-read-kernel.md"
  ],
  "budgets": { "focusedCheckSeconds": 3000, "functionalRunSeconds": 600, "cleanupSeconds": 600 },
  "checks": [
    { "id": "mpu-t4-mobile-messaging-tests", "command": "bash -lc 'cd apps/mobile/src-tauri && cargo test --lib messaging::'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t4-mobile-check", "command": "bash -lc 'cd apps/mobile/src-tauri && cargo check --all-targets'", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "adapter.rs/adapter 子模块/lifecycle.rs 中两表全部 SQL（含 pending_rank 排序、attachment_drafts 过滤、agent_action 删除、search.rs 窄搜索、存储治理）改指 messaging_messages 或委托 core",
    "移除 Mobile 纯 SQL 的 pending 分组 ORDER BY，改用统一时间交错排序键；attachment_drafts 仍作为可选谓词/富化保留",
    "conversation_message_from_row 等映射统一到 core 具名契约并补齐传输字段；初始化（约 adapter.rs:3103）接入 legacy 检测与 .bak 快照",
    "Mobile messaging 全量 lib 测试通过（含 message_pin_enrichment_* 等此前转绿的回归），storage_governance_test 更新到新表",
    "Mobile 端不存在对旧两表名的任何生产 SQL 引用（grep 为空，测试夹具除外且已改新表）"
  ],
  "failureBehavior": [
    "不做 T6 的 DTO/TS 字段新增（本切片仅保证存储行可读；DTO 透传在 T6）",
    "不改 Mobile UI/原型",
    "不修改 recovery/sqlite.rs（T5）"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

Mobile 存储与查询切到单表，两端首次共享同一物理模型与排序语义；Mobile 126+ messaging
测试在新表上保持绿，排序分叉在代码层被消除。
