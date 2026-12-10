# Modern Chat Agent — Architecture Design

> **Status**: accepted
> **Version**: v1.6
> **Created**: 2026-07-30 | **Updated**: 2026-10-05
> **Owner**: Peers-Touch Agent Team
> **Module**: `model/domain/agent/`, `apps/station/app/subserver/agent/`, `apps/desktop/`, `apps/mobile/`

---

## 1. Evidence Ledger

| Claim | Class | Evidence | Confidence | Missing proof |
|---|---|---|---|---|
| Station already owns turn persistence, prompt assembly, provider execution, tool iteration, messages, and TurnTrace | `verified_fact` | `TurnService`, persistence models, handlers | high | Full production E2E |
| Station already has memory, skill, knowledge, compression, error recovery, growth, and review foundations | `verified_fact` | Agent service tree and architecture sources | high | Cross-capability E2E |
| Native Desktop uses the Station SSE bridge as its only product turn path | `verified_fact` | Desktop Rust `agent_turn`; renderer `streamAgentTurn` | high | Full Native runtime trace |
| Desktop retains local CLI execution and in-memory Agent chat state that conflict with Station truth | `verified_fact` | Desktop `agent_turn`, provider, and chat modules | high | Consumer deletion audit |
| Current client execution envelopes omit trusted replay policy and receipt-recovery authority | `verified_fact` | `model/domain/agent/agent.proto#ClientCapabilityRequest`; G1-C entry audit | high | None |
| Current Station receipt validation rejects all receipts after the execution deadline | `verified_fact` | `ToolDispatchService.validateReceiptTuple` | high | Recovery-path implementation |
| Current lease registration accepts a client-selected future expiry without a Station maximum TTL | `verified_fact` | `ToolDispatchService.RegisterCapabilityLease` | high | D19A lease implementation |
| Current Agent capability routes authenticate actor JWT but take device identity from `X-Device-ID` without device-possession proof | `verified_fact` | core JWT claims; `serverwrapper.DeviceID`; ToolDispatch handlers | high | D19B implementation evidence |
| Desktop and Station already possess actor-device Ed25519 signing and verified-key resolution | `verified_fact` | `ActorDeviceIdentity`; `DeviceStore.ResolveSigningKey` | high | Native recovery acceptance |
| A one-purpose signed recovery path can settle PREPARED work without restoring execution authority | `accepted_decision` | MCA-D19A in this document and `decisions.md` | high | G1-A/B implementation evidence |
| One canonical device-signed command proof can bind every capability control-plane request without a second trust root | `accepted_decision` | MCA-D19B in this document and `decisions.md` | high | G1-A/B implementation evidence |
| The existing runtime binding proto and Station persistence can carry external session identity but execution is Direct Model-only | `verified_fact` | `ConversationRuntimeBinding`; `runtime_authority_service.go`; exact-source `BASE-RESUME_UNAVAILABLE` run `20260930T193102500626Z-608146c5a247c33f1e99ea91a8756df5` | high | MCA-D29 implementation and P12 runtime proof |
| Production restart cannot replay externally idempotent PREPARED work because the restored context has terminal-only authority | `verified_fact` | G1-C audit of `desktop_executor_worker/supervisor.rs` and `fenced_executor.rs` | high | None |
| A new Station-fenced takeover can restore execution authority without broadening the recovery credential | `accepted_decision` | MCA-D19C in `decisions.md` | high | Deterministic takeover race evidence |
| Provider/model filtering and TurnTrace cannot prove P12/CLI non-advertisement or zero local runtime side effects | `verified_fact` | XR-4 source audit and rejected weak adapter | high | Production snapshot implementation |
| Production-owned advertisement and monotonic activity snapshots make conditional-runtime absence falsifiable without enabling the runtime | `accepted_decision` | MCA-D19D in `decisions.md` | high | XR-4 Native Desktop evidence |
| J01-J06 rows currently force legacy client-bound ToolCall facts onto contract, control-plane, unavailable, Station-executor, and Evaluation paths | `verified_fact` | Runtime matrix plus `acceptance-validate.py` profile fallback | high | None |
| Explicit runtime-truthful profiles and unique execution identity preserve tuple scope without fabricated evidence | `accepted_decision` | MCA-D21 in `decisions.md` | high | Full formal rerun |
| One run-scoped Acceptance scenario authority can coordinate reviewed capability-operation barriers without becoming product truth | `accepted_decision` | MCA-D23 in `decisions.md` | high | J03-J05 formal candidates |
| The same scenario authority can coordinate reviewed Evaluation CAS orderings and deadlines while Evaluation services remain canonical | `accepted_decision` | MCA-D24 in `decisions.md` | high | J06 formal candidate |
| ToolCall tuples that terminate before dispatch cannot truthfully require an executor receipt | `accepted_decision` | MCA-D25 in `decisions.md` | high | J03 formal candidate |
| Client capability leases expose permission state but not the permission category required by `CLIENT_PERMISSION_DENIED` | `verified_fact` | `agent.proto#ClientCapability`; Desktop executor advertisement; Foundation failure `BASE-PERMISSION_DENIED` | high | None |
| A client-owned typed permission descriptor lets Station reject before dispatch without fabricating Browser capability evidence | `accepted_decision` | MCA-D27 in `decisions.md` | high | Foundation Desktop/Browser evidence |
| Desktop Marketplace currently accepts arbitrary unsigned JSON, ignores branch semantics, and trusts source labels | `verified_fact` | `application/skills_market/mod.rs` source parser/store | high | None |
| Publisher-signed snapshots plus target-authority readback close X3 without a hosted marketplace | `accepted_decision` | MCA-D20 in `decisions.md` | high | X3 native evidence |
| A working turn alone is insufficient for a dependable Agent | `inference` | Benchmark runtime contracts plus current architecture goals | high | Owner acceptance of target quality |
| Stateful Codex/Claude-like runtimes require conversation-scoped runtime identity separate from model-provider identity | `verified_fact` for LobeHub behavior; `accepted_decision` for Peers-Touch | LobeHub Codex/Claude runtime behavior; MCA-D03 and MCA-D29 | high | Native external-runtime evidence |
| Multi-Agent orchestration should consume, not define, the single-Agent runtime | `proposal` | Separation between Agent Canvas and turn kernel | high | Architecture review |

## 2. Scope And Quality Outcome

The accepted 2026-11-25 U07 cutover uses Station event order for the default
reader. `chatRuntime` owns the bounded Topic/Turn/Attempt reading cache inside
the Station/actor/Session-epoch scope. Live delivery, recovery, historical
reopening and gap repair share its reducer and the original replay owner.
The reducer lives once in `packages/client-chat-core/src/orderedTurnReading.ts`.
Desktop's `chatTurnReading` and Mobile's session Agent runtime adapt their
authenticated envelopes to it; no client owns a separate text/snapshot merger.
Mobile retains the generated source event type, raw payload and attempt lineage
in its encrypted event/cursor checkpoint. It replays the loaded history serially
through its single native Turn slot before reopening the current live tail.
Boundary counts validate all durable events, including invisible progress.
Rendering retains the original event stream in the folded Turn record and
shows its final answer by default. Copy writes only that final answer; export
retains the entire Turn in original event order. Neither action rewrites the
Station event ledger or the reading cache.
Final-answer identity and execution status remain Station facts; tool details,
approval and artifact versions retain their existing owners.

The replay owner also observes terminal snapshots for pre-admission queued
Turns. Original queue cancellation is terminal without inventing an attempt or
execution event; the snapshot verifies the cancelled queue binding and absence
of execution facts. Executed attempts retain their existing event fence, and
replay drains durable facts before publishing a terminal snapshot.

This architecture defines a single-Agent runtime that is:

- **Coherent**: deterministic context construction and multi-turn continuity.
- **Capable**: explicit model/runtime capability negotiation and degradation.
- **Agentic**: bounded model-tool-model iteration with policy and approval.
- **Persistent**: Station-owned Agent, conversation, message, turn, and trace.
- **Recoverable**: ordered events, idempotent commands, cancellation, reconnect,
  replay, retry, and restart behavior.
- **Inspectable**: context attribution, tool audit, usage, feedback, and replay.
- **Safe**: actor isolation, credential isolation, bounded resources, no
  unregistered execution, and no hidden client truth.

Non-goals:

- Multi-Agent plan construction or reduction.
- Offline provider execution on clients.
- Arbitrary user-supplied CLI commands.
- Voice/video, Mobile UI, hosted commercial marketplace/community, sharing, or
  visual redesign.
- Unreviewed automatic self-modification.

## 3. Core Principles

1. **Station owns Agent intelligence and durable truth.**
2. **Model proto owns shared contract semantics.**
3. **A client capability kernel executes only device-local capabilities requested by Station.**
4. **Client Web renders runtime projections and user decisions.**
5. **One canonical turn state machine drives every supported runtime.**
6. **Context is a typed, budgeted, attributable build product.**
7. **Every runtime action is bounded, observable, and replayable.**
8. **Unsupported capabilities degrade explicitly before execution.**
9. **Single-Agent reliability precedes multi-Agent orchestration.**

## 4. System Architecture

```text
┌─────────────────────────────────────────────────────────────────────┐
│ Client Web (Desktop now; Mobile later)                              │
│ Agent profile, conversation, composer, stream projection, approval, │
│ context/usage diagnostics, feedback, artifacts                      │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ typed Tauri commands/events
                                │ or browser HTTP/SSE gateway
┌───────────────────────────────▼─────────────────────────────────────┐
│ Client Capability Kernel (Desktop Rust / Mobile Rust + plugins)     │
│ Station API/SSE bridge, device-local MCP/builtin execution, local    │
│ file handles, device policy, local secret/process state              │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ JWT + protobuf-aligned HTTP/SSE
┌───────────────────────────────▼─────────────────────────────────────┐
│ Station Agent Kernel                                                 │
│                                                                      │
│ Admission -> Context Build -> Runtime Resolve -> Agent Loop           │
│     -> Tool/Approval Bridge -> Persist -> Evaluate -> Project         │
│                                                                      │
│ Agent/Conversation/Turn/Message/ContextLedger/Trace/Feedback truth    │
└──────────────┬─────────────────────────────┬─────────────────────────┘
               │                 │                           │
               ▼                 ▼                           ▼
┌──────────────────────────┐   ┌──────────────────────────────────────┐
│ Direct Model Runtime     │   │ Registered External Agent Runtime   │
│ Stateless HTTP/model CLI │   │ Conversation-bound runtime home,    │
│ Station supplies context │   │ external session, resume/reset      │
└──────────────────────────┘   └──────────────────────────────────────┘
               │                 │   ┌────────────────────────────────┐
               │                 │   │ Station MCP Runtime            │
               │                 │   │ stdio / Station-reachable      │
               │                 │   │ HTTP/SSE                       │
               │                 │   └────────────────────────────────┘
               └─────────────────┴───────────────┬────────────────────
                                                ▼
                                      Provider / Agent / MCP process
```

## 5. Sources Of Truth

| State/capability | Source of truth | Mutation authority | Projection/executor |
|---|---|---|---|
| Agent definition, persona, bindings, policy | Station | Client through version-gated Station API | Agent runtime projection |
| Conversation and runtime binding | Station | Station plus authorized user commands | Chat runtime projection |
| Messages and branch lineage | Station | Turn kernel and authorized message commands | Chat runtime projection |
| Turn, attempts, events, trace, usage | Station | Turn kernel | Chat/diagnostic projections |
| Provider/model catalog and capability facts | Station | Station catalog/discovery | Provider projection |
| Package catalog snapshot | Verified publisher signature and pinned source registration | Desktop Rust verifier/cache | Desktop Marketplace projection |
| Installed Agent/Skill state | Station | Station package/Skill services | Desktop Agent/Skill projections |
| MCP Server catalog and sanitized configuration | Station | Version-gated Station MCP service | Desktop MCP projection |
| MCP secret material and process state | Declared execution owner | Station MCP runtime or Desktop Rust MCP executor | Redacted Station status |
| Credentials | Station | Client submission; Station runtime state | Status projection only |
| Memory, skills, knowledge bindings | Station | Station services and authorized user/Agent actions | Capability projections |
| Device-local endpoint/file handle | Owning client capability kernel | Authenticated local user | Station receives opaque capability/result |
| Composer draft, selection, layout | Client Web | Local user | Local only |
| Multi-Agent task graph | Station orchestration | Agent Canvas runtime | Separate orchestration projection |

Durable Agent state must not be duplicated in client stores or files. Client
caches are projections and lose conflicts to Station.

## 6. Runtime Kinds

### 6.1 Direct Model Runtime

A Direct Model Runtime is stateless across turns. Station:

- Builds the full context.
- Selects and revalidates provider/model/credential.
- Calls HTTP, embedded, or a registered stateless model CLI adapter.
- Owns retry, fallback, tool iteration, persistence, and trace.

The provider receives only the context supplied by Station. It does not own an
independent conversation.

### 6.2 Stateful External Agent Runtime

A Stateful External Agent Runtime is a registered runtime such as a
Codex/Claude-style Agent that owns private session state.

Station owns:

- The `ConversationRuntimeBinding`.
- The pinned executor/provider/model capability snapshot.
- The runtime-home identity.
- The authoritative external session handle.
- Resume/reset decisions and lifecycle cleanup.

The runtime binding is conversation-scoped. Two conversations cannot share a
writable runtime home or external session. Changing executor or provider
requires a new conversation or an explicit destructive reset.

An external Agent runtime is not modeled as a stateless provider adapter.

MCA-D29 activates this optional path through one Station-owned External Runtime
Manager. Registered adapters provide shell-free start, resume, and reset argv
templates plus a bounded JSONL event translator. The manager derives the
private runtime-home path from actor, Conversation, and epoch, while the
binding exposes only an opaque `runtime_home_ref`.

