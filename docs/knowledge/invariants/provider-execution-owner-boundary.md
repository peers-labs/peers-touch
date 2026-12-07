---
kind: invariant
title: Provider execution preserves resource and actor ownership
status: active
owns:
  - apps/station/app/subserver/agent/agent.go
  - apps/station/app/subserver/agent/catalog/providers.default.yaml
  - apps/station/app/subserver/agent/service/provider_authority.go
  - apps/station/app/subserver/agent/service/provider_management_service.go
  - apps/station/app/subserver/agent/service/provider_service.go
  - apps/station/app/subserver/agent/service/provider_plugin.go
  - apps/station/app/subserver/agent/service/provider_adapter_registry.go
  - apps/station/app/subserver/agent/service/provider_model_discovery_service.go
  - apps/station/app/subserver/agent/catalog/catalog.go
  - apps/station/app/subserver/agent/service/provider_secret.go
  - apps/station/app/subserver/agent/service/credential_config_service.go
  - apps/station/app/subserver/agent/service/runtime_admission_service.go
  - apps/station/app/subserver/agent/service/runtime_authority_service.go
  - apps/station/app/subserver/agent/service/runtime_native_bindings.go
  - apps/station/app/subserver/agent/service/runtime_connection_authority.go
  - apps/station/app/subserver/agent/service/external_runtime_service.go
  - apps/station/app/subserver/agent/service/external_runtime_inputs.go
  - apps/station/app/subserver/agent/service/external_runtime_reset_service.go
  - apps/station/app/subserver/agent/service/external_runtime_reset_identity.go
  - apps/station/app/subserver/agent/service/native_recovery_journal.go
  - apps/station/app/subserver/agent/infrastructure/persistence/turn_attempt.go
  - apps/station/app/subserver/agent/infrastructure/persistence/external_runtime_reset.go
  - apps/station/app/subserver/agent/service/conversation_deletion_service.go
  - apps/station/app/subserver/agent/service/runtime_rebind_service.go
  - apps/station/app/subserver/agent/service/runtime_authority_provider_continuation_test.go
  - apps/station/app/subserver/agent/service/cli/
  - apps/station/app/subserver/agent/service/externalruntime/
  - apps/station/app/subserver/agent/handler/provider_handler.go
  - apps/station/app/subserver/agent/handler/runtime_default_handler.go
  - apps/station/app/subserver/agent/handler/turn_handler.go
  - apps/station/app/subserver/agent/handler/error_mapper.go
  - apps/station/app/subserver/dashboard/handler_ai.go
  - apps/station/app/subserver/dashboard/handler_federation.go
  - apps/station/app/subserver/dashboard/web/src/api/client.ts
  - apps/station/app/subserver/dashboard/web/src/hooks/useControlPlaneAction.ts
  - apps/desktop/src/store/provider.ts
  - model/domain/agent/provider.proto
  - tooling/docker/compose.yml
  - tooling/acceptance/gates/agent/chat_dashboard_session.mjs
  - tooling/acceptance/gates/agent/chat_model_scenarios.py
  - tooling/acceptance/gates/agent/chat_live_model_scenarios.py
referenced-by: []
related:
  - docs/architecture/domains/agent/provider-control-plane.md
  - docs/architecture/domains/agent/provider-managed-cli-install.md
detected: 2026-10-30
owner: Agent domain
review-cadence: annual
next-review: 2027-10-30
---

# Provider execution preserves resource and actor ownership

## What must hold

Apply the accepted [control-plane contract](../../architecture/domains/agent/provider-control-plane.md)
and [managed CLI contract](../../architecture/domains/agent/provider-managed-cli-install.md)
whenever changing Provider lookup, dispatch, discovery or management. Resource
ownership MUST remain separate from the requesting actor. Denied shared identity
MUST NOT fall back to a personal same-named Provider; storage UUIDs MUST NOT
bypass the effective owner. Each subsequent dispatch MUST revalidate current
model and grant authority, including tool continuations.
Committed tool continuations MUST use the same effective-owner resolver as
initial dispatch. Actor-only database lookup cannot resolve a Station-owned
Provider and can incorrectly select a personal same-named record after grant
withdrawal. Preserving pinned capabilities does not preserve revoked access.

Shared credentials MUST remain owner-bound encrypted envelopes and write-only
in management projections. Actor JWTs MUST NOT authorize shared mutations or
installation. Late asynchronous completions MUST NOT publish or mutate state
for a different actor or administrator session.

Desktop must apply the consumer projection lifecycle in the control-plane
contract. Authorization is not a health check. Reconciliation must refresh
selected models, and failed list/detail reads must not leave stale authority
actionable. Personal view replacement or policy withdrawal invalidates pending
effects independently of account changes. Default saves use an observed
revision and invalidate older reads.

