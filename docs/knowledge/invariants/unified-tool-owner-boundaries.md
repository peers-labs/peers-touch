---
kind: invariant
title: Unified tools retain original execution owners
status: active
owns:
  - packages/agent-tool-contracts/
  - apps/desktop/src-tauri/src/application/tools/
  - apps/desktop/src-tauri/src/application/terminal/
  - packages/client-capability-core/
  - packages/social-feed-journal/
  - apps/mobile/src-tauri/src/social/public_feed
  - apps/mobile/src-tauri/src/runtime/agent_capability/
  - apps/desktop/src-tauri/src/application/desktop_executor_worker/
  - apps/desktop/src-tauri/src/application/desktop_executor_worker/local_executor.rs
  - apps/desktop/src-tauri/src/application/desktop_executor_worker/supervisor.rs
  - apps/desktop/src-tauri/src/application/computer_use/
  - apps/desktop/src-tauri/build.rs
  - apps/desktop/src-tauri/src/interface/tauri_commands/computer_use.rs
  - apps/desktop/src/services/computerUseControl.ts
  - apps/desktop/src-tauri/src/application/extensibility/cutover.rs
  - apps/desktop/src-tauri/src/application/extensibility/migration/legacy_executor.rs
  - apps/desktop/src-tauri/src/application/extensibility/migration/legacy_market.rs
  - apps/desktop/src-tauri/src/application/extensibility/migration/legacy_manifest.rs
  - apps/desktop/src-tauri/src/application/extensibility/projection/
  - apps/desktop/src/components/composer/WorkspaceSelector
  - apps/desktop/src/components/messages/ToolCallCard.tsx
  - apps/desktop/src/components/messages/AssistantMessage.resources.test.tsx
  - apps/station/app/subserver/agent/service/builtin_tool_contracts
  - apps/station/app/subserver/agent/service/capability_backfill_service.go
  - apps/station/app/subserver/agent/service/authorized_capability_set.go
  - apps/station/app/subserver/agent/service/personal_assistant_service.go
  - apps/station/app/subserver/agent/service/personal_assistant_service_test.go
  - apps/station/app/subserver/agent/service/terminal_process
  - apps/station/app/subserver/agent/service/review_service.go
  - apps/station/app/subserver/agent/service/review_credential_test.go
  - apps/station/app/subserver/agent/service/provider_anthropic
  - apps/station/app/subserver/agent/service/prompt_caching_service.go
  - apps/station/app/subserver/agent/service/turn_admission_process.go
  - apps/station/app/subserver/agent/service/turn_process_source.go
  - apps/station/app/subserver/agent/service/platform_file
  - apps/station/app/subserver/oss/db/
  - apps/station/app/subserver/oss/service/file_command.go
  - apps/station/app/subserver/oss/service/private_social_reset.go
  - apps/station/app/subserver/agent/service/plugin_capability_adapter.go
  - tooling/acceptance/gates/agent/workspace_coding_journey
  - tooling/acceptance/gates/agent/workspace_command_journey.py
  - tooling/acceptance/gates/agent/computer_use_journey.py
  - tooling/acceptance/provisioners/windows_desktop_broker.py
  - tooling/scripts/computer-use/
referenced-by: []
related:
  - ../../architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md
  - actor-identity-boundary.md
owner: Agent
detected: 2026-12-01
review-cadence: on-change
---

# Unified tools retain original execution owners

Native cancellation uses the original typed Turn endpoint and transaction.
An HTTP success, unchanged status or receipt-abandonment disposition cannot
acknowledge Stop. Verify the authenticated actor, conversation, latest attempt
and original cancellation event before confirming. Exact replay reads the same
positive event sequence without terminal writes, cleanup, publication or live
signals. Initial attempt creation and execution binding revalidate the original
live Turn while holding registry-before-Turn locks. Cancellation retains only a
registration bound to its transaction-selected attempt, releases both locks at
the transaction boundary, and signals after the first commit. An unbound delayed
execution cannot insert an attempt or bind after cancellation. A post-commit
lookup by Turn ID could stop a successor.

