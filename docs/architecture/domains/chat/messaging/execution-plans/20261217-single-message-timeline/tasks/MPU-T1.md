# MPU-T1：终态 schema、baseline 20261217 与旧库重建迁移内核

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T1",
  "workstreamId": "MPU-CORE",
  "title": "在 messaging-core 定义 messaging_messages 终态 DDL/索引、新 baseline 20261217，实现 20261029→20261217 单事务重建/回填/对账/FTS 重建与 normalize_delivery_state",
  "workClass": "infrastructure",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "mpu-j01-schema-migration",
  "closureId": "mpu-t1-schema-migration",
  "runtimeClass": "source-only",
  "writeSet": [
    "packages/messaging-core/src/store/schema.rs",
    "packages/messaging-core/src/store/projection.rs",
    "packages/messaging-core/src/store/mod.rs",
    "packages/messaging-core/tests/single_timeline_migration.rs"
  ],
  "readSet": [
    "docs/architecture/domains/chat/messaging/projection-read-kernel.md",
    "packages/messaging-core/src/store/schema.rs",
    "apps/desktop/src-tauri/src/messaging/store.rs",
    "apps/mobile/src-tauri/src/messaging/adapter.rs"
  ],
  "budgets": { "focusedCheckSeconds": 1800, "functionalRunSeconds": 600, "cleanupSeconds": 300 },
  "checks": [
    { "id": "mpu-t1-schema-unit", "command": "bash -lc 'cd packages/messaging-core && cargo test --features native-sqlite schema::'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t1-migration-matrix", "command": "bash -lc 'cd packages/messaging-core && cargo test --features native-sqlite --test single_timeline_migration'", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "mpu-t1-mp-d33-static-gate", "command": "bash -lc 'python3 -m pytest tooling/acceptance/gates/chat/native_product_closure_static_test.py -k mp_d33 -q'", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "mpu-t1-fmt", "command": "bash -lc 'cd packages/messaging-core && cargo fmt -- --check'", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "MESSAGING_SCHEMA_SQL 改为创建 messaging_messages（列契约见设计 §11.1）与全部既有独立表，全新安装不再创建 messaging_pending_messages/messaging_message_projections，baseline identity=20261217",
    "ensure_messaging_schema 读取并分支处理 identity：20261217 校验通过；20261029 先补 additive 列再在单事务内执行重建迁移；未知 identity 维持 fail-closed reset 错误",
    "迁移按 §11.5 执行：建新表→projection 权威行回填（COALESCE 可空列为空串、created_at=committed_at）→pending-only 行插入→重叠行仅关联 UPDATE 传输列且权威态优先→建索引→按在线口径重建 FTS（COALESCE(edited_text,plaintext) 且排除 retracted/hidden/moderated）→COUNT 对账→DROP 两旧表→重建 baseline 表（v2+CHECK，不能 UPDATE identity）；任一步失败 ROLLBACK",
    "先审计两表全部 state/delivery_state 字面量（含真实持久态 draft），再实现纯函数 normalize_delivery_state；未知标签原样保留不臆造",
    "合成旧库测试 + 真实 rusqlite 集成测试覆盖：全新安装、仅 pending、仅 projection、两表重叠、幂等重跑、对账失败回滚、FTS 编辑优先/撤回排除/可搜索；MP-D33 静态门断言新索引名并通过"
  ],
  "failureBehavior": [
    "本切片只改 core schema/迁移与纯函数；core 全量 lib 中 recovery/direct_checkpoint 的 7 个旧表测试在 T5 切换前保持红（已在计划 DAG 显式认领，T5 紧接 T1）",
    "不切换 Desktop/Mobile 的 SQL 调用（T3/T4）；不实现 App 层 .bak 快照（T3/T4 在调用 ensure 前接入，本切片提供 identity 检测）",
    "不改 recovery/sqlite.rs 备份映射（T5）；不升级归档格式/AAD（T5 保持 v6）"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

数据地基闭合：任何旧形态本地库都能被确定性、可回滚地提升到单表终态，且全新安装即终态；
迁移正确性由真实 SQLite 矩阵测试证伪，为 T2–T5 提供唯一 schema。
