# Unified tool contracts

Status: accepted architecture amendment. Owner: Agent. Decisions: UT-D01–UT-D04.
User authorization: implementation requested on 2026-12-01. This amendment
refines MCA's existing Tool/Capability pipeline and does not introduce another
Agent, permission authority, queue, or job lifecycle.
Review recurrence checks are maintained in
[Unified tool owner boundaries](../../../../knowledge/invariants/unified-tool-owner-boundaries.md).

## Ownership and definitions

UT-D01: `packages/agent-tool-contracts/catalog.json` is the only authored
builtin definition source. Station compiles its generated projection; Desktop reads the same
asset at compilation. Definitions include stable tool name, description,
input schema, functional category, execution owner and capability identity.
Capability bindings, readiness, approval and live enabled state remain in the
existing authority; static definitions cannot grant execution.
The legacy `desktop-rust` definition marker projects to the original
CLIENT_CAPABILITY execution owner. Optional `nativePlatforms` metadata
restricts the compiled definition to `desktop`, `android` or `ios`; omission
retains the existing Desktop placement. A mobile-only definition cannot
become executable through Desktop's local-tool bridge. Actual advertised
methods, Agent binding and native permission remain independent requirements.
Changed filesystem and shell definitions carry catalog version `2`; both
Station manifests and Desktop advertisements consume that exact version.
The native-device clipboard definitions also carry version `2` after their
description changed. Mobile consumes the authored versions for its implemented
methods; legacy clipboard manifests and existing native bindings remain
unchanged, including disabled bindings and tombstones.
Process methods declare `local_shell_exec` as their capability's primary
manifest, so registration order cannot replace the shell authority. Historical
versions and bindings remain immutable. A new catalog version never grants
execution or silently upgrades a client-owned binding.
Full Access and Standard change only the approval policy of an enabled,
already-bound exact manifest version. Catalog order cannot upgrade or downgrade
that binding; an absent version cannot be replaced by another catalog record.
One primary builtin manifest exposes the catalog methods sharing its capability
identity; each method retains its own input schema and the same binding version.

`packages/agent-catalog` continues to own signed installation envelopes.
MCP, Connector and plugin discoveries retain their original versioned
manifests. They enter the same directory and dispatch boundary. A functional
toolset references names; it does not store another enabled or approval state.
Browser observe/interact grouping remains intact.

UT-D02: filesystem and process implementations are modules of the existing
device executor. They receive authorized workspace resources and cancellation
from the fenced executor. They cannot access Station repositories, change
capability grants, settle a Turn or fabricate receipts. Original file bytes
and real diff counts remain the file resource owner's facts. Shell FullAccess
is device policy, never a model argument. A model-facing schema may describe
arbitrary argv; Standard still rejects commands outside its allowlist.

The logical request path is:

`Turn → CapabilityAuthority → ToolDispatch → fenced executor → resource owner`

Results return through the same boundary. Model is shared contract substrate,
not a runtime node. Browser leases, resource generation, secret redaction,
receipt fencing and current authority checks remain mandatory.

## Native application observation and input

UT-D05: Computer Use is a Desktop capability under the original device
executor. Station owns the model request, ToolCall admission, approval,
cancellation and continuation. Desktop owns OS permission checks and the
native runtime. It uses the MIT Cua Driver SDK and its directly supervised
private worker; it does not add a model loop, task database, MCP server or
reconnectable daemon.

