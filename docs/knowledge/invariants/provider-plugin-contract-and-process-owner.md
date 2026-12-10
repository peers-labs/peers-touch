---
kind: invariant
title: Provider plugins share one contract and process owner
status: active
owns:
  - packages/sdk/go/
  - model/domain/provider_plugin/
  - model/domain/runtime_plugin/
  - apps/station/app/infrastructure/pluginruntime/
  - apps/station/app/subserver/agent/service/provider_plugin.go
  - apps/station/app/subserver/agent/service/runtime_plugin.go
  - apps/station/app/subserver/agent/service/externalruntime/plugin.go
  - apps/station/app/subserver/agent/service/provider_adapter_registry.go
  - apps/station/app/subserver/agent/service/provider_cli_profile.go
  - apps/station/app/subserver/agent/service/cli/runtime_launcher.go
  - apps/station/app/subserver/agent/service/runtime_model_catalog.go
  - apps/station/app/subserver/channel/pluginrpc/
  - apps/station/app/subserver/channel/service/runtime.go
  - apps/station/app/subserver/channel/service/catalog.go
  - apps/station/app/subserver/channel/pluginlark/runtime.go
referenced-by: []
related:
  - docs/architecture/domains/agent/provider-station-ownership/design.md
  - docs/architecture/domains/agent/provider-station-ownership/integration.md
  - docs/knowledge/invariants/provider-execution-owner-boundary.md
detected: 2026-12-01
owner: Agent domain and Station infrastructure
---

# Provider plugins share one contract and process owner