The installer MUST own shared binaries independently of invocation state.
Machine PATH and managed binaries MUST use the same private environment.
Availability checks MUST resolve structured catalog argv through the same
managed PATH as execution; formatted display commands are not executable names.
Installation success MUST NOT be interpreted as authentication or task success.
Native account import MUST use the existing original record's encrypted
credential owner and revision. Adapter, target and expiry are checked before
projection; neither a shared actor nor the Station installation HOME supplies
a same-named login. Only approved login/configuration paths may be projected,
with private modes and filesystem-root confinement. Native session history and
shell startup files are not account inputs. Directory queries use independent
temporary state and cannot release it before cancellation has joined.
Runtime plugins declare exact private account paths in Describe; import,
launch, discovery, management and refresh consume the same declaration.
Native credentials are mapped only through the builtin adapter's explicit
kind-to-environment declaration. Unsupported kinds are refused; Runtime plugins
retain the original kind, fields and expiry on their Connection wire.
Native refresh MUST read only bounded approved account files after process and
daemon shutdown is confirmed. It CASes the original encrypted envelope without
changing configuration or source/pool revisions. Concurrent refresh, management
replacement and deletion MUST fence stale writes. Cancellation preserves a
refreshed token under a bounded save deadline; cleanup failure retains state
and cannot publish it. A new projection removes omitted prior login files.
TRAE native authentication MUST map CODEX_HOME to the same private
TRAECLI_HOME as its daemon. Cursor settings and file credentials follow
different native paths; its task MUST select the file backend and cannot
inherit an OS keychain or an administrator's backend selection.
An adapter's declared static model directory must come from its installed
version without inheriting an account login. TRAE uses the registered
`traecli debug models --bundled` command; its default remote refresh can return
an empty directory in private discovery state. An observed directory does not
establish account access or model-call success.
Domain rejection statuses and readable error envelopes must reach the client;
the successful protobuf response serializer must not erase JSON errors.
Revoked administrator sessions return a serialized 401 through Dashboard's
existing private-response boundary.
The runtime host MUST satisfy the managed CLI contract's orphan-reaping
boundary. Process-group cancellation alone does not reap descendants; the
Station container requires its standard init process.
CLI and ExternalRuntime launches MUST use the same `cli.RunProcess` pipe and
process-group owner. Input writes and output reads run concurrently; cancellation
and output-consumer failure MUST join both pipes, stderr and process supervision
before releasing the invocation workspace. An invocation-specific daemon must
be stopped before cleanup returns, and daemon shutdown failure cannot become
successful completion. Native Runtime success additionally requires its
protocol's completion event. Zero exit and a partial answer are insufficient.
Interactive input MUST use the same RunProcess owner, with exactly one input
source. Its context-bound producer MUST exit before AfterExit or resource
release. Closing output ends only that producer, not an otherwise successful
task; producer failure, timeout and blocked-write cancellation remain failures.
Unstarted launches MUST close prepared pipe descriptors too.
Windows RunProcess MUST assign its suspended Start to one non-inherited
KILL_ON_JOB_CLOSE Job before recording Start and resuming user code. It MUST
retain the original process/Job handles through pipe and watcher join.
Leader exit MUST stop its Job before pipe EOF can be blocked by descendants.
Cleanup MUST close new child admission on the original Job before capturing
members, retain and verify original Job member handles before termination,
then wait for those handles to signal and observe zero active Job processes
before daemon cleanup. The accounting count alone can reach zero before a
terminating process handle signals; it cannot authorize resource release.
Capture, stop-owner contention, termination and member join share the original
absolute cleanup deadline. Partial capture retains every verified handle and
must not run daemon or resource release after unconfirmed shutdown.
TRAE daemon Stop MUST use this same RunProcess owner. Original recovery Bind
MUST capture the retained group/Job identity before user code resumes and before
caller Start notifications. Windows seals its random private Job name, actual
creation time, boot identity and OS session inside the same encrypted capsule.
Without an authenticated durable process-stop fact, recovery MUST open that
exact Job, retain its verified member handles before termination, wait for those
handles to signal and observe zero active processes. A vanished
Job name on the same boot is not a completed-shutdown observation. The Desktop
location owner must retain the original handle until its join is confirmed.
Original encrypted Start recording MUST precede helper-only Job handoff. The
Desktop lease gate MUST verify actual creation time and membership in both the
native and retained helper Jobs before holding that exact Job and acknowledging.
The acknowledgement event MUST be invocation-private and newly created; a
pre-existing event, repeated receipt, cancelled task or expired lease cannot
resume user code. Stop closes handoff admission. Both original Jobs remain held
through zero-member confirmation and pipe join. Original recovery preparation
MUST bind the process-stop file identity and prepared encrypted fact to the
sealed original launch record. Desktop MUST duplicate only from its exact
original helper Child handle and verify the original empty disk-file identity.
It MUST publish and flush that fact only after both Jobs reach zero members and
all scoped pipe workers join, before custody retires. An empty, changed, replaced
or partial file MUST NOT authorize recovery. This fact proves process shutdown
only; daemon cleanup, temporary-directory release and the original reset owner's
final durable acknowledgement remain distinct. A local stop observation MUST
NOT be substituted for either durable confirmation.
Windows recovery locks MUST retain original volume/file identity and cannot
create a replacement missing lock. Private native state, account files,
immutable inputs and capsules MUST use the original environment's permission
owner: Unix modes or owner-only Windows DACLs. Windows Stat mode bits cannot
establish privacy or readonly access. Job/capsule/DACL source compilation does
not establish Windows execution or Desktop transport proof.
Darwin recovery MUST authenticate the original kernel process unique ID, boot
session and inherited invocation marker through that same sealed attempt record.
Exit watches retain kernel observations; signals MUST use libproc's audit-token
version check rather than numeric-PID kill. A process identity changing during
observation MUST trigger bounded revalidation, never successful empty-group
cleanup. Recovery includes invocation-marked detached descendants; one process
exit or signal submission does not prove group shutdown. Linux and Darwin share
the original root-confined receipt/lock owner and MUST NOT create missing original
locks during recovery. Missing private OS APIs or denied access fail explicitly.
Darwin cross-compilation does not establish actual OS, vendor or universal proof.
The original managed installer MUST use OS executable lookup for both
availability and launch, including Windows extensions; Unix execute bits are
not a Windows executable check. Its Windows installation lock MUST be opened
relative to the retained original directory without following reparse points.
Root and lock handles MUST refuse replacement while held and release on
cancellation or owner loss. Existing broadened lock permissions MUST fail,
not be silently repaired. Windows npm installation MUST use the same Node,
npm and activation owners. Its checksummed ZIP extraction must be bounded and
root-confined. The one activation file MUST name managed Node and an original
in-package JavaScript entry in an immutable version. Preparation, discovery and
probes MUST expand that file into structured argv before Start recording, without
evaluating `.cmd`/PowerShell shims or creating another activation pointer.
Failed verification MUST atomically restore the original activation before the
failed version is removed; an unconfirmed rollback retains potentially referenced
bytes. Installers and version probes MUST use RunProcess's original group/Job and
join its progress pipes before staging cleanup. No auxiliary Windows leader-only
kill or no-op cleanup may substitute for that owner.
Native assistant text retains whitespace and full bounded content; diagnostic
errors are typed and never expose the vendor's raw body.
Native CLI admission MUST use the original executor record and authorized
target, without requiring a model directory or an HTTP context window. A blank
native model MUST NOT consume a model-restricted shared grant. Old backend-bound
records cannot execute as native configurations. Startup arguments cannot
replace the Runtime's session identity or event protocol.
Native HOME creation includes the original record, target, configuration and
initial epoch. Later activations retain that same HOME and session while
advancing the Conversation's activation epoch. Each slot key contains only
record UUID, target and configuration revision; a native model option is not
another session owner. The scalar current-runtime tuple projects its active
slot and is updated with that slot in one transaction. Original attempt
identity/hash or committed reset lineage must authenticate restoration.
HOME must also match an original integrity-checked attempt from the same
Actor/Agent/Conversation and slot configuration. Startup singleton migration
preserves historical bytes and Conversation versions; unprovable source or HOME
retains its tuple with `NATIVE_LEGACY_SOURCE_UNAVAILABLE`, without guessed cleanup.
A reset fence stores the original execution selection and native slot key;
cleanup cannot resolve a same-named replacement. Reset retains task files and
the original HOME, while explicit Conversation deletion releases every slot,
including inactive CLI slots under an HTTP selection. Completed cleanup is
not repeated on a deletion retry. Direct rebind must preserve native slots.
Native slots and recovery dependencies remain for the Conversation lifetime.
No inactive TTL or count eviction is implied. Configuration invalidation and
revocation forbid resume; explicit Conversation deletion cleans every owned
slot, including inactive and invalid slots, through original resource fences.
Native Skill inputs MUST retain the original authorized Skill/Resource version
and exact complete package. Client-only metadata MUST NOT become Station bytes.
Original attempt ContextLedger binds the input before dispatch and is verified
again with current capability authority at actual launch. Unsupported complete
packages MUST fail before launching; flattening SKILL.md is not delivery.
Native delivery/readback receipts retain exact package identity and use the
existing Turn progress event owner, without another resource state store.
Builtin Codex and TRAE use their native loader roots. Unix loader discovery has
runtime evidence; Windows uses the same `os.Root` handle-relative links but
requires its own runtime proof and OS symbolic-link permission. Immutable original
revisions remain in the private runtime state, while opened-directory links
expose only the current selection. Clearing Skill selection retires only loader
links, never earlier revision bytes or project AGENTS.md. Original YAML metadata
must be loadable; do not rewrite it to hide invalid input. Native receipts are
delivery facts, not adoption. Unverified adapters/platforms refuse required
packages before launch.
Selected context MUST retain original PromptAssembly source references,
content and versions on every round, including native resume. Do not replay
flat Conversation history, tool schemas or Skill indices as native history.
Executor global instructions MUST enter that same original ContextLedger with
record/configuration provenance; first-round-only text insertion is not delivery.
Codex/TRAE instruction segments use native `developer_instructions`, while
Memory/Knowledge, workspace references and captured files remain material.
Prepared empty selections MUST explicitly clear old developer instructions.
Project AGENTS.md paths and bytes remain owned by the project and cannot be
rewritten. User startup configuration cannot override that entrypoint; unsupported
required priority and OS command-size overflow MUST fail before Start without
truncation. Source or diagnostic rendering alone cannot prove native rule loading,
conflict handling, resume adoption or execution.
Captured files MUST come through original AttachmentAdmission/OSS authority
with exact bytes and complete metadata bound by the original attempt ledger.
Display filenames MUST NOT select projection paths. Actual launch rechecks
object ownership/expiry and the private readonly projection. Unsupported
required binary input MUST fail explicitly rather than silently disappear.
Input receipts bind complete source metadata and content through Turn progress;
native readback is separately declared, never inferred from copied files.
Foreground Peers tools MUST use the original authorized registry, ToolDispatch,
approval, execution worker and receipt. The original batch's native result
consumer excludes model-worker claims and ordinary blocked-batch settlement;
it does not change the tool's execution owner. Outcome reads lock Turn before
batch/continuation and authenticate the current attempt and original receipt.
Business refusals return to the same CLI; Review keeps its stricter failure
rule. Malformed/replayed requests fail both transports. Required undeclared
native tool channels refuse before launch. Native activity MUST NOT become
another ToolCall; the channel MUST NOT grant native shell/file permissions.
An actual native approval request is distinct from an activity notification.
It MUST use the original Turn/ToolDispatch ToolCall and decision lineage with
`native_agent` execution ownership. It MUST NOT dispatch a Station/device tool
or enqueue another model call. Approval responses preserve the original native
RPC identity and exact parameter bytes, recheck original executor configuration,
attempt and session authority, and grant only this request. Unsupported, foreign
or repeated native server requests fail explicitly. Bounded approval waits must
permit progress and join cancellation; abandoned pending proposals are withdrawn.
Approval acceptance is not a native execution-success receipt.
Native item observations MUST retain exact bounded parameters, including output,
exit code, changes and extension fields. Completed command/file items need a
real terminal outcome; a nonzero command exit cannot become success.
The original result Owner settles only matching existing native approval calls,
with ToolResult and its Turn event in one transaction. Exact replay is
idempotent; changed evidence is refused. An item without a permission proposal
remains an activity and cannot create a tool. Multiple approvals or a distinct
callback ID cannot inherit per-subcommand success from a parent completion;
retain that parent evidence with an unknown callback outcome.
The original native Turn remains running while its process/progress is active;
the nested ToolCall expresses permission waiting. Settled native observation
batches cannot enter Runner continuation, including after native success.
The original capability projection omits only the derived Skill accessor for
native package delivery. Actual tool manifests remain in the authorized set;
HTTP still exposes skill_view for selected Skill bodies.
Original Station tool-worker configuration MUST hydrate execution selection,
runtime kind and profile from its integrity-checked attempt. A matching legacy
Provider/model pair cannot substitute for the original record/target tuple.
Native workspace authority MUST come from the original persisted readiness,
current bindings and active resource leases. Prompt paths and executor target
labels MUST NOT supply a filesystem root or execution host. Device locators
remain exclusively in the original ResourceRegistry; Station retains only its
opaque, actor/device/session/capability-scoped references. All native resources
must name the same root grant/digest. Sandbox refs and roots come from the
original allocation owner, never a caller path. Mixed locations, changed schema,
revocation, changed root identity and released allocations MUST fail before
native work. Launch revalidation MUST NOT allocate a replacement. An unavailable
workspace execution location MUST NOT fall back to Station's private HOME.
Device root digests MUST include the actual held directory's filesystem identity
as well as its canonical path. The original worker retains that root through
renewal; it cannot re-grant a replacement at the same path. Native resolution
MUST use the original ResourceRegistry's reusable grant, validate its complete
scope and digest, and retain the opened root through process join. File edits
do not change root identity. Path-only historical digests and replaced/missing/
linked roots cannot prove native restoration.
The original signed device pull MUST cover native pipe observations too.
Manager pipes remain bounded and invocation-local, with original attempt,
device, lease and opaque resources; they MUST NOT create ToolCalls, a persistent
queue or another lifecycle. Input bytes survive until device acknowledgement.
Output acknowledgement follows the original consumer, while polling stays
independent of native pipe backpressure. Cancel/loss joins the input producer
and releases only transient transport. Device reset/deletion uses the original
fence, authenticated HOME/location source and current same-root device grant,
without reauthorizing an invalid configuration or replacing its project.
The original Turn owner MUST pin actual location in its existing attempt and
Conversation native slot before dispatch. Restoration MUST authenticate the
original location attempt, its digest and Actor/Agent/Conversation/executor
identity. Renewed leases on the same device/root do not relocate its state.
Native execution and session receipts MUST match that attempt's location;
existing sessions without a provable location cannot invent Station provenance.
The original pinned-binding reader MUST load the Conversation's actual Agent ID
for both HOME and location-source checks. Omitting it causes false refusal of
valid activated slots and must not be handled by weakening source ownership.
Project cwd MUST remain independent of private native state. Sandbox helper
execution reuses the original installer/preparation/process owners and the
original allocation duplex; it cannot copy Station paths or install a second
CLI pipeline. Independent helper processes MUST serialize installation before
Node extraction/activation. Actual-launch authority and complete resources
precede start. A process/daemon shutdown receipt, not transport EOF alone,
permits account refresh or cleanup success. Sandbox init MUST reap orphan
descendants. Reset fences MUST freeze and verify the original Agent/location;
missing location cannot become Station cleanup. Reset retains immutable
native-inputs/Skill dependencies through the Conversation lifetime, while
deletion removes only the binding HOME through opened-root confinement.
Remote MCP forwarding MUST preserve the original invocation server and exact
JSON-RPC bytes; the location proxy MUST NOT copy definitions, grants or dispatch.
Only the original loopback endpoint is eligible, with bounded body/header/
request admission and no redirect or ambient proxy. Cancellation must retain
the original wire request ID. Detached Review MUST authenticate the completed
Turn's original snapshot and location, revalidate current workspace authority,
and use independent private cwd/HOME without project-rule discovery.
Builtin Review's current identity/task uses the verified native developer
instruction layer; completed history remains user data. It cannot inherit
foreground ContextInputs. The native input MUST request the current Review
after the unchanged completed evidence; historical reply-only/no-tool limits
must not become this invocation's task. No worthwhile new information still
permits completion without calls, while a narrative alone is not persistence.
Verify the installed model's actual tool catalog,
including newly exposed native tools: only Memory/Skill may remain. The
Review MCP server must be required at native startup: optional catalog
initialization must not allow inference before the original tools are ready.
Catalog failure must refuse inference rather than produce a narrative-only
successful Review. See `pitfalls/native-review-optional-mcp-startup.md`.
The installed Review regression must retain both original tool-result consumption
and legitimate no-action completion; a scripted model is not vendor adoption.
Interrupted native cleanup MUST authenticate the original Start identity,
program/environment, HOME and location through the original attempt and reset
fence. Recovery capabilities are KEK-encrypted private attempt state; they MUST
NOT enter public snapshots or another registry. Location launch records are
authenticated/encrypted and serialized by an invocation OS lock. Linux recovery
uses inherited invocation identity and kernel start/boot facts to obtain pidfds,
never a writable PID file or a process-name kill. Missing actual Start provenance
cannot be invented. A durable original-owner shutdown ACK MUST precede directory
removal; process shutdown and complete resource release are distinct facts.
Review homes retain their original foreground slot association for reset/deletion
recovery. A lost final transport receipt remains unconfirmed even after processes
were observed stopped. Other OS owners require their verified handle contract.
The sandbox's tracked `setsid` exec MUST wait for its actual child. If `setsid`
forks because Docker already created a process-group leader, its parent exiting
does not prove helper exit and MUST NOT close the duplex stream early.

