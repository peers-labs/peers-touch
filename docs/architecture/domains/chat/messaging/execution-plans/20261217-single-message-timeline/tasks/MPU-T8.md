# MPU-T8：统一排序对等与双端 exact-source Journey 证据

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T8",
  "workstreamId": "MPU-PROOF",
  "title": "用真实 SQLite 生命周期/排序对等测试与 Desktop/Mobile exact-source 原生 Journey 证明单表主链路，绑定当前 commit/工作区摘要",
  "workClass": "infrastructure",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "mpu-j08-unified-order-journey",
  "closureId": "mpu-t8-unified-order-journey",
  "runtimeClass": "source-only",
  "writeSet": [
    "packages/messaging-core/tests/single_timeline_lifecycle.rs",
    "tooling/acceptance"
  ],
  "readSet": [
    "tooling/acceptance/closures",
    "docs/architecture/domains/chat/messaging/projection-read-kernel.md"
  ],
  "budgets": { "focusedCheckSeconds": 3000, "functionalRunSeconds": 3600, "cleanupSeconds": 900 },
  "checks": [
    { "id": "mpu-t8-lifecycle-functional", "command": "bash -lc 'cd packages/messaging-core && cargo test --features native-sqlite --test single_timeline_lifecycle'", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "mpu-t8-desktop-suite", "command": "bash -lc 'cd apps/desktop/src-tauri && cargo test --bin peers-touch-desktop messaging::'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t8-mobile-suite", "command": "bash -lc 'cd apps/mobile/src-tauri && cargo test --lib messaging::'", "verificationClass": "SOURCE_CHECK" }
  ],
  "doneWhen": [
    "生命周期 FUNCTIONAL_CHECK 覆盖：准入在途行→提交提升为同一行→判决/回执更新→失败重试→终态；并断言统一排序在混合 committed/本地时间下两端期望顺序一致（含旧 Mobile pending 分组场景被对齐为交错）",
    "排序对等用例同时构造 Desktop 交错期望与 Mobile 旧分组反例，证明新单表顺序是唯一且确定的",
    "基于当前源码构建的 Desktop 与 Mobile 验收客户端 + 真实 Station（显式选择的评审非 stable Profile）跑聚焦 Journey：发送、提交单勾/判决、断站重试/失败、编辑/撤回、搜索、话题线程；接收机可见断言",
    "每条证据绑定 commit 与工作区 digest，记录运行模式 DEVELOPMENT_ITERATION/CLOSURE；环境/前台/设备不可用时如实记 BLOCKED/UNPROVEN，不伪造 PASS",
    "原生验证后清理本任务拥有的临时资源；不删除暖机模拟器/他任务资源"
  ],
  "failureBehavior": [
    "不把 Rust 单测等同原生 Journey；原生未跑则 O09 保持 UNPROVEN",
    "不运行 FULL_RELEASE/全量 Acceptance（需用户显式要求）",
    "不通过弱化断言或注入合成事件来换取 Gate 通过"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

终态在真实运行时成立的证据闭包：数据内核有可重复的功能测试，双端在真实客户端+Station
上走过主链路；所有结论可追溯到当前源码身份。
