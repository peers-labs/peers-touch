# MPU 单时间线表统一：执行前后效果对比

> **Plan**: `MPU-20261217`
> **用途**: 实施前确认预期效果，实施后只按当前源码证据（聚焦检查 + 切片 FUNCTIONAL_CHECK + 双端 exact-source Journey）回填。
> **当前阶段**: 计划冻结待评审；MPU-O01–O10 全部 `UNPROVEN`。设计评审结论、命令退出码与模型自述均不得回填 PASS。

## Outcome Comparison Contract

```json
{
  "kind": "peers-touch-outcome-comparison-contract",
  "schemaVersion": 1,
  "planId": "MPU-20261217",
  "plannedSectionDigest": "sha256:4728d064b9bb13a474be6ad1bd723d62b0feb836f3864013b2caba63ff30343a",
  "criteria": [
    { "id": "MPU-O01", "dimension": "user-experience", "title": "Mobile 用户能看到诚实的发送/重试/失败/送达判决并可手动重试，文案本地化", "taskIds": ["MPU-T6", "MPU-T7"], "gateIds": [] },
    { "id": "MPU-O02", "dimension": "user-experience", "title": "Desktop 与 Mobile 时间线顺序语义一致（时间交错+确定性 tiebreak），待发行位置稳定不分组跳变", "taskIds": ["MPU-T3", "MPU-T4", "MPU-T8"], "gateIds": [] },
    { "id": "MPU-O03", "dimension": "product-capability", "title": "单表完整支撑发送准入→提交→判决→重试→编辑/撤回/审核/隐藏/话题/搜索/保留清理主链路不回归", "taskIds": ["MPU-T2", "MPU-T3", "MPU-T4", "MPU-T8"], "gateIds": [] },
    { "id": "MPU-O04", "dimension": "architecture", "title": "消息内容唯一真源为 messaging_messages，UNION/pending_rank/双 mapper/端侧归并删除，传输台账独立", "taskIds": ["MPU-T1", "MPU-T2", "MPU-T3", "MPU-T4", "MPU-T9"], "gateIds": [] },
    { "id": "MPU-O05", "dimension": "technology", "title": "20261029→20261217 事务内重建/回填/对账/FTS 重建正确、幂等、失败回滚，迁移前快照，全新安装为终态", "taskIds": ["MPU-T1"], "gateIds": [] },
    { "id": "MPU-O06", "dimension": "technology", "title": "加密备份保持归档格式 v6/AAD 不变，权威历史改从单表导出且现有 v6 归档可恢复；在途行按既定边界不进备份", "taskIds": ["MPU-T5"], "gateIds": [] },
    { "id": "MPU-O07", "dimension": "technology", "title": "Mobile 判决字段四层贯通 Rust 行→Tauri DTO→TS 类型/映射，不依赖 UI 即可用", "taskIds": ["MPU-T6"], "gateIds": [] },
    { "id": "MPU-O08", "dimension": "quality-operations", "title": "每个切片有聚焦检查，迁移/合并/顺序关键不变量有真实 SQLite 测试，planctl 与架构治理门通过", "taskIds": ["MPU-T1", "MPU-T2", "MPU-T3", "MPU-T4", "MPU-T5", "MPU-T6", "MPU-T7", "MPU-T8", "MPU-T9"], "gateIds": [] },
    { "id": "MPU-O09", "dimension": "quality-operations", "title": "双端 exact-source 原生 Journey 覆盖在途/提交/判决/重试/撤回编辑/搜索线程并 FUNCTIONAL_PASS，绑定源码摘要", "taskIds": ["MPU-T8"], "gateIds": [] },
    { "id": "MPU-O10", "dimension": "quality-operations", "title": "知识 invariant/模块 README/导航/独立评审/结果回填与单向迁移回滚说明齐备，无陈旧双表文档", "taskIds": ["MPU-T9"], "gateIds": [] }
  ]
}
```

## Planned Outcome Comparison

### MPU-O01：Mobile 判决对用户诚实可见

- Before：Mobile 时间线用纯 SQL 把 pending 分组，判决字段在 Rust→DTO 处写死/不透传，
  用户看不到 `last_error_code` 与准确失败原因，重试反馈弱于 Desktop。