The first external Turn installs epoch `1`, starts one session, and persists
the returned opaque handle before any model output is forwarded. A follow-up
or post-Station-restart Turn resumes that exact handle. A missing or invalid
handle produces the typed terminal `RUNTIME_RESUME_UNAVAILABLE` outcome; it
never falls back to Direct Model or starts another session.

Reset uses a durable two-phase command:

```text
READY / RESUME_UNAVAILABLE
  -> RESET_PREPARED (DB fence)
  -> external process/session/home cleanup
  -> READY(session="", epoch+1) | CLEANUP_FAILED
```

New Turn admission is rejected while reset is prepared or cleanup has failed.
Identical reset replay returns the original committed response; conflicting
payload reuse is rejected. Startup recovery retries prepared cleanup through
the same idempotent manager.

### 6.3 Local Capability Runtime

An authenticated client capability session advertises device-local abilities.
Station dispatches only compatible typed requests; the client kernel enforces
permissions and returns results without owning the turn. Missing capabilities
degrade or reject before execution.

## 7. Canonical Turn Lifecycle

### 7.0 Execution space and Turn resources — review candidate

The execution space is selected while creating a Conversation. The user chooses
an existing workspace, an isolated worktree, a task directory or a provided
sandbox. The existing runtime/workspace owner validates and binds the choice
once. The binding fixes the execution owner and space identity; later
Turns cannot replace that space. Session ID, epoch and private runtime home
remain mutable under the original reset/fencing lifecycle. The Conversation exposes a compact read-only space
summary. A different execution space requires a new Conversation. Reset may
recover the same space and never acts as an implicit space switch.

The selected execution space is the executor's working directory. The original
runtime manager resolves the Conversation binding and passes that directory
explicitly; its private session home stores only session state and credentials.
Reset deletes only manager-owned session data, increments the session epoch and
reopens in the same execution space. It never removes a selected project,
worktree or resource directory. Provisioned sandbox/task-space cleanup belongs
to the original space owner at Conversation teardown, independently of session
reset. The actor/device default locator is only a creation suggestion.

Resource directories are independent inputs. A user may add, remove or replace
them without changing the execution binding or approval policy. The device
resource owner is extended to hold a stable opaque input reference independently
of its existing short-lived execution grants. It registers multiple selected
directories under actor/device scope, retaining canonical identity and selected
read extent locally. Choosing a resource is not write or shell authorization.
Directories remain references, not recursive uploads. Station resolves the
requested references during the original context assembly and attributes
included, omitted or unavailable resources to the corresponding Turn.

The stable reference owns user intent; a fresh read ticket owns current access.
The original resource owner renews a ticket only for the same actor, source
device, canonical directory identity and bounded read extent. Expiry or worker
teardown retires tickets, not the saved selection. Independent revocation,
missing/redirected roots and unavailable devices reject new reads explicitly.
Station asks the original device/connector owner for bounded content through its
registered resource-read capability and records the actual snapshot in the
ContextLedger. No path string or stale ticket is treated as restored authority.

| Target | Resource change | Original owner |
|---|---|---|
| Unsent draft | Add, remove or replace before Send | Composer draft |
| Pending Turn | Edit the same queue entry with revision/idempotency checks | Turn Admission Service |
| Pre-dispatch Direct Turn | Amend only while the original admission fence allows it | Turn Admission Service |
| Direct Turn at `running_tool` / `settled` | Submit a typed resource direction against exact attempt/batch/iteration; show accepted-pending until the original continuation consumes it | Turn direction and continuation |
| External, already-consumed, blocked or unknown-effect boundary | Show the specific unavailability; retain target/resources and offer explicit queue/follow-up | Original runtime readiness and admission |
| Finished Turn | Open a new branch or follow-up seeded from that Turn; keep the original history and attribution intact | Message revision/branch |

The target is always explicit. Selecting another Turn never moves resources
from the current draft. Promotion and context assembly validate the committed
resource revision, current read authority and original execution binding.
Missing directories, disconnected devices or revoked scopes preserve the input
and name the affected resource with a retry/reselect action. A late result cannot
attach to a different draft, Turn or resource revision.

Pending queue changes extend the original text-edit command to typed resource
references; they do not cancel and resubmit the Turn. Execution-space grants
remain immutable. Resource read scopes are validated independently rather than
being folded into the execution grant equality test. `ClientResourceRef` remains
the capability dispatch/grant envelope and is not reused as user input.
The original equality check continues to fence all captured execution grants;
new resource inputs use their separate read tickets. No broad relaxation of
captured grant comparison is permitted. Resource-only directions require an
explicit extension of the original typed direction payload and application
snapshot; plain-text directions do not provide this feature by themselves.
Withdrawal keeps the original selected resources readable. A boundary closes
without applying a direction leaves it unapplied, never silently retargeted.

### 7.0A Composer plugin families — review candidate

The `+` menu consumes small presentation contributions from the installed
capability inventory. Its first level contains one entry per plugin family.
The built-in **General** family offers file/directory selection, attachment
upload, recent context and plugin binding. Skills and third-party families
contribute their own actions. Lark documents and contacts belong to the Lark
family; HTTP, stdio and MCP are runtime adapters, not user-facing families.

Each contribution declares a stable family ID, localized label, icon and
ordered actions. An action either selects a resource, selects an already bound
capability or opens the original install/authorization/binding flow. Readiness,
installation, credentials and Agent binding retain their existing owners.
Pending, denied and disconnected states return to the same target and preserve
the draft. Composer selection never marks an unbound plugin as ready.

Discovery uses upstream metadata through the existing signed catalog flow.
Curated third-party descriptors live under
`packages/agent-catalog/third-party/<publisher>/<package>/`; this is metadata
source for the original publisher snapshot, not a second runtime registry or
installation store. Only a version-pinned, integrity-checked supported package
may be offered for installation. Family presentation cannot authorize tools,
expand account scope or execute imported upstream code.

```text
SUBMITTED -> QUEUED | ADMITTED -> CONTEXT_BUILDING -> RUNNING
RUNNING -> WAITING_APPROVAL | WAITING_LOCAL_TOOL | COMPRESSING
        -> RETRYING | FALLING_BACK
        -> COMPLETED | FAILED | CANCELLED | INTERRUPTED
```

Rules:

1. `SubmitTurn` requires a client idempotency key.
2. One conversation has one active turn and a bounded FIFO queue.
3. Transitions are monotonic and emit sequenced typed events.
4. Cancellation propagates to provider/process/tool/approval waiters.
5. Retry creates an attempt; regenerate creates an immutable message branch.
6. Stateful resume/reset records an external-session epoch change.

Mobile durable recovery uses `AgentCommand` to bind one original submit, queue
edit, queue cancellation, queue control, Tool decision, ordinary Agent creation
or mutation request to its unchanged inner idempotency key.
`AgentCreationCommand` holds the original `CreateAgentRequest`; authenticated
`/agent/create/command` invokes the same `AgentService.createAgentTx` as existing
CRUD. Agent creation and its immutable `RevisionCommand(create_agent)` receipt
commit together. Concurrent equal keys return one object; changed inputs conflict.
Creation lookup is actor-scoped and needs no pre-existing Conversation. It
retains the original receipt after later updates or deletion; Mobile reads the
current resource separately and cannot recreate a deleted object through recovery.
The authenticated `command/lookup` reads the original
TurnAdmission and RevisionCommand owners; it does not dispatch, preflight or
create another Station command store. It verifies the deterministic inner
request hash before returning the original receipt, and returns the wrapper
hash for the device ledger. A missing receipt is `NOT_FOUND`, a different
payload is `CONFLICT`, and a cancellation barrier is `ACCEPTED_PENDING` until
the original worker applies it. Conversation ownership is checked before any
receipt or absence is disclosed, including archived conversations.

The Station-owned `agent_create` tool shares that creation owner. The original
capability manifest requires manual approval; its execution checks the exact
prepared ToolCall, authenticated actor, bounded arguments and deadline within
the creation transaction. Its idempotency key derives from the durable original
ToolCall ID. The schema creates only an ordinary private Agent with name,
purpose and instructions; it cannot grant capabilities or set product identity.
`EnsurePersonalAssistant` installs this product default through the original
catalog/binding helpers, preserving every existing disabled or tombstoned user
policy. Mobile identifies that original builtin by `builtin_key=peer`.

`AgentMutationCommand` wraps the original complete CAS update, a sparse
`AgentDetailsPatch`, or the original `DeleteAgentRequest` with reviewed scope
hash. `/agent/mutation/command` calls the existing AgentService update/deletion
owners. The sparse personal details are merged under the existing CAS
transaction, preserving model, identity, visibility, configuration and capability
policy. Its immutable `RevisionCommand(mutate_agent)` receipt commits with the
original mutation; lookup is actor-scoped and remains readable after deletion.
The original deletion owner checks scope and approved ToolCall before and after
external cleanup. Final receipt failure rolls back visible deletion while
existing reset fences retain completed cleanup for recovery.

The authored Agent tools also expose original directory/detail reads, sparse
update and deletion preview/deletion. Create, update and delete retain manual
approval and the same exact prepared ToolCall guard. Their original ToolCall ID
is the mutation key; retries read the immutable receipt before lifecycle or CAS.
The runtime registry binds these tools to the original AgentService, including
its external cleanup owner. Peer default bindings for each tool preserve every
existing disabled or tombstoned policy. No keyword planner or new permission
owner is introduced. CRUD and command/tool owners share one Agent object-event
projection; lookup and replay do not republish mutations.

The same authored directory exposes `capability_inventory` and
`capability_bindings` through the original CapabilityAuthority. `capability_bind`
and `capability_unbind` are manual-approved adapters of the existing
Upsert/DeleteAgentCapabilityBinding requests. The transaction checks the exact
prepared Station ToolCall before committing or replaying its actor-scoped
CapabilityBindingCommand. Its ToolCall ID supplies the idempotency key; an
altered payload or revoked approval cannot fall through to receipt recovery.
Creating, upgrading, enabling and disabling consume the observed Agent version
and binding revision. Unbinding tombstones only that binding; personal library
resources, immutable versions and old Turn pins retain their original owners.
Catalog availability is not model/device readiness and cannot change execution
placement. The real runtime registry binds the adapters to the same authority
used by CRUD, and Peer Ensure retains disabled/tombstoned management policies.

Conversation inventories use bounded reads at that same owner: 20 entries by
default, at most 100 per page, and an explicit next-page result. Tool output is
limited to 256 KiB; an over-budget page fails explicitly rather than truncating
resource identities. Existing non-tool consumers retain their original service
contracts. Catalog diagnostics are cloned only for the requested page.

The same directory exposes `knowledge_list`, `knowledge_read`,
`knowledge_create`, `knowledge_update` and `knowledge_delete` through the
original KnowledgeResourceService. Reads use its actor-scoped cursor and exact
resource revision, content integrity and tombstone checks. Conversation writes
use UTF-8 Station content within the original 48 KiB byte budget; client-owned
bytes remain with their original executor. Creation and update return the
original descriptor and manifest and do not install an Agent binding. Manual
approval is checked inside the original descriptor transaction before its
command receipt is committed or replayed. Updates require the observed
revision, preserve historical content pins and return the new revision;
deletion tombstones the source and retires every version. Original CRUD calls
share the same transaction and version owners. Peer Ensure preserves existing
disabled and tombstoned policies for each knowledge management tool.

The original EventStreamService also offers an authenticated Actor directory
subscription through the existing `/agent/events/subscribe` boundary. Its
`directory=true` selector excludes Agent, Task and replay cursor selectors.
It delivers original Actor-scoped lifecycle and Conversation invalidations,
bounded to 64 buffered events, four directory connections per Actor and 1024
globally. The original ConversationService publishes only after its mutation
and immutable receipt commit. CRUD and command replay share that publication
owner; failure never announces a committed mutation.

Desktop replaces per-Agent authority subscriptions with one directory reader.
Mobile keeps one directory reader alongside its original selected Task and
Turn readers. Directory notifications only coalesce and invalidate original
owner reads. Task replay cursors and Turn text cursors remain separate and
cannot advance from directory notifications; reconnect and periodic
reconciliation recover dropped notifications. No notification supplies an
answer, resource permission or execution admission.

Queue cancellation persists its complete request hash and exact response in
the original RevisionCommand transaction, before returning. Replay precedes
lifecycle and version checks, so later edits, promotion or archive cannot
change an accepted command's receipt. Mobile keeps one consumer for this
checkpoint family, separate from Social. Unknown outcomes are looked up before
retrying the identical command; recovery never generates another mutation key.
The original Channel admission resolver remains a read of its narrower
admission identity and is not the Mobile durable command contract.

`ExecuteTurnRequest.admission_intent=QUEUE_ONLY` skips amendments whenever
work is active; an idle conversation reports its actual started admission.
Ordinary sends keep their existing admission semantics. Pending request edits
belong to the Turn Admission Service and serialize with enqueue, cancellation,
promotion and coherent queue reads on the Conversation row. The edit command
checks its actor-scoped `RevisionCommand` replay before pending-state and
revision checks. It atomically updates the queue payload, pre-bound Turn input,
entry revision and Conversation version, retaining the original enqueue hash,
key, capability lease, Turn ID and FIFO sequence. The optional full
`request_snapshot` replaces text, attachments, Provider/model, reasoning,
thinking, memory and budget settings after the original preflight; immutable
Conversation/Agent/key/thread/device/process identity must remain equal.
The pre-bound Turn's admitted model pair changes atomically with the payload.
Existing text-only consumers use the same edit command and preserve all other
fields. Promotion revalidates the latest committed payload against current authority.

Queue control uses the same Conversation lock and `RevisionCommand` ledger.
Pause/resume and complete stable-ID reorder check the observed Conversation
version; reorder never accepts a subset, duplicate or foreign ID. Queue reads
include paused state, complete frozen requests and any pending control identity.
Editing begins with a durable pause; the consumer restores its observed prior
pause state only after saving/cancelling its separate edit draft.