Dashboard journeys consume the control-plane contract's searchable adapter
and named-profile pickers and separate connection, models, and access tabs.
Refresh the existing catalog UI after API fixture setup, then select and verify
the exact editor identity. Installation state is observed in the adapter's
picker option. CLI arguments and environment entries use the current form's
line-based format. Removed lists, headings, and JSON editors must not replace
real selection, saving, discovery, and Native consumer assertions.
Select each option from its combobox's associated list. A previous dropdown
may still be visible during its closing animation; searching all visible
dropdowns can confuse an adapter with a same-named profile. Failed Dashboard
actions retain a screenshot with credential and runtime-input fields hidden
and a bounded error category, without Playwright input dumps or vendor errors.
Native Models Settings uses the shared Select's combobox-associated listbox,
search input in its visible panel, and Provider/model data attributes on each
enabled option. Application option classes and an input inside the trigger
are not its DOM contract. Retain real selection, authoritative default save
and new-Topic consumer checks when updating the Journey.
Availability denial retains the saved Provider/model pair and unsent text and
attachment identities. The Native availability Journey must start with that
nonempty draft, observe disabled Send and readable recovery guidance, and
verify Enter adds no Provider request. Disabled entries leave the picker;
automatic fallback is not recovery. Restoring authority must enable an actual
send through the original pair with the retained attachment.
Live vendor proof is explicitly enabled by `PT_ACCEPTANCE_CHAT_LIVE_MODELS=1`
in the original Models Suite. Its setup configures the approved existing
Provider through the reused authenticated Dashboard, rereads the revision after
credential mutation, and grants the actual Suite actor before reconciling the
consumer projection. Cleanup restores the temporary grant. The Scenario only
selects and sends; it never provisions another runtime or changes model
capabilities. A file-only marker, original attachment checksum/object/size,
included Attachment ContextLedger, exact Provider/model trace and matching
completed visible/history response must all pass. Controlled fixture responses
leave live scope `NOT_RUN` and cannot be described as vendor proof.
Verify the requested Provider/model pair from each original attempt's immutable
RuntimeSnapshot. ProviderCallRecord stores the vendor-reported response model
name when supplied (`turn_service.go`), so it may differ from Ark's requested
endpoint ID. Keep all traced Providers pinned and record those response names;
never reject a correct endpoint request solely because the names differ.
Selecting the same Dashboard Provider retains its current editor tab. A
Provider availability action must open Connection and use its labelled
Provider switch; the first switch on Models changes a model instead. Reload
the Connection draft through its existing visible action when a model mutation
advances the Provider revision. Await the response and UI operation together
so a failed operation cannot leave an
unhandled response promise that terminates the Suite's Dashboard process.

