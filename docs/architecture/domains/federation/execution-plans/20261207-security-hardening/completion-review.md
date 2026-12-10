# 联邦与消息核心加固审查

2026-12-08 的代码复核撤回了上轮笼统的结构 PASS，发现 bootstrap 覆盖治理角色、
未认证历史包触发 Federation 冻结两个 P1，以及增量重放成本和 MLS panic 文本补丁。
四项现已修复，当前源码审查与回归证据见
[repair-review-20261208.md](repair-review-20261208.md)。
以下同时保留前一轮加固的范围与历史算法证据；用户体验、原生客户端与真实网络
仍未取得产品证据，不能据此报告产品验收通过。

## Audit Target

- Selector：仅 `peers-touch-cua`，分支 `feat/computer-use-cua`。
  原加固范围为 `a22af334ae390074b50549ac7a7fc6d95d4e1f54..59c186ead9c924417e01250fe1b4107bb0b96774`；
  本轮修复范围为 `59c186ead9c924417e01250fe1b4107bb0b96774` 至当前未提交 worktree。
- Mode：standalone source-only；claim class：`close-ready`，只覆盖本次源码工作。
- 前一轮测试基线：`c5be59c86495538805ace47088f809a9b6fd23b0`；
  tree：`785192fffe09866ab2091b8db89e1bc03daed785`，workspace digest：`clean`。
- 当前修复不再与上述历史测试基线源码等价。本轮 Federation/Conversation race、
  Messaging Core 及 Station production build 重新检查；源码绑定和文档后的源码等价
  证据见机器证据根 `$HOME/.local/state/peers-touch/acceptance/fh-20261208-structure-review/`
  下的 `source-binding-final.json`。
- 真源：[冻结 Plan](plan.md)、[效果对照](outcome-comparison.md)、
  [接受的架构](../../hardening.md)、[当前 Wire Protocol](../../wire-protocol.md)。
- Plan digest：`8c639613198c6e29b4f794f7a9d4dfb5cf25730ed86c6405f286c044e715cb6f`。
  Planned Outcome digest：
  `4f8c0410ad9c5decc21456bbe96a505c52da8a577be9d0762b8ed8e2f830e7d8`。
  两者未改写。该版本未声明正式 Acceptance Gates。

## Findings

| 等级与状态 | 发现 | 处置与证据 |
| --- | --- | --- |
| P1 / RESOLVED | Desktop 的 Tauri 和 HTTP Gateway 密钥上传仍发行 wire 1，当前 Station 拒绝 | 两处读取共享 `WIRE_VERSION`；检查所有现存发布入口，没有保留旧版本准入 |
| P1 / RESOLVED | Desktop `CryptoError` 未匹配新增 `DrError::InvalidDh`，会产生编译错误 | 归入现有 malformed-peer 类型；直接编译真实 Desktop error/ratchet 模块，8 项通过 |
| P2 / RESOLVED | Wire 草案写成客户端逐事件签署治理、peer SSE、dedup cache、key-validity 表和数字错误表等已有能力 | 按实际 proto、composition root、签名服务与 sync 实现重写；字段定义仅引用真实 schema |
| P2 / OUT OF SCOPE，既有问题 | Station 治理 Actor seed 的 `encrypted_private_key` 列由 adapter 写入 seed bytes，没有 adapter 加密 | 明确记录现状；没有把客户端 Messaging 私钥与治理 key 混同，也不声称新静态加密保证 |

前三项修正见 [audit-corrections.md](audit-corrections.md)。三个 Native 适配点超出
原先只读清单，属于完成已授权 DR 切换所必需的最小调用方修正；冻结计划保持原貌。
没有把现存数据库删除或重置作为隐含执行动作。

## Code, Architecture And Security Review

逐个检查了结构准备范围中的 62 个 authored 文件的改动区及必要上下文，包括已删除
文件。生成文件由分类器跳过，仍核对了真实 ledger proto、新增后继字段与生成 getter，
Desktop/Mobile TypeScript ledger bindings 完全一致。未以一次被截断的大 diff
或工具信号替代逐文件审查。