Run the original cancellation regressions plus
`TestExactCancel*`, `TestGeneralQueuedCancellationRemainsUnchanged` and
`TestOriginalCancelEndpointBindsJSONAndProtobufExpectation`. These source tests
do not establish native input, wrapper retirement or formal Acceptance proof.
`TestGeneralCancelBindsSignalToAttemptAdmittedBeforeTransaction`,
`TestCancelRetainsCommittedAttemptAcrossPostCommitReplacement` and
`TestConcurrentExactCancellationHasOneCommitSignalAndPublication` preserve
attempt identity across registration races. Owned-context cancellation must
acquire the registry once; cancelled initial or delayed binding must leave
original rows unchanged.

## What must hold

[UT-D01–UT-D05](../../architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md)
govern the directory, file operations, background resources, plugin adapters
and native computer use.
Changes MUST preserve those original execution owners. A declaration, installed
package or lifecycle observation MUST NOT become another permission owner or
another Tool execution path.

## Why this is non-negotiable

A shared manifest can exist while its methods remain absent from the model's
authorized tools. Review the complete directory → manifest → binding → model
schema → dispatch path. Historical bindings retain their original versions;
native fixtures select the version actually advertised by their owned device.
The same required approval must be present in the original manifest and Peer
default binding. A mutation adapter's exact prepared-call check cannot create
an approval that its manifest omitted. The full binding regression exposed
AUTO defaults for the new Note and OSS mutations; the original manifest owner
must apply their manual policy before those bindings are seeded. Existing
user-disabled and tombstoned bindings remain authoritative.
Changing a native tool description or schema must advance its authored manifest
version. Startup must retain the previous immutable manifest and any existing
actor/Agent/capability binding, including a user-created opaque binding ID.
Looking only for the legacy importer's deterministic binding ID can create a
second enabled grant beside a disabled or tombstoned original. Mobile must
advertise the same authored version as Station and Desktop for each method it
actually implements.

File path strings can differ while identifying the same workspace target.
Duplicate patch checks must compare normalized locators before the first write.
An error reported after one alias has already been written does not satisfy
preflight refusal.
Patch snapshots use the validated target's leaf name as artifact metadata, as
write/edit already do. The full workspace path stays in the file result and
diff. Equal leaf names in different directories retain distinct original
artifact references; a path cannot enter the artifact name field accepted by
Station.