The shared builtin directory declares `computer.observe` and
`computer.interact` at catalog version `2`. Station and Desktop consume that
version; the original generic client-lease manifests at version `1` and their
bindings remain immutable. Discovery requires the pinned driver executable and a
usable desktop session. OS grants and an enabled, exact-version Agent binding
are required before execution; discovery alone grants no access.
On macOS, the original task's Computer Use entry shows Accessibility and Screen
Recording separately, including before any native session exists. Only an
explicit user click requests these grants through the host application's Cua
SDK. Status reads and Agent calls never request system permissions. A denied
grant retains the entry and identifies the missing permission; returning from
System Settings updates the actual OS status automatically. These grants do not
enable an Agent binding or change its approval policy.
Settings consumes the same native permission subscription as active-task views.
Window return and periodic reconciliation read current grants without prompting;
failed reads retain the last confirmed grants and a retryable reason. Device
permission observations have their own publication ordering: task events cannot
discard a valid permission read, and a late authorization reply cannot overwrite
a newer OS observation. Direct-capture consent still retains its original
session/attempt fence.
Application/window discovery, accessibility observations, screenshots and
input apply to native applications across macOS, Windows and Linux. Platform
refusals remain explicit; a failed background action cannot silently become
foreground input.

Click, scroll and keyboard tools expose Cua's per-call `delivery_mode`.
Omission selects `background`; `foreground` is an explicit caller choice
after a refusal or observed lack of effect. It uses the original native
system-input route and may briefly activate the exact target window.
Keyboard modifiers cannot be assumed to work through Windows posted
messages. Unknown outcomes remain unreplayed, and changing delivery mode
does not change the task's window, session, permission or receipt identity.

Native Desktop builds prepare the official pinned worker through
`tooling/scripts/computer-use/prepare-driver.py` before compiling the Desktop
bundle on each platform. The Windows build passes its declared Python
interpreter to that same owner. The Computer Use Gate selects Linux or Windows
explicitly; results remain bound to the selected native platform and current
source. An available worker or a successful build does not establish native
editing, image delivery or control-window proof.

One Cua session belongs to the original actor, device, capability session,
conversation, Turn and attempt. Desktop supplies its immutable session identity
and standard permission ceiling; the model cannot set either. Window
references are issued from real discovery within that session. Cua validates
snapshot-bound element and capture references. References from another task
or a retired runtime must fail before input. The model must observe again
after a stale-reference refusal.

Each admitted call returns original application/window facts and Cua's
action evidence through `ClientCapabilityReceipt`. Screenshots are retained
through `ExecutionControl` as original `ToolArtifactSource` output, then
uploaded through the existing artifact transport before Station continues.
The bounded receipt keeps its proto-defined typed contents under
`output.contents`, alongside the native observation in the original Tool
result. The model receives actual image blocks after the matching ToolCall receipts.
A filename, image description or metadata-only response cannot replace those
bytes.

Computer Use has three views of the same native resource: a quiet corner
badge on the controlled window, a macOS menu-bar tool monitor, and an
independently movable mirror of the current controlled window. The badge
contains only the monitor icon and a named state indicator; application,
tool and action details appear on demand. The menu-bar monitor exposes the
actual current tool, application and resource state, plus the original task's
controls and mirror entry. It never opens or focuses the main application
merely because the resource status changes.

When more than one object is currently used, the shared mirror keeps a stack
of resource-bound cards, with the lower cards' headers visible and the selected
card brought to the front. A layer identifies its
application/window and current state. Selecting a lower layer changes only
view order and the observed resource; it does not pause, resume, restart or
transfer execution. Independent documents and resource state survive viewing
another layer. Stopping use removes that layer immediately; completed objects
are not a mirror history. Unknown cancellation remains recoverable in the
original task, separately from the active object list. The status-bar monitor
reads that same active resource set, while the corner badge stays attached to
its exact target. View selection never issues a tool admission.

The macOS task monitor binds its retained native menu directly to its
`NSStatusItem`. AppKit owns mouse and accessibility activation of that same
menu; a mouse-only SDK overlay must not become a separate action path.
The original menu IDs still dispatch through Tauri's Muda event owner and
recheck the task reference and current action eligibility. Retiring the last
task removes the status item and releases its menu together.