- Target：T6 先让 `delivery_state/last_error_code/attempt` 到达 TS；T7 经原型确认后
  以统一组件与中英 i18n 呈现 queued/retry/submitted/delivered/read/failed-terminal 与
  手动重试，文案与 Desktop 同义、同设计语言。
- Expected effect：Mobile 用户能区分“仍在重试”与“终态失败”，并据原因行动。
- Non-claim：不新增投递保证；T7 未经原型确认前不上线文案，数据层先行。

### MPU-O02：双端时间线顺序一致

- Before：Desktop 用 `merge_message_projection_rows` 按时间交错，Mobile 用
  `ORDER BY pending_rank` 把待发分组，长期卡住的待发行在两端位置语义不同。
- Target：统一为单表 `COALESCE(committed_at,created_at)` 时间序 + 确定性 tiebreak，
  删除端侧归并与 pending_rank；两端对同一数据集给出相同相对顺序。
- Expected effect：消除顺序分叉这一整类 bug；待发消息按真实时间落在应在位置。
- Non-claim：不改变消息内容或已读语义；这是一处已记录的可观察顺序对齐。

### MPU-O03：单表支撑全部消息生命周期

- Before：一条消息的内容分散在 pending 与 projections，靠 UNION 拼回；编辑/撤回/审核/
  搜索/话题/保留清理要同时理解两套列。
- Target：准入、提交提升、判决更新、重试、编辑、撤回、审核、隐藏、话题、FTS 搜索、
  保留期清理全部在 `messaging_messages` 上闭合，富化表（附件/回执/反应/pin）不变。
- Expected effect：任何消息字段只在一处读写，新增字段不再需要双写双映射。
- Non-claim：不重写加密/MLS 内容本身，不改 Station。

### MPU-O04：唯一内容真源与分层清晰

- Before：列契约虽已在 PR #93 收敛到 core mapper，但 SQL 外壳与写路径仍双端重复，
  物理双表仍在。
- Target：物理单表 + core 统一行契约/状态归一/查询构造；两端只剩连接、富化、DTO、UI；
  outbox/attempts/send_intents/delivery_devices 明确为独立传输/判决台账。
- Expected effect：结构上不可再产生“两套近似内容表漂移”；依赖方向可被治理检查。
- Non-claim：不把传输台账并入内容表。

### MPU-O05：旧库迁移正确且可回滚

- Before：schema 仅支持 additive 列迁移，baseline 不符即要求 reset；没有破坏性表重建。
- Target：`20261029→20261217` 单事务重建，权威行+在途行正确合并，索引/FTS 重建，
  COUNT/摘要对账失败即回滚；全新安装即终态；迁移前 `.bak` 快照。
- Expected effect：开发/测试机与用户本机升级后消息不丢、在途消息继续可重试。
- Non-claim：迁移单向；旧二进制不能读新库，回滚靠快照/加密备份（如实告知）。

### MPU-O06：加密备份跨版本可恢复且格式/AAD 不回退

- Before：恢复逻辑直接读旧 projection 并回插，表一旦删除，旧 v6 备份恢复会失败；
  归档格式真实版本是 v6 且 AAD 绑定 format_version。
- Target：归档载荷仍为 v6、`codec.rs/types.rs/commit.rs` 与 AAD 不变；导出改读
  `messaging_messages` 的权威行（`event_id<>''`，延续 INNER JOIN authority 的边界），
  恢复回插新表；既有 v6 备份可直接恢复；direct_checkpoint 空态计数只计已提交行。
- Expected effect：PR #92 抢救回的加密备份能力在迁移后不回退，旧 v6 归档可在新版本恢复。
- Non-claim：在途/未提交消息按既定边界不进加密归档（本机 outbox 持有）；要跨设备带走
  在途行需另立 format v7 + AAD 轮换，不在本计划。

### MPU-O07：Mobile 判决数据四层贯通

- Before：Mobile Rust 行有状态但 DTO/TS 缺 `last_error_code` 等字段，UI 无法消费。
- Target：Rust 统一行 → Tauri DTO → TS 类型与映射完整携带判决/错误/尝试次数字段。
- Expected effect：后续 UI 与任何移动端消费者都能拿到诚实判决数据。
- Non-claim：本 criterion 不含 UI 文案上线。

### MPU-O08：每个闭包可证伪、治理可重复