## Why this is non-negotiable

Resource IDs alone cannot distinguish shared configuration from an actor's
private same-named resource. Cached admission alone also cannot revoke a grant.
Mixing these identities creates owner bypasses and permits stale continuations.

Typed execution selection retains the actual record ID in the admitted Turn,
queue, attempt and current binding. Admission transactions consume the same
effective-owner/grant service with their transaction DB; preflight authorization
does not permit a same-named replacement. Historical builtin HTTP snapshots can
qualify absent execution identity only through their original unchanged
connection fingerprint, without rewriting stored snapshot bytes or hashes.
Partial metadata, changed identity, CLI and plugin execution do not qualify.

Sharing an installed executable does not authorize sharing the Station account's
HOME, login files, caches or credentials. A separate binary lookup in the UI
handler can incorrectly reject a managed executable even while dispatch finds it.
Keep lookup and installation facts in the Agent owner.

## How to verify

- Run affected service tests from `apps/station/app`:
  `go test ./subserver/agent/service -run 'Test(ProviderControlPlane|ProviderManagement|QuickCompletion|RuntimeDefaultCAS)'`.
- Run the shared continuation regression:
  `go test ./subserver/agent/service -run TestCommittedToolContinuationUsesCurrentSharedProviderAuthority`.
  It covers shared access, grant withdrawal with a personal shadow, model
  grants, global AI denial, Provider disablement, version and budget changes.
