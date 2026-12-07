---
kind: pitfall
title: Semantic Native qualification must include startup and preserve its operator baseline
status: superseded-by:docs/knowledge/pitfalls/native-semantic-startup-with-object-identity.md
owns:
  - apps/desktop/src-tauri/Cargo.lock
  - apps/desktop/src-tauri/src/main.rs
  - tooling/acceptance/provisioners/native_desktop_macos.py
  - tooling/acceptance/tests/test_native_desktop_macos.py
  - tooling/acceptance/tests/test_native_observation_diagnostics.py
  - tooling/acceptance/core/runtime_cell.py
  - tooling/acceptance/drivers/native/
  - tooling/acceptance/gates/chat/native_file_picker.py
  - tooling/acceptance/tests/test_file_chooser_qualification.py
related:
  - docs/architecture/engineering/acceptance/decisions.md
referenced-by: []
detected: 2026-10-24
---

# Semantic startup and operator identity

Tauri's macOS builder activates by default. Its initial window focus also
defaults to true, and a later `show()` can make an unfocused window key.
Sampling operator state only after launch can therefore observe the new client
as the operator and report unchanged input while having already stolen focus.

Wry 0.57.0 separately calls `NSApplication.activate()` unconditionally when
attaching WKWebView. Native call-stack instrumentation identifies
`wry::wkwebview::InnerWebView::new_ns_view` as that caller. Changing the window
focus or launch activation flag does not remove this WebView-owned request.
Temporary Prohibited/hidden startup followed by Accessory presentation can
still admit that deferred activation.