The corner badge attaches to the exact application window selected
from the task's native discovery. Its upper-left button expands the shared
controls on demand. The native presentation follows that window's
position, size and stacking; hidden, minimized or closed targets hide the
wrapper, and task settlement removes it. Discovery and missing permissions
remain in the original task rather than opening an unbound control card.
Automatic attachment neither activates the target nor moves the pointer.
Placement preserves native title controls and application content.
Expansion and dismissal share the native window's presentation revision.
Queued changes from an earlier revision cannot reopen a dismissed menu or
activate another task's window. The button keeps its anchor when expanded;
the menu expands upward when the space below is insufficient, uses the
remaining visible screen height and scrolls internally. Task Open is available
only when the native owner has an attached window. Terminal retirement retains
the attachment and borrowed identity until native destruction is acknowledged;
failed destruction keeps cleanup ownership.
The macOS attachment disables AppKit's native window ordering animations;
the shared control owns visible transitions. This keeps the attached window
out of an independent animation lifecycle during placement and retirement.
On macOS, terminal retirement enters the main queue without waiting for it,
closes the child Webview through Tauri's public API, then requests parent
destruction through Tauri. Child cleanup runs inside the native owner's local
pool; its failure is logged and does not skip parent destruction. After the
original Destroyed callback returns, the owner posts one windowless AppKit
event so the event wait can finish and release its temporary native references.
This event delivers no input and activates no application or window.
The macOS adapter supplies native attachment. Windows and Linux retain the
same supported native tools with controls in the original task until their
attachment adapters are equipped.

The mirror opens independently from the badge, task entry or menu-bar monitor.
It displays actual pixels of the same exact native window, preserving their
aspect ratio. Its header identifies that application and its footer exposes
the same pause, resume, stop and return actions. Closing or hiding the mirror
only retires its view and capture work; it does not pause or cancel the task.
Opening it does not create another conversation, Turn, Cua session or tool
admission. The native view reuses the pinned Cua window-capture implementation,
with actual OS grants and capture consent still enforced. Its captures are
local presentation bytes, separate from the original admitted observation's
receipt and artifact transport.

The native attachment supplies the mirror's exact target and source identity;
the view cannot choose another application or capture the whole desktop.
Capture and publication both recheck that target and the original authenticated
window binding. A target switch clears the previous frame before displaying
the new target. Hidden, minimized or missing targets, revoked permission,
capture failure and stale frames clear the image and expose the actual
unavailable state. Stop prevents further frames, and original task settlement
or worker shutdown releases the mirror alongside the attachment. A mirror
cannot capture another Computer Use view and form a recursive image.

The control is a projection of the same task and local
resource. Pause stops admission of the next native action, leaving the
in-flight atomic action's outcome intact. Resume releases that wait without
extending the signed execution deadline. Stop uses the original Turn
cancellation and closes the task's Cua runtime; closing the floating control
does not stop a task. Task completion, cancellation, lease revocation and
worker shutdown release the owned sessions. Cua owns child shutdown and
reaping. An interrupted call with unknown completion retains that uncertainty
in the original receipt and is never automatically replayed.
The stop response reports local worker retirement and the matching Station
cancellation acknowledgement separately. A missing response remains unconfirmed.
The original `CancelTurnRequest.expected_attempt` carries the retained
conversation and attempt when Stop targets a native resource. The original Turn
transaction verifies actor, conversation and latest attempt before any terminal
or receipt mutation. `CancelTurnResponse` distinguishes cancellation, unchanged
state and receipt abandonment; only a cancelled result for that exact scope with
a positive original `TurnEvent.EventSeq` confirms cancellation. Repeating the
request reads the same durable cancellation event, without another terminal
write, cleanup, publication or execution signal. A newer attempt rejects an
older resource's request. The original registry binds each execution generation
to its admitted attempt under the live Turn lock; initial attempt creation uses
that same lock and cannot insert a running attempt after cancellation. Registry
coordination precedes the Turn lock and ends at commit or rollback. After the
first commit, cancellation signals only the matching attempt's retained
registration, outside all registry and transaction locks. An unbound execution
cannot be signalled for another attempt and cannot later bind a cancelled Turn.
A replacement is never looked up by Turn ID after commit. General human and queue callers retain current-Turn intent,
and ending unknown receipt handling remains a separate disposition.
Control projections merge only facts from the same native session, Turn and
attempt. Concurrent active resources remain separate, even in one conversation.
A successor replaces a retired selected task's projection, including its
completion and cancellation acknowledgement; viewing another active resource
never carries those facts into it. A recoverable Tool
refusal does not retire that session: the control retains Stop while the native
session exists and the original task has not settled. Missing native resources
remain distinct from an unavailable last action.
The retired native resource fences further input until the original Turn
settles or its resource TTL expires; a failed cancellation cannot recreate it.

