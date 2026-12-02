# Chat Lifecycle

> **Status**: active
> **Version**: v1.2
> **Created**: 2026-09-16 | **Updated**: 2026-09-18
> **Owner**: Chat Product Team
> **Module**: `apps/desktop/`, `apps/mobile/`, `apps/station/app/subserver/`

---

## 1. Document Scope

This document set defines the product-grade Chat lifecycle from finding another
person through relationship establishment, conversation use, rich messaging,
recorded voice, one-to-one and group live voice/video, group participation, and
durable continuity.

It defines:

- one cross-domain product boundary and readiness claim;
- complete Desktop and Mobile user journeys and visible states;
- the composition of Actor, Social, Conversation, Device Messaging Engine,
  Realtime, Federation, and Recovery owners;
- current capability truth and receiver-perspective acceptance;
- the only active execution plan for Chat product completion in this worktree.

It does not redefine the internal authority or protocol ownership of those
domains. `20260906-conversation-authority-hard-cut.md` is executed in the
`peers-access-gate` worktree and is not an active plan here.

## 2. Product Goal

A user can find another person, establish a trusted relationship, open a
conversation, exchange text and rich media, record and play voice messages,
complete live one-to-one and group voice/video calls, use groups, and continue
after disconnect, restart, device change, or Station boundary.

No capability is product-ready merely because source, tests, or historical
evidence exist. The current exact source must pass the required sender,
receiver, durable-readback, and cleanup evidence.

## 3. Governing Boundaries

| Concern | Existing owner |
|---|---|
| Actor search and identity | Actor / Federation Discovery |
| Friendship lifecycle | Social |
| Conversation membership and ordered facts | Conversation |
| Device encryption, delivery, local history, attachments | Device Messaging Engine |
| One-to-one and group call signaling | Realtime |
| One-to-one live media | Client WebRTC with TURN fallback |
| Group live media | Separate SFU architecture required by `CHAT-D09` |
| Cross-Station transport | Federation |
| Product readiness | Chat Lifecycle acceptance matrix |

## 4. Document Navigation

| Document | Purpose |
|---|---|
| [product-definition.md](./product-definition.md) | Product promise, capability scope, and platform claims |
| [experience-contract.md](./experience-contract.md) | Complete user journeys and recovery paths |
| [attachment-viewing.md](./attachment-viewing.md) | File details, resumable viewing, native open/export and cache isolation |
| [Attachment viewing implementation](./execution-plans/20261024-attachment-viewing/plan.md) | Approved double-client file consumption and verification scope |
| [product-state-model.md](./product-state-model.md) | User-visible state machines |
| [acceptance-matrix.md](./acceptance-matrix.md) | Receiver-perspective evidence contract |
| [pairing-coverage.md](./pairing-coverage.md) | Desktop/Mobile 发起方向、同站/跨站与待补验收 |
| [current-capability-audit.md](./current-capability-audit.md) | Current source and evidence classification |
| [design.md](./design.md) | Cross-domain ownership and runtime composition |
| [self-direct.md](./self-direct.md) | Self-direct (Saved Messages): one-member Direct semantics, identity, delivery and client surfaces |
| [decisions.md](./decisions.md) | Accepted lifecycle integration decisions |
| [data-model.md](./data-model.md) | Canonical cross-client type hierarchy and projection invalidation |
| [module-layout.md](./module-layout.md) | Model, Messaging Core, Station, Desktop, Mobile, and Gate ownership |
| [integration.md](./integration.md) | Existing source mapping, cutovers, and retained owners |
| [Desktop 与 Mobile Chat 统一项目](./proposals/20260921-desktop-mobile-chat-unification-project.md) | Desktop↔Mobile 联调、客户端架构统一与 legacy hard-cut 待评审项目提案 |
| [execution-plans/20260916-chat-lifecycle-product-closure/plan.md](./execution-plans/20260916-chat-lifecycle-product-closure/plan.md) | Replacement product-first execution plan |

## 5. Superseded Execution Plans

- `../messaging/execution-plans/20260808-messaging-platform.md` is
  historical implementation evidence only.
- `../../../engineering/acceptance/execution-plans/20260824-native-desktop-runtime-cells.md`
  is historical runtime-cell evidence only.

Neither plan may supply current progress, current task selection, or readiness
claims for Chat Lifecycle.