- Run `TestTurnModelSelectionTransactionRevalidatesOriginalRecord`,
  `TestLegacyHTTPRetryQualifiesOriginalRecordWithoutRewritingHistory`,
  `TestLegacyHTTPPinnedDispatchKeepsHistoricalIdentity` and
  `TestLegacyHTTPBindingFreezesOnlyNewAttempt` for transaction-time record
  replacement, shadowing and revocation, repeated historical dispatch and
  new-attempt-only identity freezing.
- Run `go test ./subserver/agent/handler -run 'TestProvider(Management|Consumer)'`.
- Run Desktop `vitest run src/store/provider.session.test.ts` for overlapping
  reads, selected-model revocation, failed-read recovery, policy withdrawal,
  reset/session fences and serialized defaults.
- Run `go test ./subserver/agent/service/cli/...` for environment, process
  cancellation, structured argv, activation rollback and archive boundaries.
- On an actual Windows owner, run `TestNativeRecoveryWindowsKilledOriginalOwner`,
  `TestNativeRecoveryWindowsMissingJobCannotBecomeShutdownReceipt` and
  `TestPrivateWindowsNativeStateUsesActualDACL`. They must prove retained exact
  Job recovery after independent helper loss, zero active descendants before
  completion, foreign-process survival, capsule tamper/missing-handle refusal,
  actual readonly access and refusal of a broadened DACL. Compilation alone
  leaves these runtime claims unproven.