Stop-current, stop-all and run-now store one durable cancellation barrier on
the Conversation before invoking the original Turn cancellation owner. The
barrier pins the observed Turn and, for run-now, selected entry/revision.
No Conversation lock is held while cancellation takes the original Turn-first
lock. Enqueue may append during the barrier, but new execution, edit, removal,
reorder and resume cannot cross it. The queue worker reconciles pending barriers
after restart; a committed terminal Turn is the confirmation, including a Turn
that completed before cancellation. The command ledger updates its original
receipt, so a lost response never selects a later Turn.

Run-now sets a one-use selected-entry pin after the barrier; `AdmitNext` consumes
that original frozen entry even if the queue was paused, then returns to the
previous pause policy and remaining order. Stop-all retains every pending request
and pauses; stop-current restores the prior pause policy. The original worker
remains the only promotion/execution mechanism.

If ordinary queued input fails promotion reauthorization, admission retains its
original Turn/request, records the original typed error classification and
pauses the queue. Explicit edit, remove or authority recovery followed by resume
is required; no model or device fallback is selected. Terminal process
notifications keep their original suppression/cancellation lifecycle.

For an unstarted queued Turn, the admission transaction captures the original
device, signing key, capability-set identity and opaque workspace grants.
The capability dispatch authority may select a fresh signed lease at promotion
only when these facts match exactly and its parent actor session is live.
Administrative/device-key revocation, logout and Station switch reject the old
scope; worker shutdown can use a newly registered matching scope. A historical
queue without this anchor cannot rebind. Station-owned attachment refs remain
unchanged and pass through ordinary attachment admission again. The original
enqueue payload, session ID, hash and Turn identity remain
unchanged; the new attempt records the fresh readiness authority. This never
authorizes a ToolCall receipt replay or revives an old lease.

Desktop persists the user's selected project locator under the existing
actor/device workspace-choice owner. Restart validates the same canonical
directory and registers new grants; missing or redirected directories cannot
become the original queued scope. Saved selection is user intent, not a lease.

When a late receipt makes a cancelled, failed, interrupted or completed Turn's
continuation ready, the original continuation worker closes its claimed item
through the existing lease/fencing owner. It does not call the Provider or
change the terminal Turn, original receipt or unapplied direction. Such an
item must never be released back to the ready queue, where it would repeatedly
block later tasks.

The full state machine is defined in `data-model.md`.

## 8. Context Assembly Contract

Station builds one `ContextLedger` per attempt in this order: identity/policy,
model facts, frozen memory, skill index and activated skills, selected branch
history/summary, knowledge, workspace references, attachments, tool schemas,
and current input.

Before assembly, Turn admission resolves one actor-owned, versioned
`AgentDefinition`. Identity and Agent instructions come only from its typed
`identity_prompt` and `agent_config_prompt`; the ledger source refs pin that
Agent version. Callers cannot submit prompt overrides, and display metadata or
retired `config_json` aliases cannot enter the Provider request.

The Skill index is built only from enabled, compatible
`AgentCapabilityBinding` rows in the admitted readiness snapshot. The first
Provider request receives names and descriptions, not Skill bodies.
`skill_view` may load only a Skill ID/version pinned by that snapshot; the
loaded body is then added to the redacted ContextLedger with its exact
versioned source ref.

Every segment records source references, hash/version, token estimate,
inclusion/truncation decision, and trust/policy metadata. The budget includes
text, reasoning replay, images/files, tool schemas, and completion reserve.
Compression preserves branch semantics and source attribution.

The Context Assembly input owner anchors every Direct Turn to its admitted
message and branch, independently of the page-selected head. The owned-input
transaction persists that authority in ordinary-history and durable-window
modes; failed input reads leave no anchor. Process-exit admission consumes the
original persisted anchor and cannot create one.

Direct execution may opt into a durable effective context window through
`context_windows_enabled`, false by default. This option selects the history
representation. With it enabled, initial execution and restored tool continuation read
the same published summary plus ordered original retained/new rows. Covered
bodies are not reloaded; their owner-maintained versions and lineage are
validated. History APIs continue to expose the original messages.

One transaction publishes the summary, covered and retained source references,
epoch and checksum after rechecking the Turn, Topic version/head, source
versions and previous epoch. Unresolved tool pairs and current-Turn rows remain
exact. Summary attribution uses the stable window ID and epoch. Publication
failure retains the prior complete window and fails the original Turn without
sending the uncommitted summary. A committed tool continuation input cannot be
replaced by overflow recovery. External runtime input retains its separately
accepted runtime contract. The Context Assembly owner removes the unselected
full-history compression branch when durable windows are explicitly rolled out
to all Direct deployments; the development opt-in alone does not authorize that
rollout.

Ordinary Chat never reads diagnostic replay or current Agent configuration to
explain an old response. Station projects a bounded `TurnAttributionProjection`
from the terminal attempt's persisted ContextLedger and ToolCall lineage.
Desktop renders that immutable projection and treats missing/malformed identity
as unavailable. Capability Binding mutation, catalog refresh and Profile edits
therefore cannot rewrite historical badges or detail.

Memory describes learned user/Agent experience; knowledge supplies external
facts; skills supply procedures; tools supply executable capabilities. These
types cannot substitute for one another.

## 9. Capability Negotiation

Station resolves an immutable `RuntimeCapabilitySnapshot` before admission,
covering input/output modalities, streaming, reasoning, prompt cache, tools,
external resume, and limits. Each requested capability resolves to `native`,
`bridged`, `degraded`, or `rejected`.

Clients cannot infer capability from provider names. Degradation is disclosed
before execution and the per-turn snapshot is authoritative.

Commands & Skills reads a distinct versioned
`AgentCommandCapabilitySnapshot` assembled by the same Station manifest,
binding and readiness authorities. Desktop owns only the static `/help`
registry and the stale/unavailable cache state. `/tools` and `/skills` cannot
join local catalogs, and `/clear` calls the Station Conversation owner to
create a new empty Topic without mutating the previous Topic.

Thinking mode and reasoning effort are separate inputs. Agent configuration
owns the default thinking mode; a Turn may explicitly override it. Station
normalizes an unspecified value to `auto`, validates an explicit
`enabled`/`disabled` request against the selected provider/model catalog
capability before execution, and pins the effective mode in the Turn runtime
snapshot. Provider adapters map the portable mode to provider-specific
payloads. They must not infer mode from reasoning effort, provider display
names, URL patterns, or response deltas. A client must not advertise this
control until the resolved model capability declares it. When a provider marks
reasoning effort inapplicable for `disabled`, its adapter omits that wire field;
the product controls remain independent even when one has no effect in the
selected mode.

## 10. Tool Policy And Runtime Budgets

Every turn has an immutable budget for attempts, Agent steps, tool calls,
repeat/ping-pong detection, delegation depth, wall time, tokens, payloads,
queue capacity, and optional cost. Exhaustion, unresolved tools, approval
timeout, and retry/fallback exhaustion produce typed terminal or escalation
outcomes, never silent success.

The identical-call limit counts each tool name and argument hash across the
original Turn. Admission rejects the next matching call that would exceed
that limit before persistence or dispatch. Completing the last permitted
matching call still allows a model continuation to answer or propose a
different tool within the remaining budget. It does not reset any counter
or permit another matching call. Exhausting the total tool-call budget
retains its existing pre-continuation stop.

## 11. Ordering, Replay, And Reconciliation

Station persists semantic `TurnEvent`s with a monotonic per-turn sequence.
Delivery is at least once; clients deduplicate, reconnect with a cursor, replay
retained events, then reconcile from a snapshot. Text deltas may compact into
checkpoints; tool, approval, error, usage, context, fallback, and terminal
events remain durable. App and browser use the same vocabulary.

Page switching, hidden windows, restart, and dropped SSE do not change Station
lifecycle.

EventStreamService publishes stable recipient lists: cancelling a subscription
replaces the list without moving elements already held by an active dispatcher.
An in-flight delivery may finish on its original list; later dispatches use the
remaining recipients, preserving their order.

Generic Station business errors retain their original code and plain-text reason
in both terminal events and persisted message errors, with explicit terminal and
non-retryable flags. A missing localization key does not erase those diagnostic
facts. Desktop projects the original reason for generic `AGENT_4001/4002/4004/4009`,
`AGENT_5000/5001` and `INVALID_SOURCE_STATE` only when those flags are explicit and
details are empty. This diagnostic projection grants no recovery action;
localized recovery payloads still require their complete canonical contract.

When Provider automatic recovery ends, Station preserves the final classified
reason, retry decision and wrapped cause. Its localized `AGENT_5001` payload uses
`agent.errors.providerFailed`, explicit terminal/retryable flags and exactly
`provider_id`, `model_id`, `reason_code` details. Desktop validates this contract
and offers Retry only when Station declares it retryable. Generic `AGENT_5001`
diagnostics without this payload still grant no action. EOF and network errors
are identified with Go's `errors.Is/As`; message text cannot convert a disconnect
into a timeout or fabricate a deadline. Retry retains the original Turn and
unsent draft. The original Native Journey holds the Provider response until
Station admission has cleared the submitted draft and the next draft is visible.

## 12. Message Lineage And Conversation Semantics

Messages form a tree. Regenerate creates a sibling assistant branch;
edit-and-resend creates a user branch; delete is never retry semantics. Active
branch selection is separate from message existence.

Accepted command closure (`MCA-D08A`): all five revision mutations are Station
commands:

- `RetryTurn` adds one `TurnAttempt` under the same failed/cancelled/interrupted Turn.
  Revision admission restores its model identity from the owned original attempt's
  integrity-checked runtime snapshot before revalidating current authority. The
  current Topic override or account default is not the source of retry identity.
  The typed command carries the current actor/device capability session from
  Desktop's existing live-session resolver, as Send does. Station revalidates
  that session's ownership, lease and capability authority; a historical
  snapshot does not select a device on behalf of the retrying user.
- `RegenerateTurn` creates a new Turn and sibling assistant branch from one
  immutable source assistant message.
- `EditAndResend` creates a revised user sibling and a new Turn; it never
  overwrites the source user message.
- `SelectActiveBranch` changes only the conversation branch head.
- `TombstoneMessage` removes a message from normal projection/context without
  rewriting lineage or deleting retained Turn/Trace/feedback evidence.

Every mutation is actor-scoped, idempotent, and fenced by expected conversation
version. Clients may optimistically project a pending command, but they may not
mutate durable message content, branch selection, or tombstone state locally.

Agent binding is durable. Direct-model selection changes explicitly while each
turn keeps its snapshot. Stateful runtime config is pinned for an
external-session epoch; destructive reset closes and audits that epoch.

## 13. Observability, Feedback, And Evaluation

Terminal evidence records runtime/capability snapshot, context attribution,
attempts, tools, fallbacks, errors, usage/cost, timing, and completion reason.
Feedback binds to an immutable turn/branch; growth attribution uses only
recorded resources.

Redacted diagnostic export reconstructs the turn without hidden UI state.
Evaluation combines deterministic contracts, receiver-perspective Surface
Gates, and fixed quality cases for completion, context, tools, and unsupported
claims.

## 14. Component Relationships

| Component | Responsibility | Reads/mutates | Must not |
|---|---|---|---|
| Turn Admission Service | Idempotency, active-turn lock, bounded queue | Conversation/turn truth | Execute providers |
| Context Assembly Service | Build and budget `ContextLedger` | Agent, memory, skills, history, knowledge | Persist client-local paths |
| Runtime Resolver | Resolve runtime kind and capability snapshot | Provider/model/runtime catalog | Trust client capability claims |
| Agent Loop | Drive model/tool/model state machine and budgets | Turn/attempt/tool state | Own provider credentials |
| Provider Runtime | Execute stateless model request | Leased credential and context | Retain conversation state |
| External Agent Runtime Manager | Own conversation runtime home/session epoch | Runtime binding | Share writable state across conversations |
| Tool Policy/Registry | Resolve owner, schema, risk, approval | Agent policy/tool catalog | Execute device APIs in Station |
| Tool Dispatch Service | Commit decision/claim/outbox/result/batch continuation | Station ToolCall and continuation truth | Execute device APIs or trust client replay claims |
| Receipt Recovery Service | Issue scoped credential, verify device signature, consume nonce with terminal CAS | Recovery rows and verified device keys | Authorize execution, lease renewal, pull, or continuation |
| Client Capability Executor | Execute authorized device-local capability | Opaque request/local policy | Decide turn completion |
| Client Receipt Ledger | Persist PREPARED and terminal attempts | Device-local encrypted storage | Become Station result truth |
| Client Resource Registry | Resolve opaque refs to local paths/handles | Device-local encrypted storage | Expose raw paths/handles to Station or Web |
| Package Catalog Verifier | Pin source keys, verify signed snapshots, derive scan/risk/install policy, and cache the last verified revision | Publisher snapshot plus local policy | Trust source-provided labels or become installed-state authority |
| Trace/Evaluation Service | Persist evidence, usage, feedback attribution | Turn facts | Infer unrecorded resource use |
| Chat Runtime Projection | Consume/replay/reconcile Station state | Read-only Station projections | Become durable truth |

## 15. Allowed And Forbidden Relationships

Allowed:

- Client Web -> client capability kernel -> Station for authenticated Agent APIs.
- Browser Web -> Desktop gateway -> Station for the same business contracts.
- Station -> registered provider or external Agent runtime.
- Station -> a leased client capability session for an explicitly typed local request.
- Agent Canvas -> Modern Chat Agent kernel for individual Agent turns.

Forbidden:

