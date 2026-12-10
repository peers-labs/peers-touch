# 联邦结构问题与 MLS 补丁修复审查

本轮完成两个 P1、增量重放成本和 OpenMLS panic 文本补丁的源码修复。
当前窄范围源码审查没有发现剩余阻断项：聚焦的 Federation/Conversation race
测试、Messaging Core 原生 SQLite 测试和 Station 生产代码编译通过。
Station 全量测试编译仍被基线已有的 dashboard 测试替身缺口阻塞；完整 Native
客户端、真实网络、PostgreSQL、安装包与正式 Acceptance 不在本轮已证明范围内。

## 审查对象

- 仅 `peers-touch-cua` 工作树，分支 `feat/computer-use-cua`，基线提交
  `59c186ead9c924417e01250fe1b4107bb0b96774` 至当前未提交 worktree。
- 模式为 standalone、source-only；按四项明确修复义务审查，不重新宣称整轮产品交付。
- 真源：[接受的加固边界](../../hardening.md)、[数据模型](../../data-model.md)、
  冻结 Plan `plan.md`；Plan 与 Planned Outcome 未改写。
- 机器证据根（不入库）：
  `$HOME/.local/state/peers-touch/acceptance/fh-20261208-structure-review/`。
  结构记录复跑时使用 `PT_ACCEPTANCE_ARTIFACT_ROOT` 指向该目录。
- 最终源码等价材料：`source-binding-final.json`；最终结构决策：
  `repair-structure-recorded-final.json`；最终 verify 输出：
  `repair-structure-verify-final.log`。

## 发现与处置

| 等级与状态 | 原问题 | 当前行为与证据 |
| --- | --- | --- |
| P1 / RESOLVED | bootstrap 把账本授予的管理员覆盖为普通成员 | `VerifiedLedger.ActorRoles` 统一推导创始、授予、撤销和交接；bootstrap 只登记 `federation_local_actor`。重复 bootstrap 保留 role、canonical handle 和授予事件 |
| P1 / RESOLVED | 历史包未验签就判分叉，复制层因此冻结 Federation | 冲突先在该序号的历史权威下验证，genesis 固定原签名身份；复制健康写 cursor，生命周期只由有效账本驱动。三类坏签名及坏前驱不能冻结或阻塞后续合法事件 |
| P2 / RESOLVED，未量化性能收益 | 每条增量都重验全历史并重写全部投影 | committer 最多复用 32 个事务成功后发布的已验证 head；冷启动或 head 不匹配完整重放。正常邀请不读完整历史、不写未变成员和角色；测试用 query 计数及拒写 trigger 证明 |
| 源码补丁 / REMOVED | 按精确 panic 文本绕过 OpenMLS AEAD debug assertion | OpenMLS 升级到 0.8.3；三个 lock 同步只改该 package 记录。删除文本识别与 panic 捕获，直接处理 Result，原候选会话失败隔离保留 |
| 既有验证阻塞 / OPEN | dashboard `stubFileService` 未实现 `OpenOwnedFile` | HEAD Go 源码 overlay 重现相同三处编译错误；相关接口和替身与 HEAD 哈希一致。本轮未修改这两个文件，也未扩大范围修复 |

## 代码位置与架构判断

角色规则归
[domain/ledger_projection.go](../../../../../../apps/station/app/subserver/federation/domain/ledger_projection.go)；
repository 消费其结果，删除角色事件类型解释和公开角色写入端口。
[FederationService](../../../../../../apps/station/app/subserver/federation/application/federation_service.go)
的 bootstrap 只验证、导入账本并登记本地接收者；普通成员能力由本地登记及活跃
Station membership 推导。SSE 不再把远端治理 Actor 当成本地用户。

[LedgerVerifier](../../../../../../apps/station/app/subserver/federation/domain/ledger_verifier.go)
拥有历史认证与候选增量转换；
[ledgerEventCommitter](../../../../../../apps/station/app/subserver/federation/infrastructure/repos.go)
拥有事务、head fence、提交后发布缓存；
[infrastructure/ledger_projection.go](../../../../../../apps/station/app/subserver/federation/infrastructure/ledger_projection.go)
只做绑定 head 的复用和变化记录持久化。缓存不接受外部信任状态、不持久化，候选失败与
事务回滚均不安装 head。没有另建验证器、权限烟囱或旧路径兼容。

Federation 的生命周期端口不再对同步层开放；复制层仍拒绝已认证冲突，保留恢复所需
错误信息，不把任意网络包升级为业务状态。Station 保留治理与 backend truth，
Messaging Core 保留客户端密码学，Desktop/Mobile 只同步依赖 lock。MLS 的
[group.rs](../../../../../../packages/messaging-core/src/mls/group.rs)
删除依赖错误文本的过程补丁，`process_protocol_message` 直接消费 OpenMLS Result。

