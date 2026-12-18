# Messaging Platform

> **Status**: active
> **Version**: v1.4
> **Created**: 2026-08-08 | **Updated**: 2026-09-13
> **Owner**: Messaging Platform Team
> **Module**: `model/domain/chat/`, `apps/station/app/subserver/`, `apps/desktop/`, `apps/mobile/`
>
> **API ownership correction (accepted, 2026-09-06)**: source and history audit
> confirmed that Conversation business capabilities were simultaneously exposed and
> persisted by `conversation` and `messaging` before consolidation. Conversation is
> now the sole Chat entry point at `/conversation/*`; Device, Inbox, Recovery, Key
> Exchange, and Federation APIs are exposed by their resource owners at `/device/*`,
> `/device/inbox/*`, `/recovery/*`, `/key-exchange/*`, and peer-only
> `/federation/*`. Conversation is a DDD bounded context, and a machine ownership
> Gate protects this single-owner model. Read
> [`../../../engineering/api-governance/README.md`](../../../engineering/api-governance/README.md) before further route or
> authority work.

---

## 1. Document Scope

本文档集定义：

- Peers-Touch Direct Chat 与 Group Chat 的完整产品合同。
- Model、Station、Device Messaging Engine、Desktop、Mobile 的唯一职责边界。
- 消息命令、权威事件、设备队列、ACK、重放、加密、多设备和恢复语义。
- 从用户动作到持久化、消费、UI 的端到端追踪关系。
- clean-slate 落地所需的原子切换、删除义务和验收证据。

本文档集不定义：

- Chat 页面的视觉布局；见 `docs/client/chat/` 与各平台布局合同。
- Voice/Video signaling；见 `docs/architecture/domains/chat/calling/voice-video.md`。
- 通用 Station、Desktop、Mobile 编码规范。

## 2. 背景与问题

当前 Chat 能力把消息生命周期拆散在 Station conversation/envelope、Desktop
TypeScript runtimes、Rust commands 和 UI store 中。队列、ACK、ratchet、业务消息
持久化和 UI 投影没有一个完整 owner，导致：

- realtime payload 可被并发处理，DKX 和消息顺序无法保证；
- ACK 可能早于解密与本地提交，失败后无法重放；
- ratchet 推进与 plaintext 持久化跨调用，崩溃可造成永久不可解密；
- command proposal、重试和 dedup 同时存在于内存、`localStorage`、SQLCipher 和
  Station；
- Direct、Group、multi-device、recovery 各自形成局部链路，无法证明整体可用。

本设计借鉴 SimpleX 的 Chat Core / Messaging Agent 分层、持久 command/delivery
worker 和 consumer ACK，但保留 Peers-Touch 的 PTID、多 Station authority、
device-addressed Direct sessions 与 RFC 9420 MLS。

## 3. 设计目标

1. 一个 Device Messaging Engine 完整拥有设备侧消息生命周期。
2. Station 以 authority log 和 per-device ordered queues 提供共享事实。
3. 所有可靠消息均采用 at-least-once delivery 与幂等消费。
4. ACK 只代表设备已经完成本地 durable consumption。
5. Direct 与 Group 共用 command/event/queue/receipt 框架。
6. 每个 active device 有独立 Direct sessions 和 MLS leaf。
7. fresh install 可恢复历史并以 fresh device identity 继续通信。
8. UI 只提交 typed commands、读取 projections、呈现 typed states。
9. 没有双 runtime、兼容 shim、历史 transport 或隐藏 fallback。
10. 每个完成声明必须有可复现的 native receiver evidence。

## 4. 文档导航

