# MPU-T3：Desktop 存储/提交/治理路径切换到单表

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T3",
  "workstreamId": "MPU-DESKTOP",
  "title": "Desktop store.rs/engine.rs 全部生产 SQL 从两表切换到 messaging_messages 并委托 core，提交改 UPSERT 提升，复合 keyset 游标贯通 Rust DTO+TS+harness，治理/清理/重置同步，迁移前快照",
  "workClass": "refactor",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "mpu-j03-desktop-cutover",
  "closureId": "mpu-t3-desktop-cutover",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/desktop/src-tauri/src/messaging/store.rs",
    "apps/desktop/src-tauri/src/messaging/engine.rs",
    "apps/desktop/src-tauri/src/messaging",
    "apps/desktop/src",
    "apps/desktop/src-tauri/tests",
    "tooling/acceptance/chat/harness.ts"
  ],
  "readSet": [
    "packages/messaging-core/src/store/repository.rs",
    "packages/messaging-core/src/store/projection.rs",
    "docs/architecture/domains/chat/messaging/projection-read-kernel.md"
  ],
  "budgets": { "focusedCheckSeconds": 3000, "functionalRunSeconds": 600, "cleanupSeconds": 600 },
  "checks": [
    { "id": "mpu-t3-desktop-messaging-tests", "command": "bash -lc 'cd apps/desktop/src-tauri && cargo test --bin peers-touch-desktop messaging::'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t3-desktop-check", "command": "bash -lc 'cd apps/desktop/src-tauri && cargo check --all-targets'", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "store.rs 中所有 messaging_pending_messages / messaging_message_projections 生产 SQL（准入插入、状态/重试/错误更新、提交、判决、编辑/撤回/审核/隐藏、时间线 UNION、判决分页、搜索锚点、线程、清理/重置）改指 messaging_messages 或委托 T2 core 函数",
    "commit_public_event 等交汇路径由 INSERT projection + DELETE pending 改为单条 UPSERT 提升并保留传输列；attempts/commands/outbox 状态更新保持原样",
    "删除 Desktop 端 UNION/pending_rank/merge_message_projection_rows/OrderedMessageProjection 中被 core 取代的重复逻辑，时间线使用统一排序键；统一 SELECT 对 event_id/event_sequence/committed_at 等可空列 COALESCE 或在 mapper 做 ''→None，避免 i64 直取 NULL 报错（M9）",
    "分页游标合同：把数值 before_sequence 演进为复合/不透明 keyset 游标 (timeline_at,event_sequence,message_id)，同步 Rust 分页 DTO、apps/desktop/src 的 im-service.ts/socialChat.ts 映射与 tooling/acceptance/chat/harness.ts，保证首页+翻页对本地 NULL-seq 行正确（M4）",
    "初始化处（约 store.rs:16083 ensure 前）先检测 legacy identity 并在调用 ensure/DROP 前用 VACUUM INTO 生成一次性 .bak（裸拷贝先 wal_checkpoint）；重置/清空路径（约 6380/15193/15724）改为清空单表",
    "storage governance/cleanup 与测试夹具、内联建表 SQL 全部更新；MP-D33 静态门在本切片检查通过；Desktop messaging 全量测试 + tsc 通过（含此前负载敏感 flaky 单跑确认），无新增警告级问题"
  ],
  "failureBehavior": [
    "不修改 Mobile（T4）与 recovery/sqlite.rs（T5）；在 T1 翻转后到本切片完成前允许 Mobile 测试暂红，但 Desktop 自身必须绿",
    "除分页游标这一已批准的复合 keyset 演进外，不做无关 IPC/TS 契约或 UI 视觉变更",
    "不删除 outbox/attempts/send_intents/delivery_devices 相关 SQL"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

Desktop 成为第一个完全运行在单表上的端：发送、提交、判决、清理全链路在当前源码测试中
闭合，为 Mobile 切换提供已验证的参照实现。
