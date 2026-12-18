# Conversation Message Projection Read Kernel

> **Status**: `proposed`（待架构评审 / owner 批准，尚未实现）
> **Created**: 2026-12-17 | **Rev**: 2（经独立评审 + 逐行核验，修正列形状与顺序语义）
> **Owner**: Messaging Platform Team（Desktop + Mobile 共享内核）
> **Layer**: `docs/architecture/domains/chat/messaging`
> **Related**: [`design.md`](./design.md), [`data-model.md`](./data-model.md), [`module-layout.md`](./module-layout.md), [`integration.md`](./integration.md), [`decisions.md`](./decisions.md)
> **Scope class**: pure infrastructure refactor（读路径收敛，无 schema / wire 变更）

---

## 0. 一句话结论

Desktop 与 Mobile 已经共用同一份 SQLite schema 与同一个契约结构体
`ConversationMessageProjection`，但"权威投影 + 本机 pending 合并成时间线"的
**SQL 列契约、按列序号映射、归并排序**仍在两端各写一遍，且已经出现字段漂移
（Mobile 把 `last_error_code` 等判决字段硬编码为 `None`）。建议把这三层纯逻辑
下沉到 `messaging-core`（`native-sqlite` feature 下），以**具名列 + 单一映射器 +
纯归并函数**收敛；各端保留连接、分页/过滤策略与富化。**不做**单表合并、不改表结构。

---

## 1. 证据账本（Evidence Ledger）

| Claim | Class | Evidence | 置信度 | 缺失证明 |
| --- | --- | --- | --- | --- |
| 两端共用同一 schema/迁移 | `verified_fact` | 两端均调 `messaging_core::store::ensure_messaging_schema`；`packages/messaging-core/src/store/schema.rs` 定义 `messaging_message_projections` / `messaging_pending_messages` | 高 | — |
| 两端目标类型是同一个 core 契约 | `verified_fact` | `messaging-core/src/contracts/mod.rs` 的 `ConversationMessageProjection`（已含 `last_error_code/attempt_count/next_attempt_at/required_device_count/delivered_device_count`）；Desktop `store.rs:45-48` re-export，Mobile `commands.rs` 使用 core 类型 | 高 | — |
| 两端都启用 core 的 `native-sqlite` | `verified_fact` | `apps/desktop/src-tauri/Cargo.toml:70`、`apps/mobile/src-tauri/Cargo.toml:25` 均 `features=["native-sqlite"]`；core `Cargo.toml:8,27` 提供 optional rusqlite(sqlcipher) | 高 | — |
| UNION 合并查询大量重复 | `verified_fact` | `grep UNION`：Desktop `messaging/store.rs` 15 处；Mobile `messaging/adapter.rs` 18 处 + `adapter/attachment_stages.rs` 1 处 | 高 | 逐函数语义差异未全量归档 |
| 映射按列序号、脆弱 | `verified_fact` | Desktop `map_conversation_message_projection`（`store.rs:791-824`，19 列 `row.get(0..18)`）与 `conversation_message_projection_from_row`（`store.rs:860-898`，17 列 `row.get(0..16)`）；Mobile `conversation_message_from_row` + `CONVERSATION_MESSAGE_ROWS`（`adapter.rs:2075-2104`，位置映射，`last_error_code` 硬编码 `None`） | 高 | — |
| 实际存在**三套行形状**（修正初版"两套"） | `verified_fact` | ① **UNION 时间线形状**：Desktop `store.rs:3697-3742` 为 18 列（含 `hidden_for_actor`@13、`moderated`@14、`reason`@15、`mentions_json`@16、`pending_rank`@17），结果列名是 `delivery_state`/`committed_at_unix_ms`；Mobile `adapter.rs:2075-2104` 同构但 17 列（**无 mentions_json**，`pending_rank`@16），并多一个 `NOT EXISTS attachment_drafts` 过滤。② **判决分页形状**：`map_conversation_message_projection` 喂的是分页路径两条**独立非 UNION** 查询（`store.rs:3861/3899` 一带），19 列、列序不同（判决字段在 13-17、mentions@18），字面列无别名，硬编码 `moderated=false` 且**不做脱敏**。③ **窄搜索形状**：Mobile 搜索窄查询（`adapter.rs:5033-5057`）只取少数字段 | 高 | 全部调用点的逐列清单需在执行计划阶段补齐 |
| UNION 列名取首 SELECT，别名易错 | `verified_fact` | SQLite UNION 结果列名来自第一个 SELECT；当前 SQL 已用规范名 `delivery_state/committed_at_unix_ms`，但 Rust 结构体字段叫 `state/timestamp_unix_ms`。若新 mapper 按 `state` 取名而 SQL 无别名，会 `InvalidColumn` | 高 | — |
| 归并语义两端不同，不能强行统一 | `verified_fact` | Desktop `merge_message_projection_rows`（`store.rs:826-858`）做 committed/event_sequence 与 pending/timestamp 的**时间交错**，且 `OrderedMessageProjection` trait 为端私有、有多个 impl（含 ThreadReply，`store.rs:751-789`）；Mobile **无交错归并**，纯 SQL `ORDER BY pending_rank…`（committed 全在前、pending 在后，`adapter.rs` 约 4853）；Desktop 分页路径也不调 merge（`store.rs:3962` 一带 extend） | 高 | Mobile 是否需要交错属产品行为决策 |
| core repository trait 不含消息投影读 | `verified_fact` | `store/repository.rs` 仅 `DirectOutbound/Mls*/MessagingRepository` 等写/出站 trait，无 `ConversationMessageProjection` 列表读、无 Row mapper | 高 | — |
| 字段漂移已造成产品差异 | `verified_fact` | Mobile 投影不渲染 sender verdict（`last_error_code=None`），与 Desktop 完整判决管道不一致；本轮 v1 终态化只能在 Mobile 复用通用失败 UI | 高 | Mobile 具体原因文案仍未贯通（另立范围） |
| 单表（WhatsApp/Signal 式）更彻底 | `proposal` | 可消除 UNION/双 schema，但需数据迁移与双端对账，属另一量级重构 | 中 | 需独立架构评审与迁移方案 |

