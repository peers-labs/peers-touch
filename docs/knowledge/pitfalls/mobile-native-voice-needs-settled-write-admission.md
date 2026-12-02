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

## How to detect a recurrence

Run `python3 -m unittest tooling.acceptance.gates.mobile.simulator_social_e2e_test`.
The recorder regression requires the existing admission helper before native
input; the real-reference regression validates keyboard evidence through the
composer capture. Then run the current-source `mobile-simulator-chat-e2e` on
the retained pair. Both directions of Direct and Group Chat must record real
microphone input and the receiver must open, decode and play the resulting
audio. Source tests alone do not prove those outcomes.

The Recovery Journey has the same requirement before sending its restored
media draft through the real composer. A single open snapshot after Station
restart can precede another reconciliation; later text delivery does not
establish stable admission for the composer click. Use the same forced
reconcile and stable-open wait immediately before that click. The regression
executes the original send-phase statements with the real Messaging wait and a
controlled clock: another revocation restarts the stable window, and a permanent
closure times out without clicking. Keep the receiver delivery, private MIME,
available bytes, duplicate prevention and composer-clear assertions intact.
The current-source `mobile-simulator-recovery-e2e` must still deliver the restored
media and exercise native recording.

API delivery does not mount a new recording when the receiver is reading an
older bounded history window. The native Recovery run showed the sent voice on
Alice and an older window on Bob; the media decoder consequently had no
matching row. The original media receiver helper now uses that conversation's
existing Latest Message control, waits for the exact delivered message ID and
scrolls its real row into the viewport. It rejects hidden or ambiguous windows,
another conversation or thread, and duplicate rows before media checks.
History, scroll restoration and production following behavior remain owned by
the existing BoundedList; the Gate does not inject state or clear retained data.

The receiver regressions execute the actual JavaScript navigation and readback.
They reproduce the missing Latest action on the original helper and require
exact visible-row selection. Native recording, decoded bytes and advancing
playback still require the original current-source Journey.

Text sends can encounter the same retained window on either client. In the
formal Chat run, the sender's composer cleared and the receiver retained its
draft, but both windows excluded the new row. Text and media now share the
original Gate's `_reveal_chat_message` probe: the sender selects its unique
plaintext, and the receiver selects the resulting message ID. The probe uses
the existing Latest control and viewport scrolling; it rejects another
conversation, a thread, hidden surfaces and duplicate matches. The text Journey
then checks that same ID, exact body, composer state and delivered/read receipt.
Its four UI sends remain intact, and a visible send error still fails the run.
The JavaScript regressions cover text selection in Direct and Group windows;
only the original native Journey proves delivery and draft preservation.