Background exit is an original resource observation. It cannot settle the
old ToolCall again or fabricate a user message. Review remaining-budget,
current-grant and Stop fences alongside the existing FIFO admission owner.
The context reader must verify that source and retain the producing Turn's
original assistant/tool-result pairs together with the notification Turn's
current rows. Projecting only the original user-request anchor loses the
successful start and can replay it. Keep the original anchor, exact receipts
and branch authority in both history modes.
The verified observation is current request input after original history and
before this Turn's tool pairs. An opening-system-only event leaves the previous
final assistant as the last meaningful input and can produce an empty reply.
Appending the event after a continuation's tool result can repeat the read.
Keep one request-local system/resource message in the shared Provider boundary,
before budgeting and input commitment; never persist a fabricated user row.
After the original start receipt is locally APPLIED, cancellation of that
completed dispatch must not stop its process resource. The fence supplies an
exact-envelope read of the original ledger; resource cancellation checks that
durable fact even before Station acknowledges the resource. PREPARED, missing,
failed or unreadable receipts do not release startup cancellation. Explicit
resource Stop, absolute deadline and worker shutdown retain their original
owners.
Source tests alone cannot establish native notification delivery.
A shared capability manifest's internal primary method is not the name of
every executed method. Tool headings show the original ToolCall method when
display metadata merely repeats that source identity; human-readable custom
labels remain supported. This is a stateless presentation under the original
manifest version, with no method aliases or extra authority catalog.
Coding inputs, including their parent directory, enter the original workspace
staging before native actions. File-fixture creation does not create missing
parents; adding a second remote staging path would split fixture ownership.
The original command oracle checks exact executable and argv while accepting
the optional timeout only within the canonical schema's integer bounds.
That option cannot replace original device, dispatch, receipt or output proof.
Native final-answer comparison uses rendered Markdown text, while the original
response remains in Station readback. Setext headings and emphasis are not
literal display bytes. Render normalization cannot accept changed test counts,
missing result text or failed output; real file, build and receipt checks remain
independent.
Diagnostic request paths are intentionally redacted. Coding proof must identify
reads through the original result's exact scoped workspace reference, content
and hash. Checked patch proof uses its original base and applied normalized
target; independent native test/build bytes remain mandatory. Do not weaken
diagnostic redaction to make an oracle pass.
The original trace list retains protocol field names (`turn_id`,
`final_response`, `user_input`); its message and diagnostic projections use
their own contracts. Read each observed representation directly. A missing
camel-case member cannot mean a notification has no user input.
Capability command signing uses the original shared body/domain/device proof;
native hosts supply the enrolled device signer, not another account identity.
An OS callback timeout after the original effect latch must remain unknown.
The original ledger owns that terminal result and refuses another effect on
redelivery. A before-latch rejection cannot become an unknown-effect claim.
Terminal submission retains the original lease gate through retirement
revalidation, original recovery signing and transport submission. Both native
hosts consume the shared reporter; checking retirement only before signing
leaves a revoke-between-sign-and-submit race.
Mobile clipboard callbacks consume the original process-local cancellation
observation once through C/JNI. Native foreground and deadline checks remain
independent. Unknown, retired, stopped or already-consumed handles deny the OS
action; timeout/unwind must retire the handle even if the callback is queued.
This observation does not create another permission or device identity.
Mobile camera uses that same single launch claim plus a read-only live
observation of the already-claimed presentation. The observation cannot
authorize another launch. Waiting for the user must not hold account,
foreground or Messaging locks; original Stop, expiry and scope teardown
close the presentation. Picker callbacks match their original request or
controller; a retired callback must not consume the next selection.
Camera resources pass the original private staging and image hash/MIME/size
checks into the shared artifact registry. A rejected publication still
cleans its native copy, and native paths never become model arguments or
results. Camera permission advertisements must read the original OS owner;
a static tool definition cannot report permission Granted.
Mobile share uses that same claimed native control and original bounded
presentation wait. It reads an authorized exact Conversation Artifact/version
through the original Station byte owner, never a supplied path or URL.
System handoff and external delivery are different observations: the native
result must leave delivery unconfirmed. A lost callback after an external URI
read retains the disposable copy under the original capacity/24h cleanup
policy; it cannot trigger another share. Old native controllers or requests
cannot settle a newer presentation. Share readiness must read the original
platform observation, and the share binding cannot grant camera or clipboard.
Background Review shares the original Provider credential with foreground
Turns. An endpoint/account rate limit must retain that credential and record
the failed Review without immediate retry or permanent-error marking.
Foreground rate-limit guidance remains with the original Turn owner.
Review consumes the original typed Provider response, including native
ToolCalls with empty content. Only the original registered memory/skill_manage
schemas are advertised. Each continuation retains the assistant calls and
matching result IDs; a disallowed or repeated call ID fails before another
side effect. XML text cannot become an alternate Review tool protocol.
Actor/Agent/Turn metadata, the original registry dispatcher, auxiliary budget,
deadline and nudge outcomes remain with their existing owners.
Selected CLI reviews use the original Runtime owner and an invocation-scoped
MCP transport. They MUST retain the Turn's immutable Provider record,
configuration/adapter versions, requesting Actor and Agent. Current access is
rechecked before launch and every native tool call. A recreated same-named
Provider is not that record. CLI reviews MUST NOT lease another HTTP model,
resume the foreground session, parse XML or redispatch completed actions.
Native wire request IDs retain real result correlation. Duplicate IDs,
malformed batches, disallowed tools and exhausted limits fail before additional
side effects; a failed channel cannot admit subsequent writes. Timeout and
channel/workspace cleanup failures remain failed Review outcomes, including
when the execution context has expired.
Numeric request identity MUST match the SDK's interpreted integer. Normalize
equivalent zero spellings for replay/cancellation; reject integers outside the
SDK's lossless float64 range before dispatch.
MCP SDK callbacks MUST restore the admitted Review and HTTP-request lifetime;
SDK context detachment must not permit late dispatch. Close drains admitted
requests and callbacks before workspace cleanup and outcome capture. A
noncooperative callback produces a bounded cleanup failure, not a claim that
all work was joined. SDK HTTP/JSON-RPC rejection latches channel failure;
discovery is connected only after a successful tools/list exchange.
Native Review and Generate share a client request-ID ownership namespace.
Duplicate or pre-cancelled calls cannot cancel another admitted invocation;
cancellation uses the invocation's cloned identity.
Every selected model adapter must preserve that native contract in both plain
and cached requests. Anthropic uses tool_use and tool_result blocks with the
original IDs; cached requests annotate those same blocks, not a second text
projection. Malformed native response input is a format failure, not a request
to retry or rotate a valid credential. Stream fragments never dispatch tools;
only fully stopped, validated blocks become pending calls.
Complete malformed envelopes and field types receive that same format verdict;
transport truncation and cancellation retain their original errors.
Content blocks require an explicit nonempty canonical type before tool selection.
Missing/null/empty types and null blocks invalidate the complete batch before
any sibling executes; typed non-tool blocks remain forward compatible.
Stream block starts use the same check before accepting a block.
Response and history validate the same canonical call identity before execution, without
trimming IDs between a call and its result. `message_stop` ends block acceptance;
active blocks or later mutations cannot repair an invalid terminal sequence.
Anthropic's ordered text blocks retain request-local system/resource input at
its original position in both cache modes. They never move a verified exit
observation into the opening prompt or create a durable user message.

