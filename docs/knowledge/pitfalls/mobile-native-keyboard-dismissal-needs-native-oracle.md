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

`ArtifactSession.write_bytes` returns an `ArtifactRef`. The Journey converts it
with `to_dict()` before adding it to the result, as it does for screenshots and
DOM captures. Keeping the object in the result makes the in-memory proof reader
fail before the JSON writer can serialize it. The regression runs the composer
capture with real reference objects, then serializes and validates its result.

## How to detect a recurrence

Run `python3 -m unittest tooling.acceptance.gates.mobile.simulator_social_e2e_test`.
The regression requires waiting past a visible keyboard and propagating invalid
native reads, and rejects missing or positive keyboard observations in Chat
proof. Then run the current-source `mobile-simulator-chat-e2e` on the retained
native pair and inspect all four Direct/Group emoji screenshots and native
trees. Unit tests alone do not prove the stable native layout.

## Follow-up: geometry callbacks failed during native keyboard transitions

The retained pair completed native text and media, then entered the root error
screen while the composer Journey read its two-frame geometry through
`execute_async_script`. The captured uncaught exception was a native Inspector
`TypeError`; application callback observers captured no corresponding exception.
That observation does not identify the installed WebKit defect or its version.

A full comparison kept the original text, photo, recording, native keyboard
actions and all twenty geometry observations. Changing only the geometry
transport to synchronous start and result polling completed every observation
without the root error. This diagnostic remained UNPROVEN; it could not publish
Chat proof.

The original Gate now owns a private deferred geometry read. It still waits two
animation frames and computes the same geometry. It reports callback exceptions
through its result slot, rejects missing or invalid results, and deletes that
exact slot after success, failure or timeout. A late callback cannot recreate a
deleted slot. Product callbacks, animation scheduling and all layout, keyboard,
media and screenshot assertions remain intact.

The same unit command executes the actual JavaScript with pending frames,
callback failures, cancelled reads and the original geometry values. It also
checks transport failure, timeout and the full twenty-state capture. Formal
proof still requires the unmodified native Chat entry point and visual review.

The composer draft writer also waits two animation frames after its original
textarea setter and bubbling input event. Leaving that writer on Appium's
asynchronous callback transport retains the same dependency immediately before
native keyboard focus. It now starts the original write synchronously and reads
its private result slot under the unchanged convergence deadline. A missing
input or rejected value still retries the original write; callback errors,
invalid results, transport failures and timeouts fail the Journey. Each retry
replaces the slot object, so a superseded callback cannot finish a later write
or recreate a deleted slot. The regression executes the actual setter, event,
frames, cancellation and retry fencing. This transport correction does not
identify a WebKit version defect or qualify native Chat by itself.

Reopening a retained conversation can finish its saved-draft restoration after
the writer's two-frame callback. A native run completed all four text sends,
then could not open More: the callback had observed an empty input, but the
current composer already displayed the retained unsent text. Reading only the
completed slot accepted that earlier value.

The same writer now checks the current visible, connected textarea when it
reads a completed string result. A restored or replaced value retries the
original write under the same deadline; a removed or hidden input cannot pass
from its earlier snapshot. The regression runs the actual start and read
scripts, restores text between callback completion and polling, and requires
a new write before success. This fixes the stale draft observation. It does
not establish the cause of the separate uncaught script exception.