The [SDK contract](../../architecture/domains/agent/provider-station-ownership/integration.md#模型-sdk-与-cli-提供方合同)
governs external adapters. Public SDK code MUST NOT import Station. Channel
and Provider MUST use the shared RPC peer and Station process supervisor.
Plugin registration MUST preserve the existing Provider authority boundary.

HTTP backends require `Describe` and `Generate`; the SDK implements wire
`Cancel`. Connection checks and model discovery MUST remain optional,
explicitly implemented and declared capabilities. An undeclared Go method
MUST NOT become a callable RPC operation. Station's discovery callback and
management projection MUST reflect that declaration. Static and configured
models MUST remain callable without discovery. The Model SDK accepts only
HTTP Backend descriptors; complete native Agents implement Runtime Executor.
Thread, turn and orchestration remain Agent-owned.

Generation events MUST retain request correlation, continuous sequence and
acknowledgement. Callback failure and cancellation MUST stop upstream work.
Null/final-less results, process loss and protocol errors cannot become success.
Host cancellation cannot wait forever for an unread pipe. Startup rollback,
failed handshake, crash and shutdown must release their process resources.
Remote diagnostics MUST NOT enter Station errors or logs; map known categories
without retaining error bodies or credentials.

Channel's catalog wrapper MUST preserve its three-second host-callback
deadline. The shared Peer MUST NOT impose that Channel deadline on Provider
generation or other business methods.
Completed responses MUST release their handler admission before reaching the
caller. Responses waiting for the single writer retain their admission so
blocked output cannot create an unbounded queue of handler goroutines.
Overload refusals MUST leave the reader free for replies and cancellation.
At most one refusal may wait for the single writer. Once it owns the writer,
it releases that admission before bytes reach the caller, as ordinary
responses do. Exhausting the waiting budget or failing to deliver its
response terminates the transport and cancels owned work.

An installed plugin is distinct from each configured Provider. Configuration
and credential revisions remain owner-bound; plugin version changes invalidate
model and capability snapshots without changing that Provider's identity.
HTTP plugin revision changes MUST NOT use the builtin endpoint fingerprint
as credential-only retry proof. Arbitrary plugin configuration and adapter
upgrades can change behavior; without an invocation-owned behavior identity,
that renewal remains unavailable.
Receipt-bound model media is an explicit transport capability of the adapter.
OpenAI and Gemini share the implemented media transport; vendor kind alone
must not deny Gemini or admit an arbitrary external plugin.

The accepted Provider design separates one model call from a complete CLI
Agent task. The public `runtime/v1` SDK and `runtime_plugin` wire now route
installed native plugins through `ExternalRuntimeService` and its Manager.
Installation uses the same plugin process supervisor and RPC peer. The explicit
installation `kind=runtime` MUST NOT register a Provider Generate callback.
Native model may be absent; record/config/adapter/target/Turn/attempt/epoch MUST
remain frozen and authorized. Describe capabilities MUST control event, resume
and Review admission; native tool activities MUST NOT become Runner tool calls.
Review MUST use the same Execute owner with an independent HOME, no foreground
resume, at most 8 tools, 120 seconds and one shared auxiliary reservation.
Cancellation MUST join the actual task's resource release before ephemeral HOME
cleanup. If the SDK cannot confirm that join, the existing installation
supervisor MUST stop its process before any resource release.
Model SDK CLI context, backend preparation, detached Review methods and
ProviderService CLI Generate/wrapper/forwarder consumers are removed. Model
summaries, retry and follow-up calls MUST NOT start complete native Agents.
Runtime Describe declares exact bounded `native_account_paths` under private
configuration roots and optional `native_account_required`. The original
credential owner validates import against that installation declaration.
Execution, discovery, management and post-stop refresh consume the same paths;
there is no mutable secondary account-path registry. Source credentials retain
kind, fields and expiry on Runtime Connection; builtins use explicit
kind-to-environment mappings and refuse unrecognized kinds.
Native directory discovery is optional and declared through `native_models`
and `NativeModelLister`. It shares Runtime cancellation and the original
configuration owner's private account resource. Successful observations use
the existing owner/record/config/adapter-version cache. Empty directories are
valid; model-free native choices and known native IDs cannot require discovery
or HTTP context windows. Restricted model grants remain explicit. A literal
`default` ID MUST NOT be converted to unspecified execution. Full Runtime
resources remain incomplete. Native binding retention follows the Conversation
lifetime, without an inactive TTL or count policy. Invalid authority forbids
resume; Conversation deletion releases every original owned slot.
Native Skill packages MUST come from the original authorized Skill revision,
with complete bounded files and preserved execution owners. SDK package hashes
bind original ID/version, paths and exact bytes; malformed/foreign input MUST
fail before Execute. `skill_packages` requires exact per-package receipts.
`loaded` additionally requires `skill_readback`; a delivery receipt MUST NOT
claim adoption or grant tool execution. The original request remains receipt
authority even if a plugin mutates its local input. Detached Review MUST NOT
inherit foreground packages.
Runtime `context_inputs` and `input_files` MUST preserve original selected
context provenance and captured attachment bytes/metadata. The SDK checks
raw and encoded existing-frame bounds before Execute. Complete input hashes
authenticate exact receipts independently of executor-side request mutation.
`loaded` additionally requires `input_readback`; copying files is delivery,
not model adoption. Detached Review cannot inherit either input class.
A complete CLI's native model connection belongs to its provider. Plugin
identity MUST NOT imply a model wire protocol.
Runtime native activity MUST use typed `ToolActivity`, retaining original
method/parameters, execution identity and outcome. Output references MUST be
explicit; the original candidate/HTML reader and Artifact owner retain byte
custody. Declared `output_reader` requires an actual `NativeOutputReader` and
shares the installation RPC/cancellation owner. Chunk bounds, original
size/hash and complete bytes MUST be checked before storage. Late reads use
the original attempt/configuration/workspace/event and cannot launch/resume
the vendor or allocate another location. Failed custody cancellation cannot
be reduced to a pending file or dependency.
Declared `native_approval` MUST use the active Execute callback and original
ToolDispatch decision owner. The executor waits before acting; exact request
IDs/parameters survive transport. Foreign/repeated callbacks are refused.
Progress must remain readable during approval. Cancellation and callback
failure stop and join original execution; ignored failure cannot become
success. Generic parent observations cannot manufacture callback success.
Generic native Hook callbacks MUST declare actual event support and the subset
with synchronous blocking. They share the original Execute callback scope,
continuous native session/Turn identity, cancellation and callback join with
approval. They MUST NOT replace PermissionRequest or host Conversation lifecycle
events. Exact raw parameters and terminal results reach the original Hook
journal, and decisions return to the same native wait. Invalid callback sources,
changed native Turn, repeated IDs and ignored callback failure cannot become
successful completion. Observations cannot return deny. A native callback must
not create another ToolCall, queue, model loop or Hook state store.
Builtin MCP Hook projection MUST share the original NativeTools transport.
Before thread creation, the native config owner must list the exact generated
declaration, trust its current hash and confirm the same declaration/hash is
trusted. Foreign, ambiguous or changed inventory MUST fail; global Hook-trust
bypass is not an alternative. Allowing a Hook to continue MUST NOT return a
native permission grant that replaces the original approval policy.
The builtin callback retains its complete original MCP wire and session
metadata, and must match the current attempt, original session and execution
location before journal dispatch or replay. Hook-only tasks use the same MCP.
Its lifetime cancellation must reach the original Execute owner immediately,
and process cleanup must join before returning an outcome.
Builtin post callbacks retain exact native success or error bytes and MUST NOT
also dispatch the terminal item observer. Captures still preserve the original
item. Stop denial uses the native continuation decision, not a permission grant;
its reason and additional context return to the same native Turn. Normal Stop
completion cannot accept next-step context that the native client would ignore.
An exhausted auxiliary budget ends the original Execute after durable
non-execution settlement. A judgement finishing after its original Turn or
attempt ends retains its outcome but MUST NOT publish late progress or resume
the native wait.
Transport tests and account-free native trust readback do not prove a real
vendor Hook callback or model consumption.
Host session events MUST be claimed in the original Conversation creation,
actual restore or closure transaction. Home first-chat and Agent deletion share
that owner. Complete original rule bytes and payload remain in the same Hook
journal; changed current rules cannot reclaim the event. No fake Turn/attempt
may supply execution identity or budget. Pending SessionStart actions prevent
user input from overtaking initialization. Session models use the original
ProviderService with no tools, a bounded event deadline and durable dispatch
reservations. Completed SessionStart context uses its original journal source
through the existing ContextLedger; closed Conversations cannot supply it.
The original Runtime session sink also observes actual CLI creation and resume
once per execution, after authenticating and persisting the original binding.
Resume MUST retain the bound session and MUST NOT be suppressed just because it
was persisted earlier. The real admitted Turn supplies its frozen rules and
event identity; this observation is not a fabricated vendor Hook or another
Conversation creation. Changed session IDs and callback failures refuse the
same execution. A stream observation alone does not prove pre-input ordering
or delivery of the new context to the current native task.
Session observations MUST join the original Station execution lifecycle.
Startup and deadline recovery settle only interrupted original claims:
unsent is not_executed, dispatched without outcome is unknown. Recovery MUST
NOT execute an action, consult revised rules, or repeatedly lock settled history.
The event deadline starts at its original claim and cannot be extended by a
later matching rule.
Turnless capabilities MUST capture original same-Actor/Agent readiness through
the existing Capability Authority in the Conversation transaction. Its ID stays
in the original action journal; submission and the original Station worker
recheck that source, selected runtime, binding and deadline. An unselected
device cannot be borrowed from another Turn or live connection. Revoked or
expired authority cannot execute. Station execution claims atomically record
the original session dispatch marker. Hook results retain the original
ToolResult without allocating a chat message, sequence or fake message ID.
The batch uniqueness includes the original Hook action so distinct turnless
actions cannot collide or reclaim each other's execution.
Hook capability input MUST remain private data of the original ToolCall and
typed device request. Preserve schema-owned arguments and authenticate exact
common JSON input in replay and execution hashes. Device request size checks
include that input. Commands use the original command's stdin and join the
writer with process cleanup; never interpolate the event into argv or a shell.
HTTP/SSE MCP uses original request metadata and the original Hook action ID as
Idempotency-Key only for tools/call. Initialization cannot share the effect key.
The original Station worker MUST refuse a missing or closed Hook caller, inherit
its cancellation/deadline and retain the original receipt before joining.
A failed external reply retains unknown side effect, not an APPLIED result.
Only one successful text decision from each original MCP receipt may become a
Hook outcome; resources or failed/unconfirmed command input cannot grant allow.
Builtin terminal item observations use the original Turn activity/capture event,
not a fabricated permission ToolCall or result. Actual success and execution
failure qualify; refusal and unknown callback outcomes do not establish execution.
Replay and context MUST retain the first exact item parameters and original
event sequence, session, attempt and location. Changed completion cannot append
another outcome. Oversized input remains complete in the original event and
records Hook non-execution; it MUST NOT be silently truncated for judgement.
Installed plugin callbacks and builtins with post MCP callbacks MUST NOT also
enter this builtin observer.
Activity observation alone proves neither a waiting CLI nor consumption of its
additional context by the current native loop.
The existing `backend_provider_id` database column is a migration sentinel only:
it MUST NOT be set or resolved by public configuration or execution APIs.
An existing value blocks native execution until the owner deliberately saves
valid native configuration through the same record/version CAS. That save
retires only the old binding; original UUID, grants and defaults remain owned
by their existing services. Restricted model grants MUST NOT become unrestricted
native execution after migration.
TRAE native calls MUST use distinct invocation-scoped `TRAE_HOME` and
`TRAECLI_HOME` roots and stop their exact app-server daemon before workspace
cleanup, on completion, failure and cancellation. Shared actor/profile roots
cannot be used as daemon identities: concurrent calls would reuse launch
configuration and credentials.
Exchanged credentials MUST retain their typed source, source revision,
adapter/endpoint scope and expiry inside the existing credential owner.
Refreshing a derived cache MUST NOT overwrite its source or change the
authoritative source revision.

## How to verify

Verify from `packages/sdk/go` with `GOWORK=off go test -race ./...`. The SDK
contract tests use goleak and cover cancellation under handler saturation,
blocked writes, callback failure, event ordering and final result rejection.
From `apps/station/app`, run `go test -race ./infrastructure/pluginruntime
./subserver/channel/service ./subserver/channel/pluginlark` and
`go test -race ./subserver/agent/service -run 'TestProviderPlugin|TestProviderService'`.
The independent plugin fixture compiles outside the workspace with only public
SDK imports, then exercises the normal ProviderService grant/credential path.
This is contract evidence, not live vendor or native client proof.
Runtime account declaration and typed wire checks are
`TestNativeAccountDescriptorConfinesDeclaredConfiguration` and
`TestRuntimeWirePreservesTypedSourceAndRejectsExpiredCredentials`.
`TestNativeSkillPackagesKeepBytesAndRequireExactReceipts` reads actual original
files and rejects missing, duplicate, foreign or unsupported readback receipts.
`TestNativeSkillPackagesRejectBeforeExecution` rejects malformed paths, identities,
owners, byte hashes and undeclared capability before native work starts.
`TestNativeInputsRequireOriginalReceiptAndDeclaredReadback` verifies real file
consumption, original metadata, missing/duplicate/foreign receipts and false
readback. `TestNativeInputsRefuseUnsupportedOrChangedInputBeforeExecute`
rejects changed bytes, foreign execution owners, undeclared inputs and encoded
frames that exceed the original transport bound before native work starts.
`TestNativeApproval*` proves wait/allow/deny, concurrent progress, original
large RPC IDs, foreign/repeated refusal, cancellation and ignored callback
failure. `TestNativeOutputReader*` and `TestNativeOutputReadCancellation*`
prove actual file chunks, original identity, offsets, changing hashes/size,
foreign references and cancellation join. `TestNativeOutputSDKReader*`
proves the same original HTML/dependency reader and refusal of lost custody.
`TestRuntimePluginOriginalOutput*` and `TestRuntimePluginNativeApproval*`
compile a separate public-SDK executable and use the normal installation,
configuration, Turn, decision and Artifact owners. These are source integration
checks, not a vendor/client Journey.
`TestNativeSessionObservationOccursOnceOnActualStartAndResume` checks repeated
session envelopes, original start/resume identity and callback refusal before
output. `TestAgentHookActualRuntimeSessionUsesFrozenTurnAndDoesNotRedispatch`
checks frozen real-Turn rules, original journal replay and foreign/revoked
refusal. `TestRuntimePluginOriginalTurnSessionResumeAndAuthority` additionally
checks that the installed independent plugin observes the persisted binding
once on start and once on resume, and cannot ignore a failed session callback.
Actual session input MUST wait for original binding persistence, SessionStart
settlement and current UserPromptSubmit judgement before native turn/start.
New context MUST use original journal sources and the same attempt ContextLedger,
without repeating already-prepared inputs or manufacturing vendor Hook events.
Runtime `session_input` requires native session streaming and context delivery.
The original session event ACK appends new sources to the executor's current
request before it prepares input; exact receipts cover both original and new
sources. Unsupported required actions refuse at original support admission;
optional actions remain not executed. Builtins inspect the actual installed
experimental schema, use native application context priority and refuse complete
fragments above the untruncated bound. A newer reference schema is not proof.
`TestSessionInputOriginalEventAckPrecedesExecutionAndExactReceipts` and
`TestSessionInputRefusalAndInvalidOrderCannotBecomeSuccess` prove the SDK wait,
original identity, current sources, receipts and ignored refusal fencing.
`TestNativeAppServerCurrentInput*` proves actual independent child start/resume,
refusal before turn/start and the same location pipe handoff.
`TestRuntimePluginCurrentSessionInputUsesOriginalJournalAndLedgerBeforeWork`
compiles the independently installed SDK fixture and proves actual original
model judgements, session-before-input order, same ledger and denied-input
absence of native text/receipts. These are source integration checks.
`TestNativeSessionInputInstalledCurrentContextOnStartResumeAndRefusal` explicitly
selects the installed native binary and proves its actual session resume,
current instruction priority and refusal/cleanup with a controlled model.
This does not prove real account configuration or the client Journey.
`TestNativeHook*` additionally covers original callback bytes and decisions,
concurrent progress, allow/deny, native Turn changes, bounded declarations,
unsupported blocking, cancellation join and ignored invalid wire callbacks.
`TestAgentHookNativePublicSDK*` compiles the independent public-SDK executable,
uses the original configuration/session and actual HTTP Hook judgement owners,
proves native write/refusal and same-Execute Stop continuation, and checks
idempotent original journal/context without any Runner ToolCall or continuation.
`TestAgentHookNativeItem*` verifies automatic success/failure observations through
the original event and actual HTTP judgement owners, refusal exclusion, exact
large integers/output, repeat and changed completion, durable-source tampering,
and oversized non-execution without any second ToolCall, receipt or queue.
`TestNativeHookChannel*` verifies original MCP bytes, synchronous decision waits,
bounded effects, session/Turn continuity, request replay, separate foreground
tool budgets and original cancellation join. `TestNativeHookAppServer*` verifies
exact hash trust before the original thread and refusal of failed or changed
readback. `TestNativeHookInstalledExactTrustThroughOriginalProcess` runs with an
explicit `PT_NATIVE_HOOK_TRUST_BINARY` selection. It verifies installed
TRAE CLI 0.213.1 through the original private preparation/process/daemon owner,
then stops before sending thread creation; it is not a model or account test.
`TestNativeHookInstalledWaitingDecisionAndContextConsumption` uses an explicit
`PT_NATIVE_HOOK_LIVE_BINARY`, the original preparation/process/daemon owners,
and a private local model fixture. It verifies actual native PreToolUse
interception, denial without effect, allow without substituting approval,
successful and failed post-tool output, model-hidden callback, same-loop context
consumption and joined cleanup. Combined configurations verify exact trust for
all four events and same-session/Turn Stop denial then normal completion.
Native background memory requests are kept separate from that foreground
loop. This is vendor protocol proof, not a real account or client Journey.
`TestAgentHookNativeBuiltin*` verifies the original service's Hook-only MCP,
required-rule admission, action journal, exact source replay and refusal of
changed attempt, raw input, session or location. Callback failure cancels the
original execution without cancelling its caller or manufacturing a ToolCall.
Post/Stop cases also verify original journal replay, no duplicate capture
observation, shared auxiliary budget exhaustion and late-terminal settlement
without successful completion or late progress.
`TestAgentHookSession*` verifies original creation, actual archived restore,
permanent deletion, Home first-chat and Agent deletion through their existing
owners. Actual HTTP model requests observe committed lifecycle state, receive
no tools and no fabricated Turn/attempt. It also verifies retained rule
revisions, no replay dispatch, bounded model reservations, cancellation,
transaction rollback, pending-initialization input refusal and original
ContextLedger source checks. These are source integration checks, not a native
client or real-account Journey.
`TestAgentHookSessionCapabilityOriginalLifecycleWorkerAndReceipt` exercises
actual HTTP Start/End effects, committed creation/deletion, exact common input,
static arguments, cancellation/join, private receipts and unknown outcomes with
zero fabricated Turn, attempt, message or progress rows.
`TestAgentHookSessionCapabilityOriginalAuthorityRevocationAndReplay` verifies
transaction-owned readiness, revoked binding refusal, unselected-device
refusal and non-dispatching original action replay.
`TestAgentHookInput*`, `TestAgentHookHTTP*` and
`TestRunAgentToolHookInputUsesOriginalStdinWithoutChangingArguments` verify
the original private input, replay/hash tampering refusal, HTTP metadata,
effect-only idempotency, cancellation join, same registered worker and durable
unknown receipt without a fabricated successful ToolResult.
`hook_stdin_uses_original_command_and_preserves_exact_bytes` and
`hook_stdin_cancellation_joins_original_command_and_writer` run actual Linux
command processes through the original Rust process owner.
`http_hook_input_preserves_original_event_and_effect_idempotency` checks the
original device HTTP transport. These are local source/protocol checks, not a
real-account client Journey.