The Desktop consumer of Cua's Swift bridges must link the macOS system runtime
search path `/usr/lib/swift` through its original `build.rs`. The official worker
already declares that path; its runpaths do not propagate to the consuming
Desktop executable or test binary. Verify both without injected `DYLD_*`
variables; a successful compilation cannot prove that either executable loads.

An unbundled `acceptance-webdriver` executable can have no Tauri resource
directory. Its host must resolve the prepared worktree worker before checking
the same manifest and binary digest. Debug builds share that rule; packaged
builds retain their bundle directory and cannot select a worktree worker.
An existing bundled manifest remains authoritative even when invalid.

Computer Use changes must also preserve UT-D05's resource boundary. A native
window reference belongs to the original Turn attempt; another attempt cannot
reuse it to deliver input. Review screenshot delivery through the original
receipt and artifact transport, then compare its bytes with the next live
model request. A description or an uploaded filename cannot prove that path.
The native result converter must place typed text and resource references in
`output.contents`, where the original Station continuation validates them.
Top-level typed contents can leave a successful screenshot receipt and stored
bytes while preventing the next model request. Fix the converter's envelope;
do not add another Station reader or bypass original source validation.
The control window only projects the original native resource. Automatic
appearance must preserve OS focus; hiding must retain the original task.
Local worker retirement and Station cancellation remain separate observations.
The complete control projection belongs to its native session, Turn and attempt.
Polling, native events and command responses may retain completion or cancellation
acknowledgement only for that same identity. A new task in the same conversation
replaces those fields. A recoverable tool refusal leaves the native resource
controllable; Stop remains available until resource retirement or original task
settlement. Missing resources and the last action's unavailable result are not
the same state.
Native registry readers must collect strong bridge owners before releasing
`BRIDGES`, then inspect and drop them outside that lock. Filtering an upgraded
weak owner under the registry can synchronously run its last-reference shutdown.
Mirror capture and cached-frame reads retain that same original bridge and
session before acquiring attachment or view locks. Final eligibility reads the
retained session directly; another weak upgrade inside publication can trigger
shutdown that attempts to clear the already-locked view.
A missing acknowledgement cannot authorize a new worker for the retired scope,
and an unknown action outcome cannot become an automatic input retry.
Pause proof must observe another original ToolCall waiting while the native
resource's last admitted call remains unchanged. The resource snapshot records
that call only after the original receipt-start callback succeeds, under the
same lock that acknowledges pause. This observation cannot settle a ToolCall
or become another Task state. Keyboard-control proof reads actual OS focus
before posting keys; it must not activate the control inside its focus check.
Native key posting can return before the window processes the event. During
control navigation, observe each trusted key-down and key-up and let default
focus traversal settle before posting the next key. Reading Resume while a
previous Tab remains queued can send Enter to Stop. The original Journey must
retain native Tab/Enter, its navigation bound and the task-state assertion;
event observation must not focus an element or manufacture an activation.
Establish the editor baseline while the original request recorder holds the
first matching live request, then release that unchanged request to the vendor.
Checking only after Send races model execution and cannot establish a
before-appearance baseline. The request barrier must time out explicitly;
it cannot substitute a model response or admit native actions.
That baseline must also use the Native adapter's actual window stack to prove
the editor's input point belongs to the editor. A foreground PID alone cannot
detect a main document window that remains above it. Apply Acceptance design
§4.12's ordinary window-tier rule at the Desktop initializer rather than
changing native Tool input or restoring focus inside the oracle.
Document geometry reads retain the original discovered PID and window number.
A second document in the same editor process must not make the owned fixture
ambiguous or redirect its observation. An absent or duplicate exact match
remains a failure; the Journey never closes another document to prepare itself.
Windows focus probes run through the original broker's console-free
`pythonw.exe` from the selected Python installation. A temporary console can
become the reported foreground process and exit before the next observation.
Reject a missing console-free interpreter before allocating a probe; do not
restore focus to hide probe interference.

