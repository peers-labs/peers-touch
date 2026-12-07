---
kind: pitfall
title: Native startup and chooser proof require scoped AX object identity
status: active
owns:
  - apps/desktop/src-tauri/src/application/tray/
  - apps/desktop/src-tauri/Cargo.lock
  - apps/desktop/src-tauri/src/main.rs
  - apps/desktop/src-tauri/src/interface/tauri_commands/oss.rs
  - tooling/acceptance/drivers/native/
  - tooling/acceptance/provisioners/native_desktop_macos.py
  - tooling/acceptance/gates/chat/native_file_picker.py
  - tooling/acceptance/runtime-cells/desktop-macos-native.yaml
  - tooling/acceptance/core/runtime_cell.py
  - tooling/acceptance/tests/test_native_desktop_macos.py
  - tooling/acceptance/tests/test_native_observation_diagnostics.py
  - tooling/acceptance/tests/test_macos_operator.py
  - tooling/acceptance/tests/test_file_chooser_qualification.py
related:
  - docs/architecture/engineering/acceptance/decisions.md
  - docs/architecture/engineering/acceptance/integration.md
referenced-by: []
detected: 2026-11-08
---

# Native startup and object identity

## Symptom and root cause

Independent native reads observed changing numeric window titles while the
frontmost PID, pointer and original focus fields remained equal. The original
oracle included that mutable title in its identity and stability comparison.
CFHash equality across short-lived processes could not prove object equality.
Another observed error read window flags from AXWindows[0] instead of the actual
focused window; enumeration order did not represent focus.

These are Driver identity failures. They do not prove the cause of an earlier
unobserved failure or establish Social readiness.

## Mitigation and recurrence constraints

