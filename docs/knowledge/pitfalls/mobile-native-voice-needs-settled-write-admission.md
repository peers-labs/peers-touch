---
kind: pitfall
title: Native Chat voice input needs settled write admission
status: active
owns:
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e_test.py
referenced-by: []
related:
  - ../../client/mobile/acceptance-setup.md
detected: 2026-11-28
---

# Native Chat voice input needs settled write admission

The two-client Chat Journey received the prior photo and found an enabled
Voice button, but a native tap did not start recording. The event-time probe
identified `recovery-write-revocation` as the actual touch target. That notice
temporarily covered the composer while Social write admission was settling.
The button's native enabled flag and earlier DOM hit test both remained valid.

The original recorder Journey now enters its draft first, then uses the
existing Messaging Journey admission helper to reconcile and require its
stable-open window. Only then does it check the visible button's availability
and hit target and issue the native tap. The product notice, permissions,
MediaRecorder, delivery assertions and wait deadlines remain intact.
Do not hide the notice, replace the native tap with a JavaScript click, or
inject audio to work around this condition.

Run `python3 -m unittest tooling.acceptance.gates.mobile.simulator_social_e2e_test`.
The recorder regression requires the existing admission helper before native
input; the real-reference regression validates keyboard evidence through the
composer capture. Then run the current-source `mobile-simulator-chat-e2e` on
the retained pair. Both directions of Direct and Group Chat must record real
microphone input and the receiver must open, decode and play the resulting
audio. Source tests alone do not prove those outcomes.
