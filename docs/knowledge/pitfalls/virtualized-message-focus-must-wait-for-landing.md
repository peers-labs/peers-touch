---
kind: pitfall
title: Virtualized message focus must wait for measured landing
status: active
owns:
  - apps/desktop/src/components/MessageList.tsx
  - apps/desktop/src/components/MessageList.locator.test.tsx
  - tooling/acceptance/gates/agent/chat_layout_history.py
referenced-by: []
related:
  - docs/architecture/platform/client/ui-system/specs/navigation.md
  - docs/client/common/ui-identity/frontend-component-tree.md
detected: 2026-11-30
owner: Agent / Client Platform
review-cadence: on-change
---

# Virtualized message focus must wait for measured landing

## Symptom and cause

The original 1000-task Native layout Journey reached the middle request but
failed its destination-focus wait on source `1f00ea741cf297672b6c0f1cefb85aa4af9a6244`.
The previous weaker observation had already recorded an unfocused pointer
destination.

MessageList consumed its pending focus as soon as the estimated target row
mounted. Variable-height reconciliation can remove and recreate that node.
The deterministic locator regression reproduces this lifecycle: after the
temporary unmount, the later target cannot receive the already consumed focus.
Moving the same early handoff into a layout effect does not repair ownership.

## Mitigation

Use the original virtualizer's public scrolling state and measured target
offset to identify the landing before consuming the pending focus. Preserve
immediate repeated navigation when the destination is already measured and
visible. A new pointer or keyboard action cancels the pending handoff.
The message-list owner releases its listeners and highlight timer on unmount.
Do not add a second scroll owner, fixed delay, polling focus loop or private
virtualizer-state dependency.

The governing navigation spec owns this rule. The original Native oracle
still requires the actual request, alignment or legitimate end clamping,
highlight and focus together. Failure captures the destination observation
and screenshot before the fixture is released.

## Cold unmeasured destinations

The comparable 100-task Native history also exposed the initial-size cost:
an 80px estimate mounted 34 rows across three changes on the first middle
jump, including nine repeated row mounts, and recorded a 451ms interaction
frame. Subsequent measured first/last jumps mounted 9–13 rows and stayed
within 116ms in that run.

Disabling the React adapter's synchronous notifications was not a valid fix.
On source `3b9bdddb3bd6beabbc00bbdc9ffeed89abccf51b`, the original Native
Journey displayed Task 50 below the top of the viewport and failed the
combined alignment/focus wait. Keep the normal adapter scheduling for this
locator unless exact-source Native evidence proves the same landing contract.

For dynamically measured items, the
[official estimateSize guidance](https://tanstack.com/virtual/latest/docs/api/virtualizer#estimatesize)
recommends a comfortably large initial estimate. MessageList uses a
conservative multiline estimate; actual row height and final alignment still
come from TanStack measurement. The estimate is not a message-height limit.
Do not pre-render the whole history, add a second scroll correction loop, or
relax the Native timing and destination assertions to hide a cold-jump failure.

## How to detect a recurrence

```sh
pnpm --dir apps/desktop exec vitest run src/components/MessageList.locator.test.tsx
python3 tooling/scripts/acceptance-run.py --gate agent-chat-layout-native \
  --runtime-cell desktop-linux-native --execution-policy development \
  --work-item agent-core-capability-parity-20261128 --stop-on-failure --dry-run
```

Prepare and execute the original native Journey through the runtime owner.
Check first pointer, repeated first/last keyboard and list destinations.
The component regression supports mechanism attribution; only the original
current-source Native Journey and formal Gate prove product behavior.