---

## 2. 问题陈述（已验证，非假设）

1. **列契约双写、位置映射脆弱**：UNION 两分支必须列数/顺序/类型严格对位；中间
   插入一列会让后续所有 `row.get(n)` 静默错位。本轮给 Mobile 贯通错误码即需同步
   多条 UNION 与全部序号，成本即来源于此。
2. **同一实体两套近似 schema 的读模型漂移**：pending 与 projection 字段近似重复，
   新增字段要改两张表的查询、N 个 UNION 分支、两套 mapper。
3. **纯逻辑本可共享却各写一遍**：行映射、脱敏、committed/pending 交错归并都是
   平台无关的纯逻辑，却分别存在于 Desktop/Mobile，行为可能随演进而分叉。
4. **判决事实采集后被丢弃**：pending 表有 `last_error_code`，Mobile mapper 写死
   `None`，导致"协议版本不兼容"这类终态原因无法在 Mobile 显示。

> 说明：UNION 本身不是反模式。在"本地 outbox + 权威事件投影"的 CQRS 分离下，
> 用 UNION 合并乐观行与权威行是合理手段；要修的是**列契约与映射的重复/脆弱**，
> 而不是强行消灭 UNION。

---

## 3. 范围与非范围

### In scope

- 在 `messaging-core`（`native-sqlite`）新增**消息投影读内核**：
  1. 两端同构的 **UNION 时间线 CTE 片段**（具名输出列，`mentions_json` 作为可选列，
     Mobile 的 `attachment_drafts` 过滤留在端侧外层）；
  2. 按**列名**读取的 mapper，区分 `union_timeline`（含脱敏 + rank）与
     `verdict_page`（分页判决形状）两套；对可选列用 `column_index` 探测而非硬性缺失报错；
  3. （可选、独立步骤）把 Desktop 的交错归并纯函数与其 `OrderedMessageProjection`
     trait 下沉 core；**不改变 Mobile 的纯 SQL 排序语义**，也不接入 Desktop 分页路径。
- Desktop、Mobile 的现有读取函数改为复用该内核；删除端侧重复 mapper 与重复列清单。
- 用**对等/黄金测试**保证迁移前后映射结果一致；Mobile 由此真实读出
  `last_error_code` 等字段（仅 Rust 契约层；DTO/TS/UI 贯通见 Non-goals 与决策点）。

### Non-goals（本次不做）

- **不合并** `messaging_pending_messages` 与 `messaging_message_projections`
  单表，不做 schema 迁移（见 ADR-3，列为未来独立提案）。
- 不统一两端的分页/水位/retention/thread/搜索 WHERE 与 ORDER/LIMIT 策略
  （Desktop 有分页水位，Mobile 较简单；强制收敛风险高）。
- 不迁移附件/表情/已读/置顶/Reaction 的二次富化（各端数据来源与性能策略不同）。
- 不做 Mobile 的判决原因 **UI 文案/渲染**贯通（只保证字段到达 DTO/契约层；
  前端展示另立任务，需走 UI 原型确认门禁）。
- 不改 Station、proto、wire 版本与加密。

---

## 4. 目标所有权与边界（Sources of Truth）