The bounded control journey uses the original conversation and Turn throughout:

* Running → Pause requested → Paused → Resume → Ready. “Pausing” remains
  visible until the atomic action returns; an existing action is not undone.
* Running → Hide control → Original task → Reopen control. Hiding keeps the
  native worker and original task alive; reopening does not create another Turn.
* Running → Stop requested → Local worker stopped + Station acknowledged.
  Local retirement and Station acknowledgement have separate visible states.
* Stop requested → Acknowledgement missing → Retry cancellation → Matching
  acknowledgement. The original task, application facts and unknown action
  outcome remain visible; retry never replays OS input.
* No usable native session → Specific permission/runtime reason → Return to
  the original task. A missing worker is not presented as a working connection.

The badge has a compact, fixed footprint; it does not carry a persistent
status card over application content. Its expanded controls and the mirror
share the current application/title, one status track and action semantics.
Pause/resume have text labels; Stop is a text danger action; Hide has a named
close control. Long application titles may truncate, while status and action
names remain readable. The mirror reserves its image area before a frame
arrives, so capture and state changes do not resize the native window. The
control does not render another Agent page or boot another capability worker.
Automatic appearance does not activate the window or change the target
application's focus. An explicit user open may activate controls, with the
same pause/stop actions available by keyboard from the original task.
The control inherits the canonical Peers UI primitives, resolved theme and
reduced-motion policy. Its source-bound prototype admission proves only this
control experience; native focus, input, cancellation and artifact delivery
remain product-runtime assertions.

The implementation contribution is complete only when a real Station model
chooses native tools, Desktop observes and changes a real application, the
next model request consumes the original observation, and the task's controls
and cleanup are verified. Source checks, prototype review and native runtime
evidence are recorded separately. Other Agent journeys are outside this
change's verification scope.

## Bounded file operations

Reads expose one-based line offsets, line numbers, truncation and a next
offset plus the complete original file SHA-256 for checked patches;
byte limits preserve UTF-8 boundaries. Glob and content search stay
within approved roots, skip symlink escapes and use bounded traversal, match
counts and output. Search patterns use an established regex implementation.
File patches validate every member against original bytes before writing.
Duplicate targets and conflicting bases fail before mutation. Patch
target comparison uses normalized workspace locators, so repeated path separators
cannot name the same target twice. Multi-file
failure retains per-file results and original bytes; it must not claim
filesystem-wide atomicity without a transaction supplied by that resource.

The device implementations live under `application/tools`: `filesystem`
owns reads and exact single-file mutations, `file_search` owns glob/regex
matching, `file_patch` owns checked multi-file mutations, `workspace_file`
owns capability-relative I/O, and `workspace_path` resolves grants.
`shell_command` applies argv policy; `shell_process` owns execution and
output. The entry module dispatches and formats results only.
`local_file_read` reads at most an 8 MiB input with bounded output pages;
an oversized single line is refused rather than returning an unusable cursor.
`local_file_glob` and `local_file_search` cap traversal, scanned bytes, matches
and output, skip symlinks, and omit dependency/build directories.
`local_file_patch` requires the original SHA-256 (null for create), rejects
duplicate paths and overlapping edits, and requires existing parent directories
so preflight does not mutate the workspace. It returns per-member state and
immutable snapshots even after a partial write failure.

