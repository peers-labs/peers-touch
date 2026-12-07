# External Agent runtime

The Manager handles native task protocols and the registered session JSONL
adapter, using each authorized execution's persistent runtime home.
The Agent service owns authorization, Conversation bindings, persistent events,
reset fences and lifecycle. Process execution delegates to `cli.RunProcess`.

Successful execution requires a legal unchanged session, a task completion
event, nonempty assistant output and successful process exit. Full bounded
assistant text preserves whitespace. Failure events, malformed session IDs,
contradictory final text and events after completion are rejected. A partial
answer with zero exit is incomplete execution.

This session protocol is an adapter capability, not a requirement that every
CLI must create a session before starting. Builtin and plugin CLI integration
must declare their actual native capabilities through the Agent Runtime owner.
Builtin native execution uses `cli.PrepareNativeTask` and the same `RunProcess`.
Its session may arrive after text or remain absent. It resumes only an explicit
bound ID and retains private state after normal completion or cancellation.
Native reset removes owned account state while retaining task files. Temporary
Review and explicit Conversation deletion release their owned execution home.

Conversation stores native slots by original record, target and configuration
revision. Agent admission activates a slot with a new epoch and may restore its
exact original session and HOME after another CLI or HTTP selection. The
Manager receives that frozen tuple; it does not choose or store another session.
Reset retains that HOME and replaces only the chosen slot's native identity.
Deletion cleans every slot through the existing durable reset fences, including
inactive slots when HTTP is selected, and skips completed cleanup on retry.

Native plugin Skill packages are prepared by the original Skill resource owner
and frozen in the existing attempt ContextLedger. Runtime rechecks that ledger
and current capabilities at actual launch. Plugins declare `skill_packages`,
receive complete immutable files and return exact delivery receipts; `loaded`
also requires `skill_readback`. Receipts enter the existing Turn progress stream.
Builtin Unix Codex/TRAE deliver complete packages to their native loader roots,
with exact `delivered` receipts. Original revisions remain immutable in private
state; only current selections are linked into discovery. Empty selection
retires prior links, and actual launch checks original bytes and authority.
Other unverified adapters/platforms refuse required packages. A package
projection is not a script execution grant, and readback is not model adoption.

Native slots and recovery dependencies are retained for the Conversation
lifetime. Inactive slots have no TTL/count eviction; invalid configuration or
revoked permission forbids resume. Conversation deletion releases every slot
through the original durable cleanup fences.

Selected context and captured files use the original Turn assembler,
AttachmentAdmission and ContextLedger. The Manager delivers them each round,
including resume, and emits exact input receipts through Turn progress.
Runtime plugins declare `context_inputs`/`input_files`; native readback also
requires `input_readback`. These inputs never become another history, resource
or permissions store. Builtin text projections retain readonly original
files/manifests in the same binding state; unverified binary protocols refuse
required input rather than dropping it.
Captured LogicalArtifact inputs additionally retain the original immutable
version ID through that same attachment source. The original version Owner
checks the source and target actor's custody and exact stored material; a newer
tip never replaces a selected version. Source revalidation at launch still
uses the original attachment Owner, including for an archived source Topic.

Native foreground Peers tools use the original authorized ToolRegistry,
ToolBatch, human approval, execution workers and receipts. A native batch's
`result_consumer=native` prevents the model continuation worker from claiming
its result or settling a tool refusal as the end of the CLI Turn. The original
continuation's claim/fence still owns successful delivery. Native outcome
reads lock the original Turn before batch/continuation state and recheck the
active attempt, snapshot and receipt identity. Cancellation and unknown effects
never fabricate a result or repeat the tool.
Runtime plugins explicitly declare `tool_channel` and receive its invocation
MCP URL and token environment reference on the existing Execute request.
Native `tool_activity` remains observation only; it is not a Peers ToolCall.
Runtime SDK activities now carry typed item identity, outcome and intact
vendor method/parameter bytes. Explicit native output references enter the
original structured-candidate/HTML reader. A declared `output_reader` supplies
bounded original bytes through the same supervised RPC installation. The host
verifies complete size/hash before original Artifact persistence. Without that
reader, Station reads only its own original private workspace. Neither path
creates another store or scans unreported files.
Runtime SDK approval uses the same active Execute context and original
ToolDispatch decision owner. The SDK preserves original request ID and parameter
bytes; the plugin waits before acting. Progress remains readable during the
wait. The `runtime-v1` approval source remains distinct from builtin app-server
wire syntax. Generic parent observations retain unknown callback scope rather
than borrowing builtin per-command success semantics.
Native complete Skill packages do not need the HTTP-derived `skill_view`
accessor. The original capability projection still includes actual registered
tool manifests for the selected CLI.
Native command approval uses the original Turn/ToolDispatch decision and the
same helper pipe. Original item output, exit code and changes are retained.
Matching approved calls receive their actual ToolResult and Turn event in one
transaction; no activity creates another executable tool. Multiple approvals
or a distinct callback ID keep the parent evidence with an unknown callback
outcome rather than per-subcommand success. The original native Turn remains
running while its process/progress is active, with approval waiting on the
nested ToolCall. Settled observations cannot enter Runner continuation.
Builtin app-server output now carries root-confined snapshots of structured
file-change candidates and complete command output. The original TurnArtifact
owner checks byte hashes and original attempt/location, stores actor-private
OSS copies, and commits capture metadata with the original activity event.
The existing resource reader and LogicalArtifact owner consume that source
without a fabricated device ToolCall. Failed files cannot supply completed
document versions; missing originals and failed uploads retain pending capture
events without empty artifacts. Exact replay preserves the same stored bytes.
These source checks do not prove native vendor approval, project-rule adoption,
HTML dependency bundles or the real selected-client Journey.

