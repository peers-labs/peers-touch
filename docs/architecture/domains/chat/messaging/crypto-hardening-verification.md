# 消息密码学与恢复加固验证

FH-04 至 FH-06 收紧现有共享核心的失败边界。Double Ratchet 只发行和接纳
当前线版本；恢复档案与待确认请求只接纳完整 format 6。旧数据由操作者
重新创建，本次没有删除任何现存数据库。

> 发布前版本复位（2026-12）：加固集成期间该 AAD/ledger 线格式曾临时标记为
> wire version 2，但产品尚未发布、不存在已上线的 v1 旧格式。发布基线统一
> 重置为 wire version 1（客户端 `WIRE_VERSION` 与 Station
> `CurrentDirectWireVersion` 同步为 1），仅改版本标签，AAD/ledger 字节格式
> 不变；因此不再保留 v1/v2 协商或兼容分支。复位前写入开发库的 `2` 身份声明
> 属于过期开发数据，需重新发布密钥或将开发数据对齐为 `1`。

DR 的 AAD 以域和长度编码绑定 session、version、DH 公钥、当前计数器、
上一链计数器及调用方上下文。发送先在候选状态完成 DH、计数器和 AEAD，
成功后才替换会话。接收沿用候选状态和独立 skipped-key 提交合同；
篡改失败不消耗 skipped key。X3DH 和所有 DR DH 步骤拒绝不贡献共享秘密的
公钥；SPK 使用严格 Ed25519 验证。共享秘密与恢复档案的 Debug 输出已脱敏。

MLS 保留既有 OpenMLS、成员权威与持久化边界。应用消息先在候选会话验证，
成功后才安装；恢复时签名密钥及自身叶必须属于当前 Actor Device。
接收状态和 provider 池全部解码成功后才安装。OpenMLS 0.8.1 在调试构建中
把一次 AEAD 失败断言为 `Ciphertext decryption failed`；共享边界只将这个
确切断言还原为认证错误，其他 panic 原样传播。正式构建仍走上游错误返回。

真实算法实例完成以下检查：

| 范围 | 结果 |
|---|---|
| DR header/context 篡改、低阶 DH、计数器溢出、乱序 skipped key 与重复消息 | 6 个新增集成用例通过 |
| MLS 加入、移除单设备、离线 sibling 补齐两个 epoch、恢复后双向消息 | 通过，被移除设备无法解密或发送 |
| MLS 篡改、错设备恢复、损坏 provider 池 | 通过，原会话仍可处理后续消息 |
| Canonical Argon2id 与 AES-GCM 恢复档案 | 真实 24 词与密钥往返；错词、Actor、revision、epoch 和缺 epoch 拒绝 |
| Device Link | RFC 9180 独立向量、签名 transcript、指纹与既有身份冲突检查通过；新增低阶 HPKE 接收公钥拒绝检查通过 |
| 格式切换 | 删除 v5 decoder、缺 scope 推断与缺 epoch 默认值；当前精确请求重放仍通过 |

`cargo test --manifest-path packages/messaging-core/Cargo.toml --features native-sqlite`
通过 226 个测试，其中包括真实临时 SQLCipher 数据库的恢复事务用例。
`cargo test --manifest-path packages/device-link-core/Cargo.toml --locked`
通过 12 个测试。运行时清除宿主 `LD_LIBRARY_PATH`，避免宿主旧 C++ 库干扰 protoc。
完整日志保存在机器证据根目录的 `fh-20261207/crypto/`。
Station Key Exchange 全范围测试也通过：发布只接纳当前 DR version 2，
不再把缺失版本当成 version 0。客户端发布和 bootstrap 使用同一个 DR 常量。

这些结果属于源码和真实算法/临时数据库 FUNCTIONAL_CHECK。没有启动 Station
或选择 Profile，没有验证跨设备网络、原生扫码操作或正式安装包；它们仍为 UNPROVEN。
后续同步和完整共享核心边界以 FH-07、FH-08 的证据收口。