| 状态/逻辑 | 唯一 owner（目标） | 说明 |
| --- | --- | --- |
| 表结构/迁移 | `messaging-core::store::schema` | 已是单一真源，本次不动 |
| 投影**列契约**与 SQL 列名 | `messaging-core::store::projection`（新） | 权威/时间线两套命名列 |
| Row→`ConversationMessageProjection` 映射 + 脱敏 | `messaging-core::store::projection` | 按列名，单一实现 |
| committed/pending 归并排序 | `messaging-core::store::projection`（纯函数） | 无 IO，可单测 |
| 连接/事务、WHERE/分页/排序/LIMIT | 各端 `MessagingStore` / Mobile adapter | 平台策略保留 |
| 附件/反应/已读/置顶富化 | 各端 | 保留 |
| `ConversationMessageProjection` 契约 | `messaging-core::contracts` | 已共享，本次不扩字段（如确需新增，先改契约） |
| Tauri DTO / TS 类型 / UI 判决展示 | Desktop/Mobile 各自 | 不进 core |

### 允许 / 禁止的依赖关系

- 允许：`apps/*/src-tauri → messaging-core`（已有 path 依赖）；core 在
  `native-sqlite` 下依赖 `rusqlite`。
- 禁止：`messaging-core` 依赖任何 Tauri / serde DTO / 平台 UI / 端侧 store；
  core 不得拥有分页策略或发起网络；端侧不得再保留第二份位置映射器或列序号清单。
- `native-sqlite` 关闭的消费者（如纯 wasm/其他工具）不受影响，新模块用 feature 门控。

---

## 5. 目标契约（提案）

新增 `packages/messaging-core/src/store/projection.rs`（`#[cfg(feature="native-sqlite")]`）
与 `projection/` 子模块（若体量需要）。

### 5.1 调用点列形状清单（执行计划第一步必须补齐）

实现前先产出"每个读取函数 → SQL 形状 → 列序/别名 → mapper"的对照表，至少覆盖：
Desktop `conversation_message_projections`（`store.rs:3687`，UNION 18 列）、
`conversation_message_page`（`:3828`，判决分页 19 列，两条非 UNION 查询）、
`:3775` 单条、`:4048`/`:4282`、`service_messages_for_conversation`（`:7538`）；
Mobile `CONVERSATION_MESSAGE_ROWS`（`adapter.rs:2075`，17 列）、分页/摘要/搜索
（`adapter.rs:4853`、`:5033-5057` 等）。窄搜索形状**不纳入**统一宽 mapper。

### 5.2 具名列契约与可选列规则

- 规范输出名沿用 SQL 既有名：`delivery_state`、`committed_at_unix_ms`
  （不是 Rust 字段名 `state/timestamp_unix_ms`），UNION 两个分支都显式 `AS` 这些别名。
- 定义**必需列**（mapper 缺列即 `rusqlite::Error`，fail-closed）与**可选列**
  （`mentions_json`、`verdict_*`、`pending_rank`、`hidden_for_actor`）。
- core 提供 `get_optional<T>(row, name)`：先 `row.column_index(name)` 判定存在再取，
  避免单一宽 mapper 被迫加宽窄查询；但每个 mapper 只声明它支持的形状，不用布尔开关。
- 新增字段 = 只改一处列片段 + 对应 mapper + 契约，编译器/对等测试兜底。

### 5.3 Mapper（按形状显式拆分）

- `map_union_timeline_row(row)`：对应 ① UNION 形状；读 `hidden_for_actor/moderated/
  reason`，执行撤回/审核脱敏（只清 `plaintext`/`edited_text`；**`mentions_json`
  按现状原样保留**，评审已核实 `store.rs:14434` 与 `:822/896`），读可选 `pending_rank`。
- `map_verdict_page_row(row)`：对应 ② 分页判决形状；读 `attempt_count/next_attempt_at/
  last_error_code/required_device_count/delivered_device_count`；该形状现状不脱敏，
  迁移时保持其既有语义（是否补脱敏另记为独立缺陷，不在本次悄悄改变）。
- Mobile 的 17 列 UNION 复用 `map_union_timeline_row`（mentions 缺列走可选）。

### 5.4 归并纯函数（独立可选步骤）

- 仅当需要在 core 复用 Desktop 交错归并时，把 `OrderedMessageProjection` trait 与
  `merge_message_projection_rows` 平移到 core，并把 `expect` 改为无 panic 处理；
  Desktop 多个 impl（含 ThreadReply）改为实现 core trait。
- **Mobile 不接入**：它维持 SQL 排序（committed/pending 分组）。是否要让 Mobile
  也时间交错是产品行为问题，需另评，不在本重构默认改变。

### 5.5 与端侧查询的接缝

core 提供列片段/CTE 常量与 mapper，不强制整条 SQL：

```text
TIMELINE_UNION_CTE_SQL      -- 两端同构 CTE（mentions 列由 feature/参数决定是否输出）
timeline_output_columns()   -- 外层 SELECT 的具名输出列
map_union_timeline_row / map_verdict_page_row
```