1. Desktop/Mobile executing providers or AI CLI runtimes.
2. Desktop durable stores owning Agent definitions, conversations, or messages.
3. Client-submitted provider commands, binary paths, credentials, or capability
   assertions controlling Station execution.
4. Two conversations sharing a writable stateful runtime home/session.
5. Tool execution bypassing owner resolution, schema validation, policy, and
   audit.
6. Unbounded queues, attempts, tool loops, context, attachments, or processes.
7. Reporting `completed` when budgets, tools, or acceptance requirements failed.
8. Replaying provider reasoning when the capability policy forbids it.
9. Memory, skill, or knowledge attribution without recorded source IDs.
10. Multi-Agent orchestration bypassing the canonical single-Agent turn kernel.

## 16. Quality Gates

| Outcome | Required evidence |
|---|---|
| Basic usefulness | Fixed five-turn factual continuity case passes on one Direct and one CLI/runtime cell |
| Context correctness | ContextLedger accounts for all included segments and stays within advertised model budget |
| Capability correctness | Unsupported vision/tool/reasoning cases degrade or reject before provider execution |
| Streaming correctness | P95 bridge overhead from Station event receipt to Web projection is <=250 ms; no synthetic streaming |
| Ordering/replay | No duplicate mutation under repeated delivery; reconnect reconstructs identical terminal projection |
| Cancellation | Station reaches terminal cancellation within 2 s; CLI/process cleanup completes within 5 s |
| Safety | Zero cross-actor reads, credential leaks, unregistered binaries, or approval bypasses |
| Loop control | Repeat, ping-pong, step, time, and tool budgets terminate deterministically |
| Persistence | Conversation, branch, runtime binding, terminal turn, and trace survive Station/Desktop restart |
| Stateful runtime isolation | Two conversations never share runtime home or external session |
| Stateful runtime continuity | Follow-up and post-Station-restart Turn resume the exact persisted session and epoch |
| Destructive reset | No session/epoch/home mutation before confirmation; reset replay cleans once and advances one epoch |
| Observability | Diagnostic export reconstructs context sources, attempts, tools, usage, and terminal reason |
| Quality | Required fixed cases pass with no unsupported completion claim; failures remain visible and attributable |

Measurement covers App/browser, Mobile contract compatibility, and every runtime kind.
## 17. Review Boundary

Independent DESIGN review passed on 2026-08-17. D14-D18 and C11-C15 are
accepted planning inputs. Production implementation and Gates remain
`UNPROVEN`.

## 18. V2 Ownership Reconciliation

| Concern | Durable authority | Runtime projection/executor | Forbidden duplicate |
|---|---|---|---|
| Home work projection | Station Agent/topic/task/capability services | Desktop `homeRuntime` | Page-derived durable recents/Brief truth |
| Capability catalog | Station Capability Manifest Registry | Desktop capability projection | Separate Tool/MCP/Connector inventories claiming readiness |
| Agent binding/policy | Station Agent Capability Binding Service | Desktop configuration UI | `config_json` or local store as portable binding truth |
| Runtime compatibility | Station admission snapshot plus active client capability lease | Client reports signed/typed local capability facts | Provider-name or UI-label inference |
| MCP configuration mutation | Station `McpServerCommand` and immutable Server revision | Station MCP service with owner-local secret staging | Client-only catalog or duplicate config writes |
| Connector resource tools | Station Connector Manifest Projection | OAuth owner/resource adapter | Connector display label as tool readiness |
| Evaluation | Station Evaluation Service | Desktop Evaluation projection | localStorage dataset/run/result and `quickCompletion` terminal truth |

## 19. Home Projection Contract

Home reads one actor-scoped `HomeWorkProjection` containing:

- pinned/favorite Agent references;
- accepted recent topics and tasks;
- selected Agent/model readiness;
- Brief/Needs You items derived from durable Task/approval state;
- Connector/Tool readiness summaries;
- projection revision and freshness state.

Desktop `homeRuntime` owns subscription, reconciliation, and store projection.
The page renders only. Chat/Task submission uses canonical Station commands and
retains the local draft until acceptance.

Failure semantics:

- stale keeps the last accepted projection and disables new commitments;
- partial source failure identifies the missing slice without erasing valid
  slices;
- reconnect reloads by revision and must not overwrite newer local projection;
- account/Station switch clears the prior actor scope before rendering ready.

## 20. Unified Capability Contract

`CapabilityManifest` is the sole catalog entry for builtin, Skill, MCP,
Connector, and client-local capabilities. It includes:

- stable capability ID and version;
- source type and source instance;
- input/output schema references;
- execution owner and required client/runtime capabilities;
- risk, approval default, secret boundary, and availability.

`AgentCapabilityBinding` refers to the manifest ID/version and owns enabled
state, approval policy, expected Agent version, and binding revision.
Source-specific flags such as historical `Skill.enabled` are not admission
authorities and must not be intersected with the binding.

`CapabilityReadinessSnapshot` is immutable for one admission decision and
combines manifest, Agent binding, model/runtime compatibility, connection state,
and selected client capability lease. Unknown or stale facts reject or degrade
before provider/tool execution.

For MCP, one Station-owned Server revision produces one manifest per discovered
Tool. The manifest inherits the Server's concrete `STATION` or
`CLIENT_CAPABILITY` owner. Only the latter requires a selected client
capability lease. Transport (`stdio`, `http`, or `sse`) is independent of
execution owner.

Skill library management uses `skill_library_list`, `skill_library_get`,
`skill_create`, `skill_update` and `skill_delete` from the authored catalog.
The original Skill owner resolves an actor's personal library or owned
Agent-private library; library management does not replace a Turn's pinned
`skill_view` or grant a binding. Update/delete require the observed Skill
version. Community scanning, immutable version/resource history, personal pins,
capability registration and retirement stay with that owner. The HTTP and
ToolCall consumers share its generated-model readback projection.

These new Skill mutations require exact manual approval and the original
Station execution claim. They recheck actor, library, arguments, Topic, Turn,
deadline and claim/fence inside the original write transaction. Resource
changes and the original `ToolCall.StationReceiptResult` commit atomically
through the existing ToolDispatch receipt writer; no Skill command store or
second result authority is introduced. The dispatcher still settles results
and continuations. Valid duplicate delivery returns the immutable receipt
without republishing manifests; expired/revoked authority or inconsistent
receipt rejects. The last deleted Skill version is retained. Inventory and
result bounds follow the existing management-tool contract.

Memory management uses `memory_list`, `memory_get`, `memory_create`,
`memory_update`, `memory_delete`, `memory_review` and `memory_freeze`. The
original Memory service owns all persistence, scanning, confirmed-only
consumption, live character budgets, recoverable snapshots and best-effort
provider/growth/event notifications. An Agent's workspace visibility does not
grant access to its private memories: management requires its original owner.
The HTTP and ToolCall consumers share the original generated-model projection.

Memory has no durable row revision counter. A management read returns
`observedStateHash`, a canonical fingerprint of the actual original item.
Updates, deletion, review and freeze require that observed state; retrieval,
feedback or Review attribution may invalidate it and require fresh readback.
This fingerprint is derived state, not a new persistence or version authority.
New manual writes recheck the exact approval, execution claim, Agent ownership
and resource state in the write transaction. The mutation, recoverable snapshot
and original Station effect receipt commit together. Valid duplicate delivery
returns that immutable receipt without repeating snapshots or callbacks.
ToolDispatch still owns final result settlement and continuation.

The original internal Memory/Review calls share these resource mutation
owners. Production mutations serialize on the original Agent row before
locking Memory rows, including manual rollback; rollback restores the complete
original snapshot or leaves current memory intact. Frozen entries cannot be
updated, rejected or deleted through LLM management; explicit owner approval
can unfreeze them first. The original HTTP admin override remains an admin
operation. Snapshot history/rollback and complex bulk editing retain their
existing Desktop/admin surfaces. Provider, embedding and event notifications
remain best-effort after the committed mutation; they are not a second effect
receipt or a guarantee of delivery after process failure.

Reminder management uses `scheduled_job_list`, `scheduled_job_get`,
`scheduled_job_runs`, `scheduled_job_create`, `scheduled_job_update`,
`scheduled_job_pause`, `scheduled_job_resume` and `scheduled_job_cancel`.
The original `ScheduledJobService` owns the persisted jobs, next due times,
dedicated conversations, due worker and trigger history. Conversation Tasks
and the internal silent-review/dogfood scheduler are separate owners.
Management requires the original invoking and target Agent ownership;
workspace visibility does not grant another actor's reminder access.
List/history pages default to 20 and are bounded at 100; tool output is
bounded by the original 256 KiB management result contract.
HTTP and model tools share those same bounded list/history query owners.
The read-only `/agent/scheduled-job/get` contract resolves the current actor
and original Agent ownership without acquiring a mutation lock. History
additionally matches the original Agent/Conversation binding. Mobile holds
one replaceable inventory page and one replaceable history page in its session
runtime, fencing old-account and superseded reads. Details reopen, management
return and foreground resume read the original object again; a missing object
does not become a local cancelled-job authority. Management preparation uses
typed Agent/reminder targets and original revision context in an ordinary
visible Peer draft; preparation never submits a Turn or authorizes a mutation.

Creation names an explicit owned Agent, actual work prompt, schedule,
timezone and enabled choice. Paused jobs have no next due time. Changing a
paused schedule preserves pause; resume computes a future occurrence from
the saved schedule and timezone. Expired one-shots require an explicit
reschedule. Intervals must fit the scheduler's duration representation.
Sparse updates preserve existing runtime overrides and unrelated fields.
Update, pause, resume and cancel require the caller's observed job revision.
Original user mutations serialize on Agent then job and compare the live
revision at persistence; they cannot overwrite a newer sweep/update or
resurrect a deleted job.

These tools require exact manual approval and the original Station execution
claim. The original resource transaction rechecks actor, Topic, Turn,
arguments, deadline, claim/fence and revision. Mutation and exact original
Station effect receipt commit atomically; final ToolCall settlement and
continuation remain in ToolDispatch. The receipt includes the actual job,
revision, dedicated conversation and next due time, with the same persisted
timestamp. Valid duplicate delivery recovers that immutable receipt after
later changes or cancellation; revoked/expired authority and inconsistent
receipts refuse. Cancellation follows the original deletion owner: remove the
job and job-scoped run rows, retain its dedicated conversation and admitted
Turns. Pause/cancel do not implicitly stop those Turns. Execution history
reports the original run/Turn identity and pending/running/success/failure;
neither a due timestamp nor successful creation proves the work succeeded.
Complex runtime rules and historical analysis retain Desktop management.

The original due worker serializes with user mutations on Agent then job.
Advancing the due time, retiring a one-shot and persisting its pending run
with the original request bytes/hash commit in one transaction. A bounded
restart scan consumes that request, never the latest edited job prompt.
Before first admission it rechecks the claimed job revision; pause, update
or cancellation prevents an unadmitted occurrence from executing. The
original TurnAdmissionService uses the same transaction for Turn/queue
creation and run association. Each occurrence uses queue-only admission so
it cannot amend another active occurrence. A cancelled Station context
rolls back admission and retains pending work for recovery.

Legacy pending records without an original request can recover an existing
actor-scoped admission by their original conversation/idempotency key; absent
that receipt they report failure rather than inventing input. Corrupt original
requests also refuse execution. Already admitted Turns retain their ordinary
execution lifecycle after pause/update/cancel. Delete-after-run removes a
one-shot only after an actual Turn is associated, inside the same transaction
and at the claimed revision; failed admission retains its failure for readback.
The worker settles bounded pages of actually terminal Turns rather than
polling each run independently or letting active old runs starve terminal
history. Only the latest occurrence updates a job's last-result projection.
Due, pending-recovery and terminal-settlement scans each keep a worker-local
timestamp/ID cursor and inspect at most 32 rows per pass. The cursor advances
after each attempted row even when its original owner or storage is unavailable,
and wraps after the ordered tail. Each cycle fixes its timestamp horizon so
continuous new arrivals cannot postpone retries indefinitely.
Unfinished or repeatedly failing older rows
cannot monopolize the next window. Deleting a boundary row does not shift the
keyset. Cursors are disposable scan hints: they grant no authority, change no
persisted request, and never replace transaction-level ownership/revision checks.

Accepted Knowledge refinement (`MCA-D15K`):

- Station owns an actor-scoped, versioned Knowledge resource descriptor.
- Station-hosted resources reference immutable content/index revisions.
- Device-local resources expose only opaque client resource refs and require
  the selected capability session.
- Turn requests never supply Knowledge locators, policy, or content; context
  assembly consumes only READY Knowledge bindings from the pinned snapshot.

```text
Knowledge source mutation
  -> Station KnowledgeResourceDescriptor revision
  -> immutable Knowledge CapabilityManifest version
  -> AgentCapabilityBinding CAS
  -> CapabilityReadinessSnapshot
  -> ContextLedger source record
  -> provider prompt
```

The descriptor API owns create/update/list/tombstone and returns the manifest
identity published by the mutation. Station content ingestion must complete
and produce a content hash/index revision before readiness becomes `READY`.
Client-local descriptors remain `UNAVAILABLE` until the selected capability
session proves the opaque resource and can execute bounded retrieval.

Forbidden relationships:

- `ExecuteTurnRequest` must not carry Knowledge source, path, URL, policy, or
  content.
- Web/desktop-rust must not infer Knowledge readiness from a selected file,
  stored label, or legacy Agent JSON.
- Station retrieval must not open a client-local path or fetch a mutable URL at
  turn time.
- Package import must not create the Agent until all portable descriptors and
  manifest versions resolve; unresolved local refs return a dependency plan.

ToolCall side-effect protocol:

1. Station commits one decision and one execution claim.
2. Executor durably records a fenced `PREPARED` receipt before side effects.
3. Externally idempotent tools use `tool_call_id` as the idempotency key.
4. Executor records `APPLIED` and reports the unique result.
5. If a non-idempotent tool crashes after `PREPARED`, state becomes
   `UNKNOWN_SIDE_EFFECT`; automatic redispatch/takeover is forbidden.
6. Cancel/revoke/delete linearizes against `dispatch_committed_at`; old-fence
   reports are audit-only except scoped cleanup acknowledgement.

## 21. MCP And Connector Operation Semantics

MCP Server create, update, refresh, enable/disable, and delete are represented
by idempotent Station-owned `McpServerCommand` revisions. The declared
execution owner performs discovery, and Station publishes the resulting
per-Tool manifests. MCP does not use `CapabilityOperation`.

Conversation management uses `mcp_list`, `mcp_get`, `mcp_create`,
`mcp_update`, `mcp_refresh`, and `mcp_delete` from the authored builtin
catalog, composed with this same service. Mutations default to manual approval.
The exact prepared Station ToolCall is checked before any live probe or receipt
recovery and again inside the original configuration transaction. Public model
arguments cannot supply executor secrets or client discovery declarations.
Updates preserve those declarations at the observed source revision. Client
discovery and invocation remain with the original client executor.

Refresh commands hash the original refresh request and retain an immutable
result under the original `McpServerCommand` owner. Retry after later updates
or deletion returns that result without probing or republishing old manifests.
Update and delete compare both revision and live-head state at the final write;
an explicit server ID never falls back to another server with a matching name.
The head, revision and command receipt use the same committed timestamps.

Tool inventories paginate the existing owner query (default 20, maximum 100)
and carry `nextPage` in tool metadata. Tool output is capped at 256 KiB.
Unreportable mutation results fail inside the original transaction rather than
committing a revision whose successful receipt cannot be returned.

Connector connect, reconnect, cancel, and cleanup remain Station-owned
`CapabilityOperation` records executed by their declared owner.

Turn-time invocation for both MCP and Connector tools is a canonical
`ToolCall` pinned to manifest/binding/readiness snapshots. This keeps config or
connection idempotency separate from exactly-once model tool execution.

Rules:

- MCP command idempotency prevents duplicate Server revisions;
- Connector operation idempotency covers connect/reconnect/cancel/cleanup;
  ToolCall ID covers turn-time invoke;
- owner changes create a new MCP Server revision while admitted ToolCalls keep
  their pinned revision and owner;
- process/port/secret cleanup is owned by the declared execution owner;
- terminal result is not inferred from process exit or Web state;
- Desktop-owned MCP execution requires the pinned device/session/lease fence;
  Station-owned MCP remains independent of client connectivity;
- actor/owner/revision/payload mismatch always rejects;
- first committed ToolCall result/timeout fence wins;
- late old-fence receipts are audit-only.

MCP configuration flow:

```text
Desktop/Web mutation
  -> Station McpServer revision (sanitized config + secret refs)
  -> owner-local secret material write
  -> owner-local discovery
  -> Station per-Tool CapabilityManifest publication
  -> Agent binding/readiness
```

The Desktop runtime must not submit a private MCP tool inventory with a Turn.
The Station manifest registry is the only source of provider-visible MCP Tool
names and schemas.

Connector OAuth connection remains owned by the OAuth subsystem.
`ConnectorResourceManifest` maps an authorized resource and scopes to versioned
tool manifests. Agent binding never stores OAuth tokens.

## 22. Fenced Client Tool Execution

This section contains the accepted `MCA-D19` core and accepted `MCA-D19A`
receipt-recovery amendment. G1-C remains blocked until D19A is represented in
proto and implemented in Station.

The authoritative device-local execution path is:

```text
Station creates one ToolBatch for one provider response
  -> ToolCall policy/decision transaction
  -> execution claim + targeted outbox envelope
  -> selected client capability kernel
  -> durable PREPARED receipt
  -> local side effect
  -> APPLIED / FAILED / RECONCILED_UNKNOWN result
  -> Station result transaction
  -> all batch members APPLIED
  -> unique batch continuation transaction
  -> next model step
```

Ownership:

- Station owns policy, decision revision, execution claim, dispatch identity,
  result acceptance, and turn continuation.
- Desktop Rust owns envelope validation, opaque resource resolution, local
  permission enforcement, durable receipt attempts, and device-local execution.
- Desktop Web owns only user decision intent and the projection rendered by
  ToolCallCard/AgentProfile.
- `toolRuntime` is the sole Web projection owner. It cannot classify policy,
  claim execution, invoke Rust, or continue a turn.

Delivery is targeted to one authenticated capability session/device and is
at-least-once. The envelope binds decision ID/revision, claim/lease/fence,
dispatch sequence, payload hash, execution deadline, capability schema,
Station-resolved replay policy, bounded arguments, and opaque resource
references. The client rejects any stale, mismatched, expired, untargeted, or
unfenced envelope before side effects.

The client binds the validated `execution_deadline` once to the admitted
execution's monotonic clock before waiting on receipts or resources. MCP
initialization, initialized notification, tool request, and response consume
that one remaining budget across stdio, HTTP, and SSE. The short connection
probe timeout does not limit an admitted tool call. Cancellation or expiry
stops and reaps the owned process tree and joins its pipe workers, or drops
the owned HTTP exchange; neither path retries the tool action.

MCA-D19A separates three authorities:

1. **Execution authority** exists only while the targeted capability lease and
   `execution_deadline` are valid. It permits entering `PREPARED` and starting
   the side effect.
2. **Terminal receipt authority** exists after a matching `PREPARED` row and
   until `reconciliation_deadline`. It can report only
   `APPLIED|FAILED|RECONCILED_UNKNOWN`; it cannot start or repeat work.
3. **Continuation authority** remains Station-only and is never restored by a
   client receipt or recovery credential.

Before dispatch, Station persists a single-purpose
`ReceiptRecoveryCredential` record and includes its opaque ID, nonce,
device-signing-key ID, scope hash, and expiry in the envelope. The record is
bound to actor, device, ToolCall, request, claim, fence, payload hash, replay
policy, and reconciliation deadline. The first accepted terminal receipt binds
its `result_id` through the nonce/result CAS. The credential is not a bearer
execution token.

Station computes the execution `payload_hash` over deterministic request bytes
with both `payload_hash` and `recovery_credential` absent. It then derives the
credential `scope_hash` from that payload hash and the persisted authority
tuple. This two-stage construction is canonical across Station and Rust and
forbids a self-referential envelope hash.
Recovery authenticates the device through an Ed25519 signature from the bound
verified key over deterministic protobuf bytes with the domain separator
`peers-touch/agent/tool-receipt-recovery/v1`. Station loads actor/device identity
from the persisted credential and resolves the current verified key itself;
request/header identity is never trusted.
The original DeviceStore resolves that key through the receipt's active
authority transaction, with a read lock retained until settlement commits.
It rejects a non-transaction handle or a different authority connection pool.
It must not reacquire the shared Station pool from inside that transaction:
the SQLite runtime intentionally provides one connection. Revoked, rotated,
unverified and malformed keys still reject before result or nonce mutation.

The recovery nonce is consumed by compare-and-swap on the first valid terminal
receipt digest. Replaying the same credential, nonce, and digest returns the
original acknowledgement; another digest conflicts. Revoking the capability
lease does not invalidate settlement for already-PREPARED work, but revoking or
rotating the bound device trust key does. Missing, expired, mismatched, or
invalidly signed recovery evidence settles the ToolCall as
`UNKNOWN_SIDE_EFFECT` after the reconciliation deadline and never redispatches
it.

Desktop uses the same receipt ledger and fenced recovery scope during startup
and live redelivery. When receipt acceptance succeeds but original artifact
upload fails, the terminal receipt remains durable and the pull cursor does not
advance. Before applying current execution-lease checks to that redelivery, the
worker requires an identical full envelope and Station identity in the ledger,
and a terminal `APPLIED|FAILED|RECONCILED_UNKNOWN` result. It then reports that
original result through signed recovery using the current actor/device identity
and the original request, lease revision, fence and deadlines. Recovery runs in
the existing owned execution thread, so upload does not block the supervisor's
renewal and cancellation polling. Missing or PREPARED records still require
current execution authority. Recovery never executes a tool or changes the
original result, and advances the cursor only after submission and upload succeed.
Original upload recovery reuses each already-linked, scope-verified Station
copy for both images and tool-source artifacts. A partial multi-artifact upload
must not create a replacement object for an immutable artifact that already
completed. Only still-unlinked originals enter the existing upload path;
ordinary mutable workspace files retain their original upload behavior.

Replay policy is Station-resolved from the pinned capability manifest and
readiness snapshot:

- `NO_REPLAY_AFTER_PREPARED`: restart does not execute again and submits
  `RECONCILED_UNKNOWN`.
- `REPLAY_WITH_EXTERNAL_IDEMPOTENCY`: the envelope carries a non-empty
  `external_idempotency_key`; the executor must pass that exact key to the
  external system on every attempt.

Clients cannot advertise or upgrade replay policy in a receipt.

Capability leases have explicit register, renew, and revoke semantics. Renewal
registration accepts a capability advertisement only; Station derives
actor/device and issues lease/session identity, revision, and bounded expiry.
Renewal is an actor/device/session-bound CAS that advances lease revision and
expiry without changing capability-set hash or device signing key. A changed
capability set or key requires a new session. Station policy caps every renewal
TTL. Revoke and expiry stop pulls, new dispatch, and pre-PREPARED execution
immediately. Logout, Station switch, and worker shutdown request revoke;
Station TTL remains the fail-closed owner when the client disappears.

Desktop Rust owns an encrypted actor/device-scoped resource-ref registry. Each
entry binds opaque ref ID, capability, permission grant, integrity metadata,
and expiry to a local path or native handle. Station and Web receive only the
opaque ref and bounded metadata. Entries needed for an idempotent PREPARED
replay remain available through the reconciliation deadline; terminal
settlement or expiry schedules local deletion.

### 22.1 Station-Authorized Restart Takeover

A persisted receipt is evidence, not execution authority. On restart, Desktop
may use its recovery credential only to report a terminal receipt. It must not
execute an externally idempotent PREPARED request until Station emits a newly
fenced envelope under a current authenticated capability lease.

After a complete, successful Direct ToolBatch, the continuation may dispatch a
new tool through the current declaration of the same device. The capability
dispatch owner compares the original signing key, platform, capability-set hash
and exact opaque workspace grants with the newest live declaration. Logout,
Station switch, administrative/key revocation, a changed scope, an unavailable
parent actor session, or any unresolved/unknown original result denies this
selection. It never searches older declarations for withdrawn authority.
The attempt retains its original readiness snapshot and binding revisions;
continuation assembly records the selected current session in its execution
config, and the new ToolBatch transaction repeats the same scope check.
Original calls, receipts, arguments and dispatch fences remain immutable.

Applying a pending Turn direction requires all original READY capability
bindings and manifests to remain active at their pinned revisions. The original
direction dispatch transaction revalidates and holds those authority rows
before committing input, applied events, provider fence and budget. An
equivalent restarted device may still be selected by the continuation session
owner. Receipt-only continuation retains its authority-contraction contract;
withdrawn authority cannot consume a new direction or add it to history.

For a ToolCall whose pinned policy is
`REPLAY_WITH_EXTERNAL_IDEMPOTENCY`, Station may CAS-take over the PREPARED
attempt while the original execution deadline remains live. The transaction:

1. verifies the current lease matches actor, device, signing key, capability,
   and schema;
2. keeps the ToolCall, decision, execution claim, bounded arguments, and exact
   external idempotency key immutable;
3. increments the fence and binds the new lease/session/revision;
4. creates a new request ID, dispatch sequence, payload hash, targeted outbox
   row, and recovery credential;
5. invalidates the previous recovery credential so old-fence terminal
   submissions are audit-only rejects.

Desktop consumes the takeover through the ordinary signed pull path and treats
it as a new fenced receipt attempt. It does not infer takeover from local
storage. The execution deadline is never extended. If no eligible lease exists
before that deadline, the capability is non-idempotent, or opaque resources
would require an undefined cross-session rebind, Station does not redispatch
and the existing reconciliation path settles `UNKNOWN_SIDE_EFFECT`.

This contract is accepted as `MCA-D19C`.

### 22.2 Device-Possession Boundary

Accepted MCA-D19B closes the normal-path device-authentication gap. Actor JWT proves the
actor only. `X-Device-ID` is routing metadata and a consistency assertion; it
is never device authority.

Every capability control-plane request that can register, renew, revoke, pull,
or submit an active-lease receipt carries a `ClientCapabilityCommandProof`
signed by the current verified actor-device Ed25519 key. Station constructs the
canonical signing payload from:

- a command-specific domain separator;
- authenticated actor PTID;
- device ID resolved from the request/lease and required to equal the header;
- command ID;
- deterministic request-body hash with the proof absent;
- 256-bit nonce;
- issued-at timestamp.

Station resolves the signing key from its verified device registry. It rejects
unknown, unverified, rotated, or revoked keys, clock skew beyond 60 seconds,
nonce reuse with a different digest, actor/device/header mismatch, and any body
hash or signature mismatch before lease lookup, outbox pull, or receipt
mutation.

A durable command ledger keys `(actor_id, device_id, signing_key_id, nonce)`.
The first valid write command binds command ID and body digest. An identical
retry reconstructs the same durable response; a different command or digest is
a typed conflict. Pull is read-only and may re-read from the same
`after_sequence`, but nonce reuse with a different digest still rejects.
Command-ledger retention covers the longer of lease expiry and the configured
anti-replay window, followed by bounded cleanup.