The shared keyboard schemas and original native converter must expose Cua's
per-call `delivery_mode`, with background as the default and foreground only
when explicitly requested. Windows posted Ctrl+A/Ctrl+S can insert literal
`a`/`s` without updating the modifier state seen by an application's
accelerators. Observation of that effect permits a caller-selected foreground
chord through the existing Cua system-input route; it never permits an
automatic fallback or replay of an unknown outcome.
Before image-delivery assertions, require the original Turn to have completed.
Retain the original live request audit even on failure. A Turn stopped by a
repeated-call budget has no continuation for its last screenshot; reporting
that as changed image bytes hides the actual native-input failure.

The worker producer must use the same project-selected compiler that it records
in the binary manifest. Passing an absolute Cargo manifest path does not require
changing the command's working directory. Entering the dependency checkout can
activate its own `rust-toolchain.toml`, silently change the compiler and attempt
an installation in an immutable build image. Keep compiler selection with the
project build owner and consume the pinned upstream lockfile.
The SDK's dependency closure is smaller than the worker executable's closure.
A sparse source cache prepared only for the SDK cannot qualify the worker.
Retain the pinned worker's path dependencies and embedded assets from that
same commit, including shared home, telemetry and agent-setup crates and their
bundled skills. Those shared crates declare Rust 1.95; the native image must
select a compatible compiler before becoming immutable.

Note Applet tools resolve the original mounted Note bundle and retain its
actor-scoped resource transaction, monotonic revision and immutable command
result. Agent holds only its original prepared-call guard and separate receipt;
an effect-before-Agent-receipt failure must recover the same original Note ID.
Update, deletion and restore require the approved exact revision. Replay after
later edits returns the old receipt without modifying current Note state.
Model input cannot provide an actor or command key. Other Applets and Agent
knowledge do not inherit Note authority.

Platform OSS list/metadata/content tools retain the mounted original FileService
and its owner/expiry/blob-generation checks. Listing or metadata is not a content
permission; each tool has its own exact binding. Read pages bind original key and
SHA-256, verify the complete bounded stream before publishing text, and preserve
UTF-8 byte offsets. Model results and errors cannot expose backend paths.
Content hashes are not metadata revisions and cannot authorize file mutations.
Workspace files, Agent knowledge and Artifacts keep their distinct original
resource readers.

Original OSS mutations use the [original internal command contract](../../architecture/platform/station/object-storage.md).
The observed metadata revision must not be replaced with a content hash or
timestamp. A lost Agent receipt must recover the original immutable OSS result
without editing a newer row. Tombstone reads cannot grant byte access, and
missing restore bytes cannot become success. Original metadata writers,
including private-Social reset, must advance the same revision. Post-mutation
readback must use a fresh value so SQL NULL cannot retain an old deletion or
expiry pointer.

## How to verify

Mobile Message tools retain the original Direct/MLS preparers, encrypted Store
and outbox. The approved native input digest belongs to that original outbox,
not another Agent Message journal. Network plan/key preparation must occur
outside the account, active-engine and send locks. Publication acquires the
original account/foreground/active-engine guard before the send lock: reversing
this order can deadlock original suspend while it waits for the Message worker.
The original membership and authority CAS precede effect admission. Reopen,
lost Agent receipt and later UI edits retain original command/message IDs and
bytes; a changed input, partial ledger or missing original readback fails
closed. COMMITTED requires original consumed authority/message facts and does
not imply recipient delivery. The status reader cannot submit or advance head.