端侧在外层追加自己的 `WHERE/ORDER/LIMIT` 与 Mobile 的 `attachment_drafts` 过滤。
是否进一步共享整页读取方法 + `ProjectionQuery` 参数对象，留待 ADR-2。

---

## 6. 长期目标与 ADR 的关系（不是三选一，是同一方向的三级台阶）

> 澄清：ADR-1 / ADR-2 / ADR-3 **互不对斥，也不是三选一**。它们是"读模型收敛"
> 这一条路上**由浅到深、风险递增**的三个层级；终态会同时拥有三者的收益。
> 真正需要拍板的只有一个方向性选择（§6.4）：**物理上是否收敛成单时间线表**。
>
> **Owner 决策（2026-12-17）**：不再把 1→2→3 拆成多次独立落地（避免"永远在
> 过渡态"的半途而废）。**直接按 ADR-3 终态安排，ADR-2 的查询构造收敛被吸收为
> 同一计划内的任务**，用一个冻结 Plan Version 贯通 schema 迁移、双端读写切换、
> 备份恢复、Mobile 判决全链路与原生验收。计划见
> `execution-plans/20261217-single-message-timeline/plan.md`。具体目标表结构与
> 迁移/回滚设计见本文 §11。

### 6.1 阶梯总览

```text
ADR-1 映射/列契约收敛（无 schema 变更）         ✅ 已落地 PR #93
  └─ 消灭位置下标与字段漂移；两端共用具名 mapper
ADR-2 查询构造收敛（无 schema 变更）             🔧 并入 20261217 终态计划 T2
  └─ 共享 Repository/查询构造，统一分页与排序骨架
ADR-3 物理表收敛（需要迁移）                     🚧 Owner 已批准为终态，20261217 计划
  └─ pending 与 projection 合并为单条时间线表；UNION 消失
```

> 2026-12-17 起，ADR-2 不再作为独立发布台阶，而是 ADR-3 计划内的一个闭包；
> 三者仍是同一方向，只是这次在一个 Plan Version 内一次做到终态。

每一级都是下一级的基础：没有 ADR-1 的具名契约，ADR-3 的迁移对账会非常痛；
没有 ADR-2 的查询骨架，ADR-3 仍要在两端重写一遍查询。**可以都要，且最终都要**，
区别只是"现在做到哪一级、用什么顺序"。

### 6.2 ADR-1：下沉"列契约 + 具名 mapper"（已完成）

- 决策：只收敛与平台策略无关的映射层（§5），外层 SQL/WHERE 留端侧。
- 为什么先做：零迁移、纯增量、可单测；立刻消除"插一列导致全错位"和 Mobile 判决
  字段写死 `None` 这两类已经实际咬过人的问题。
- 局限：两端仍各有 SQL 外壳，UNION 字面量仍重复。这是**刻意保留**，不是终态。

### 6.3 ADR-2：共享查询构造（`ProjectionQuery` / CTE 片段）

- 决策：在 core 提供 `timeline_cte()` 与 `list_conversation_message_page(conn, query)`，
  用一个参数对象表达 conversation、水位、limit、thread、scope。
- 为什么在 ADR-1 之后：先把"行怎么映射"稳定并对等测试，再统一"查询怎么拼"，
  避免映射与查询同时变动导致无法定位差异。
- 仍需保留的端差异：retention floor、actor scope、Mobile 的 `attachment_drafts`
  过滤、Desktop 的工具轨/线程分区。这些通过参数与可选谓词注入，而不是复制查询。

### 6.4 ADR-3（North Star）：单时间线表 + 独立命令/投递台账

**目标拓扑（长期主义推荐）**：

```text
messaging_messages            —— 唯一时间线/读模型：一条 message_id 一行，
                                 发送即插入(state=sending/draft)，权威事件按
                                 (conversation_id,message_id) UPSERT 补 event_sequence/
                                 审核/撤回；时间线是单表 ORDER BY，无 UNION。
messaging_command_outbox      —— 发送意图与加密命令（outbox 模式）
messaging_command_attempts     —— 重试次数/退避/last_error（传输台账）
（投递回执 receipt / 附件 / 反应 / 已读 / pin 仍为独立富化表，不变）
```

即：把现在 `messaging_pending_messages`（内容/身份/乐观展示）与
`messaging_message_projections`（权威内容）**合并为一张 `messages`**；
而 `command_outbox/attempts` **保留**为纯传输/重试台账——它本来就不是消息内容表。

**为什么这是长期最优选（而不是永远保留双表 + UNION）**：

1. **重复税会持续发生**：本轮的版本闸口死循环、Mobile 判决缺失、两端排序语义分叉、
   位置映射错位，根因都是"同一消息两套近似内容表 + 两处合并逻辑"。只要双表在，
   每加一个字段/一种状态都要付两次、并承担漂移。
