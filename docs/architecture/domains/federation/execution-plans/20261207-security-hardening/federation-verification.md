# Federation 验证记录

FH-01 至 FH-03 的源码切换使用单一规范编码与账本验证规则。`LedgerVerifier`
先核对类型、身份、序号、前驱、哈希和三层签名，再应用成员和信任变化。
事务内重复验证阻止旧权威在交接后使用新 head 续写。

FUNCTIONAL_CHECK 使用真实 Ed25519 密钥和临时 SQLite 数据库，覆盖：

- payload、哈希、三层签名、前驱、序号、类型与身份的篡改；
- 重新签名仍不匹配授权 Actor/handle 的事件，及签名正确但路由不完整的 admission；
- 后继 Station/Actor 用独立密钥续写，原节点作为接收方接受后继事件；
- bootstrap 与 replay 的 head、sequencer 和 owner role 一致；
- 未知或 inactive 后继、缺少密钥、错误旧节点和向自身交接的拒绝；
- role 投影错误回滚 event/head/trust/roles，去除注入错误后可重试；
- genesis owner 投影失败时，联邦记录、ledger、成员和角色均不留残行；
- 并发交接只提交一次，共享 ULID 生成器在竞态检查下保持唯一。

bootstrap 的当前信任锚必须签过 head。只包含交接但尚无后继签名事件的账本，
不能凭后继公钥声明建立新副本信任；由后继签署的 admission 可建立该信任。
已有副本依靠已验证前缀直接应用交接。七个独立协议向量覆盖新后继字段的三语言编码。

复现命令：

```sh
go -C apps/station/app test ./subserver/federation/... ./internal/identity -timeout=180s
go -C apps/station/app test -race ./subserver/federation/... ./internal/identity \
  -run 'TestVerifiedReplay|TestSequencerHandover|TestConcurrentResourceIDs' -count=1 -timeout=180s
cargo test --manifest-path model/conformance/federation/rust/Cargo.toml
node model/conformance/federation/typescript.mjs
```

本机 TRAE 注入的旧 `LD_LIBRARY_PATH` 会使 protoc 找不到 `GLIBCXX_3.4.29`；
Rust 检查通过 `env -u LD_LIBRARY_PATH cargo test ...` 执行。源码不为宿主环境添加兼容逻辑。

本段未选择或启动 Profile、Station 或原生客户端。交接提供 Federation application
操作；现有管理 UI 与 HTTP join/leave proposal 范围没有扩展。跨 Station 网络、
正式安装包与 Push Gateway 不在本记录的证明范围。FH-04 至 FH-08 后续源码结果
已由最终 `completion-review.md` 汇总；它们不替代产品验收。