规范编码归 `signedlog`，事件类型映射与信任验证归 Federation domain。
Genesis、增量导入、bootstrap 和 replay 共用验证器。验证器统一推导治理角色，
bootstrap 只登记本地接收者，不另写角色。冷 head 完整验证历史，热 head 使用同一
验证器校验下一事件；事务同时持久化 event/head/authority 和变化的成员、角色。
历史冲突先用当时的权威认证，复制错误不写 Federation 生命周期；外部 projection 参数、
不验证的 append 和独立 head 更新已删除。交接撤销旧 writer，后继使用独立密钥。
新副本 bootstrap 要求当前固定公钥签过 head，不能把一条后继 key 声明当作信任证明。

DR 发送使用候选状态，接收返回候选结果；version/DH/两个计数器/session/context
参与认证。所有 DH 拒绝不贡献共享秘密的输入，失败不消耗 skipped key。共享秘密、
档案及可含明文的恢复对象 Debug 输出不再打印秘密。MLS 解密在可丢弃候选会话进行，
恢复检查本地 signer/leaf，session/provider 池全部解码后才安装。升级到已移除该
AEAD 失败断言的 OpenMLS 0.8.3，删除 panic 文本识别，直接消费正常 Result。

Recovery 仅解码完整 format 6，不推断 scope 或 epoch。IK/DSK/X25519 和指纹仅在
`crypto/identity.rs` 实现；public enrollment 模块导出同一类型，没有第二套算法。
未使用的 Direct crypto 端口及重复 wire DTO 已删除。Federation/Key Exchange
installer 只安装当前 schema。存储版本检查在 fetch 事务中先于 OPK 消耗，
拒绝后相同请求可以用修复的材料重试并精确重放 receipt。

Sync cursor 投影持久化 head。部分页保持 lagging，错误页/签名停止处理，
事务成功前不前移进度。提醒失败不撤销 ledger，精确重复不重新发布；
下一轮按持久化权威路由。Station 仍拥有治理与 backend truth，客户端共享核心
没有引入 Tauri、具体 HTTP client 或 Station 治理依赖。

前一轮所有 41 个结构信号都有具体 disposition，但该次 PASS 漏掉两个 P1，已撤回。
当前修复的 17 个 authored 文件重新审查，7 个信号逐项处置，记录器与源码 verify
均通过，见 [修复审查](repair-review-20261208.md)。
大文件、嵌套 DTO 与测试夹具没有被当作
自动 blocker；既有 HTTP dispatcher 的体积不属于本次两个版本常量修正的新增结构。
前一轮记录器曾推导结构 verdict 为 PASS，该结论不能替代代码复核。历史材料位于
`$HOME/.local/state/peers-touch/acceptance/fh-20261207/final-audit/`：
`structure-decision.json` 是原结构决策，`source-binding.json` 记录前一轮 HEAD、
测试提交、文档差异和原报告哈希，`completion-assessment.json` 只校验源码工作证据，
不替代审查结论或产品证明。

知识入口覆盖信任转移、同步、恢复和 key/版本 owner；本次未新增独立协议或可写真源。
审查没有发现仍活跃的被替换实现或兼容分支。现有治理 `event_id` 不在签名 input 中，
其语义仍是 envelope ID；精确重复检查覆盖完整 envelope，不能把签名范围说得更大。

## Completion Matrix

| 要求 | 状态 | 证据 | 剩余范围 |
| --- | --- | --- | --- |
| FH-01：规范字节、typed hash、跨语言一致 | DONE | 七组真实 proto 向量、恶意 wire 拒绝、signedlog | 无源码缺口 |
| FH-02：可信重放与投影 | DONE | 实际 Ed25519 篡改与重新签名假身份、损坏 at-rest history、genesis rollback | 无源码缺口 |
| FH-03：后继信任与原子交接 | DONE | 独立后继续写、旧 writer 拒绝、bootstrap/replay 一致、角色失败 rollback 和竞争提交 | 无管理 HTTP/UI 新入口 |
| FH-04：DR/X3DH 失败安全 | DONE | 真实 DH/AEAD、全头篡改、溢出、skipped/replay、真实 Desktop 适配器编译 | 完整 Native 应用运行未验证 |
| FH-05：MLS 成员变化 | DONE | 移除单设备后不能读写；离线 sibling 恢复两个 epoch 并双向通信 | 跨设备网络未验证 |
| FH-06：设备与恢复绑定 | DONE | RFC 9180/签名 transcript/身份冲突；真实 Argon2id；损坏和错绑定拒绝 | 原生扫码/恢复未验证 |
| FH-07：可信 cursor 与同步重试 | DONE | 真实 ledger/临时 DB，分页、中断、坏页、cursor/事务/提醒故障、并发重复、后继路由 | transport 故障注入不是真实网络证明 |
| FH-08：唯一 owner 与旧路径删除 | DONE | 完整 diff/依赖/调用方审查、当前 schema、结构决策、五维效果对照 | 旧部署数据需操作者重建 |
| FH-O01 / 用户体验 | PARTIAL | 算法和源码操作流保持；没有 UI 文件改动 | Native Journey UNPROVEN |
| FH-O02 / 产品能力 | PARTIAL | application/真实 MLS/临时 DB 行为成立 | 安装客户端、真网络 UNPROVEN |
| FH-O03 / 架构 | PASS，源码范围 | 单一编码/验证/key owner 与实际调用图 | 见三个最小 Native 修正 |
| FH-O04 / 技术 | PASS，源码/算法范围 | 全部本次必需算法与临时 SQLite 检查 | PostgreSQL 和 Native UNPROVEN |
| FH-O05 / 质量运维 | PASS，源码范围 | source/log 哈希、当前结构决策、旧路径删除、未运行项透明 | 正式 Acceptance NOT RUN |