- On the same Windows owner, run `TestLocationInstallerWindows` in
  `service/cli/managed` for independent-process contention, original helper
  loss, cancellation, root/lock replacement refusal, broadened lock DACL
  refusal and existing `.exe` recognition without downloading or preparing
  another installation. Compile-only evidence cannot prove these observations.
  `TestManagedWindows*` covers structured npm activation, original argument
  bytes, independent private HOME, atomic upgrade rollback and cancellation
  before staging removal through an independent executable fixture. This fixture
  does not establish official Node or vendor execution.
  `TestNativeSkillWindowsRetainsOriginalVersionsAndChecksActualDACL` requires
  actual original loader links, retained immutable versions and refusal of real
  write access. Both sets must run on Windows; compilation remains source proof.
  `TestRunProcessStderrProgress*` checks progress failure, descendant join and
  retention of the original bounded diagnostics on the current Unix owner.
- Run `TestNativeProcessCustodyWindowsRecordAndAckPrecedeResume` and
  `TestNativeProcessCustodyWindowsCannotUseExistingAck` on that Windows owner.
  Require encrypted recording before handoff, actual execution only after ACK,
  cancellation/deadline refusal, joined zero-member cleanup and no falsely
  unconfirmed receipt after a proven Start refusal.
  Run the original Desktop ignored
  `native_go_job_is_retained_after_helper_loss_and_joined_by_original_owner`
  test with `PT_WINDOWS_NATIVE_GO_FIXTURE` pointing to that current-source Go
  test binary. It verifies actual Go-to-Rust handoff, changed-Start and replay
  refusal, original Job survival after helper loss, zero active descendants,
  foreign-process survival, published stop evidence only after join, tamper
  refusal and recovery after original Job retirement. Compiling these tests
  does not run them or prove actual Windows execution.
  `TestNativeRecoveryProcessStopRequiresPublishedOriginalProof` and
  `TestNativeRecoveryProcessStopRefusesReplacementFile` verify journal
  authentication and rejection of preparation, partial writes, changed launch
  capsules and replaced files; they do not prove actual Windows Job shutdown.