2. **现在是迁移成本最低的窗口**：产品仍是 `0.1.0`、未发布、无线上历史数据包袱；
   越往后数据量与端版本碎片化越大，迁移越贵。这与"未发布就把线格式定成 v1"是
   同一个长期主义判断。
3. **不违背已接受的架构语义**：MP-D33 发送准入、MP-D34 送达判定、Device Messaging
   Engine 的 outbox/ACK 所有权描述的是**语义与职责**，并不要求物理上必须有两张
   内容表。发送幂等/重试仍由 `command_outbox/attempts` 承载；权威事件仍 UPSERT 投影。
   合并的是"内容/时间线"的物理位置，不是取消 outbox 模式。
4. **统一两端顺序语义**：单表 + 单一排序键（本地待发用统一的本地序，权威到达后
   用 event_sequence）可以一次性消除"Desktop 时间交错 vs Mobile 全部分组在后"的
   行为分叉，而不是在 core 里维护两套 merge。

**反方与代价（必须诚实记录）**：

- 严格事件溯源/CQRS 立场会主张"投影表应可整体丢弃并从权威日志重建，乐观行不应
  混入投影"。单表需要在重建权威部分时**保留本地未确认行**，重建逻辑略复杂。
- 需要 schema 版本迁移 + 双写/回填 + 回滚方案，且要 Desktop/Mobile 协同发版；
  这是三级里唯一有数据风险的一步。
- 因此 ADR-3 不与 ADR-1/2 互斥，而是**在 1/2 铺好契约与查询骨架后**，用一个
  独立的、带迁移与对等校验的执行计划落地；在此之前双表 + 共享内核是安全的过渡态。

**判定/反转条件**：当产品进入需要兼容多版本线上数据、或团队明确选择严格 CQRS
可重建投影时，保留双表并把 ADR-2 做到极致也是合理终态；届时 ADR-3 取消。
反之，在未发布窗口内，推荐沿 1→2→3 收敛。

### 6.5 关于"Mobile 判决字段"是否也要二选一

不是二选一。Rust 内核读取 → Tauri DTO 字段 → TS 类型 → UI 文案是**同一能力的
四个层**，可以且最终都要；只是 UI 文案按项目 UI 门禁需要原型确认，所以分层交付：
先让 Rust/DTO/TS 字段贯通（数据正确），UI 精确文案作为紧随其后的独立小任务。

---

## 7. 目标删除/保留清单

- 删除：Desktop `map_conversation_message_projection`、
  `conversation_message_projection_from_row` 的重复列读取实现（改为调用 core）；
  Mobile `conversation_message_from_row` 与 `CONVERSATION_MESSAGE_ROWS` 中的
  位置契约（改为 core 具名契约）；两端重复的归并实现（若 Mobile 有）。
- 保留：各端 `MessagingStore`/adapter 的连接与查询外壳、富化、DTO、UI。
- 新增：`messaging-core/src/store/projection.rs` + 单测 + 对等测试夹具。

---

## 8. 质量结果与验收门（可证伪）

1. **对等一致**：用同一份含 pending/committed/撤回/审核/错误码的夹具库，
   core mapper 输出与迁移前 Desktop/Mobile 映射逐字段相等（快照/断言）。
2. **编译/类型**：`cargo check -p messaging-core --features native-sqlite`、
   Desktop `cargo test`（messaging/store 相关）、Mobile `cargo test messaging::`
   全绿；Desktop `tsc` 不回归。
3. **顺序不变**：core 归并函数单测覆盖现有 Desktop
   `conversation_projection_orders_committed_messages_by_authority_sequence`
   （`store.rs:18877`）与 `conversation_message_page_and_summary_are_durable_and_actor_scoped`
   （`store.rs:18044`）所保证的顺序语义。
4. **无新增告警/无 `unwrap` 扩散**：具名映射对缺失列返回明确 `rusqlite::Error`
   而非 panic；错误处理遵守项目通用规范。
5. **原生 Journey（执行期）**：Desktop 与 Mobile 各跑一次真实会话时间线加载/分页/
   失败草稿显示；Mobile 至少验证 `last_error_code` 已到达投影契约（UI 文案另立）。
6. 不改数据库版本号 / 不触发迁移；`ensure_messaging_schema` 保持幂等。

---

## 9. 风险与缓解

- **列别名在各 SQLite 版本行为**：rusqlite 0.32 + bundled sqlcipher，具名读取稳定；
  对等测试覆盖。
- **两套列宽历史不一致**：先以现有 Desktop 20 列超集为权威时间线契约、17 列为权威
  契约，显式区分，不强行用一个 mapper + 布尔开关。
- **移动端行为变化**：开始真实填充判决字段后，若 TS/UI 此前依赖 `None` 做分支，
  需排查（预期只会让失败态更准确）；UI 渲染不在本次，故 DTO 可先透传不展示。
