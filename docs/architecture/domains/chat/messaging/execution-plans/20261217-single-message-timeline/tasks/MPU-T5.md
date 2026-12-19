# MPU-T5：加密备份/恢复与检查点的单表兼容（保持归档格式 v6）

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T5",
  "workstreamId": "MPU-RECOVERY",
  "title": "recovery/sqlite.rs 导出/导入与 direct_checkpoint 改指 messaging_messages（保持归档格式 v6/AAD 不变，仅权威行来源切换），空态计数加已提交过滤，v6 夹具往返测试并让 core 全量转绿",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "mpu-j05-recovery-backup",
  "closureId": "mpu-t5-recovery-backup",
  "runtimeClass": "source-only",
  "writeSet": [
    "packages/messaging-core/src/recovery/sqlite.rs",
    "packages/messaging-core/src/store/direct_checkpoint.rs",
    "packages/messaging-core/tests/recovery_single_timeline.rs"
  ],
  "readSet": [
    "packages/messaging-core/src/recovery/types.rs",
    "packages/messaging-core/src/recovery/codec.rs",
    "packages/messaging-core/src/recovery",
    "docs/architecture/domains/chat/messaging/projection-read-kernel.md"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 600, "cleanupSeconds": 300 },
  "checks": [
    { "id": "mpu-t5-recovery-tests", "command": "bash -lc 'cd packages/messaging-core && cargo test --features native-sqlite recovery'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t5-checkpoint-tests", "command": "bash -lc 'cd packages/messaging-core && cargo test --features native-sqlite direct_checkpoint'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t5-core-all", "command": "bash -lc 'cd packages/messaging-core && cargo test --features native-sqlite --lib'", "verificationClass": "SOURCE_CHECK" }
  ],
  "doneWhen": [
    "recovery 导出查询（约 sqlite.rs:180 的 projection CTE，INNER JOIN authority_events）改读 messaging_messages 且仅取 event_id<>'' 权威行；RecoveryMessageProjection 载荷与 MESSAGING_RECOVERY_FORMAT_VERSION=6 不变，codec.rs/types.rs/commit.rs 与 AAD 零改动",
    "恢复写入（约 sqlite.rs:559 INSERT projection）改为 INSERT messaging_messages，字段映射含 COALESCE 空串与可空列；现有 v6 归档可直接在新版本恢复，不新增格式版本",
    "direct_checkpoint.rs 两处旧表引用改指 messaging_messages；空已提交状态计数（约 L63-76）的 projection 子查询加 event_id<>''（或 committed_at IS NOT NULL）过滤，避免把本地在途行计入而误拒 bootstrap；其内联测试同步更新",
    "测试：既有 recovery 3 个失败测试与 direct_checkpoint 4 个失败测试转绿；用既有 v6 夹具做导出→恢复往返；core 全量 lib 回到全绿（T1 后红的 7 项全部关闭）",
    "明确在途行不进加密归档（与 INNER JOIN authority 的既定边界一致）；若产品要求跨设备带走在途行，另立 format v7 + AAD 轮换任务，不在本切片"
  ],
  "failureBehavior": [
    "不升级 format_version、不改 AAD、不改 codec/types/commit（载荷形状不变）",
    "不把 pending-only 在途行塞入归档",
    "不改变加密/密钥体系；不处理 Station 侧备份；不实现云上传"
  ],
  "updatedAt": "2026-12-17T07:30:00.000Z"
}
```

## 完整闭环

PR #92 抢救回的加密备份/导出能力在单表终态下不回退：归档仍为 v6、AAD 不变，
旧 v6 备份可直接恢复；同时把 core 全量测试从 T1 后的 7 个预期红灯恢复为全绿。