每个 Outcome criterion 的 Task 映射均与冻结 contract 一致，gateIds 均为空。
PARTIAL 不代表某个 Task 没有实现，而是用户可见和网络效果缺少产品证据。

## Verification

本节表格保留前一轮检查，不表示所有项目已在本轮未提交源码上重跑。
本轮检查、既有 dashboard 全量测试编译阻塞及未运行项见
[修复审查的验证表](repair-review-20261208.md#验证)。
前一轮完整日志和检查前后 commit/tree/clean 状态、退出码、日志 SHA-256 记录在
`$HOME/.local/state/peers-touch/acceptance/fh-20261207/final-audit/provenance.json`。

| 命令 | 结果与边界 |
| --- | --- |
| `env -u LD_LIBRARY_PATH cargo test --manifest-path packages/messaging-core/Cargo.toml --features native-sqlite --locked` | PASS，234 项；真实算法/临时 SQLCipher，含 8 项真实 Desktop 适配器源 harness |
| `env -u LD_LIBRARY_PATH cargo test --manifest-path packages/device-link-core/Cargo.toml --locked` | PASS，12 项 |
| `env -u LD_LIBRARY_PATH cargo test --manifest-path model/conformance/federation/rust/Cargo.toml --locked` | PASS，七组规范向量 |
| `node model/conformance/federation/typescript.mjs` | PASS，七组真实生成 schema 向量 |
| `go -C apps/station/app test ./subserver/federation/... ./subserver/key_exchange/... ./subserver/recovery/... ./internal/identity -count=1 -timeout=180s` | PASS，模块源码与临时数据库检查 |
| `go -C apps/station/app test -race ./subserver/federation/... ./internal/identity -run 'TestVerifiedReplay\|TestSequencerHandover\|TestSync\|TestConcurrentResourceIDs' -count=1 -timeout=180s` | PASS，目标并发场景；不是 PostgreSQL fence 证明 |
| `go -C apps/station/frame test ./core/signedlog -count=1` | PASS，严格编码拒绝 |
| `git diff --check a22af334a..HEAD`，Plan validate，结构 record/verify | PASS，最终文档提交后再次核对 |
| 完整 Desktop/Mobile build、Native Journey、跨 Station 真网络、PostgreSQL 并发、安装包、正式 Acceptance | NOT RUN / UNPROVEN |

保留原始失败记录：此前新 test fixture 未放 OPK、trigger 表名不正确等夹具错误在
对应分项记录中说明；未放宽产品规则。最终整轮日志是修正后的独立重跑，
并非把失败日志改名为通过。

## Residual Risk And Readiness

本次仅选择源码工作，没有选择 Profile、启动 Station 或连接现存数据库。
命令已全部结束；没有新增后台服务、运行 lease 或待回收 Native 资源。
本地 checkpoint 已保存。Push、PR、发布、历史重写和其他 worktree 操作均未执行。

本次 source-only 范围 close-ready。产品验收、安装包和部署 readiness 保持 UNPROVEN。
治理 seed 静态保护、客户端逐事件治理签名、真实网络和原生运行不能由这份审查保证；
它们需要各自的已接受范围和对应证据。