Registration signs the capability advertisement itself. Renewal and revoke
sign the lease identity and expected revision. Pull signs session, device,
cursor, and limit. Active-lease receipt submission signs the entire receipt.
Late terminal recovery uses a dedicated recovery-receipt endpoint and its
narrower D19A proof. That endpoint does not require a still-valid actor JWT
after logout: Station loads actor/device/key identity only from the persisted
credential scope and verifies the current unrevoked device key. It ignores
header identity. The active and recovery endpoints share one terminal-result
CAS but cannot fall back to each other's proof mode.

Current v1 policy bounds are a five-minute capability lease, two-minute default
execution deadline, ten-minute reconciliation window after execution deadline,
and 60-second command-proof clock skew. Station owns all four values.

Forbidden:

- treating an actor JWT as proof of a particular device;
- treating `X-Device-ID`, `capability_session_id`, or `lease_id` as a bearer
  device credential;
- accepting an unsigned capability advertisement, pull, lease mutation, or
  active receipt;
- allowing generic command proof to replace recovery scope/nonce after lease
  loss or execution-deadline expiry;
- requiring a live actor JWT for credential-bound terminal recovery, or
  accepting JWT/header identity as recovery authority;
- logging proof signatures, nonces, or canonical signing bytes.

Receipt and continuation rules:

1. Rust records `PREPARED` durably before the side effect.
2. Identical duplicate delivery returns the existing receipt or terminal
   result without executing again.
3. A mismatched payload under an existing request/fence is a typed conflict.
4. Lease takeover increments the fence. Old-fence business results are audit
   only.
5. A non-idempotent crash after `PREPARED` becomes
   `UNKNOWN_SIDE_EFFECT`; automatic redispatch is forbidden.
6. Each terminal result carries an immutable `result_id` and is unique by
   `(tool_call_id, result_id)`; one ToolCall accepts at most one terminal
   result.
7. All ToolCalls parsed from one provider response share a Station-issued
   `tool_batch_id`. The final `APPLIED` result transaction creates exactly one
   continuation keyed by `(turn_id, attempt_id, tool_batch_id)` only when every
   batch member is `APPLIED`. Result, batch settlement, continuation, and the
   recovery credential's acknowledgement commit or roll back together.
   `ready_for_continuation` records successful tool settlement; it does not
   mean an existing continuation needs to be enqueued again. Recovery selects
   only batches without that unique tuple, regardless of the continuation's
   status, and repairs at most 100 gaps per pass with `SKIP LOCKED`. An idle
   pass is one read without historical row locks. The explicit acceptance
   result-before-continuation barrier alone may defer transactional creation
   to exercise the existing recovery path. Its external wait holds no batch
   locks; recovery rechecks readiness after release so cancellation cannot be
   blocked or followed by a new continuation.
8. A batch containing denial, expiry, cancellation, failure, or unknown side
   effect creates no automatic continuation. Continuing without that tool is a
   new explicit recovery command.
    Desktop submits this intent in the original tool-decision command, with
    owned Topic, Turn, source attempt and Topic version. ToolDispatch locks the
    Turn before the decision; RevisionService admits a new attempt in that same
    transaction. Denial, original-ID tool feedback, revision event, pinned
    recovery snapshot, Topic CAS, new continuation and acknowledgement commit
    together. The source batch stays blocked; its old continuation tuple stays
    unchanged. Only denied members and members with real APPLIED receipts may
    supply this recovery. Unsettled members, unknown effects, cancellation,
    queued work, stale lineage, budget exhaustion and revoked authority reject
    the entire command.
    The worker consumes original context and feedback using its existing lease
    and provider-emission fence. The new attempt excludes the denied tool names
    and capabilities both from definitions and before proposal persistence.
    Pending directions at the original boundary follow the new attempt
    atomically. No composer input or hidden user message participates. An older
    server without the typed recovery acknowledgement cannot report success.
    The original reading owner retains source events through the committed
    recovery snapshot's integrity-checked attempt chain. Its authorized replay
    snapshot names those sources and counts their original sequences; it never
    creates a replacement tool call. Active status, terminal closure and final
    text remain fenced to the new attempt. Ordinary Retry excludes old events.
9. Replayed result submission returns the original acknowledgement and cannot
   append another model continuation.
10. A Station worker claims the continuation with a durable lease. Restart
    reclaims only work that is known not to have emitted a provider request, or
    work whose provider supports the same continuation idempotency identity.
    Ambiguous post-emission crashes become `reconciliation_required`.
11. A terminal receipt after lease revoke or `execution_deadline` is accepted
    only for a matching pre-deadline `PREPARED` row, valid recovery proof, and
    unexpired `reconciliation_deadline`.
12. Recovery proof never authorizes `PREPARED`, resource resolution for new
    work, lease renewal, another dispatch, or continuation.
13. A late valid `APPLIED` receipt records the side-effect fact, but cannot
    reopen a cancelled/expired Turn or a blocked ToolBatch.

Forbidden relationships:

- Web -> direct native tool execution.
- Web -> execution claim or result submission.
- Rust -> approval decision mutation.
- Station turn loop -> direct device-local side effect.
- Portable request/result -> arbitrary local filesystem path.
- Result endpoint -> persistence without canonical turn continuation.
- One ToolCall result -> one independent model continuation inside a
  multi-ToolCall provider response.
- Restart -> blind provider continuation replay after an ambiguous emission.
- Client receipt -> replay-policy selection or external-idempotency key change.
- Recovery credential -> new execution, lease restoration, or capability
  discovery.
- Station/Web -> resolution or persistence of a raw local path/native handle.

The typed fields and state transitions are defined in `data-model.md §8.9`.

### 22.3 Conditional Runtime Proof Boundary

MCA-D19D separates product advertisement from implementation registration:

```text
provider/runtime catalog registration
  -> Station effective profile evaluation
  -> explicit runtime advertisement state
  -> readiness projection
  -> client selector projection
```

Only the Station effective snapshot may claim that a runtime is advertised or
ready. Catalog records, provider protocol metadata, Desktop binaries, and local
configuration are inputs, not product advertisement.

Production proof uses two read-only authorities:

- Station owns the actor-scoped effective runtime advertisement/readiness
  snapshot and monotonic counters for runtime bindings, external sessions, and
  workspaces.
- Desktop Rust owns boot-scoped monotonic counters for local process starts,
  runtime-home creation, external-session opening, and workspace creation.

Snapshots carry owner identity, profile/readiness revision, observation time,
and monotonic counter epoch. They expose no local paths, commands, PIDs,
credentials, or reset operation. Acceptance compares before/after snapshots
only when all identities and revisions are unchanged; restart, counter
regression, missing owner, or unknown state fails closed.

For Desktop non-advertisement, receiver DOM, Station snapshot, and Desktop
activity snapshot must agree. For Browser, an isolated Browser lifecycle
provides receiver DOM and the same Station snapshot; Browser cannot claim a
Desktop-local counter as its own. Any correlated Desktop dispatch or Station
counter increase fails the Browser cell.

Forbidden:

- deriving readiness from provider/model list presence or absence;
- treating a missing row as `NOT_ADVERTISED`;
- resetting counters for an Acceptance run;
- exposing an Acceptance-only endpoint or instrumentation branch;
- using TurnTrace alone as process/runtime-home/session/workspace evidence;
- promoting P12/CLI because the proof contract exists.

### 22.4 Client Permission Denial Boundary

MCA-D27 makes permission denial a signed capability-lease fact:

```text
client permission owner
  -> ClientCapability(permission_kind, permission)
  -> signed capability advertisement
  -> Station lease/hash/readiness
  -> pre-dispatch CLIENT_PERMISSION_DENIED
  -> receiver recovery action
  -> Agent Profile capability detail
```

The client kernel owns permission inspection and the mapping from a local
capability to the closed proto permission kind. Station validates and persists
the pair but never infers it from a capability ID. A selected denied
capability is terminally rejected before ToolCall persistence, provider
continuation, client pull, or local side effect.

Desktop and Browser render the same Station-owned typed error. Browser keeps
its own zero-capability session under MCA-D19E and may observe a denial from a
separately selected Desktop executor. The recovery action opens the in-product
capability detail; it does not remotely open operating-system settings, grant
permission, or automatically retry.

Forbidden:

- advertising every capability as granted without consulting its permission
  owner;
- deriving permission kind from capability ID in Station or Web;
- emitting `CLIENT_PERMISSION_DENIED` for an absent capability, promptable
  permission, unavailable executor, or expired lease;
- creating a ToolCall, receipt, provider continuation, or local execution for
  a known denied permission;
- adding a Browser-local capability solely to satisfy formal evidence;
- allowing an Acceptance fixture to write the terminal Turn/error directly.

## 23. Evaluation Authority

Station Evaluation Service owns benchmark, dataset, test case, run, case
attempt/result, target Agent/runtime/config snapshot, cancellation, and metrics.
Evaluation invokes the canonical Turn kernel with an evaluation context; it
does not bypass admission, tool policy, trace, or actor isolation.

Run semantics:

- create allocates a durable run in `pending`;
- start transitions to `running` and schedules bounded case attempts;
- cancel transitions through `cancelling` to authoritative `cancelled`, or to
  typed `partial` when cancellation/cleanup acknowledgement misses its deadline;
- retry creates a child run containing selected failed/incomplete cases and
  never transitions or overwrites the terminal parent;
- final metrics derive only from terminal case results;
- restart/readback reconstructs the same state from Station.

## 24. V2 Architecture Gates

| Gate | Architecture assertion |
|---|---|
| `agent-v2-home-command-center-e2e` | Home projection revision, duplicate Chat/Task submission idempotency, stale/partial/restart recovery, actor/account isolation |
| `agent-v2-capability-binding-e2e` | One manifest/binding/readiness source; expected-version conflict; incompatible/stale requests reject before execution; manifest/Agent deletion behavior |
| `agent-mcp-dual-runtime-source` | Station-owned MCP config, per-Tool manifests, explicit owner routing, standard stdio framing, and removal of the generic Desktop-only dispatch path |
| `agent-v2-connector-invocation-e2e` | OAuth resource→manifest→binding→turn result, scope/version expiry, disconnect/resource removal, actor isolation |
| `agent-v2-governed-tool-loop-e2e` | Unique decision/claim/result, PREPARED/APPLIED crash points, signed one-time recovery, idempotent replay or UNKNOWN_SIDE_EFFECT, lease renew/revoke, timeout/cancel/revoke and replay equality |
| `agent-v2-evaluation-lab-e2e` | Durable run/case attempt/result/metrics, duplicate scheduler/mutation idempotency, cancel propagation/ack, retry uniqueness, restart, deletion/retention and actor isolation |
| `agent-marketplace-catalog-e2e` | Default signed source, verified sync, cursor pagination, browse/detail, Agent/Skill/MCP install and authority readback, high-risk confirmation, revocation, uninstall, and cleanup |

All gates fail closed when receiver DOM, Station readback, or required runtime
evidence is missing.

### 24.1 Mandatory Race And Revocation Cells

| Race/revocation | Deterministic barrier | Required oracle |
|---|---|---|
| MCP lease takeover vs old result | Pause after PREPARED and after lease expiry | New fence accepts no old business result; old cleanup-only receipt allowed; side-effect count <=1; unknown side effect blocks repeat |
| Cleanup lease expiry vs settlement | Pause in `settling_cleanup`, expire cleanup lease | Same-scope cleanup takeover increments cleanup fence; old cleanup rejected; deadline yields `cleanup_failed`, never hangs |
| Capability cancel vs result | Pause before each fence CAS | Winner is deterministic by committed fence; every ordering settles cleanup exactly once |
| Capability timeout vs reconnect | Pause before timeout fence and reconnect CAS | Timeout-first never returns running; reconnect-first still respects deadline/cleanup |
| Device revoke vs ToolCall | Pause before/after outbox commit and PREPARED/APPLIED; revoke session and optionally trust key | Before dispatch: 0 side effects; after dispatch: APPLIED/cancelled/UNKNOWN only; recovery credential scope/expiry/nonce/signature enforced; APPLIED CAS globally unique |
| Execution deadline vs terminal receipt | Persist PREPARED before execution deadline; submit terminal receipt before/after each deadline | No new side effect starts after execution deadline; valid signed terminal recovery may settle before reconciliation deadline; later or invalid proof becomes UNKNOWN without continuation |
| Lease renew/revoke vs outbox pull | Pause before renew/revoke CAS and request claim | Only the committed lease revision may pull; revoke-first yields zero new execution; renew-first does not change capability-set hash or signing key |
| Recovery nonce replay vs terminal conflict | Pause after signature verification and before nonce/result CAS; submit identical and conflicting digests concurrently | One digest consumes the nonce and commits at most one terminal result; identical replay returns original ack; conflicting digest rejects |
| Actor JWT plus forged device header | Use actor-valid JWT with another enrolled device ID; omit or forge command proof across register/pull/renew/revoke/receipt | Every command rejects before lease/outbox/result mutation; the real device remains unaffected |
| Capability command replay | Replay identical signed command, then reuse nonce with changed cursor/revision/body | Identical write returns the same durable outcome; same read may re-read the same cursor; changed digest rejects with no mutation |
| Device key revoke vs active capability command | Pause after key resolution and revoke before command-ledger CAS | Revoked-key command rejects; no lease revision, pull claim, or receipt mutation commits |
| OAuth disconnect vs Connector invoke | Pause around connection-revision/outbox commit; inject provider revoke reject/timeout | Disconnect-first: 0 dispatch; dispatch-first: pinned revision may finish; local stays disabled when provider revoke unconfirmed; retries reuse idempotency key |
| Manifest/binding delete vs active ToolCall | Pause before/after dispatch commit | New admission count 0; prior claim either settles or explicitly cancels; historical snapshots unchanged |
| Evaluation duplicate scheduler | Pause after scheduler claim and Turn create | One attempt, one Turn, one result; duplicate returns existing IDs |
| Evaluation cancel vs case completion | Pause before cancel-intent/completion CAS; drop one cancellation ACK and advance deadline | Cancel-intent-first blocks completion; completion-first freezes metrics; missing ACK yields bounded partial/CANCEL_ACK_TIMEOUT, never hangs |
| Evaluation retry vs metrics | Pause after parent terminal transaction and child creation | Parent status/metrics/revision unchanged; child has new ID and exact source attempt/result lineage |
| Home duplicate Chat/Task submit | Pause after idempotency claim and object creation | Same payload returns original IDs with count 1; mismatch returns conflict |