- Before：迁移与双表合并这类高风险变更缺少针对旧库形态的对等测试。
- Target：T1–T9 各带聚焦检查；迁移矩阵（全新/仅 pending/仅 projection/重叠/幂等/
  失败回滚）与单表生命周期、排序对等都有真实 SQLite 测试；planctl、module governance
  通过。
- Expected effect：核心架构主张有源码级证伪手段，完成不依赖主观判断。
- Non-claim：单测不替代真实原生 Journey 与正式 Acceptance。

### MPU-O09：双端 exact-source 原生 Journey 通过

- Before：投影层只有 Rust 单测与局部原生检查，缺少迁移后完整主链路的当前源码证据。
- Target：在当前 commit/工作区摘要构建的 Desktop 与 Mobile 客户端 + 真实 Station 上，
  覆盖发送在途、提交、判决/重试、撤回/编辑、搜索/线程，接收机可见断言并 FUNCTIONAL_PASS。
- Expected effect：证明终态在真实产品运行时成立，而非仅 SQL 单测。
- Non-claim：不做 FULL_RELEASE/全量 Acceptance；环境不可用或前台受限记 BLOCKED/UNPROVEN。

### MPU-O10：知识与治理收口、回滚口径明确

- Before：双表结构与“baseline 不符即 reset”的旧口径未记录破坏性迁移与快照回滚。
- Target：新增/更新 knowledge invariant（owns 覆盖 schema/store/recovery 路径）、
  messaging README/导航、模块登记；删除/改写陈旧双表描述；独立评审问题闭环；结果区按
  证据回填。
- Expected effect：未来工程师无法绕过单表契约，且清楚迁移单向与回滚步骤。
- Non-claim：不重写历史 ADR；旧计划保留为历史记录。

## Actual Outcome Results

所有结果初始保持 `UNPROVEN`，直到对应切片在实施 worktree 的当前源码上完成聚焦检查与
exact-source Journey，并按证据回填；禁止用计划、评审结论、命令退出码或模型自述回填 PASS。

