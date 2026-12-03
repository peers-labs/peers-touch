---
kind: pitfall
title: Reversible message height must retain a temporarily clamped reading position
status: active
owns:
  - apps/desktop/src/components/MessageList.tsx
  - apps/desktop/src/components/MessageList.locator.test.tsx
  - tooling/acceptance/gates/agent/workspace_command_journey.py
referenced-by: []
related:
  - docs/client/common/ui-identity/modules/agent/README.md
  - docs/knowledge/pitfalls/virtualized-message-focus-must-wait-for-landing.md
detected: 2026-11-30
owner: Agent / Client Platform
review-cadence: on-change
---

# Reversible message height and reading position

The original Native command Journey on `ac15f54fd6a3388b347753cbc1c0d693792c0899`
restored its tool panel from 236.84375px to the original 327px, but the reading
anchor remained 6px away. Four stable frames retained the same error after the
scroll range recovered to 1537px. Waiting longer did not repair the product.

The browser had clamped scrollTop from 1453px to the temporary range end,
1447px. MessageList retained only this new top and its tail-following flag.
Expanding the same card could therefore not recover the previous reading
position. An early one-frame oracle also sampled a stale range, so both
measurement timing and product state had to be inspected.

The existing message-list scroll owner retains the original top only when a
shrinking range clamps it. Measurement updates restore it as far as the range
permits and clear it once reachable. Handle the clamp whether its scroll event
arrives before or after the React measurement commit. An actual reader scroll,
wheel gesture or selected task clears this pending restoration. Do not change
the shared disclosure's animation or add a second scroll controller.

## How to detect a recurrence

The public MessageList handle regressions cover both event orders, repeated
animation measurements, reader cancellation, navigation and tail following:

Cold Topic mounts must also establish tail following independently of estimated
row heights. On `e2ba06f509a893d33d21313a7048f531a18e94d5`, the original Browser
Journey received the real model's `ask_user` in 3970ms and rendered its approval
card at y906. The message viewport was 613px high, its content was 1044px high,
and scrollTop remained 0. The tool projection and ordered reading were correct.

MessageList had initialized its following flag from the unmeasured estimated
range, before the original rows fit inside the viewport. It then kept that
false flag when a later request and approval card grew below the composer.
Initialize a newly mounted Topic as following; retain the original scroll and
message-navigation transitions that detach it. Do not scroll the Browser
question separately, change its state, steal focus, or add a polling loop.
The regression first checks the cold estimate, then a fitting measured history,
then a growing approval card. It also checks that a real reader scroll remains
unchanged when the same range grows.

```sh
pnpm --dir apps/desktop exec vitest run src/components/MessageList.locator.test.tsx
```

The original `agent-workspace-command-native-e2e` Journey still requires the
actual tool panel, focus, reversed animation and reading anchor within 2px.
Run it first in development mode and then on the final source as formal
Acceptance. Static regressions do not replace that product proof.
