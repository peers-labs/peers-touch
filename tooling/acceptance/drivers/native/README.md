# Native Acceptance Drivers

Platform adapters own native input, screenshots and OS observations. Runtime
bindings authorize and isolate a target process before a business Gate uses
these adapters.

`element_click.py` consumes the single DOM target owner in `drivers/dom.py`.
It keeps Native process activation, exclusive-input admission, exact window
ownership and final geometry requalification. Modal background, clipping,
inert and disabled targets cannot receive a click. DOM qualification does not
grant native authority or retry an unknown action.

macOS window-bound captures use the Window Server ID observed at the requested
process-owned point. `capture_window_screenshot` excludes window shadows and
returns that window's global logical bounds after verifying the same ID, owner
and bounds again. Consumers map pixels from the window origin, including
negative origins and secondary displays; shell `screen.width` is not capture
identity. Unsupported adapters fail explicitly. These read-only observations
do not grant native input or product proof.

Native clipboard content and file drops require exclusive input in the bound
isolated GUI session. `write_clipboard_content` keeps the existing text owner;
the Linux adapter additionally publishes verified PNG bytes with the actual
`image/png` X selection target. Unsupported platform/type pairs fail explicitly.
It never converts an image to text or substitutes a DOM clipboard event.

`replace_text_to_process` replaces an already focused field with real native
keys without reading or replacing any clipboard representation. macOS validates
the full Unicode value and the current Command keyboard layout before native
select-all, then emits private-source HID key pairs. Shortcut keycodes come
from TIS/UCKeyTranslate, including Command-dependent layouts.
Linux qualifies the complete printable ASCII value against actual XKB
symbols, key types/actions and Control/Shift bindings on the same Xlib
connection. Under its server grab it verifies the active PID, actual keyboard
focus ancestry, released keys and default XKB state, then rechecks mappings.
It rejects existing active grabs and conflicting passive key routes on the
focus/pointer ancestry, including root and window-manager frames. It releases
all of its own qualification grabs before select-all and XTest typing while
retaining the server grab. Foreign registrations are never removed.
Unsupported text, layouts or adapters fail before selection. Product
Journeys still require trusted page input and exact receiver readback.

Linux `drop_files_to_process` checks the original process's actor root and
rejects foreign files, symlinks, duplicate paths and foreign drop points.
`linux_xdnd.py` owns one bounded Xdnd version 5 copy transfer through the native
X server. It offers `text/uri-list`, supplies the selection only to the native
receiver, requires accepted copy and completion responses, and releases the
source window and selection on every exit. No product selector or attachment
assertion belongs to this protocol owner.

The original Linux remote-control entry transports the same MIME bytes, staged
paths, process and point to those adapters. The business Journey owns visible
staging, upload, removal, committed message and model-consumption checks.
`test_native_file_input_x11` opts into an isolated X11/GTK framework receiver
with `PT_NATIVE_X11_SELF_TEST=1`. Its raw selection, real keyboard paste and
native drop round trips are framework evidence. Text tests use a real bounded
Openbox owner and require successful foreign-grab setup before checking
zero delivery to its owner or the original GTK field. They cannot replace the
current-source product Runtime Cell or formal Suite.

Linux Save selection uses the one observed native dialog on the Cell's
isolated display. It includes the target's process-owned dialogs, descendant
Zenity dialogs and the GTK portal backend. A descendant dialog remains
discoverable when the main application covers it; unrelated Zenity windows
are rejected. Selection verifies a live target window, rejects ambiguity,
and activates the exact dialog. The Gate triggers Save, observes closure and
checks the actual saved bytes.

Actor file observations and temporary absence faults stay in that same Cell.
The binding reads the launched session's storage root, verifies transported
bytes, and restores an original file by rename on every exit. The Cell rejects
unowned actors, foreign paths, symlinks, unbounded reads/searches and restoration
over an existing file. A fault never manufactures replacement product bytes.

Directory fixtures are staged below the bound actor root with their nested
files and empty directories intact. Binding checks every transported file
against its input. Actual outputs are read and enumerated in the Cell; a local
fixture cannot stand in for a remote tool output. Fixture creation requires an
absent target, and replacement requires the exact original digest.

A successful `preserve_state` stop receipt retains file ownership until the
Cell's final cleanup. This permits a Journey to inspect or edit its real file
while Desktop is stopped without inventing a live process. A normal stop or
an unverified retention receipt grants no file access. Linux actor startup
sets the process working directory to its own root, keeping Anchor downloads
inside the same resource and cleanup boundary.

