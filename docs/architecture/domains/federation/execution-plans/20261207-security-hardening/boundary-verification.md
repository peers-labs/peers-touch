# 共享核心边界验证

FH-08 将 IK、DSK、X25519 与指纹算法收口到
`packages/messaging-core/src/crypto/identity.rs`。Enrollment 使用这些相同类型；
既有 public `identity` 模块仍是 enrollment API 的入口，不拥有另一份算法。
唯一额外能力 `cross_signed_from_seed` 合入同一实现，保留当前设备种子恢复语义。
重复 `identity/keys.rs` 与无人实现或调用的 `ports/direct_crypto.rs` 已删除。
DR DTO 只由实际算法模块定义。Desktop/Mobile 消费图已按源码核对。

Federation 的旧身份列 rename 与 Key Exchange 的旧列、旧主键迁移已删除。
两处 installer 只安装当前 schema，旧数据需要操作者重建。本次没有连接或
删除任何现存数据库。当前 schema 的重复安装、表/列、唯一约束与主键测试保留。

Key Exchange 存储版本在 fetch 事务内先解析并交由唯一 domain validator
检查，缺失、过期或损坏版本返回 stale material，不能先消耗 OPK。
七组临时 SQLite 回归检查拒绝后库存不变、修复后的同一请求成功、精确 receipt
重放一致。首次测试夹具未放入 OPK，因此期望取到一个 OPK 的断言失败；
补齐夹具后完整 Station 检查通过，产品规则未为测试放宽。

| 当前源码检查 | 结果 | 机器日志 |
|---|---|---|
| Messaging Core，含 native-sqlite | 226 项通过 | `boundary/messaging.log` |
| Device Link Core | 12 项通过 | `boundary/device-link.log` |
| Federation、Key Exchange 与 internal identity | 全范围通过 | `boundary/station-retry.log` |
| Federation 同步与交接 race | 通过 | `boundary/race.log` |
| Rust 规范协议向量 | 通过 | `boundary/rust-vectors.log` |
| TypeScript 规范协议向量 | 通过 | `boundary/typescript-vectors.log` |
| Go signedlog | 通过 | `boundary/signedlog.log` |

日志根为机器状态目录的 `acceptance/fh-20261207/`，不是正式产品 Acceptance。
Rust 检查运行时清除了宿主 `LD_LIBRARY_PATH`，避免旧 C++ 库干扰 protoc。
Go 规范协议向量包含在本次 Federation domain 全范围检查中。

依赖搜索未发现 Messaging Core 导入 Station 治理、Tauri、具体 HTTP client
或平台 Keychain API。`storage_governance` 是本地保留与清理规则，不能据名称
把它误当作 Federation 治理。Station 仍拥有排序、授权、成员与账本投影。

以上为 SOURCE_CHECK 与真实算法/临时数据库 FUNCTIONAL_CHECK。
跨 Station 真网络中断、跨设备流程、原生扫码/恢复与正式安装包仍为 UNPROVEN；
未选择 Profile、启动 Station 或占用共享业务。全范围结构与安全审查及五维效果
对照以最终 completion-review 为准。

最终审查另修正 Desktop 两个发布入口与 DH 错误转换。整轮重跑绑定干净提交
`c5be59c86495538805ace47088f809a9b6fd23b0`，Messaging Core 共 234 项
（新增的 8 项直接编译既有 Desktop 适配器），Device Link 12 项；
Station 检查增加既有 Recovery 全范围，其余协议与 race 检查通过。
新的机器日志在 `final-audit/`，`provenance.json` 保存前后 source、退出码和日志哈希。
前表为此前分项检查的历史记录，最终结果见 `completion-review.md`。