- **并行 D22/UEA 改动**：本方案落地需基于最新 `master`（含 D22），并在独立分支/
  worktree 进行，避免与并行会话的未提交改动冲突。

---

## 10. 决策状态与待 owner 决策点

- **ADR-1 已落地并合并**：core 具名映射内核 + 双端接入，PR #93（master `c456d827`），
  含 5 个 core 内存 SQLite 测试与双端既有测试。
- **ADR-2 并入终态计划 T2**：共享 Repository/查询构造（统一时间线/判决/搜索读取），
  不再单独发布。
- **ADR-3 已获 Owner 批准为终态（2026-12-17）**：直接做单时间线表，ADR-2 吸收进
  同一冻结计划 `execution-plans/20261217-single-message-timeline/`，目标 schema 与
  迁移设计见 §11。迁移采用新 baseline `20261217` + 事务内回填，不做长期双写。

仍需 owner 拍板/知晓的具体点：

1. ~~是否认可"1 → 2 → 3 阶梯、终态单表"~~ 已批准：按终态一次做到位。
2. Mobile 判决字段的交付节奏：数据四层贯通（Rust→DTO→TS）先做（T6），UI 文案随
   原型确认的独立任务交付（T7，§6.5）。
3. 迁移为单向破坏性变更，回滚依赖迁移前 `.bak`/加密备份（§11.7）；push/PR 与
   真实 Profile Journey 仍按 dev workflow 单独授权。

---

## 11. ADR-3 终态设计：单时间线表 `messaging_messages`（2026-12-17 Owner 批准）

本节是 `20261217-single-message-timeline` 计划的架构真源。它把 §6.4 的方向
落成可实现的列契约、迁移与回滚。**消息时间线主内容**只有 `messaging_messages`
一张表；`messaging_command_outbox` / `messaging_command_attempts` /
`messaging_send_intents` / `messaging_message_delivery_devices` 保持独立台账。
注意 `messaging_service_messages` 是**非 E2EE Station 服务消息的独立读模型**
（搜索路径显式排除它），不在本次合并范围，"唯一表"特指聊天时间线主表。

### 11.1 目标表结构（一行 = 一个 message_id）

主键 `(conversation_id, message_id)`。列是两张旧表的**并集 + 归一化**：

| 列 | 来源 | 约束/说明 |
|---|---|---|
| `conversation_id` | 两者 | TEXT NOT NULL，PK 前缀 |
| `message_id` | 两者 | TEXT NOT NULL，PK |
| `conversation_kind` | pending | INTEGER NOT NULL DEFAULT 1 |
| `command_kind` | pending | INTEGER NOT NULL DEFAULT 1 |
| `sender_ptid` / `sender_device_id` | 两者 | NOT NULL |
| `send_intent_id` | pending | TEXT NOT NULL DEFAULT ''；部分唯一索引 `(sender_device_id,send_intent_id) WHERE send_intent_id<>''`（MP-D33 不变） |
| `plaintext` | 两者 | TEXT NOT NULL DEFAULT '' |
| `mentions_json` | 两者 | TEXT NOT NULL DEFAULT '' |
| `reply_to_message_id` | 两者 | TEXT NOT NULL DEFAULT ''（旧 projection 为 NULL，迁移时 `COALESCE(...,'')`） |
| `thread_root_message_id` | 两者 | TEXT NOT NULL DEFAULT ''（同上归一） |
| `created_at_unix_ms` | pending | NOT NULL；本地准入时间，回填 projection 行时取 `committed_at_unix_ms` |
| `committed_at_unix_ms` | projection | INTEGER NULL；权威提交时间，本地未确认行为 NULL |
| `event_id` | projection | TEXT NOT NULL DEFAULT ''；本地行为空 |
| `event_sequence` | projection | INTEGER NULL；本地行为 NULL |
| `delivery_state` | 两者归一 | TEXT NOT NULL DEFAULT 'pending'；统一词表见 §11.2 |
| `attempt_count` | pending | INTEGER NOT NULL DEFAULT 0 |
| `next_attempt_at_unix_ms` | pending | INTEGER NOT NULL DEFAULT 0 |
| `last_error_code` | pending | TEXT NOT NULL DEFAULT '' |
| `edited_text` / `edited_at_unix_ms` | projection | 可空，语义不变 |
| `retracted` / `hidden_for_actor` / `moderated` | projection | INTEGER NOT NULL DEFAULT 0 |
| `moderation_reason_code` | projection | TEXT NULL |

索引：

- PK `(conversation_id, message_id)`；
- 线程：`(conversation_id, thread_root_message_id, created_at_unix_ms, message_id)`；
- 重试扫描：`(delivery_state, next_attempt_at_unix_ms)`（替代对 pending 的隐式扫描）；
- MP-D33 send-intent 部分唯一索引（同上）；
- FTS5 `messaging_message_search_fts` 结构不变，迁移后从新表重建。