Each corresponding Gate must inject both orderings of the race and prove
Station state, executor side-effect count, cleanup outcome, and replay equality.

### 24.2 Formal Evidence Boundary

MCA-D21 requires J01-J06 formal evidence to describe the production path that
actually ran:

```text
matrix tuple
  -> one profile-specific execution
  -> one scenarioExecutionId
  -> matching runtime attestation + applicable role observations
  -> candidate-only run
  -> separate validator
```

The proposal distinguishes Station commands, Station control-plane reads,
Station turns, client capability turns, Station capability turns,
contract-only checks, unavailable runtimes, guards, and non-advertised
runtimes. A profile cannot require an entity its production path does not
create. A composite Journey cannot be relabelled across tuple keys.

The accepted profile, role applicability, identity, and failure contracts are
defined in:

`proposals/20260918-mca-d21-runtime-truthful-formal-evidence.md`.

### 24.3 Capability Scenario Control Plane

MCA-D22 adds the missing deterministic setup boundary for the J02 formal
candidate:

```text
Acceptance provisioner
  -> Station scenario setup/barrier/cleanup
  -> canonical capability API mutation/read
  -> Desktop or Browser receiver observation
  -> tuple adapter
```

The scenario controller is disabled outside an explicitly enabled Acceptance
environment. It may seed actor-scoped manifests, bindings, source failures,
runtime facts, and deterministic barriers, but it cannot emit assertions,
evidence roles, candidate artifacts, or pass status. Product facts always come
from the canonical Station capability services and normal client projections.

The six catalog/binding errors use the existing Model enums as stable product
semantics with localized keys and bounded safe details. The six taxonomy cells
remain independent: `pending` is a client command state, while `known`,
`degraded`, `unavailable`, `unknown`, and `blocked` are derived from Station
authority. The AS-10 fixture includes a secondary actor and distinct device
sessions without changing the candidate's primary actor identity.

No generic production manifest-registration route is added. The complete
contract is defined in:

`proposals/20260918-mca-d22-capability-scenario-control-plane.md`.

### 24.4 Capability Operation Scenario Control Plane

MCA-D23 extends the same MCA-D22 controller across the reviewed J03-J05
families. It coordinates only run-scoped setup, allowlisted barriers,
executor/provider lifecycle actions, deterministic fixture time, and cleanup.
Canonical ToolDispatch, client executor, MCP manager, Connector, receipt,
recovery, and Turn services remain the only product-state writers.

The controller supports:

- `CR-00` through `CR-06` at their exact decision, claim/outbox,
  PREPARED/effect/APPLIED, result, and continuation boundaries;
- both orderings of `R-01` through `R-07` where assigned to J03-J05;
- canonical `ERR-O01` through `ERR-O08`, `REPLAY-O07I`, and
  `ERR-CON01` through `ERR-CON04` outcomes;
- Desktop-local, Station-executor, Browser-unavailable, Mobile-unavailable,
  and Mobile-contract profiles without fabricated leases or runtime entities.

The declared executor owns MCP process, port, secret, effect, and cleanup
facts. Desktop Rust owns those facts only for `CLIENT_CAPABILITY`; Station MCP
runtime owns them for `STATION`. Station owns MCP config/tool manifests,
Connector manifests, bindings, readiness, ToolCall, decision, result, and
replay truth. Provider fixture control is restricted to reviewed
success/reject/timeout classes and never accepts or returns credentials.
Release builds do not register Desktop executor hooks.

The complete contract is defined in:

`proposals/20260919-mca-d23-governed-tool-scenario-control-plane.md`.

MCA-D25 refines the J03 evidence boundary without changing its 86 tuples.
Rows are split by whether execution reached an executor. Pre-execution
rejection/cancellation tuples retain canonical Turn and ToolCall readback,
require zero-execution proof, and mark executor receipts not applicable.
Executed tuples continue to require real Desktop Rust or Station-owned
receipts. J03 `ERR-O06` proves ToolCall receipt-recovery credential expiry;
the CapabilityOperation cleanup-lease interpretation remains exclusive to
J04.

MCA-D26 applies the same runtime-truth rule to J05. Executed Connector tuples
use the OAuth-owning client capability session on Desktop and Browser.
`ERR-CON01` through `ERR-CON04`, `R-06/A`, and `R-07/A` terminate before
dispatch, use `station_turn`, and require explicit zero-execution evidence.
Station never receives OAuth credentials, and a client executor is never
represented as a Station executor.

### 24.5 Evaluation Scenario Control Plane

MCA-D24 extends the same controller to J06. The controller may pause reviewed
Evaluation scheduler, cancellation, completion, retry, and metrics boundaries,
deliver reviewed duplicate commands, suppress one scoped cancellation
acknowledgement, advance a run-scoped fixture clock to a named milestone, and
request actual runtime restart.

Evaluation Service, worker, repository, and Turn Service remain the only
owners of runs, attempts, results, events, cancellation, child retries,
metrics, and typed errors. The controller cannot write those records or choose
a race winner.

Required deterministic coverage includes both orderings of `R-08`, `R-09`,
and `R-10`, canonical `ERR-E01` through `ERR-E05`, actual Station restart for
`AS-14`, distinct Desktop/Browser Station-turn lineages, and one independent
Mobile contract execution.

The complete contract is defined in:

`proposals/20260919-mca-d24-evaluation-scenario-control-plane.md`.

## 25. Trusted Package Catalog

The X3 package catalog is an external discovery input, not an installed-state
authority and not a hosted marketplace.

```text
Pinned trust root + explicit transport
  -> official_station | user_pinned_github
  -> signed peers.package-catalog.v1 envelope
  -> Desktop Rust signature/schema/hash verification
  -> derived trust + scan + risk + install policy
  -> cursor-paginated Desktop projection
  -> authority-specific install
       Agent package -> Station atomic package import -> Station readback
       Skill         -> Station install/scan         -> Station readback
       MCP           -> Station MCP service          -> Station readback
  -> projection ledger reconciliation
```

The built-in Peers source carries a pinned Ed25519 public key and an embedded
last-known signed snapshot. It is available to every new profile before first
network sync. MCA-D20A makes its transport an authenticated Station read-only
endpoint that serves the exact publisher-signed envelope; Station neither
signs nor classifies it. User-pinned sources retain explicit public GitHub
repository, branch, and fixed manifest-path semantics. A repository URL is
never fetched directly as JSON.

The sole manually maintained official envelope lives under
`packages/agent-catalog`. Desktop embeds that asset for first use; Station
serves a deterministic generated byte projection. Source validation fails if a
second manually maintained copy appears or the generated projection drifts.
The verifier accepts only bounded version-1 envelopes signed by the pinned key
and matching the registered source and publisher.

Catalog package state is:

```text
verified -> installable | confirmation_required | revoked | blocked
```

- `installable`: verified source, valid artifact hash/schema, passing scan, and
  low/medium policy.
- `confirmation_required`: same guarantees, but derived high risk.
- `revoked`: a valid signed snapshot revokes the package or source.
- `blocked`: signature, schema, identity, hash, encoding, or scan validation
  failed.

Revocation blocks new install/update. Existing installed snapshots remain
visible with a revocation warning until the user explicitly uninstalls them.
The catalog ledger never reports installed state without successful target
authority readback.

Allowed:

- last-known verified snapshot during a visible network-sync failure;
- authenticated Station distribution of exact official signed bytes;
- user-pinned sources with explicit publisher/key identity;
- deterministic cursor pagination over one immutable source revision.

Forbidden:

- source-provided trust, risk, scan, or install-policy authority;
- accepting a signing key from the same envelope it verifies;
- treating Station authentication or transport digest as publisher trust;
- private-repository credentials in Desktop, Station, profile, or evidence;
- arbitrary URL-to-JSON sync or ignored repository branch fields;
- embedded-byte fallback reported as fresh synchronization;
- local-ledger-only Agent, Skill, or MCP installation success;
- silent installation of high-risk or revoked packages;
- silent deletion of installed user resources after source revocation.

## 26. Mobile Original Tool Viewing

Mobile consumes the original ordered Turn reader. One recorded ToolCall and its
same-attempt ToolResult project to one operation row; source Conversation, Turn,
attempt, call and event sequences remain attached. A completed assistant cannot
settle an unresolved call. Retained recovery-source calls keep their identities,
and another attempt's result cannot settle them.

File reads use the original bounded content receipt. Writes and patches use
the original `unified_diff` and full `diff_stats`; absent full-file snapshots
must not become invented before/after content. A multi-file patch keeps each
original applied, failed or not-applied state. Public process details and export
consume this same projection. Display bounds never rewrite the cached original
event or split the accepted JSON before parsing.

Browser details show recorded observation text, tab and generation. They do not
create a live page, expose cookies or transfer control. Screenshots remain
original exact-version artifacts. Terminal start/read/wait/stop results show
their original session locator and bounded output chunk; completing a tool call
does not declare its background process exited.

An exact `session_id` on the existing Browser/Terminal list request reads at most
one original metadata row. The query checks the authenticated actor, original
Conversation and session together, including current Conversation readability.
Archived history is readable; deleted, detached and foreign sessions are not.
The existing Desktop inventory remains its original contract; Mobile cannot
request an unbounded inventory through its native operation allowlist.

Mobile's session-owned viewer retains one selected read, aborts it on close,
selection/account replacement and lifecycle pause, and rejects late results.
Desktop terminal output remains on its original device. Sandbox output uses
the original PTY read route with the Conversation fence, exact cursor and a
16 KiB mobile page; the service rejects requests above 64 KiB and malformed
or oversized provisioner responses. A following read replaces that page.
Persisted Browser/Terminal metadata is last-reported state, not live readiness.
No Mobile browser-control, PTY-write, process-stop, generic shell or stdio
execution operation is added by this viewing contract.

## 27. Original Platform Profile and Settings Tools

The authored directory exposes `notification_preferences_get` and
`notification_preferences_update` for the authenticated account's original
Notification preference aggregate. A read returns all four effective categories
and their aggregate revision. A change carries that observed revision and
complete boolean values for each selected category; the original ToolCall
preview is the only proposed change, and the manifest requires manual approval.
Neither tool may select another actor, register push credentials or request an
OS permission.

Notification and Agent use separate databases. Agent holds its exact prepared
ToolCall and owning Agent locks while calling the registered Notification
capability with a bounded context. Notification retains its own validation,
aggregate CAS and transactional command receipt. It never writes an Agent
result or continuation. The command key derives from the original ToolCall ID;
the model cannot provide it. Equal actor/key/input returns the immutable
original APPLIED, UNCHANGED or CONFLICT result; changed input conflicts.
The original Notification HTTP update consumes the same optional command key.
The seven-day receipt lifetime exceeds the original ToolCall execution deadline.

Each implemented, externally idempotent Station mutation declares
`with_external_idempotency` in the builtin asset. The original dispatch owner
persists that replay policy and derived key before execution. Recovery checks
current pinned authority and the same approved call before redispatch; it reads
the original Notification receipt after an effect-before-Agent-receipt crash.
Tools without a resource idempotency owner retain their existing no-replay policy. A cancellation cannot
interrupt a committed resource transaction or change its old receipt.
Notification's current snapshot is read separately from an old mutation receipt.
No Notification resource copy, second executor or permission authority exists.
Mobile consumes an admitted same-attempt call/result pair as an invalidation
hint and asks the existing Social/Notification projection owner to read current
settings. It never copies receipt bytes into the settings store. The wake is
session-fenced, deduplicated within the Agent scope and bounded to 128 retained
keys; pause/teardown aborts its scope. Failed reads retain original content and
the existing periodic repair. The receipt does not change the conversation
draft or grant any other platform operation.

Architecture review: accepted owner extension under MA-C14/V15. Source evidence
is the original Notification aggregate CAS and Agent prepared-call/receipt
pipeline. The independent databases rule excludes cross-database atomicity.
Required checks cover exact approval, lost receipt, replay after later changes,
stale revision, invalid patches, actor isolation and failure before resource
commit. Real-model and Android/iOS settings Journeys remain required for product
proof. Message, Social, Applet and mobile OS tool admission remain separate.

### Note Applet operations

The original authored catalog exposes `applet_note_get/list/search` and approved
`applet_note_create/update/delete/restore`. Reads are actor-scoped and bounded
to three original objects per page. Note IDs and monotonic revisions come from
the original Note Applet service; they are not Agent knowledge or Artifact
identifiers. Mutations retain the original prepared ToolCall guard and manual
approval. The model cannot select an actor or command key.

Station resolves the already-mounted Note bundle through its original adapter.
It never creates another Note service or imports Note business rules into Agent.
Note's original HTTP consumers and this internal port share the same resource
transaction, revision CAS and actor/key/request-bound protobuf receipt. Agent
derives the command key from the original ToolCall ID; Note commits its result
atomically with the effect. A lost Agent receipt can therefore recover the
original Note result without another effect. Later Note edits cannot rewrite
that receipt. Current state is read separately.

Update, deletion and restore tools require an exact observed revision and
return an explicit conflict before a stale mutation. Soft-delete returns the
deleted original object and version; restore returns the same Note ID. Foreign,
missing, malformed, unavailable and oversized results cannot become success.
Historical Note receipts do not grant access to another account. Seven-day
resource receipt retention exceeds the original Agent execution deadline;
normal dispatch expiry still prevents late replay.