| 文档 | 说明 |
|---|---|
| [product-definition.md](./product-definition.md) | 用户、产品承诺与能力范围 |
| [benchmark-disposition.md](./benchmark-disposition.md) | SimpleX 等参考行为的采用与拒绝 |
| [experience-contract.md](./experience-contract.md) | 端到端用户旅程 |
| [product-state-model.md](./product-state-model.md) | 用户可见状态与恢复动作 |
| [acceptance-matrix.md](./acceptance-matrix.md) | receiver-perspective 验收与追踪 |
| [design.md](./design.md) | 整体架构、owner、数据流与 failure semantics |
| [decisions.md](./decisions.md) | 关键设计决策 |
| [data-model.md](./data-model.md) | Proto、状态机和持久化模型 |
| [message-publishing.md](./message-publishing.md) | 通用 HTTP 发布、稳定授权、统一内容与事件聚合 |
| [module-layout.md](./module-layout.md) | 目标模块布局与依赖方向 |
| [integration.md](./integration.md) | 影响面、原子切换与删除矩阵 |
| [projection-read-kernel.md](./projection-read-kernel.md) | ADR-1 列契约/具名 mapper 已落地（PR #93）；§11 为已批准的 ADR-3 单时间线表终态设计与迁移 |
| [../api-ownership/README.md](../../../engineering/api-governance/README.md) | Accepted canonical API owner, route/store hard cut, Conversation DDD, and cross-domain Federation boundary |
| [../chat-lifecycle/README.md](../lifecycle/README.md) | 当前 Chat 全生命周期产品合同与执行入口 |
| [execution-plans/20261217-single-message-timeline/plan.md](./execution-plans/20261217-single-message-timeline/plan.md) | **当前**：ADR-3 单表 `messaging_messages` 终态整合计划（9 切片，含 20261029→20261217 迁移、双端切换、备份兼容、Mobile 判决全链路与原生验收） |
| [execution-plans/20261101-send-admission-delivery-verdict/plan.md](./execution-plans/20261101-send-admission-delivery-verdict/plan.md) | MP-D33 send-intent 幂等准入 + MP-D34 送达判定视野（60s/24h）与常规负载横向验收 |
| [execution-plans/20261015-message-publishing-acceptance-v5/plan.md](./execution-plans/20261015-message-publishing-acceptance-v5/plan.md) | 通用 Message Publishing 正式验收计划；v5 保持直接管理 HTTP，并为 Native 接入已有 HTTPS Relay |
| [execution-plans/20260808-messaging-platform.md](./execution-plans/20260808-messaging-platform.md) | 已终止的历史实现与证据计划 |
| [execution-plans/20260808-review-prompt.md](./execution-plans/20260808-review-prompt.md) | 独立产品/架构/计划评审提示 |

## 5. 当前门状态

- Product：`PRODUCT_ACCEPTED`
- Architecture：`ARCHITECTURE_ACCEPTED` through revised `MP-D32` and
  `AO-D01..AO-D06`; `MP-D29` follower projection evidence remains valid under
  the Conversation owner, and Conversation DDD plus resource-owned APIs are
  accepted. `MP-D31` defines canonical submitted-command reconciliation and
  `MP-D32` defines Authority-mediated cross-Station ephemeral typing.
  `MP-D33` (device-local send-intent admission idempotency) and `MP-D34`
  (fact/local-judgment delivery verdict horizons, 60s/24h) are accepted;
  MP-D33 is implemented and MP-D34 verdict projection (attempt metadata,
  per-device x/N facts, renderer horizons) lands under the same plan;
  execution follows
  [`20261101-send-admission-delivery-verdict/plan.md`](./execution-plans/20261101-send-admission-delivery-verdict/plan.md).
- Plan：Chat Lifecycle 既有闭环仍以
  [`../lifecycle/execution-plans/20260916-chat-lifecycle-product-closure/plan.md`](../lifecycle/execution-plans/20260916-chat-lifecycle-product-closure/plan.md)
  为历史完成记录；Message Publishing 的新增正式验收使用
  [`20261015-message-publishing-acceptance-v5/plan.md`](./execution-plans/20261015-message-publishing-acceptance-v5/plan.md)
  冻结计划；v5 在 v4 缺陷修复边界上新增 Native HTTPS Relay 接入与
  canonical Plan Version 审计兼容。
  `20260808-messaging-platform.md` 已终止，只保留历史实现和证据。
- Execution：当前 Chat 产品完成度从 Chat Lifecycle 的 current-source Gate
  重新计算，不继承 MP-W* 或 NDR-W* 的完成百分比。CA-HC 由
  `peers-access-gate` worktree 独立负责，不进入本 worktree 的 active work。
- Portable Core：UCA-04A 已冻结 `messaging-store-v1`、Desktop/Mobile symbol
  inventory、generation-fenced engine lifecycle、submitted-command
  reconciliation 与 typed Host ports；在 UCA-04 hard cut 前保持 source-only，
  不声明 Desktop/Mobile production owner 已切换。