### 11.2 统一状态词表（消灭 `pending.state` 与 `delivery_state` 两套字符串）

旧 UNION 已经把 `pending.state AS delivery_state` 暴露给 UI，因此合并不是新造状态，
而是**收敛为一个规范词表 + 一个纯映射函数** `normalize_delivery_state()`：

- 本地传输态：`pending`（已准入未提交）、`submitted`、`retry_wait`、`failed`（可重试终态）；
- 权威/判决态：`accepted`、`delivered`、`read`，以及 MP-D34 分组聚合态（`partial`/
  `fully_delivered` 等，沿用现有判决投影口径）；
- 迁移时**原样保留**旧字符串（它们本就被当作 delivery_state 读取），仅对历史别名做
  归一；T1 必须先从源码审计出完整字面量集合再冻结枚举，禁止凭记忆造状态。
- `attempt_count/next_attempt_at/last_error_code` 是传输字段，与 `delivery_state`
  正交：判决可以是 `delivered` 同时保留历史错误码（清空时机沿用现有 commit 逻辑）。

### 11.3 统一时间线顺序（一次性消除两端分叉）

- 规范排序键：`timeline_at = COALESCE(committed_at_unix_ms, created_at_unix_ms)`，
  平局用 `event_sequence IS NULL`（本地行在后）、`event_sequence`、`message_id`
  做确定性 tiebreak。
- 单表 `ORDER BY` + keyset 分页，**删除 UNION、`pending_rank` 与端侧归并**。
- 采用 Desktop 的"按时间交错"语义作为唯一正确语义；Mobile 现有的"pending 全部分组
  在后"被对齐为时间交错。这是一处**可观察的顺序行为变更**（仅影响长期卡住的待发
  行位置），由 T8 原生 Journey 双向断言并在 Mobile UX 检查中确认。
- **分页游标契约（评审 M4，不可漏）**：现有 Desktop 分页用数值 `before_sequence`
  （`store.rs` 约 L3815-3841），pending 只在首页加载，TS 侧 `im-service.ts`、
  `socialChat.ts` 与验收 `acceptance/chat/harness.ts` 都消费该游标。统一后本地行
  `event_sequence` 为 NULL，单一数值 seq 游标无法表达。T2/T3 必须把 keyset 游标
  演进为复合/不透明游标 `(timeline_at, event_sequence, message_id)`（或等价编码），
  并同步 Rust DTO、Desktop TS 映射与验收 harness；这是跨 Rust+TS 的合同变更，
  T3 写集因此包含 `apps/desktop/src` 与验收 harness。不得只改 Rust 而留下失效游标。

### 11.4 Schema 版本与破坏性迁移（新 baseline，不走 additive）

现治理（`schema.rs`）冻结 baseline `20261029`，且注释明确"破坏性变更必须新
baseline"。ADR-3 正是破坏性变更，因此：

1. 新 canonical baseline identity = `20261217`；全新安装直接建 `messaging_messages`
   与全部既有独立表，**不再创建**两张旧内容表。
2. `ensure_messaging_schema` 读取当前 identity：
   - `20261217`：校验后直接使用；
   - `20261029` 且旧表存在：在**单个事务**内执行 §11.5 重建迁移；
   - 其它/无法识别：维持 fail-closed「reset the local database」。
3. additive 列迁移数组保留给 `20261029` 历史库在迁移前补列（幂等），迁移函数
   本身成为注册的版本化步骤；这是把"只允许加法、否则 reset"升级为"支持一次受控
   表重建"的长期机制起点，但不引入通用迁移框架的过度设计。

### 11.5 旧→新回填与对账（事务内）

SQLite 标准 12 步重建的项目化版本：

1. `CREATE TABLE messaging_messages (...新结构...)`；
2. 权威行先入：`INSERT INTO messaging_messages(...) SELECT ... FROM messaging_message_projections`，
   其中 `reply_to/thread_root` 用 `COALESCE(...,'')`，`created_at=committed_at`，
   `delivery_state=delivery_state`，传输列取默认；
3. 本地行补入并合并：对 `messaging_pending_messages` 做
   `INSERT ... ON CONFLICT(conversation_id,message_id) DO UPDATE`，
   **只写传输列**（`delivery_state/attempt_count/next_attempt/last_error_code/
   send_intent_id/conversation_kind/command_kind`）与空内容兜底，绝不覆盖权威的
   event/审核/编辑列；
4. 建全部索引；
5. 重建 FTS（清空 `messaging_message_search_fts`，按既有附件文件名 join 口径重灌）；
6. 行数与校验和对账：迁移前后 `COUNT`、按 `message_id` 的内容摘要一致；不一致则
   `ROLLBACK` 并报错，不提交；