- Run `TestNativeAccountUsesOriginalVaultTargetAndCurrentAuthority`,
  `TestNativeAccountProjectionRejectsEscapesAndPreservesTaskFiles` and
  `TestNativeAccountConcurrentLaunchesKeepExactCredentialAndDaemonHome` for
  original encrypted custody, target/Owner/expiry, removal, real subprocess
  adoption and private projections. These fixtures do not prove vendor login.
  `TestNativeManagerTraeCleanupJoinsEveryExitAndCannotBecomeSuccess` checks
  exact daemon HOME and cleanup on completion, error, cancellation and failure.
- Run `TestNativeAccountRefreshUsesOriginalVaultCASWithoutChangingConfiguration`,
  `TestNativeAccountReplacementRetiresOmittedLogin`,
  `TestNativeAccountRefreshReadsOnlyApprovedPrivateFiles` and
  `TestNativeManagerPersistsRefreshOnlyAfterConfirmedProcessCleanup` for
  encrypted refresh/CAS, replacement/deletion, bounded reads and every exit.
  `TestNativeAccountLiveOriginalVaultAndTask` is explicitly opt-in vendor input
  verification; it does not establish a client Journey or formal Acceptance.
- Run `go test ./subserver/agent/service/externalruntime` for session identity,
  actual completion, native failure, full bounded text and contradictory or
  late completion rejection. `TestRunProcessDrainsOutputWhileWritingInput`
  exercises two full pipes; `TestRunProcessJoinsCleanupOnAllStartedExits` and
  the existing process-group/daemon tests verify cleanup on each exit path.
  `TestRunProcessInteractiveInput*` checks actual waiting/reply exchanges,
  producer joins, mixed-source refusal and cancellation of a blocked write.
  These transport checks do not prove native vendor approval or Turn decisions.
- Run `TestNativeItemResult*` and `TestNativeActivityPreservesOriginalItemAndRejectsChangedMetadata`
  for complete actual-item bytes, successful and failed outcomes, changed replay,
  no second execution/continuation, stale-source refusal and atomic receipt/event
  rollback. `TestNativeItemResultCannotCreditSubcommandFromParentCompletion`
  retains aggregate evidence without inventing callback success.
  `TestNativeAppServerLocationPipeKeepsOriginalApprovalAndResult` reads the
  original independent helper's real native item bytes after the original
  permission reply. This is source integration, not vendor or client proof.
- Run `TestNativeCLIAdmissionKeepsRecordTargetAndGrantWithoutModel` and
  `TestNativeCLISelectedTurnRunsOriginalRecordAndPersistsLateSession` for
  model-free admission, restricted grants, exact target, backend-bound refusal,
  real selected subprocess dispatch, durable late session and revoked dispatch.
  `TestNativeManager*` covers restarted exact resume, sessionless completion,
  incomplete/failed/late output and private state retention. Native protocol
  fixtures are supporting evidence, not live vendor or product Journey proof.
