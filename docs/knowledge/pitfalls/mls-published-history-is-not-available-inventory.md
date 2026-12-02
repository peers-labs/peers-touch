---
kind: pitfall
title: MLS published history is not available inventory
status: active
owns:
  - packages/messaging-core/src/mls/key_packages.rs
  - apps/desktop/src-tauri/src/messaging/mls_key_packages.rs
  - apps/mobile/src-tauri/src/messaging/transport.rs
related:
  - docs/architecture/domains/chat/messaging/design.md
detected: 2026-11-28
---

# MLS 已发布历史不能代表可用库存

双 Mobile 原生 Chat 在多轮群聊后创建失败，Station 返回
`CONVERSATION_AUTHORITY_PLAN_STALE` 和 `key_package: is unavailable`。
原发布器只在本地没有任何包记录时生成 5 个包。Station 消耗这些包后，本地已发布
记录仍在，后续 worker cycle 因而永远不再生成。

共享发布器必须先上传本地 pending 包，再查询当前设备的 Station 未消耗数量，只补到
5 个。查询失败或返回负数时不得生成；上传失败时继续使用持久化的相同字节。
补充包必须保留旧 provider 私钥，不能把 Station 已消耗当作本地可以删除：
相应 Welcome 可能稍后才到达。持久化失败须恢复原 provider pool。

## How to detect a recurrence

运行 `cargo test --manifest-path packages/messaging-core/Cargo.toml mls::key_packages::tests`。
回归必须覆盖库存耗尽后生成不同包、只补缺额、初次和补充上传失败后的重试、
无效计数、持久化回滚，以及补充并重启后仍能处理旧包的延迟 Welcome。
随后运行原 `mobile-simulator-chat-e2e`，保留设备数据与身份，验证群聊创建和双向收发。