7. `DROP TABLE messaging_pending_messages; DROP TABLE messaging_message_projections;`
   （其索引随表删除）；
8. **重建 baseline 表**（不能 `UPDATE identity`：旧表 `CHECK(identity=20261029)`
   会拒绝 20261217，整事务回滚）：`CREATE messaging_schema_baseline_v2` 带新 CHECK →
   插入 `(1,20261217)` → `DROP` 旧 baseline → `ALTER ... RENAME`。

> 实现状态（T1，commit `05bec6673` 起）：上述重建已在
> `schema.rs::LEGACY_REBUILD_FINALIZE_SQL` 落地；重叠行合并采用
> 「NOT EXISTS 插入在途行 + 关联 UPDATE 仅合并传输列」，避免
> `INSERT…SELECT…ON CONFLICT` 在该 rusqlite 批处理路径的解析问题，并保证权威态优先。
> FTS 重建复刻在线口径 `COALESCE(edited_text, plaintext)` 且排除
> retracted/hidden/moderated（独立评审 M8）。

正常提交路径下两表不会有同一 message（commit 事务内 projection 插入与 pending
删除原子完成）；ON CONFLICT 合并只为崩溃/旧版本残留窗口兜底。

### 11.6 备份/恢复兼容（按真实现状：归档格式 v6，不臆造 v1/v2）

独立评审核实：加密恢复归档的真实格式版本是
`MESSAGING_RECOVERY_FORMAT_VERSION = 6`（`recovery/types.rs:5`），`codec.rs:221`
严格相等校验，AAD 绑定 `format_version`（`codec.rs:540,604-615`）。因此：

- **本次不升级归档格式、不改 AAD**：`RecoveryMessageProjection` 载荷形状不变，
  只是其 SQL 来源从 `messaging_message_projections` 改为 `messaging_messages`
  中 `event_id <> ''`（已提交权威行），恢复回插改为写 `messaging_messages`。
  现有 v6 归档因此可直接在新版本恢复（同一载荷、同一 AAD）。
- **在途消息本就不属于恢复归档**：现有导出 CTE `INNER JOIN messaging_authority_events`
  （`sqlite.rs:179-202`）天然只含权威事件行，pending-only 行被排除。这是既定边界——
  在途传输态由本机 outbox/attempts 持有，不是跨设备恢复的历史。合并后该边界保持：
  导出仅取 `event_id <> ''`。「把在途行也纳入加密备份」需要格式 v7 + AAD 轮换 +
  类型扩展，是**独立的产品决策**，明确列为非目标，不在本计划内。
- T5 必须改 `recovery/sqlite.rs` 的导出查询（约 L180）、回插（约 L559）与
  `direct_checkpoint.rs` 的两处引用；`direct_checkpoint` 的「空已提交状态」计数
  （约 L63-76）要加 `event_id <> ''`（或 `committed_at IS NOT NULL`）过滤，否则合并后
  本地在途行会被误判为已有提交状态、错误拒绝 Direct checkpoint bootstrap（评审 M6）。
- 用既有 v6 夹具与真实 rusqlite 做往返测试；这是 PR #92 刚抢救回来的能力，不得回退。

### 11.7 安全快照与回滚（诚实边界）

- 迁移前由 App 层（Desktop `store.rs` 初始化处、Mobile `adapter.rs` 初始化处）
  在**调用 `ensure_messaging_schema` 之前**检测 legacy identity 并先做一次性本地快照：
  优先 `VACUUM INTO '<db>.pre-single-timeline-20261217.bak'`（一致性快照，无需先停写）；
  若用裸文件拷贝，必须先 `PRAGMA wal_checkpoint(TRUNCATE)` 并确认无并发写。快照在
  破坏性 DROP 之前完成，成功打开新版本后保留一个世代；快照路径不进仓库、不进日志内容。
  （评审 M10：不能先 DROP 再补快照。）
- 迁移是单向的：**旧二进制无法读取迁移后的库**。回滚 = 还原该 `.bak`（或加密备份）
  + 装回旧构建；不能靠 `git revert` 让旧代码直接读新库。此限制写入 knowledge
  invariant 与发布说明。
- 不做双写/长期并存：那正是本计划要消灭的过渡态。

### 11.8 不变项与非目标

- 不改 wire/proto、不改 Station、不改加密/MLS/直连会话语义；MP-D33/MP-D34 的
  语义与 ACK 所有权不变。
- outbox/attempts/send_intents/delivery_devices/reactions/pins/read_cursors/
  attachment_* 表结构不动。
- 不做严格 CQRS 的"投影可整体重建"改造（反转条件见 §6.4）；本地未确认行在任何
  重建中都必须保留。
- Mobile 判决 **UI 文案**仍受原型确认门禁约束（T7）；数据四层贯通（T6）不依赖该确认。