逐个阅读本轮 17 个 authored 源文件及边界调用方，7 个结构信号有具体 disposition，
没有以文件长度代替设计判断。最终结构决策 verdict 为 `PASS`、
`blockingRuleIds: []`、`findings: []`，record/verify 通过；该结论只覆盖当前修复，
不恢复被撤回的原全范围结构 PASS。

独立的 Element 截图来源分析另见
[element-screenshot-source-mapping-20261208.md](../../../../../research/element-screenshot-source-mapping-20261208.md)。
该研究只做源码与公开资料映射，不改变本轮 Peers 修复范围。

## 完成矩阵

| 明确要求 | 状态 | 已观察效果 | 未证明范围 |
| --- | --- | --- | --- |
| 角色归属及 bootstrap P1 | DONE | 实际签名账本、临时数据库、重复导入、撤权、离群和本地接收者测试通过 | 产品管理 UI 与真实跨 Station 网络 |
| 坏包冻结 P1 | DONE | 坏包后可合法续写；旧权威冲突认证；冒名 genesis 拒绝 | 真实网络故障注入 |
| 删除 MLS 文本补丁 | DONE | 真实 MLS 加入/移除、离线 sibling、认证失败与会话恢复检查通过 | 完整客户端及安装包 |
| 增量成本修复 | DONE | 热路径无历史重放、未变投影不写；冷路径损坏历史拒绝；交接、回滚与竞态通过 | 压测、定量吞吐/延迟提升，PostgreSQL fence |
| 更新 governing docs 与知识 | DONE | 加固边界、数据模型和 replay pitfall 与单一 owner 一致 | 无新增业务协议 |

## 验证

日志均保留 stdout/stderr，失败没有改名为通过。哈希和最终源码等价记录见
`source-binding-final.json`；本轮未改动的其他模块只保留其历史证据。

| 命令或检查 | 结果 | 证据与边界 |
| --- | --- | --- |
| `go -C apps/station/app test -race ./subserver/federation/... ./subserver/conversation/...` | PASS | `go-repair-final-v2.jsonl` 共 8158 条 JSON 事件；646 个测试/子测试运行终态中 642 pass、4 skip、0 fail。4 个 skip 均为需要 DSN 的 PostgreSQL 用例 |
| `go -C apps/station/app vet ./subserver/federation/... ./subserver/conversation/...` | PASS | `go-repair-vet.log` 为空输出，命令退出码 0 |
| `cargo test --manifest-path packages/messaging-core/Cargo.toml --features native-sqlite --locked` | PASS | `rust-repair-final.log` 中 9 个 `test result: ok` 合计 234 passed、0 failed；含源码 harness，不是完整 Native build |
| Desktop/Mobile `cargo metadata --locked --no-deps` | PASS / INSUFFICIENT | `desktop-manifest-final.json`、`mobile-manifest-final.json` 接受 lock；不证明所有传递依赖解析或 Native 编译 |
| `go build ./apps/station/app/... ./apps/station/frame/... ./apps/station/frame/core/plugin/native/...` | PASS | `station-production-build-v2.log`；证明所选 Station/Frame 生产包编译，不编译测试文件 |
| Station 全量 `go test -run '^$'` 编译 | FAIL | `station-compile-final.log` 仅记录 dashboard application 测试包三处 `OpenOwnedFile` 缺失错误并 `[build failed]` |
| HEAD overlay 单独编译 dashboard 测试 | FAIL，基线复现成立 | `station-baseline-dashboard-compile.json` 与 `.log` 记录退出码 1；`oss_service_test.go` 和 `file_service.go` 均与 HEAD 哈希一致 |
| 结构 record/verify、`git diff --check` | PASS | `repair-structure-recorded-final.json`、`repair-structure-verify-final.log`；当前修复无阻断结构发现 |
| 完整 Desktop/Mobile build、原生扫码/恢复、真网络、安装包、正式 Acceptance | NOT RUN / UNPROVEN | 未选择 Profile、未启动产品运行环境 |

## 剩余边界与交付口径

四项源码修复及其聚焦检查已完成；不能把聚焦测试通过表述为整轮产品验收或安装交付
完成。既有 dashboard 测试替身缺口和治理 Actor seed 静态保护仍须分别处理。
本轮没有选择 Profile、占用或重启 Station、连接业务数据库，也没有提交、推送或改写
历史。独立源码研究不执行参考客户端。所有本轮检查命令结束后才生成最终审查材料。
