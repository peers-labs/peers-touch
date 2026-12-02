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
Changed filesystem and shell definitions carry catalog version `2`; both
Station manifests and Desktop advertisements consume that exact version.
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