- Run `TestNativeBindingSlots*` for A/B/HTTP/A restoration, new activation and
  immutable historical attempt bytes, exact receipt replay, old-event refusal,
  corrupt source/key refusal, native model versus configuration change,
  selected/inactive reset and repeated-reset lineage, rebind retention, and
  all-slot deletion with partial failure and completed-cleanup reuse.
  These are source checks; the real selected-client Journey remains required.
- Run `TestMigrateNativeRuntimeBindingsImportsOnlyOriginalSourceAndHome` for
  lossless singleton import, unprovable source/Agent/HOME retention, repeated
  migration, unchanged historical bytes and zero guessed reset/deletion cleanup.
- Run `TestNativeCredentialMappingKeepsSourceKindAndExpiry`,
  `TestRuntimePluginRequiredAccountCannotUseAccessCredentialAsNativeLogin` and
  `TestRuntimePluginOriginalTurnSessionResumeAndAuthority` for typed mappings,
  expiry refusal, required account admission and independent plugin
  import/discovery/refresh through the original encrypted owner.
- Run `TestNativeSkillResourceOwnerKeepsPinnedPackageAndRejectsMissingBytes`
  and the Skill extension of `TestRuntimePluginOriginalTurnSessionResumeAndAuthority`
  for complete immutable revision bytes, actual independent plugin file reads,
  original ledger identity, omitted/forged package and launch-time refusal.
  These source checks do not establish a real vendor loader or client Journey.
- Run `TestNativeSkillSelectionDoesNotRequireDerivedToolChannel` and
  `TestRuntimePluginForegroundUsesOriginalTurnToolsAndWorker` for native Skill
  versus actual tool projection, installed independent MCP calls, original
  denial followed by approved worker execution, exact receipts and late native
  session creation. Native activities must not add Peers ToolCalls, and the
  model worker must not claim these results. This is source integration
  evidence, not a live vendor or selected-client Journey.
- Run `TestNativeSkillLoader*` and `TestNativeSkillLaunchRechecksOriginalAuthorityAndExactReceipt`
  for exact complete bytes, retained revisions, current-selection links,
  absent selection, original authority and refusal of missing/changed/foreign
  inputs. The installed TRAE 0.213.1 `skills/list` independently verifies its
  `TRAE_HOME/skills` root and canonical immutable links; discovery alone does
  not prove native inference or the full client Journey.
- Run the registered discovery command in the real private discovery state,
  then verify Dashboard's read-only directory and the original Native consumer.
  Retain any prior empty-directory failure; directory JSON alone is supporting
  evidence, not proof of the remaining model-call journey.
- Run `TestNativeInputProjection*` for native child input/file reads, same-session
  updated context, CRLF, display-path isolation and changed state refusal.
  `TestNativeContextUsesOriginalKnowledgeAndProfileWithoutHistory` retains
  original Knowledge/Profile sources. The builtin and independent plugin tests
  above also exercise original Memory, attachment admission, ledger omission,
  forged source and actual-launch object-authority refusal.
  These are contract evidence, not a live vendor/client Journey.
- Run `TestNativeInstructions*` for original instruction source/order, valid
  Unicode/CRLF TOML, explicit empty-selection clearing, actual child separation
  of instructions and material, retained root/nested project files, and
  unsupported-priority/user-override refusal before state creation.
  The extended `TestNativeCLISelectedTurnRunsOriginalRecordAndPersistsLateSession`
  pins the original executor global prompt in the Turn ledger and retains
  Skill, captured inputs and current-authority refusal. Windows command limits
  require `TestNativeWindowsInstructionsRespectActualCommandLineLimit` on an
  actual Windows owner; compilation does not prove the OS boundary.
- Run `TestNativeWorkspace*` and `TestWorkspaceGrant*` for original persisted
  capability/lease/grant authority, actor/device binding, original sandbox
  allocation reuse, mixed-location/root refusal and launch-time revocation.
  The original Manager must refuse an unavailable execution location before
  creating a Station HOME. These checks establish source boundaries, not
  sandbox-local installation, native project-rule loading or a real Journey.
- Run the original Desktop `workspace_grants::` and the ResourceRegistry
  `native_workspace_` tests for held roots, stable identity under file edits,
  same-path replacement and symlink refusal, renewal refusal, actor/device/
  session/capability/grant/expiry scope, claim refusal and retained user files.
  On Windows, the held-root rename/removal test requires an actual Windows
  owner; cross-compilation does not prove handle sharing or cleanup.
- On the reviewed Station container, verify init is enabled and cancelled
  owned process groups leave neither running descendants nor zombies.
- Run `go test ./subserver/dashboard -run TestAIControlPlane` for live
  administrator, Actor JWT, role and revoked-session denial.
- Verify a real current-source journey: configure and grant a shared model,
  call as its allowed actor, revoke, and observe the next dispatch rejected.
  Exercise real installation and actor HOME separation separately. Unit tests
  and version probes alone do not prove these product outcomes.