This is the MA-C14/V15 Applet owner extension. Source tests prove original
resource transactions, approval refusal, exact-version mutation and recovery
after an effect-before-Agent-receipt failure. Real-model and Android/iOS/Desktop
readback Journeys remain required. Other Applet services are not advertised by
these tools.

### Original signed public Social operations

`local_social_public_head/publish/status` use the original mobile public-feed
owner. These are three separately bound, manually approved native capabilities.
The manifest retains CLIENT_CAPABILITY placement on Android/iOS; Desktop and
Station do not obtain a public writer from the definition. Readiness comes
from the original Actor root, enrolled Device signer and retained writer grant,
not an OS permission or another identity. v1's single fixed writer remains
authoritative; a different Device cannot silently take its place.

The supported mutation is exact plain-text PUBLIC creation. Model input cannot
select an Actor, Device, destination URL, private audience or command key.
The head reader verifies the original local signed head; without a local
journal it probes the original Station read before returning the deterministic
initial genesis head. An existing remote feed requires original Social sync
and cannot be reset by the Agent.

Publishing binds the observed sequence/hash and exact text to the original
ToolCall approval. Station persists its derived key and externally idempotent
replay policy before native execution. Original higher-fence takeover remains
the only way to resume PREPARED work after restart. The Social journal checks
the observed head in the same transaction as its signed event, then consumes
the original execution admission before durable intent. Retained actor/key/
payload commands return their immutable signed event even after later original
UI writes; changed input conflicts and a new command cannot bypass a different
pending event.

Native OAuth/visibility/Messaging publication covers the durable signing
boundary. Network waiting never holds those locks and remains bounded by
original Stop, lease expiry and execution budget. Once the signed intent is
retained, original Social owns its submission and retry; Agent cannot allocate
a replacement event. A network failure returns PENDING_SUBMISSION with the
same original command/post locator. COMMITTED requires the original verified
acknowledgement. The status reader verifies the signed journal without
submitting or advancing it. A native callback/deadline failure after the effect
latch remains unobserved in the original capability ledger, never permission
to repeat an effect. Subsequent reads can observe the original pending command.

An admitted same-attempt publish/status result is a deduplicated invalidation
hint for the original Mobile moments projection. It requests that owner's
normal read/recovery, never copies ToolResult bytes into a feed or creates a
new retry timer. The returned Actor and original post/command identity must
match; prose, wrong calls, foreign scopes and malformed results cannot wake it.
Session teardown cancels the original scope and preserves unrelated drafts.

These are MA-C14/V15 owner-local operations, not all Social functionality.
Source checks must cover head CAS, cancellation, actor/writer isolation,
immutable payload conflict, lost-ack reopen, later UI events, corrupt
readback and exact native binding. Real model, original signed HTTP exchange,
painted original Social readback and Android/iOS/Desktop Journeys remain
required for delivery.

### Original encrypted Message operations

`local_message_conversations/read/send/status` are four separately bound,
manually approved native Mobile capabilities. Conversation selection does not
grant message-text access; reading exposes only an approved bounded recent page
to the current model. Existing Direct/Group membership and original redaction
remain authoritative. Model arguments cannot select an Actor, Device, URL,
command key, attachments, edit, reply or a new Conversation.

Sending binds exact Conversation, text and the original observed authority
sequence/hash. Station derives the key from the original ToolCall and retains
its higher-fence restart takeover. Stable command/message IDs derive from that
key and Actor; changed arguments cannot allocate a replacement under the same
key. The original Message outbox retains an additive 32-byte admission-context
digest alongside immutable command bytes, in the same transaction as pending
projection and Direct ratchet or MLS session state. Ordinary UI commands have
an empty digest and are not native Agent replay locators.

Network plan convergence and Direct key bootstrap occur outside OAuth,
foreground, active-engine and send locks. Publication acquires the original
account/foreground/active-engine guard before the send lock, then runs the
shared Direct/MLS preparer with the original atomic store callback. Membership,
authority head, native Stop/expiry/budget and the original effect admission are
checked before durable intent. MLS prepared state installs only after that
commit. This ordering avoids a cycle with original suspend waiting for its
Messaging worker. Single-device Saved Messages retain the original singleton
Direct shape and public-event delivery with no pairwise ciphertext.

The original worker submits/retries the same encrypted command and emits its
normal projection events. The status reader never wakes a replacement send or
advances the authority head. It checks original local/outbox bytes, attempt,
sender and message identity; COMMITTED additionally requires the original
consumed authority event and message projection. COMMITTED is authority
consumption, not recipient delivery. Missing, contradictory or corrupt original
readback fails closed. Lost Agent receipts and later UI edits recover the same
command/message and admission digest. Actual model use, sender/receiver native
painting, offline/reopen and Android/iOS evidence remain required.

### Original platform file operations

`platform_file_list/get/read` resolve the mounted original OSS FileService.
List uses its owner-scoped paging and filters, with at most eight items per
Agent result. Metadata uses the same live actor/expiry/blob-generation check as
the original byte reader. No file row, bucket, credential or grant is created.
Backend paths and storage details never enter model results or errors.

The read command binds the exact original key and observed SHA-256. That digest
identifies content, not a metadata revision or a permission. The original
stream must reach verified EOF before any text page is returned; the adapter
also checks identity, length and digest at its result boundary. Input is capped
at 1 MiB and UTF-8 pages at 16 KiB; the next byte offset preserves code-point
boundaries. Changed, expired, deleted, foreign, non-text, missing or corrupt
bytes fail rather than becoming a successful download. Computer workspace
paths, Agent knowledge and conversation Artifacts retain their own readers.

These three read operations have separate exact-version bindings in the
original directory and dispatch; metadata listing cannot grant content reads.
`platform_file_rename/visibility/delete/restore` require exact manual approval
and the original metadata revision. The original OSS command owner encloses
its existing lifecycle algorithms, quota, blob references and policy version in
one resource transaction, retaining an immutable result under the original
ToolCall-derived command key. Agent records its own separate execution receipt;
a lost Agent receipt recovers the original OSS result without another mutation
or overwriting a later edit. Content SHA-256 cannot authorize these changes.

The original repository advances metadata revision for upload revival, patch,
deletion and restoration; the legacy private-Social reset writer advances the
same column. Tombstones are discoverable only through the explicitly requested
owned `include_deleted` listing, without deleted-byte access. Restore retains
the original configured grace window, quota and blob generation, and verifies
the original stream before commit. Visibility commands support public/private;
they cannot invent a Chat audience. Model results still omit backend locators.

The personal assistant's default bindings cover these exact file tools and the
seven implemented Note tools through the original capability owner; existing
user policies and tombstones remain authoritative. Actual model consumption,
native readback and cross-device concurrency still require current-source
Journeys.

## 28. Portable Original Client Capability Execution

[MCA-D31](./decisions.md#mca-d31-clients-compose-the-original-fenced-capability-owner)
defines the shared client execution boundary for MA-C12/C14 and V15.
`client-capability-core` is a library composed by a native host, not another
runtime or Station business service.

| Concern | Owner | Host contribution |
|---|---|---|
| Rust Agent protocol projection | `client-capability-core::proto` from the original Agent proto package | Consume the same types; keep other business protocol projections |
| Dispatch deadline, cancellation and retained output control | `client-capability-core::control` | Observe cancellation and provide original resource output; no new authorization |
| Prepared/terminal replay, claim fence and recovery signature | Original fenced execution owner in the shared package | Secure device signer, original Station reporter and current lease observations |
| Receipt and resource storage semantics | Original shared ledger/registry | Actor/device-scoped encrypted connection factory; no plaintext production fallback |
| Local business and OS operation | Original resource/OS owner | Execute an implemented method after admission, then return original readback |
| Session, approval, claim and continuation | Original Station Agent owner | Host consumes its signed control plane and cannot supply another execution placement |

Desktop composes the shared stores through
`desktop_executor_worker/storage.rs`, retaining receipt schema 2, resource
schema 1, original L2 partitions and key references. The managed Browser
artifact path remains host-owned and unchanged. The original local executor
classifies its qualified builtin failure through `CapabilityExecutor`;
arbitrary output cannot supply another receipt-status authority. Host
dev-dependencies alone enable the shared plaintext test factory.

Mobile composes those same owners through
`runtime/reliability/capability_storage.rs`. The existing device-only secure
vault unwraps the authenticated Station/PTID scope key. HKDF separates the
capability key from command/draft keys, then separates receipt/resource keys by
device and original schema. Files remain under the canonical reliability
scope, so the original missing-key and whole-app reset owners see this
ciphertext. Each SQLCipher connection verifies its exact install/scope/device/
domain/schema binding before shared storage can initialize or mutate.
No plain database, unbound existing schema, foreign binding or symlink
main/WAL/SHM path is accepted. Background execution fences do not erase durable
receipts. After worker drain, scope close retires every retained connection
factory before another account or reset may proceed.

Mobile publishes only installed native methods and current permission
readiness. Camera/file selection and clipboard/share actions remain bounded by
the admitted request's scope and deadline. The host revalidates the authenticated
session before and after an OS operation. A late result after account change,
teardown, cancellation or expiry cannot become a result for a new account.
Receipt recovery can report an identical original terminal result, but cannot
grant an unknown or PREPARED operation permission to execute.

`client-capability-core::command` retains the original capability command
signing and response validation, shared by both hosts. Mobile's native worker
uses the original enrolled Messaging signer and Station route; one bounded
execution thread leaves original pull/Stop observation active. The installed
clipboard adapters use the original OS clipboard owner with native
foreground-sequence and deadline checks. A process-local single-use control
handle observes the original Stop, worker shutdown, live lease expiry and
execution budget directly at the native callback through C/JNI; it never
provides another grant. Timeout/unwind retires the handle, so a queued callback
cannot act after that retirement or consume the same handle twice.
Account publication is held across
that bounded OS operation; all worker exits cancel and drain before scope
close/reset. An indeterminate callback after the original effect latch is
RECONCILED_UNKNOWN; before-latch refusal remains FAILED. The original terminal
ledger row prevents another effect on redelivery. The shared original
`LiveReceiptReporter` retains the lease gate through retirement revalidation,
recovery signing and terminal submission in both hosts. Desktop's previous
reporter is removed. App Exit drains Mobile's worker and releases its retained
AppHandle; Drop covers construction/unwind.

Camera composes the original native picker, private staging and image
integrity owner. It consumes one opaque dispatch claim on the native main
thread, then observes that same claimed control while the user chooses.
Observation cannot launch again. Stop, worker retirement, lease or execution
expiry and handle Drop close the presentation. Short account admission
surrounds launch and result publication; no account or Messaging lock is held
while waiting for the user. Android owns its camera-induced activity stop
under the original presentation lifecycle; expiry while backgrounded emits
the pending background observation. Original picker callbacks match their
request or controller so an old callback cannot consume the next picker.

The native picker keeps its original ULID request contract; the outer
Station request and retained artifact source keep the original immutable
dispatch tuple. Camera accepts only an empty object and at most one 10 MiB
image. Original staging verifies name, MIME, length and SHA-256; the shared
registry retains the exact image as an opaque ToolArtifact. A scoped Drop
guard cleans the native selection even when account admission rejects before
staging. Cancelled and permission-required outcomes do not fabricate images.
Camera advertisement reads the native permission owner and publishes Camera
permission kind with Granted, Prompt, Denied or Unavailable. A definition is
not an enabled Agent binding, OS permission or runtime proof.
The legacy authored `desktop-rust` definition marker still maps to the
existing CLIENT_CAPABILITY execution owner; it does not create a Mobile
dispatch service. Actual Android/iOS C/JNI linkage, permission prompts,
capture and original Station/model continuation remain unproven until native
Journeys. Share still requires its original native file presentation
composition and proof before advertisement.

The core imports neither Tauri, host storage/key providers, Desktop shell,
Browser, plugins, nor Mobile lifecycle. Its cancellation and output ports do
not advertise any of those capabilities. Desktop keeps real process and
workspace integration tests; shared tests cover the original portable
algorithms. Actual Mobile device work and signed Station readback require
Android/iOS source-bound evidence.

`personal_profile_get/update` extend the original Actor profile owner for the
authenticated local person's display name, bio, region and IANA timezone.
`ActorRef.ptid` is the only account identity at this boundary; numeric IDs remain
inside the original Actor adapter. The model cannot select another actor, set an
idempotency key, edit identity/keys, upload an avatar or change privacy policy.
The update requires the exact original `profile_revision`, at least one field
and manual approval. Supplied empty bio/region/timezone clears that field;
null, empty display name, oversized fields and unknown timezones are rejected.

Actor and Agent databases remain independent. The original profile CAS writer
locks Actor then metadata and records the seven-day actor/key/input receipt in
that same resource transaction, including APPLIED, UNCHANGED and CONFLICT.
Failed receipt insertion rolls back the profile effect. Expired, corrupt,
changed-input or no-longer-local-person replay is rejected. Ordinary HTTP
profile writes keep the original CAS and never acquire an Agent command
identity. The internal Actor adapter supplies the key; it is not a new HTTP or
model field. Current reads use the original persisted ActorRef and profile,
with a shared Actor lock across the metadata read. Metadata read failures
cannot become default-looking successful profiles.

Notification and profile adapters share the original prepared-call handoff in
`platform_tool_execution.go`; it does not schedule, decide permissions or
settle a ToolCall/Turn. It rechecks the original approval/owner/claim/deadline
before recording the original readback. The existing dispatch owner handles
effect-before-Agent-receipt recovery using the same resource command key.
Profile change hooks and federation publication remain post-commit,
best-effort effects of actual changes; receipt replay does not republish them.
Mobile routes admitted receipt hints to the existing `notification` or
`profile` reconcile owner and retains the original draft. Source tests do not
prove real model dispatch, cross-device projection or Android/iOS operation.