- Run original `messaging::adapter::agent_action` and `runtime::agent_capability`
  checks plus shared `messaging-core` tests. Require atomic refusal for Stop,
  binding failure, stale head and removed membership; same encrypted-store
  command after reopen, changed context and corrupt/partial readback refusal.
  Native Store tests for stale Direct ratchet state must still pass through the
  shared admission transaction. Schema checks cover fresh and existing stores.
  Station native proposal tests require separate manual bindings and the
  original ToolCall-derived send key. Source tests do not prove native
  sender/receiver painting, transport, permissions, lock-screen or model use.

Mobile public Social tools retain the original Actor root, enrolled Device
signer and fixed v1 writer grant. A native definition cannot authorize another
writer. The original journal checks the approved head sequence/hash in its
signed-event transaction and owns the immutable actor/key/payload result.
Network failure preserves the same pending signed command; it cannot become
COMMITTED or a replacement publication. Status reads verify the original event
and head without resubmitting. Original OAuth/visibility/Messaging locks cover
publication only, never network waiting; nested adapters cannot reacquire those
non-reentrant locks. Station's original higher-fence takeover remains required
after a PREPARED interruption.

- Run the original `social-feed-journal` tests. Head CAS and cancellation must
  refuse before durable signed intent; keyed reopen, lost acknowledgement,
  later ordinary UI events and changed input must retain one original event.
  Corrupt command/head, foreign Actor/root and fixed writer replacement must
  fail. Native `runtime::agent_capability` and `social::public_feed` tests
  verify exact methods, object-only arguments, stable original public object
  IDs and bounds. Station `TestBuiltinPublicSocial*` and original ToolDispatch
  tests must prove separate manual native bindings and a derived replay key.
  These source checks do not replace signed HTTP or native product proof.
- Run `client-capability-core`'s `receipt_reporter::` tests. Retirement before
  submission must sign the exact original digest and keep the gate held until
  transport returns; the durable receipt remains unchanged.
- Run the Mobile platform-permissions plugin tests and `runtime::agent_capability`
  tests. Stop before a queued native callback, duplicate/retired handles,
  runtime Drop and a poisoned retirement gate must deny or drain as specified.
  Actual C/JNI linkage and OS effects require source-bound Android/iOS Journeys.

- The original Rust Computer Use suite includes barrier-controlled last-owner
  retirement during registry snapshot collection and mirror publication. Both
  must finish within the bound and reap the original pipe worker. The native
  Journey separately reads the actual menu-bar title before and after an
  unchanged admitted ToolCall; a renderer state or paused title cannot prove
  the current running tool.
- `computer_use_journey_test.NativeQueuedKeyboardTests` reproduces delayed
  native key delivery, missing key-up and Enter arriving at the wrong control.
  The original native CUA Journey must still resume the same paused task with
  actual Tab/Enter after explicit reopen.
- Desktop `computerUseControl.test.tsx` drives the original control subscription
  through two tasks in one conversation, native events and control replies.
  `ComputerUseSurface.test.tsx` checks usable Stop after a recoverable refusal
  in both task and floating presentation, and its absence without a session.

- `python3 packages/agent-tool-contracts/generate.py --check` checks the
  Station projection against the only authored builtin asset.
- Run `TestBuiltinClipboardBackfillKeepsOriginalManifestAndConfiguredBinding`
  and Mobile `runtime::agent_capability::executor::tests`. Existing clipboard
  databases must start repeatedly without changing old manifests, versions,
  disabled policies or tombstones, or creating duplicate native grants.
- From `apps/station`, run `go test ./app/subserver/agent/service -run
  'Test(Builtin|Plugin|Process|Terminal)'`; inspect immutable historical
  bindings, shared shell methods and original receipt preservation.
- From `apps/desktop`, run `pnpm exec vitest run
  src/components/composer/WorkspaceSelector.test.tsx`. Both permission modes
  must retain the bound version regardless of historical catalog order.
  Full Access cannot create, enable or replace an unavailable binding.
- From `apps/desktop/src-tauri`, run `cargo test --bin peers-touch-desktop
  application::tools::`; the separator-alias regression must refuse before
  changing original file bytes.