The current contract is [D-22](../../architecture/engineering/acceptance/decisions.md#d-22-desktop-input-separates-non-intrusive-semantics-from-isolated-native-proof).
The original Native Driver retains actual AX control/window references within
one bounded observation scope and uses CFEqual. Every request supplies fresh
reads; a changed object or original identity field fails immediately against
the frozen baseline. Present controls require role and CF identity. Missing
objects cannot become a stable empty identity; only explicit OS NoValue may
qualify with a real focused window under the rule below. Title, value, counts
and CFHash never substitute for object equality.
All consumers explicitly close the scope, including construction, launch,
staging, selection and cancellation failures. Cleanup failure stays failed.
Cell qualification performs one probe against one frozen prelaunch baseline.
Focus resource names also describe actual interference and cleanup failure;
retrying by resource name must never replace a failed baseline with a later
successful one.

Startup still resolves the official Wry 0.57.1 fix through Cargo and requires
the supported Tauri launch API. Configure focus before construction, use
Accessory policy and `activate_ignoring_other_apps(false)`, and verify a visible
process-owned window. Hidden/delayed presentation, interception and edited
dependency caches cannot supply proof. The operator is frozen before launch;
its PID must differ from the target, and no app is activated to manufacture it.

The acceptance window's existing `CanJoinAllSpaces | FullScreenAuxiliary`
configuration applies to both input modes. Restricting it to exclusive input
leaves a semantic window in one Space: switching desktops can remove the
window from the screen while the frontmost application PID remains unchanged.
An independent AppKit window comparison confirms that the collection flags
expand Space membership without changing the frontmost PID or pointer.
Keep the ordinary `NSNormalWindowLevel`; Space membership must not force
activation or window stacking. The original Native Journey must still prove
on-screen presentation, frame progress and operator preservation.

The Windows Computer Use Journey on `adef70bb1` observed the editor as
foreground, then Cua refused a foreground click because the actual foreground
became the Peers main window. The exclusive Acceptance initializer had made
that main window always-on-top, covering the ordinary editor at the click
point. Apply the ordinary document-tier rule in Acceptance design §4.12 at
`configure_acceptance_window`; do not raise the external editor or change Cua's
input implementation. The original Journey now reads native window bounds and
point ownership before releasing its first live request. Its focus-baseline
regressions must reject a covered editor and an unreadable window stack without
releasing that request. Native edit/save still requires the original runtime.

Keep the operator pointer on the probe-window display before launch. A native
chooser can cause Window Server to nudge a pointer on another display. Driver
must not warp or restore it. Serialize Native operations in the shared GUI
session; Station leases do not isolate the operator pointer.

The same exact-PID AX panel finder serves observation and selection. Panel
presence is absent/present/absent, independently of window/sheet cardinality.
OSS file, folder and Social image commands bind the actual Tauri caller window
through `AsyncFileDialog.set_parent`. Rfd's implicit parent selection consults
the process main window and then its first enumerated window; that is not the
caller's identity. An original unparented qualifier entered the real Rust
command and remained pending while the exact-PID panel was absent. That
observation does not identify which implicit parent Rfd chose. The explicit
binding must still pass the original open/select/close, callback-path, file-byte
and operator-preservation qualification before it can support a Native Journey.
Traverse controls by depth with the original bounds; release copied arrays and
propagate unreadable subtrees when no earlier target exists. Home lookup requires
sidebar AXStaticText before reading its value. Column-browser mutable selection
can be rejected by the cross-service AX boundary; the original Search field
confirmation, unique filename row through AXSelectedRows and OKButton remain the
semantic selection owner. Unknown action outcomes are never replayed. Parent
still verifies the actual callback path and unchanged file bytes.

Search `AXConfirm` failure must preserve its original action error. A global
Return-key fallback targets the operator's foreground application, not the
process-owned native Search field, and can repeat an already committed action.
The selector must never post that key. The confirmation regression injects
failed/unknown AX replies and requires exactly one process-scoped action.

The depth walk starts from all exact-PID owner windows together. Completing a
deep walk of the first window before checking the second can exhaust the read
budget or hit an unrelated unreadable subtree before an available OpenPanel
control. The first verified panel path ends the observation; later unrelated
windows cannot invalidate that presence. If no earlier target exists, read
failures still propagate and cannot supply absent-panel evidence.

An attached panel's document window can expose its `OKButton` while also
containing a WKWebView. Returning that window as the selection root walks
unrelated content and can fail on `AXChildren` before finding the panel's
sidebar. The shared finder verifies the owner's actual `AXSheets` first
and retains the sheet containing the native confirmation control. Failed
sheet reads remain terminal; sheet counts alone never establish presence.
A synthetic unreadable WebView sibling reproduces the old scope error and
requires balanced sheet/button ownership. Real AppKit sheet selection and the
same current-source Native Cell Journey remain separate required evidence.

A real `chooser-open` attempt exhausted its AX observation budget while reading
`AXIdentifier`; the reported `focusDeadlineExceeded` is also used for AX read-cap
expiry and does not identify the focus phase. A synthetic wide tree reproduces
that timeout with the actual AX reader despite an available native default
button. The same finder now checks the owner's `AXDefaultButton` as specified
by D-22 before its original depth walk. This regression establishes the
traversal defect; the same real Cell Journey must verify that direct reference
on the current native chooser. Unsupported or differently identified buttons
still use the depth walk, and refusal/late replies retain status and release
all copied values. No historical failure is reclassified as product proof.

A later prelaunch observation produced only a parent `TimeoutError` because
the original child did not return within the enclosing deadline. No child AX
status or raising line was observed, so that report cannot identify whether
support initialization or a native read stalled. Under D-22, the same child
now emits fixed phase labels, and the parent retains its last entered phase
and current liveness through one bounded nonblocking stderr read. Private
stderr text never enters diagnostics. Synthetic slow-support and slow-native
cases must retain their distinct phases, the same sticky timeout and complete
pipe/process cleanup. The original Cell Journey must reproduce any remaining
stall; a phase label alone does not establish its cause or grant qualification.

AXReadSession remains the shared read/status/deadline owner. Only explicit
NoValue/Unsupported represents optional absence; required windows reject null,
empty or failed reads as appropriate. Preserve OS status, returned-value
presence, read duration, original failure function/line and actual queried PID.
All focus attributes use the original one-second deadline, including startup.
Cold child imports previously initialized Acceptance Core and the parent macOS
adapter, followed by Python AppKit on the first frontmost query. Measured
imports alone could exceed that focus deadline before an otherwise successful
AX read returned. The scope now imports a lean child protocol and AX reader;
Driver package exports load their owners lazily. Shared pure control conversion
preserves every original identity field. Typed Objective-C calls query the
same NSWorkspace API with a balanced autorelease pool and fresh application
state. A subprocess import guard rejects Acceptance Core, parent adapters and
Python AppKit in the child dependency graph. Startup still consumes the same
deadline, and the original Cell remains the required product verification.
Expiry between focus samples additionally retains the completed sample count,
the focus time remaining on child entry and the actual frontmost-query duration.
These local timings distinguish startup consumption from an unstable sequence;
they cannot establish an unobserved historical cause or extend any deadline.
The parent binds that deadline separately from the enclosing original
three-second observation deadline. Panel reads use their original AX read cap
and the remaining observation time; they cannot extend focus or scope. General
control/full subprocess limits remain two/three seconds. Checked
one-shot mutations use their original operation deadline rather than inheriting
the short read cap. No budget, cache, exception text or private title is added
to manufacture a successful sample.

A later real prelaunch request expired before its first focus-control read.
The original shared frontmost PID helper initialized the full AppKit Python
wrapper inside that startup budget. A controlled real-observer comparison
reduced the initial sample from 0.493 to 0.283 seconds by loading the framework
and resolving NSWorkspace directly through objc. The helper now uses that
same system class and queries the application on every call. Regression
checks reject a full wrapper import, observe changing PIDs and absent apps,
and preserve native lookup failure. This removes measured startup overhead;
it does not establish a unique historical cause or qualify a product Journey.

The scoped observer starts a panel read observation after focus stabilizes:
focus attribute reads narrow the shared AX session deadline, which must not
leak into the separately bounded panel phase. Regression must use the actual
`AXReadSession.begin_observation`, not a panel stub that ignores its deadline.

The shared focus consumer reads only its actual AX objects, role/subrole,
frontmost PID and window identity flags. It does not request AXTitle, AXValue,
AXWindows or AXSheets for a keyboard-focus comparison. Those incidental reads
can consume the one-second two-sample budget or fail despite available focus
objects. General control observation still reads and validates display fields;
panel observation still requires its own exact-PID native presence. Failures
of any required identity field remain terminal, with the original status,
deadline, sticky baseline and CF ownership.

An explicitly absent focus object retains the actual queried/frontmost PID,
control/window presence, role presence and original window flags in the
Driver's typed failure. Do not export object addresses, titles or values.
`AXReadSession.copy_attribute_or_no_value` preserves only explicit
`AXErrorNoValue` (-25212), with no returned object and an unexpired reply, as
`AXAttributeNoValue`. Other optional attributes retain their original policy;
unsupported focus attributes, read failures and null-success replies cannot
supply this state. Absent-control qualification requires the application's
actual `AXFocusedWindow`, readable frontmost/main Boolean flags, and CFEqual
agreement between the observed window and a fresh application AXFocusedWindow
reference. The window's optional AXFocused Boolean does not supply focus truth.
Main-window fallback is unavailable for that qualification.
The same window must compare equal across two fresh samples and to the frozen
baseline. NoValue→present→NoValue, present→NoValue→present, a different same-title
window or a changed flag fails at the first changed sample, including initial
stabilization. Null controls never enter CFEqual. References, deadlines,
sticky failures and child cleanup retain the original owners. This permitted
state does not grant physical input or native-focus proof.

Binding discovers and proves the reviewed canonical Station origin before a
loopback fault proxy is switched in, and restores that origin before restart.
An early loopback origin cannot satisfy signed discovery.

## How to detect a recurrence

The original Computer Use run on `f3e582e62` found a stale System Events menu
tree after the task added its native status item. In the same paused phase and
exact PID, AppleScript returned only the main tray while a direct
`AXExtrasMenuBar` read returned `电脑操作` with title `暂无工具运行`. A successful
tray creation or its internal rectangle cannot substitute for the current OS
object. The native adapter now resolves that fresh AX tree for both inspection
and menu actions. It retains one exact item and menu entry, rejects duplicates
or disabled actions, balances CF references and sends each `AXPress` once.
The original main-window Show path still checks window visibility and focus;
a menu action alone does not prove those outcomes.

Run `macos_status_items_test.NativeStatusItemTests` and
`macos_test.MacOSStatusItemAdapterTests` for replacement-tree reads, ambiguous
identity, unknown replies, disabled actions, read expiry and reference cleanup.
These regressions remain Driver evidence; the original native Journey must
separately verify the current tool title, mirror pixels and task controls.

The `bd15d4cff` original Journey resolved the status item but expired its tree
read phase after the acknowledged opening `AXPress`. The menu read now begins
a new observation phase within the same operation deadline. Slow successful
actions may consume the first read budget; failed or unknown actions never
start another phase or repeat the press. The original total deadline remains
unchanged, and a menu read after its expiry still fails.

The `f2aac307c` one-shot diagnostic observed an acknowledged status-item
`AXPress` followed only by empty `AXChildren`. The pinned tray-icon 0.25.1
keeps its menu in a private mouse overlay, attaches it only during that
mouse handler and clears it afterwards. The Computer Use monitor now owns
one AppKit status item with a persistently bound Muda menu, using the same
Tauri event dispatcher and original task eligibility checks. Its native
item and menu are retained and retired together on the main thread.
Do not patch the dependency cache, forward AXPress to private selectors or
add a global click fallback. The original Journey must still prove the real
menu action, mirror pixels and task lifecycle.

The mirror action uses the existing one-shot status-menu operation. The
main-window Show operation retains its separate visibility and focus wait.
Applying that Show wait to the mirror conflicts with the original requirement
that opening the mirror preserves the external editor's foreground focus.

The original macOS Journey on `6969eaa3e` froze a control whose `AXWindow`
did not compare equal to its retained focused window. AppKit key/main window
numbers and the main WebView's active element stayed unchanged through mirror
construction and menu selection. Restoration had admitted any readable role
after the controller collapsed, while AX still exposed the previous control.
General control readback now copies that control's `AXWindow` and compares it
to the observed focused window with CFEqual. Restoration cannot finish for a
foreground Peers app until this relation matches. Missing or unsupported
relations remain false; refused or late reads remain failures. The copied
reference is released on every path. The independent scoped observer retains
its original fields, reference comparison, NoValue policy and deadlines.
Run the actual reader's same/different/absent/refused/late relation regressions
and the original geometry restoration checks. The current-source native
Journey still owns instantaneous focus, mirror pixels and task-lifetime proof.

On `c3003bada`, the original opening `AXPress` returned -25204 while the actual
system screenshot showed the opened menu. AppKit menu tracking can hold that
call until selection; serially waiting for its reply prevents the next action.
The existing Driver now observes during that single call, retaining the opening
reference independently. It requires `AXSelected` on the exact status item
before selecting its unique enabled entry, then verifies both replies within
the unchanged operation deadline. Closed persistent-menu children, an unknown
opening reply or a failed selection cannot establish success or authorize retry.
Regressions cover synchronous tracking, closed-menu refusal, both unknown-reply
positions and balanced references. The original Journey still owns mirror,
editor focus and task-lifecycle proof.

The next original Journey passed menu selection and opened the mirror WebView,
then failed its native identity check. `window_ids` had reused the document
enumerator's normal-tier-only filter, while the mirror is an auxiliary floating
window. General visible-window identity now includes auxiliary tiers and keeps
the same exact-PID/title matching. Document read/close still select normal-tier
documents. The embedded-probe regression verifies both scopes, foreign-PID
exclusion and zero-alpha refusal; it cannot replace the original mirror Journey.

```bash
.local/acceptance/python-venv/bin/python3 -m unittest \
  tooling.acceptance.tests.test_macos_operator \
  tooling.acceptance.tests.test_native_desktop_macos \
  tooling.acceptance.tests.test_native_observation_diagnostics \
  tooling.acceptance.tests.test_file_chooser_qualification \
  tooling.acceptance.drivers.native.macos_test \
  tooling.acceptance.gates.chat.native_file_picker_test
```

Require actual CFEqual discrimination between same-title windows and
same-role controls, stable identity after content changes, unchanged strict
Core comparison, explicit NoValue with the same focused window, absence/presence
and window/flag drift rejection, unsupported/error/null/late replies, fixed
request/scope deadlines, protocol rejection and balanced
reference/process cleanup. The real AppKit test and synthetic protocol tests
are Driver evidence only. Run the exact selected current-source Native
qualification and product Journey separately, preserving every original phase,
callback/file check, source/Cell binding, receiver assertion and owned cleanup.