```json outcome-comparison-results
{
  "kind": "peers-touch-outcome-comparison-results",
  "schemaVersion": 1,
  "planId": "MPU-20261217",
  "sourceIdentity": "acceptance/mobile-agent-pr2-20261209@315bb6763 (messaging source digest ce5f21640885db78; post-review fixes 490f5764f/315bb6763)",
  "items": [
    { "id": "MPU-O01", "status": "PARTIAL", "actualEffect": "T7 已按 Owner 确认的原型（verdict-states.png，方案 B：accepted 单勾/delivered 双勾/read 品牌双勾）实现 Mobile 判决 UI：messageVerdict 映射 10 态、气泡 footer 元信息、气泡下 verdict 条（人话原因+重试次数/下次时间+重发，复用 retryFailedMessage）、en/zh-CN key 对齐；tsc 0，74 项 T7 测试与 222 项 chat/page vitest 通过。", "evidenceRefs": ["apps/mobile/src/features/chat/messageVerdict.ts", "apps/mobile/src/pages/chat/ChatMessagePresentation.tsx", "apps/mobile/src/pages/chat/MessageVerdictPresentation.test.tsx", ".local/reports/mpu-t7-prototype/verdict-states.png"], "deviation": "原型已经 Owner 确认；生产组件的真机/原生渲染与深色运行时效果留待 T8 Journey 目检" },
    { "id": "MPU-O02", "status": "PARTIAL", "actualEffect": "双端统一为 COALESCE(committed_at,created_at)+event_sequence tiebreak 的时间交错序，删除 pending_rank；core/双端排序相关单测通过。跨端真实客户端同数据集顺序一致的原生 Journey 尚未运行。", "evidenceRefs": ["packages/messaging-core/src/store/projection.rs", "apps/mobile/src-tauri/src/messaging/adapter.rs", "apps/desktop/src-tauri/src/messaging/store.rs"], "deviation": "源码/单测级一致已证；T8 exact-source 双端原生顺序断言 UNPROVEN" },
    { "id": "MPU-O03", "status": "PARTIAL", "actualEffect": "单表支撑准入/提升/判决/重试/编辑撤回审核隐藏/话题/搜索/清理的全部生产 SQL 已切换；desktop 全 bin 1116 通过、mobile 全 lib 471 通过、core 221 通过。Desktop 双端真实 Station 主链路已在 T8 run4 通过（见 O09）；Mobile 原生端到端未跑。", "evidenceRefs": ["apps/desktop/src-tauri/src/messaging/store.rs", "apps/mobile/src-tauri/src/messaging/adapter.rs", "packages/messaging-core/src/store/schema.rs"], "deviation": "源码级生命周期回归通过；Desktop 双端真实 Station 主链路已在 T8 run4 通过（见 MPU-O09），Mobile 原生端到端仍待跑" },
    { "id": "MPU-O04", "status": "PASS", "actualEffect": "全仓 grep 显示 apps/mobile 与 packages/messaging-core 生产代码零旧表引用；desktop 仅余一处解释性注释；UNION/pending_rank/端侧归并已删除；具名 mapper 与传输台账独立。module-governance validate ok。", "evidenceRefs": ["packages/messaging-core/src/store/projection.rs", "tooling/scripts/architecture/module-governance.mjs"], "deviation": "无" },
    { "id": "MPU-O05", "status": "PASS", "actualEffect": "baseline 20261217 单事务重建迁移（权威回填/在途合并/FTS 重建/COUNT 对账/baseline 表重建）由真实 rusqlite 矩阵测试覆盖全新/仅 pending/仅 projection/重叠/幂等/编辑优先/撤回排除/对账失败回滚，以及**临时文件库 + VACUUM INTO 快照 + 重开持久化**，共 4 项集成测试通过；core lib 221 通过。App 层 VACUUM 快照已接线但未在真实 SQLCipher 20261029 库实跑。", "evidenceRefs": ["packages/messaging-core/src/store/schema.rs", "packages/messaging-core/tests/single_timeline_migration.rs"], "deviation": "迁移 SQL 正确性已证；真实加密库快照/迁移的真机运行时验证待 T8" },
    { "id": "MPU-O06", "status": "PASS", "actualEffect": "恢复导出/回插/redaction/direct_checkpoint 全部改指单表，归档格式仍 v6、codec/types/commit 与 AAD 未改；空 reply/thread 以 NULLIF 保持 v6 显式 null；core recovery 与 checkpoint 测试全绿（含原 7 个红测转绿）。", "evidenceRefs": ["packages/messaging-core/src/recovery/sqlite.rs", "packages/messaging-core/src/store/direct_checkpoint.rs"], "deviation": "在途行按既定边界不进归档；v7 需求另案" },
    { "id": "MPU-O07", "status": "PASS", "actualEffect": "core mapper 可选读取三项传输字段（0/空归一为 None），mobile history/summary/thread/search 四路一致暴露；Rust DTO 与 mobileCommands TS 类型贯通；mobile tsc 无错误。", "evidenceRefs": ["apps/mobile/src-tauri/src/messaging/commands.rs", "apps/mobile/src/services/mobileCommands.ts", "packages/messaging-core/src/store/projection.rs"], "deviation": "无" },
    { "id": "MPU-O08", "status": "PASS", "actualEffect": "聚焦与全量检查：core lib 221 + 集成目标全过（迁移套件 4）；desktop bin 在 --test-threads=4 下 1117 全过/0 失败（默认高并行时 2 个 executor-worker 时序测试 flaky，隔离各跑两次均过）、messaging 163、search 32、tsc 0、游标 vitest 110；mobile lib 471、messaging 127、acceptance-harness 138、tsc 0；planctl v2 validate ok；module-governance ok；document-index --check current。", "evidenceRefs": ["packages/messaging-core/tests/single_timeline_migration.rs", "apps/desktop/src-tauri/src/messaging/store.rs", "apps/mobile/src-tauri/src/messaging/adapter.rs", "apps/desktop/src/services/im-service.test.ts"], "deviation": "terminal_artifact_bulk_http_delay 与 cancellation_closes_input... 为既有负载/时序敏感测试（均在未改动的 desktop_executor_worker），隔离与降并行全绿，与本变更无关" },
    { "id": "MPU-O09", "status": "PARTIAL", "actualEffect": "已在当前源合并提交 bdb85fbee（MPU 522bc4796 + central/master）构建 acceptance-webdriver 原生二进制并部署同 commit 的 chat-native-disposable Station（10.37.94.156:18132，/app-meta/version=bdb85fbee），经 canonical acceptance-run 跑 chat-native-single-station-two-client-e2e（runId 20261217T145642678509Z-7fa95309034afce1cef0a5fa5de84ab4）。该 run 33/33 条显式断言通过：alice_to_bob/bob_to_alice 的 message_clear、plaintext、delivered 各 3 条，auth_reload_restores_compact_native_window、source_build_runtime_identity、native_runtime、actor_isolation，以及 676–1360 多宽度 profile 分隔线/关闭/composer 断言；截图可见双端消息与送达勾号正确渲染（.local/reports/mpu-t8-native-20261217/run4-evidence/alice-conversation-render.png）。门整体 completionStatus=PARTIAL，唯一未竟项是附加的 direct.details_boundary 在打开动画未收敛时的过程性几何交叉校验抛 GateError（非消息链路、MPU 未改 DetailPanel；非干扰指标 frontmostPid/键盘焦点哈希前后一致）。该 GATE_TIMING 竞态已在 PR#95 c4ef7730c 修复为‘可见+在界对齐+连续两样本几何一致’的契约静止等待，新增 3 个单测、该文件 9/9 通过；修复后的整门原生复跑因本机高负载（TRAE/WindowServer/Chrome）与 D22 人工焦点基线抖动（run5 owned-stop）留待安静/isolated 窗口。Mobile 原生与真机 SQLCipher 20261029 迁移仍未跑。", "evidenceRefs": [".local/reports/mpu-t8-native-20261217/run4-evidence/run4-result.json", ".local/reports/mpu-t8-native-20261217/run4-evidence/gate-report.json", ".local/reports/mpu-t8-native-20261217/run4-evidence/alice-conversation-render.png", "tooling/acceptance/gates/chat/detail_panel_boundary.py"], "deviation": "Desktop 双端消息主链路 exact-source FUNCTIONAL_PASS 已证；PR#95 c4ef7730c 的静止等待在 run9（runId 20261217T162234775554Z）如实超时，暴露更深一层、确定性的详情面板几何问题：1200px 视口下 [data-chat-detail-panel=open] 右缘约 1516–1596（超出 innerWidth，pane 右缘仅 308），多次 run 位置变化，疑似合并 master 后桌面聊天布局最小内容宽度/响应式溢出或 WebDriver 逻辑尺寸契约，需在低负载安静宿主做对照并由 UI owner 按原型流程裁决；这是独立于 MPU 的 UI 布局/门禁契约问题，未放宽任何断言。随后已把探针正式迁移到 ChatLeafSurface 契约（target `[data-drawer-leaf][data-leaf-kind=detail]`、自检 1280 逻辑视口、停靠+几何稳定、保留四带像素强度），单测 9/9、静态闭包门 109/109，提交于 PR#95 d9ceac9a9。run10–13 在应用该迁移后仍未能到达详情步：连续卡在更早的 auth-reload，且失败客户端在 Alice/Bob 间漂移，失败截图为应用 boot 错误屏 “Failed to start — application could not finish starting”；同一 acceptance 二进制在傍晚 run4 曾通过双端认证，判定为连续 13 轮高压 GUI 运行后宿主/WindowServer 渲染器退化的环境问题（非探针、非 MPU）。整门绿色复跑、T7/ui1 原生目检、Mobile 与 SQLCipher 真机迁移仍 UNPROVEN，建议重启/安静宿主后单命令复跑，不用单测冒充" },
    { "id": "MPU-O10", "status": "PASS", "actualEffect": "新增 messaging-single-timeline-table invariant 并登记知识索引；messaging README 与架构 document-index 已更新；独立集成复审结论为有条件通过，3 个 MAJOR（Mobile 重准备降级守卫、Desktop 搜索时间键、内容摘要对账+回滚测试）与快照 MINOR 已全部修复并新增回归测试；结果区按证据回填，planctl validate 通过。", "evidenceRefs": ["docs/knowledge/invariants/messaging-single-timeline-table.md", "docs/knowledge/README.md", "docs/architecture/domains/chat/messaging/README.md", "packages/messaging-core/tests/single_timeline_migration.rs"], "deviation": "T8 原生 Journey 与 T7 UI 仍为独立门禁，不影响治理/复审收口" }
  ]
}
```