- The nested patch regression in that same Tool test suite checks leaf names,
  original hashes and distinct references for equal names in two directories.
  The U05 native coding Journey also requires Station to accept those receipts
  and resume the original Turn through its independent build.
- Run the original `agent-workspace-command-native-e2e` Journey through
  `acceptance-run.py` with the qualified native Runtime Cell. Coding success
  requires unchanged independent tests; process success requires original
  output, a fresh Turn, no user message and an unchanged start receipt.
  Keep functional diagnostics separate from formal proof.
- Run the original Rust Terminal and fenced-executor suites. The process
  handoff regression must retain a running process at APPLIED-before-result
  with no Station acknowledgement, kill it at effect-before-APPLIED, and
  preserve explicit Stop, deadline and shutdown.
- Run `TestContextInputProcessSourceRetainsOriginalToolPairs` in ordinary
  history and durable-window modes. Source verification must precede selection;
  successful original tool pairs and current rows stay exact, and unrelated
  branches stay excluded.
- Run `TestProcessSourceProviderInputFollowsHistoryBeforeCurrentToolPairs`.
  Inspect actual HTTP message order for initial dispatch and tool continuation,
  exact retry input, unchanged history and no durable or user-message writes.
  Original native U05 must still prove the real Ark exit follow-up answer.
- Run `AssistantMessage.resources.test.tsx` against the actual tool row:
  start/read/wait/stop retain their method headings under the shared shell
  manifest and custom labels remain visible. Inspect the same headings in
  the source-bound native Journey screenshots.
- Run `python3 -m unittest
  tooling.acceptance.gates.agent.workspace_coding_journey_test.CommandOracleTests`.
  The original recipe must accept a schema-bounded optional timeout and still
  reject changed argv, unknown parameters and missing or foreign receipt proof.
- Run the `CodingOracleTests` in that same module. The original command
  Journey must stage all nested coding inputs before its first native action.
- Run `workspace_read_journey_test.NativeCompletedResponseOracleTests` to
  reproduce the actual Setext test-result response and reject altered or
  missing native result text.
- Run `workspace_coding_journey_test.CodingResultOracleTests` to reproduce
  redacted request paths and refuse foreign result locators, changed original
  hashes, different patch targets and modified independent tests.
- Run `workspace_coding_journey_test.ProcessNotificationOracleTests` against
  the original trace-list shape. Pending output must wait; duplicate Turns,
  nonempty protocol user input, changed resource output or exit and altered
  original receipts must fail.
- Run `workspace_coding_journey_test.ProcessStopOracleTests`. Start/read/wait/stop
  must retain each original method and arguments. A successful Stop receipt
  may still report running; the original Station resource must subsequently
  retain the worker's killed-tree observation and notification suppression.
  Running/unknown state, unsuppressed observation, a notification Turn, foreign
  identity or changed original start result cannot pass. This controlled
  regression remains source evidence; the original native Journey proves the
  real process lifecycle.
  Final start readback must retain its original device, execution owner,
  success and dispatch timestamp. The same absolute Stop deadline bounds each
  native readback; a result arriving at or after it cannot pass or extend it.
- Run `TestReviewRateLimitPreservesCredentialForNextAuthorizedCall`. The
  original Review performs a real HTTP 429 exchange, retains its failure and
  the credential, and the next authorized call uses that same credential.
- Run `TestReviewNativeToolCallsPreserveOriginalExecutionAndLinkage`. Real
  HTTP requests and original Skill persistence prove empty-content native
  calls, registered schemas, result linkage, original actor metadata and
  single execution. Mixed disallowed batches and repeated IDs must fail
  before additional writes, with the original Review failure retained.
- Run the original Note service tests and `TestNoteTool*` in Agent. Verify
  exact approval, original HTTP version/key decoding, stale-version refusal,
  actor isolation, atomic resource/receipt failure, corrupted receipt refusal
  and recovery after the separate Agent receipt fails. Source checks do not
  prove a real model or native Applet Host refresh.
- Run `TestBuiltinOriginalNoteAndFileMutationsRequireManualApproval` and
  `TestPersonalAssistantManagementBindingsPreserveDisabledAndRemovedPolicy`.
  All eight concrete mutations must have manual manifests and Peer bindings;
  their read tools keep the separate read policy. Disabled and tombstoned
  bindings must remain disabled across Ensure. These are source checks;
  actual approval presentation and model continuation still require Native
  product proof.