## Background lifecycle and fresh admission

UT-D03: the existing TerminalSession resource owner retains background process
identity, bounded output and live lifecycle. Starting a process returns a
resource reference and `running`, not a successful exit. Read/wait/stop consume
that same resource. Timeout, cancellation, disconnect and app restart never
manufacture exit code zero. A missing live process proof yields `unknown`.
Worker shutdown terminates its owned process trees.

A typed exit observation binds session, producing Turn/attempt/ToolCall,
execution identity, device/session generation, monotonic observation sequence,
status, exit code and output cursor. Station verifies the authenticated actor,
original successful start receipt, owned resource and current execution proof.
The resource row stores the accepted observation and notification disposition;
there is no ToolJob table, queue or permission lifecycle.

Exactly one notification may be admitted per original execution. Its
idempotency key derives from original resource/execution identity; retries
with different facts are rejected. The resource update and queue entry commit
under the original conversation admission lock. Queue capacity remains eight;
overload retains the observation for bounded retry rather than dropping it or
looping without backoff.

The admission owner creates a **new** Turn with a typed process-observation
source and the producing Turn's verified branch/context anchor. It does not
create a user message, amend the active Turn, reopen a terminal Turn, change
the old ToolCall result, or revive its ToolContinuation. Provider/context
owners consume the original observation as system/resource context.
The context input owner verifies that persisted source before branch selection
and retains the producing Turn's original assistant/tool-result pairs and the
current notification Turn's rows. Its original input anchor remains unchanged.
Selecting only the old user-request head would erase successful execution and
invite replay. Both ordinary history and durable windows retain these exact
source rows; the notification fulfills the pending exit instructions rather
than repeating the already-successful start.
The Provider input places this verified observation after the original history
and before the notification Turn's own assistant/tool-result rows. It is a
request-local system/resource message, recorded as CURRENT_INPUT but not added
to the opening system prompt or durable chat history. Initial dispatch and
tool continuation use the same projection before input budgeting and committed
continuation input. Retry keeps that input without duplicating the event;
continuation cannot move the event after an already-read tool result.
Existing FIFO queue promotion and current provider/capability authority still
apply. A user Turn already queued keeps its ordering.

Notification is limited to one fresh Turn per execution, the originating
runtime deadline and remaining bounded model/tool budget. No notification
after original cancellation, Topic deletion, revoked device authority or
expired budget. Stop atomically marks notification suppressed before killing
the process. Already admitted follow-up cancellation uses the existing Turn
cancellation owner. Duplicate/late observations remain resource facts and
cannot bypass these fences. Unknown/restart state is not an exit notification.
A durable valid observation may recover after Station restart through the
existing resource reconciliation/admission owners.

The implementation remains within the original owners:
`terminal/background.rs` supplies the process variant, identity and observations;
`terminal_process_service.go` persists original resource facts;
`turn_admission_queue.go` is the shared FIFO writer;
`turn_admission_process.go` verifies source authority and reserves the remaining
budget; `turn_process_source.go` supplies verified system/resource context.
Public admission and metadata Update cannot supply this source.

Admission waits for the producing Turn to complete so its spent budget is
settled. One notification reserves at most three remaining provider steps,
four remaining ToolCalls and one remaining retry. Sibling reservations are
subtracted under the producing Turn lock and are never recycled. The admitted
Turn's combined provider limit also bounds auxiliary calls. A process started
by a notification cannot create another notification chain. The absolute
deadline remains the earlier of the original runtime and process deadlines;
queue wait cannot extend it.

