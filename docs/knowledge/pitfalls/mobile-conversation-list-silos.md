---
kind: pitfall
title: Mobile Chat and Agent rows drift when each owns display geometry
status: active
owns:
  - packages/ui/composite/src/conversation-list/
  - packages/ui/composite/src/mobile-agent/
  - packages/prototypes/mobile/chat/src/app/screens.tsx
  - packages/prototypes/mobile/chat/src/mobile-app.css
  - packages/prototypes/mobile/chat/scripts/
related:
  - docs/architecture/platform/client/ui-system/specs/domain.md
  - docs/client/mobile/chat-layout-contract.md
  - docs/architecture/platform/client/mobile/agent-capability-design.md
detected: 2026-12-06
owner: Client Platform / UI System
review-cadence: on-change
---

# Mobile conversation list silos

Chat and Agent used separate row padding, avatar scales and action paint.
Balancing Agent's native scroll gutter then added another page inset, leaving
Agent noticeably farther from the phone edge than the adjacent Chat list.
Changing the extra inset did not address the duplicate display owners.

Both adapters now consume the shared ConversationItem Web presentation.
The governing domain spec owns the API and geometry; adapters retain their
original data, unread/phase projections and commands. Do not recreate
`ma-conv-row`, `ptc-mobile-agent-row` or a private list gesture. Non-conversation
resource records are separate business content, not an alternate conversation
skin.

## How to detect a recurrence

Verify both visible lists in the same phone frame. Compare actual row edges,
avatar dimensions, title/preview/time sizes and action targets. Open more,
close it and check focus and row geometry. Exercise Chat pin/mute/search/open
and Agent pin, same-region reorder, cross-region cancellation and search
destination. Query visible nodes: retained hidden pages can otherwise supply
false readback. Migrate old verification selectors to the shared row hook or
stable domain action IDs in the same change.
