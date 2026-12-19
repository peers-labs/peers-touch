# MPU-T6：Mobile 判决字段四层数据贯通（Rust→DTO→TS）

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T6",
  "workstreamId": "MPU-MOBILE",
  "title": "Mobile Tauri DTO 与 TS 类型/映射补齐 delivery_state/last_error_code/attempt_count/next_attempt，使判决数据到达前端但不改 UI",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "mpu-j06-mobile-verdict-data",
  "closureId": "mpu-t6-mobile-verdict-data",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/mobile/src-tauri/src/messaging/commands.rs",
    "apps/mobile/src-tauri/src/messaging/adapter.rs",
    "apps/mobile/src"
  ],
  "readSet": [
    "packages/messaging-core/src/contracts/mod.rs",
    "apps/desktop/src-tauri/src/messaging/store.rs"
  ],
  "budgets": { "focusedCheckSeconds": 1800, "functionalRunSeconds": 300, "cleanupSeconds": 200 },
  "checks": [
    { "id": "mpu-t6-rust-tests", "command": "bash -lc 'cd apps/mobile/src-tauri && cargo test --lib messaging::'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t6-ts-typecheck", "command": "bash -lc 'cd apps/mobile && pnpm exec tsc --noEmit'", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "Mobile 消息 DTO（commands.rs 判决/消息序列化结构）携带 delivery_state、last_error_code、attempt_count、next_attempt_at_unix_ms，来源为单表统一行，字段命名与 Desktop DTO 对齐",
    "mobile TS 消息类型与映射（mobileCommands 等）声明并透传这些字段，无 any、无写死 None/空串",
    "Rust 序列化测试与 TS 类型检查通过；既有消费方在字段缺失时的兜底语义不破坏",
    "本切片不新增/修改任何用户可见文案与组件渲染（UI 归 T7）"
  ],
  "failureBehavior": [
    "不在本切片做 UI 文案/样式（T7 经原型门禁）",
    "不改 Desktop 既有 DTO（除非发现命名必须统一，且需在切片说明）",
    "不引入 mock 数据"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

判决数据在 Mobile 到达前端边界：UI 能否展示只取决于 T7 的确认与接线，数据层不再是缺口，
避免“内核有值、界面拿不到”的老问题。