Native WebDriver listener observations probe the actual actor port inside the
Cell network namespace. A listening orchestration SSH forward supplies no
listener evidence. Unsupported observation, unowned actors, missing ports and
transport errors fail closed; only a verified retained stop can report absence
after its actor is released. The business Journey observes native close and
listener absence before invoking its owned stop.

Linux document actions enumerate windows on the bound isolated display,
copy from an exact observed window after clearing stale clipboard content,
and close that window through EWMH. Opening a saved file uses the original
Desktop process's actor environment and rejects foreign paths. The business
Journey retains the pre-action window set, selects the new editor, checks
the exact displayed bytes and releases only those newly opened windows.
These physical actions require exclusive input; Driver checks do not supply
product proof or replace the Journey's visible actions.

Windows document actions use the same exclusive session through its interactive
broker. Window discovery returns visible HWNDs; copy and close require an HWND
still present on that desktop. Copy clears stale text, sends actual Ctrl+A/C,
normalizes Windows line endings, and restores the previous text clipboard.
Opening uses the native file association after the broker verifies a live
registered actor and a regular file below its storage parent. The shared actor
file owner rejects symlinks and junctions for both fixture and document paths.
The broker's file entry binds its own synced source root before dispatch, so
the shared file owner remains importable outside the checkout without `PYTHONPATH`.
Windows exposes storage paths with forward slashes so a remote orchestrator
retains the correct parent when composing a fixture filename.
Its source checkout disables automatic CRLF conversion and rebuilds the index
before restoring tracked files, including an already-current commit. This
discards cached stat matches that can retain old CRLF bytes. The build consumes
the committed bytes used by source-bound UI authority digests.

`macos_documents.py` owns bounded document scripting, process-scoped window and
content observations, and operations on an exact disposable document path.
The calling Gate owns the file/action identity, verified byte expectations,
allowed transition and final cleanup. These observations do not provision a
client, infer Chat authority or promote missing native evidence to PASS.

`macos_ax.py` owns the shared AX read deadline, optional absence semantics and
checked one-shot mutations for window, file-selection and panel probes.
Only read-only cannot-complete errors may recover inside one observation's
1.5-second budget. Required window-list failures never mean a panel has closed.
Attribute failures preserve status, returned-value presence and elapsed time,
including expiry after the native call; failed values are always released.
Operator focus reads additionally share the original one-second deadline,
including subprocess startup, across both consecutive samples.

`macos.py` shares the exact-PID panel finder between operator observation and
file selection. The prepared Cell qualifies semantic selection with a real
open/select/close and exact file readback before Binding admits it. Window,
status-item and exclusive permission actions retain their own contracts.

`macos_operator.py` owns one read-only child per operator observation scope.
`macos_operator_probe.py` owns its lean child protocol, identity conversion and
original deadlines. Driver package exports load on demand so importing the
probe or AX reader does not initialize Acceptance Core, runtime or adapters.
`macos_workspace.py` queries the same NSWorkspace frontmost application through
typed Objective-C calls and an autorelease pool, without importing Python
AppKit or retaining an application sample. Child startup remains inside the
original focus deadline.
Fresh reads compare retained AX control/window references with CFEqual; title,
value, counts and hashes cannot substitute for object equality. A present
control requires its role and CF reference. `copy_attribute_or_no_value` preserves
only explicit `AXErrorNoValue` with no returned object as `AXAttributeNoValue`;
unsupported, failed, null-success and expired replies still fail. That absent
control can qualify only with a real `AXFocusedWindow`, readable boolean flags,
and two fresh equal-window samples while the operator remains frontmost.
`AXMainWindow` cannot supply absence proof. A control appearing or disappearing,
or an absent state's window/flags changing, fails at the first changed sample,
including initial stabilization. Null controls are never passed to CFEqual.
Core retains
the four-field frozen baseline and sticky failure. Bootstrap and every bounded
pipe request bind scope, sequence, mode, PID and original deadlines. Parent
qualification and picker close/reap the child on every exit; close performs no
AX sample. No worker, object reference or native content survives its scope.

`macos_panels.py` reads AppKit file-panel controls through native AXChildren
and presses a button only inside one target process. Its subprocess deadline
bounds unresponsive XPC controls; missing or ambiguous panels fail closed.
