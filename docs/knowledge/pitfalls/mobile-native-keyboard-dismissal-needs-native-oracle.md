---
kind: pitfall
title: Mobile keyboard dismissal needs a native observation
status: active
owns:
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e_test.py
referenced-by: []
related:
  - ../../client/mobile/acceptance-setup.md
detected: 2026-11-28
---

# Mobile keyboard dismissal needs a native observation

The Chat composer Gate captured an emoji panel while the iOS keyboard still
covered the bottom of the screen. Its browser observation already reported
an unfocused input and a composer inside the viewport. Browser blur and two
animation frames had completed before the system keyboard finished closing.

The original composer Journey now uses its existing Appium session to read
the native accessibility tree. It waits until no visible
`XCUIElementTypeKeyboard` remains, saves the redacted tree, then captures the
emoji screenshot and browser geometry. The result requires that native
observation and its artifact reference. Transport failures, malformed XML and
a missing application tree fail the check; they never mean the keyboard is gone.
Product animations and device data remain intact.

Run `python3 -m unittest tooling.acceptance.gates.mobile.simulator_social_e2e_test`.
The regression requires waiting past a visible keyboard and propagating invalid
native reads, and rejects missing or positive keyboard observations in Chat
proof. Then run the current-source `mobile-simulator-chat-e2e` on the retained
native pair and inspect all four Direct/Group emoji screenshots and native
trees. Unit tests alone do not prove the stable native layout.