Acceptance resolves the official Wry 0.57.1 fix
([upstream #1866](https://github.com/tauri-apps/wry/pull/1866)) through Cargo.
The published constructor gates activation and initial first-responder
assignment on `visible && focused`. Semantic startup sets the initial focus
false before creation, uses Accessory policy and keeps configured visibility.
No delayed presentation, method interception or edited Cargo cache belongs
in the implementation. Diagnostic instrumentation never qualifies a Cell.
A visible process-owned window must be observed; a hidden WebView screenshot
does not prove native presentation. Production and isolated exclusive
activation keep their respective behavior.
The Desktop manifest requires Tauri 2.12.2, which exposes the launch activation
control. Verify the version resolved in the Desktop Cargo lockfile; a different
SDK installed in the global Cargo cache does not establish the compiled API.
Semantic startup sets `activate_ignoring_other_apps(false)` on the Builder and
Accessory policy before the event loop. The initial visible window is unfocused;
setup must not hide it or switch through Prohibited and later presentation.
The native Cell's prelaunch and `launch-ready` samples independently verify
that the compiled startup follows this contract.

The Native Cell freezes the real operator before launch, rejects a baseline
whose PID is the target, and preserves the same baseline through readiness,
actions, screenshots and owned stop. A mismatch remains a mismatch even if a
later sample returns to the original state. No application may be activated to
manufacture an operator baseline.

## How to detect a recurrence

```bash
.local/acceptance/python-venv/bin/python3 -m unittest \
  tooling.acceptance.tests.test_native_desktop_macos
```

The synthetic launch-order and invalid-baseline checks establish framework
regression coverage. Real qualification must separately observe another
frontmost PID, unchanged pointer and keyboard focus throughout the lifecycle,
and clean owned resources. File chooser and physical-input admission still
require their own actual capability and proof under D-22.
Verify the resolved Wry version in the Desktop lockfile before interpreting a
focus-false run. An unclosed diagnostic authorization sheet is not a valid
operator baseline for subsequent qualification.

## Pointer must stay on the Cell window display

Observed 2026-10-29 on a multi-display console: when the frozen operator
pointer sat on a display other than the Cell window display, Window Server
nudged the pointer a few points during chooser commit and the
`chooser-selected` (sometimes `launch-ready`) non-interference sample blocked
the Cell; with the pointer parked on the Cell window display all six chooser
phases kept the exact same pointer. Frontmost PID and keyboard focus were
unchanged in both cases, so the mismatch is pointer-only and environmental,
not an activation or rebaseline issue. Semantic mode must not warp the pointer
to manufacture a baseline. Park the operator pointer on the probe window
display before launch, and serialize against other native Gates on the same
shared GUI session; their Station reset leases do not mutually exclude but
both contend for the one operator pointer.

## Chooser qualification and observation ownership

Requiring exclusive input for an exact-PID AX chooser prevented an otherwise
equipped Profile from completing the real file-selection Journey. Conversely,
removing that guard without a qualification contract would admit unproved
native behavior from a mode flag. The shared picker also contained duplicate
selector code and mixed platform selection with operator activation.

The parent now records a separate closed `nativeAdapter.fileChooser` only
after a real current-binary selection, exact path/file readback, panel closure
and owned stop. The descriptor binds Cell run and source, with ordered samples
against the same prelaunch operator. Driver is the only operator-sampling owner;
Binding consumes qualification and the shared picker uses the same observation
contract for its visible trigger and exact-PID native selection. Permission,
physical focus and HID remain separately guarded.

The exact-PID selector uses the file container's actual mutable selection
attribute. ListView exposes `AXSelectedRows` and no mutable
`AXSelectedChildren`; requiring only the latter discards an available row and
sends a fresh file to a Search path that can return no match. The original
selector now uses the real row and requires native panel completion for the
exact staged path. Run the real fresh-file regression in
`macos_test.MacOSAccessibilityResponsivenessTests`; a native OpenPanel callback
must independently return the same path, and the fixture bytes must remain
unchanged. This is Driver evidence; parent Cell qualification and the actual
Social Journey remain separate requirements.

The XPC-hosted column browser advertises a mutable `AXSelectedChildren`
but the cross-service write is rejected with -25205, and row
`AXOpen`/`AXConfirm` do not commit a file. The exact-PID semantic fallback
commits the panel Search field (`AXIdentifier="Search"`) with
`AXValue` + `AXConfirm`, requires exactly one `AXFilename` match, selects
the `AXOutline ListView` row through `AXSelectedRows`, then presses OK.
No match, ambiguous matches, or a panel left open retain their closed
unavailable reason. The result still binds the requested staged path.
Non-intrusive mode raises a typed Driver blocker carrying that reason and
owner PID, without exporting the path or waiting for an unselected commit.
Only an independently admitted exclusive caller can consume the unavailable
sentinel through its native fallback. A unique qualification filename makes
the single match exact and the parent still verifies path and file bytes.
The loopback HTTP fault proxy is switched in only after the bound
session discovers the reviewed manifest origin; Station canonical origin is
restarted to loopback then, and restored to the public origin before any native
restart/rebind. Launching a session against the loopback origin before the
public-origin `station_add` completes yields
`station_discovery_invalid: Endpoint statement fields are invalid`.

Run `test_file_chooser_qualification` to reject copied source/Cell identity,
missing/reordered phases, unclosed panels, changed file bytes, invalid pointer
numbers and an intermediate operator mismatch followed by a matching sample.
Run the actual prepared-Cell parent/child chooser Journey separately; synthetic
checks cannot admit the capability or establish product proof.

## Native panel presence is not window cardinality

The real parent qualification delivered the visible trigger's mouse events and
left the Tauri command pending while an AX `OKButton` was present inside the
process-owned window. Both before and during the open panel, `AXWindows` had
one window and `AXSheets` had no sheets. Requiring an increased count therefore
rejected an actual open chooser before the already available selector ran.

Driver read-only observation and native selection now share one AX panel
finder. Parent qualification and the shared picker consume typed exact-PID
panel presence, and Core validates absent/present/absent in `panelPresence`.
The old count-based descriptor is rejected; unavailable AX owner windows or
failed probes remain failures rather than absent-panel evidence.

The parent and shared-picker regression uses unchanged window counts with
actual typed panel transitions. Descriptor checks reject missing, integer,
never-opened and unclosed presence, and Driver checks reject foreign PID,
invalid observation shape and timeout. Real parent/child qualification must
still prove selected-path/file readback and unchanged operator through cleanup.

## Bounded native reads must share initialization

Full-Journey profiling found each operator snapshot starting separate
frontmost, pointer and at least two focus Python/AppKit processes. Five file
selections accumulated 29.257 seconds; 27 operator snapshots accounted for
15.123 seconds, with overlapping profile frames. Repeated framework
initialization consumed the request budget without adding an independent
product assertion.

The macOS Driver now owns one native probe and one AX support implementation.
Every call launches and reaps its own bounded subprocess; that child reads
two consecutive focus samples from the current native state. Focus sampling
rejects a stable result returned after the original one-second deadline.
Operator-only and operator-plus-panel reads share that implementation.
Parent and picker consume the combined reading at each chooser phase, and
every unsuccessful panel-wait sample still checks the frozen operator.
Selection uses the same panel finder and returns its actual control read
within its existing subprocess.
Pointer observation reads CoreGraphics through the shared ctypes boundary
and releases its event, avoiding another Python Quartz module initialization.
Regression must execute the complete probe with its actual mode/PID argument
layout as well as the focus algorithm; testing only the algorithm misses
failures in shared probe initialization.

Verify `test_native_desktop_macos`, `test_file_chooser_qualification`,
`test_resource_diagnostic`, `native_file_picker_test` and
`native_product_closure_static_test`. Reject rebaselining, skipped phases,
late stable focus, foreign panel PIDs, cached native state and unowned workers.
Measure the current-source complete Native Journey separately; synthetic
regressions and profile timings never supply product PASS.

## Probe failures retain their original code origin

The adapter raises a response-decoding `ValueError` when the child reports an
error. Writing that adapter type over the child's `observed.errorType` erased
the original failure and made a failed panel read look like an unexplained
focus error. A separate passing parent qualification did not reproduce it.

The child now emits the actual exception type, last code function and line
without exception messages, private AX values or window titles. The adapter
preserves those fields and records its own exception as `adapterErrorType`.
Neither this diagnostic correction nor a passing replay establishes the
unobserved cause of a historical failure.

Run `test_native_observation_diagnostics` with the existing Native regression
set. The actual child error wrapper must identify its raising function and
exclude private error text; adapter conversion must retain the child type and
location. Malformed JSON keeps its actual decoder type. Original deadlines,
panel phases, non-interference and complete product proof remain required.
The actual AXWindows failure must retain the OS status, returned-value presence
and owner-window count. A failed attribute read and a successful empty array are
distinct observations. The shared AX reader releases any returned value on
failure; a window read failure still cannot become absent-panel evidence.
Run the actual embedded reader against failed, null, empty, absent and present
window cases before using these diagnostics to classify a real Native failure.
An AXWindows refusal retains the measured duration of that attribute read.
The operator-observation owner adds its original chooser phase while preserving
the Driver's diagnostic owner and checks. A later call must raise the same
sticky failure without replacing its phase or sampling again. Phase and timing
are diagnostic facts; neither establishes why the application failed to answer.

The shared control reader also retains `actualControlRequestPid` on the same
AX failure. Operator sampling queries the current frontmost application even
when its caller supplied PID zero or a chooser target. That caller parameter
cannot identify the AX recipient. Run actual control decoding, the child
failure wrapper and adapter conversion for those distinct identities, including
text/boolean refusals and expiry before/after the original read. Preserve the
original status, duration, exception origin and CF release. The PID identifies
the queried process; it does not explain an OS refusal.

## Shared attribute failures cannot become stable empty focus

文档读取同样复用 `macos_ax.AXReadSession`：先核对当前 CG 窗口 ID、PID
和标题，再要求同一进程有唯一对应 AX 窗口及文本区。读取保留空字符串、
换行与 Unicode，不操作剪贴板或焦点。失败、窗口消失和多个文本区均不得
解释为文档为空。打开文件和关闭窗口保留独占输入门禁；共享会话不能
通过补齐驱动接口取得原生键鼠资格。D-22 的操作者明确授权仅允许本次共享
控制台开发验证，保持实际共享身份和 `FUNCTIONAL_CHECK`，不提供正式隔离资格。
运行 `macos_documents_test` 核对身份、真实文件边界、原始文本、无输入读取
及未授权共享会话提前拒绝。

The shared reader previously mapped every AX status to `None`. Independent
0.5-second attribute waits continued before the focus loop checked its
one-second deadline. An actual first control read consumed 1.523542 seconds
with 0.973033 seconds remaining. That sample did not retain its OS statuses;
a later passing observation cannot supply them.

The same AX owner now preserves attribute/status/value presence/duration and
admits only explicit NoValue or AttributeUnsupported for optional absence.
Required AXWindows cannot accept failed, unsupported or null reads. Every
operator attribute receives the original focus deadline and limits its own
messaging timeout to the lesser of 0.5 seconds and remaining time. Expiry
before or after the native read fails, releases returned CF values and stops
subsequent reads. The shared `macos_ax.AXReadSession` owns bounded transient
read retries; they consume that same original deadline. Mutations remain
one-shot. Cached state or a new deadline cannot supply focus proof.

Run `test_native_observation_diagnostics` for failed status with/without CF
values, required versus optional absence, actual text/boolean decoding, expiry
before/after reads and remaining wait caps. Run the complete Native regression
set to preserve two stable samples, valid probe initialization and original
subprocess limits. The unchanged complete Native Journey must independently
prove current-source operator preservation and product behavior.

## Home selection must respect semantic roles

A real sidebar AXOutline declares AXValue but returns kAXErrorFailure (-25200).
The actual user-directory label is AXStaticText inside that sidebar's row and
cell. Reading AXValue on every traversed node stops before the available label.
The selector first checks AXStaticText and sidebar ancestry, then compares the
text value. It does not classify system failure as optional absence.

Run the embedded Home predicate and shared traversal regression in
`test_native_observation_diagnostics`: structural and foreign-sidebar nodes
must not receive value reads, matching text retains its path, missing text
remains absent, and eligible role/value failures propagate. Real parent
qualification must still prove file readback, panel closure and the original
operator baseline; this semantic lookup correction alone grants no capability.

## Panel controls precede deeper file-list traversal

A real open sheet contained an AXBrowser/AXScrollArea/AXList/AXGroup descendant
whose AXChildren read returned kAXErrorFailure (-25200). Depth-first OKButton
lookup entered that deeper file-list subtree before testing the shallower
native controls. The refusal stopped panel observation before selection.

The shared native path finder checks every node at one depth before expanding
that level. Observation and selection use this same traversal, retain the
original depth limit, and release all copied child arrays on success or failure.
No status becomes optional absence, no subtree is silently skipped, and a
failed read still propagates when no earlier native target exists.

Run the shallow-control, direct-panel, absent, unreadable and predicate-error
cases in `test_native_observation_diagnostics`. Require the actual button path,
the same propagated exception and balanced CF ownership. The complete real
Native Journey must separately prove chooser open/select/close, exact file
readback, unchanged operator and owned cleanup.

## One-shot actions have their original operation budget

The AX reader installs a 0.5-second messaging timeout for bounded observations.
That timeout is inherited by mutations. A real Runtime Cell stopped at Search
`AXConfirm` with `-25204` after the column browser exposed no mutable selection.
This establishes the failing action, not whether that unknown action committed.

The shared AX owner sets a mutation's messaging timeout to its original
operation's remaining time, invokes it once, and rejects an expired reply or
nonzero status. No action is replayed and no operation or subprocess deadline
is extended. Read retries still use their separate short cap and shared budget.

The real busy-panel regression also found the button owner exhausting its
bounded depth-first walk inside the file list before reaching Cancel. It now
checks controls by depth, retains the existing node/depth limits, and releases
all retained nodes. Failed reads still propagate.

Run `macos_test.AXOneShotActionTest`, the real
`macos_test.MacOSAccessibilityResponsivenessTests`, and
`test_file_chooser_qualification` / `test_native_desktop_macos`. Then run the
same selected current-source Native Journey. Synthetic checks and a passing
cancel operation cannot prove Search selection, operator preservation or
Social product behavior.

## Focus flags belong to the focused window

A live operator read exposed two AXWindows whose enumeration order differed
from the application's focused window. A later TextEdit run had the correct
frontmost PID, AXMain window and AXTextArea, but the window's AXFocused Boolean
was absent. Treating that absence as false rejected a real focused editor.

The original reader obtains AXFocusedWindow, falling back to AXMainWindow only
on explicit optional absence. `AXReadSession.window_is_focused` compares the
observed window with a fresh application AXFocusedWindow reference using
CFEqual. It never reads AXFocused from a window. A main-window fallback supplies
window metadata only; it cannot supply focusedWindow=true. Frontmost and AXMain
retain their typed Boolean reads. Deadlines, status propagation and CF ownership
remain unchanged. Enumeration supplies counts, which do not define focus.

Run the original `test_native_observation_diagnostics` cases for both enumeration
orders, absent focused/main windows and failed focus-window reads. Recheck the
real AppKit same-title window regression and failed/changed focus rechecks,
then the same current-source Native Journey. Preserve
the frozen baseline, sticky mismatch, exact deadlines and owned cleanup.