Pending terminal observations retry with exponential backoff capped at
32 seconds; the existing FIFO worker reconciles at most sixteen due resources
per pass and excludes settled history. Dispatch and observation verification
lock the capability lease before the resource. Process stop commits suppression
with the original dispatch envelope before physical delivery; the FIFO worker
invokes the original Turn cancellation owner for any admitted suppressed
notification. Source verification also runs before later provider/tool dispatch.
The local pool retains at most sixteen resources per actor/session. Only
acknowledged terminal resources older than ten minutes may be retired to make
room; unacknowledged exits and currently readable notification resources stay.

Notification writes acquire the producing Turn, capability lease and resource
before trying the Conversation admission lock. A held Conversation is skipped;
the observation remains pending with bounded retry. This prevents a cycle with
FIFO promotion, which holds Conversation while checking its lease. Promotion
reads the already-completed producing Turn without locking it again.
Missing live proof during cold reconciliation sets `unknown` and suppresses
notification; it retains the last signed observation without inventing an exit.
Retries also terminate at the resource's original absolute deadline.

## Integration and evidence

UT-D04: plugin execution is an adapter inside the canonical fenced dispatcher.
Manifest/schema identity, actor, resource grant, side-effect fence,
cancellation, result limits and receipt rules are the same as builtins.
Installed metadata without this execution connection is not an available tool.
An adapter cannot elevate placement or policy.

The original signed client-capability advertisement carries bounded public
plugin definitions. Station projects these through `CapabilityAuthorityService`
and the original `ToolRegistryService`, without adding a plugin authority store.
Capability identity includes actor, package and tool; version binds schema,
description, package version and runtime digest. Runtime bytes remain local.
Installation does not create an Agent binding or approval. The generated
manifest defaults to manual approval and requires the exact live capability.
The registry recovers definitions from existing lease projections after restart.
The existing signature-verified package catalog accepts `plugin` JSON artifacts.
Its scanner validates the same manifest and exact package ID/version, and its
market delivery adapter installs into the original local plugin store with
authoritative readback. Installation requires the existing actor session and
catalog risk acknowledgement. It cannot create an Agent binding or execute a
tool. No separate Custom Plugin editor or installation route is restored.

`plugins/capability.rs` checks the installed immutable snapshot against the
dispatch actor, identity, tool name and version before the original side-effect
latch. `plugins/runtime.rs` executes that snapshot without holding the package
store lock. HTTP follows the original cancellation deadline, disables redirects,
caps original response bytes and verifies the encoded final result limit.
The former direct plugin execution path is deleted; installation metadata is
reported unavailable until the original binding and live lease qualify it.

Remove replaced authored schemas and migrate all builtin definition consumers
in the same cut. Keep resource-specific execution code in its original owner.
Rollback is a VCS revert, not a second implementation.
The old Desktop-only `memory_search` and `station_search` placeholders have no
registered Station execution owner. They are removed from the builtin
projection; the directory lists the actual Station `memory` and Skill tools.

Required evidence: shared-definition/schema agreement; actual read/search/glob/
patch/build outcomes; path escape, conflicting patch and output-limit refusal;
plugin calls through canonical dispatch; native process start/read/wait/stop;
real-model coding result checked independently from its answer; late,
duplicate, cancel, revoked authority, queue-full, disconnect and restart
observations; zero modifications to original terminal receipts and
continuations. Existing Conversation assertions do not prove coding parity.
Source checks, native functional results and formal proof remain separate.

## Architecture review

Findings-first review against the current source:

* AR-01 closed by UT-D01: one static asset, explicit consumers and Agent owner.
* AR-02 closed by UT-D03: typed original-resource proof, fresh admission,
  no user-message fabrication, bounded retry, cancellation and budget fences.
  `TerminalSessionService.Update` and `ToolContinuation` are not notification
  implementations; the required protocol must be implemented and tested.
* AR-03 closed by UT-D04: registry declarations do not prove runtime behavior.
* AR-04 closed by UT-D02: restrictions apply to tool adapters, not the original
  Station resource services.

Reviewed by the current Agent in a separate source-backed architecture pass.
Design acceptance is not implementation or runtime evidence.