- Run `TestPlatformFile*` in the Station Agent composition package. Its real
  native Store, original OSS repositories and filesystem backend must prove
  upload/list/readback, UTF-8 pages, owner/expiry/deletion, corrupt/missing bytes,
  cancellation, bounds and path-redacted errors. Run original file HTTP
  lifecycle tests after changing the FileService port. Native and real-model
  consumption remain separate evidence.
- Run `TestPlatformFileMutationOriginalOwnerLostAgentReceiptAndLifecycle`,
  `TestPlatformFileCommandReceiptFailureRollsBackOriginalAccounting`,
  `TestPlatformFileRestoreMissingOriginalBytesRollsBack` and the original
  private-Social reset tests. Check immutable replay after a later original
  edit, fresh NULL readback on restore, expired restoration, exact approval,
  foreign ownership, corrupt receipts and atomic quota/blob/policy rollback.

- Run the original `agent-computer-use-native-e2e` Journey through
  `acceptance-run.py` with the qualified native Runtime Cell. Require actual
  editor bytes, original screenshot hashes in live model input, the same Turn
  through pause/hide/reopen/resume and separate local/Station stop outcomes.
  During pause, retain a pending original call and verify unchanged admission.
  Compare editor focus before automatic appearance and after it, then use real
  keyboard navigation after explicit reopen.
  Compilation and prototype screenshots do not establish these assertions.
- Run the original Rust `application::computer_use::tools::tests` suite.
  The media regression checks the complete native result envelope, exact PNG
  bytes and original artifact source retained by the resource registry.
  Keyboard delivery checks background defaults, explicit foreground
  forwarding, invalid modes and foreign window refusal.
- Run `computer_use_journey_test.NativeImageTerminalFailureTests`; the
  failed Turn must retain its actual request audit and terminal reason
  without claiming screenshot delivery.
- Run `node tooling/scripts/computer-use/prepare-driver.mjs --profile dev`
  through the existing native build owner. The recorded compiler and target
  must match that owner's selected toolchain; a dependency's toolchain override
  must not trigger an installation in the immutable runtime image.
- Run `TestCLIReviewNativeMemorySkillAndAuthority`. Independent CLI/plugin
  executables using the public SDK and official MCP client must write Memory,
  create and patch Skill through original owners, retain review provenance,
  consume the original auxiliary budget and release private workspaces.
  Revocation/configuration changes, foreign tool requests, exhausted budget and
  a deadline must retain failures without HTTP fallback or foreground replay.
  This is native channel evidence, not live vendor or client Journey proof.
- Run `TestNativeToolsPreservesWireIdentityAndRefusesReplay` for exact MCP
  response IDs, original owner results, wrong tokens, duplicate calls,
  malformed batches and exhausted limits. Run the SDK `TestNativeReview*`
  tests with race detection and goleak for declarations, actual results and
  cancellation of the original task.
- Run `TestReviewAnthropicNativeToolCallsPreserveOriginalExecutionAndLinkage`
  and `TestAnthropicStreamNativeToolCalls`. Both cache modes must execute the
  original Memory/Skill owners once, retain provenance and result IDs, and
  refuse malformed or disallowed batches before writes. Incomplete streams
  and consumer cancellation cannot return completed tool requests.
- The same Review test rejects numeric/missing/padded/colliding IDs, malformed
  envelopes and invalid JSON with one request/reservation and zero writes.
  Mixed valid calls plus missing/null/empty block types or null blocks must
  retain a failed Review with zero Memory/Skill writes in both cache modes.
  Malformed-only blocks must make one request/reservation without retry.
  The stream test stops malformed blocks without later input deltas and must
  return a typed format error with no completed calls. Explicit typed non-tool
  blocks remain accepted in HTTP and streaming paths.
  `TestAnthropicResponseTransportTruncationPreservesCause` distinguishes a
  failed HTTP body from a malformed complete envelope.
- `TestAnthropicStreamNativeToolCalls` rejects early/duplicate terminal events
  and post-stop block changes. `TestProcessSourceProviderInputFollowsHistoryBeforeCurrentToolPairs`
  checks the exact verified exit input after history and before current read
  results through both plain and cached Anthropic HTTP requests.