Late output capture is a read action on this same Manager. The TurnArtifact
owner supplies the verified original event, attempt, HOME, location and current
permission. The original device/sandbox pipe runs only the capture action;
Station-private reads use the same confined reader. No vendor task, resume,
installation or cleanup occurs. Already observed bytes remain immutable.
The appended capture event keeps its producing-event link, and repeated retry
reuses the existing artifact. Source tests do not replace client/vendor proof.
For a Runtime plugin, this read uses the same original installation/configuration,
workspace and producing activity through `NativeOutputReader`. Original
authority still guards the read and its final transaction. The independent SDK
fixture proves immediate/late original file capture and native allow/deny
without another dispatch or vendor task. It is source integration evidence,
not a live vendor or selected-client Journey.

The Turn's workspace projection now comes from its original persisted readiness
and current binding/manifest, not prompt paths or a selected target's label.
Device authority retains the original live lease and opaque per-capability
resource references; only the device ResourceRegistry resolves local paths.
Sandbox authority uses the existing ToolRunner/Allocator to select the actual
root and allocation. Different execution locations or root identities are
refused. The actual-launch barrier rereads the original authority and refuses
changed or released resources without allocating replacements. This transient
projection is not another permission store and does not grant native shell
operations. Sandbox execution now selects the original allocation's non-TTY
duplex and location-local helper, independently of Station HOME. Device and
Runtime-plugin workspace execution are still unavailable until their actual
owners are connected. No unavailable location falls back to Station.

The original Turn owner pins the actual filesystem location in the existing
Conversation slot and attempt before dispatch. Its original attempt and digest
authenticate later restoration; the configured target label is not a device
or sandbox locator. A lease renewal on the same device/root retains the location.
Native launch and session receipts require the original attempt's location,
and cannot adopt another device, sandbox or Station HOME. An existing session
without provable location is refused with its resources retained. This location
binding is source provenance, not proof of actual workspace execution.

The original sandbox Executor/provisioner now expose a non-TTY duplex stream,
preserving separate output pipes and stopping the actual container process
group before a terminal receipt. Its allocation owner rejects foreign actor,
agent or workspace placements. The native Manager selects this transport for
builtin sandbox tasks. The helper imports the original CLI owners, resolves its
own project/private state, rechecks launch authority, and returns exact resource,
start and process/daemon shutdown receipts. The base image builds this helper
from the repository root. Sandbox containers use init to reap orphan descendants.
The original reset command freezes Actor/Agent and execution-location bytes/hash,
so inactive cleanup uses its original allocation even if configuration is invalid.
Reset retains immutable Skill/input dependencies; deletion releases all binding
state and preserves project files. A dropped terminal
receipt remains cleanup-unconfirmed at the client. Task cancellation uses
the same sequenced control stream, keeps the response open for at most five
seconds for cleanup proof, and remains available after stdin EOF. Input
acknowledgements bind the original chunk and preserve bounded backpressure
without hiding cancellation behind unread native stdin. TCP and Docker-protocol tests are source integration evidence,
not live sandbox, vendor or selected-client acceptance.

Workspace Peers tool/Review requests carry the original bounded MCP POST and
response bytes over the same location pipe. The helper exposes only a local
invocation proxy, while Station's original MCP server retains wire IDs,
definitions, permission, cancellation, dispatch and tool limits. Native stdout
cannot inject pipe controls. Review reads the completed original Turn's verified
snapshot/location and rechecks its current workspace authority without allocating
a replacement. It uses an independent private cwd/HOME at that same location.
`NATIVE_CLEANUP_UNCONFIRMED` retains the original binding and forbids resume.
The original reset now freezes pending private attempt recovery capabilities
and sends them to the original location. Its durable shutdown acknowledgement
precedes state removal; Review recovery retains its original foreground slot.
Keys use the existing Agent Runtime KEK envelope, outside public snapshots.
Actual Start records and Linux pidfds supply process cleanup without current
configuration lookup, writable PID guesses or process-name killing. Standalone
process and fence replay tests pass. Real Docker proves child/daemon shutdown,
original-owner acknowledgement, state removal and the final completion receipt.
The original exec uses `setsid --wait` to retain Docker's tracked process across
the session fork until its child exits. Other OS handle support remains required.

An explicit real-Docker check now also exercises original Manager ->
ToolRunner/Allocator -> HTTP duplex -> image helper -> native subprocess and
exact-location cleanup. Its vendor executable is a fixture; it proves actual
container/project/private-state execution, not vendor authentication, native
rule adoption or a client Journey. Device client execution, vendor approval and
output ingestion remain unproven runtime scope.

Device tasks now enter invocation-local stop-and-wait pipes in the same Manager.
The existing signed capability pull transports their original attempt/lease,
opaque workspace resources, input acknowledgement, output bytes and shutdown
observations. Each direction retains one bounded chunk; a consumed output keeps
only its digest for duplicate validation. The poll does not wait for stdin or
the original output consumer. Cancellation joins the input producer, and a
completed/lost invocation releases its transient pipe without reconstructing
another task. Reset/deletion carries the frozen original HOME/location source
and current same-root device grant. Source tests cover transport and signature
boundaries. Desktop's original ActiveWorker now holds the helper execution,
resolves and retains the original workspace directory, and uses the original
ProcessTree/PipeBudget for joined transport. Actual input writes precede their
ACK; consumed output releases its one pending chunk. Stop closes helper input
before waiting for the Go process owner's cleanup and the outer helper/pipe
threads. Dev, installation and distribution builds prepare the same helper.
Source checks and a selected-client Journey are distinct proof. Windows still
needs retained native-child Job ownership and cancellable I/O; other OS recovery
contracts, vendor approval and output ingestion still need runtime proof.
