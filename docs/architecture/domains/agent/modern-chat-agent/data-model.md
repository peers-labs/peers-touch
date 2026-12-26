# Modern Chat Agent Data Model

> **Status**: accepted
> **Version**: v1.5
> **Created**: 2026-07-30 | **Updated**: 2026-10-03
> **Owner**: Peers-Touch Agent Team
> **Proto Root**: `model/domain/agent/`

---

## 1. Contract Rules

1. Shared contracts are defined in `model/domain/agent/*.proto`.
2. JSON and Rust/TypeScript/Go types are generated or adapter representations,
   not independent domain models.
3. IDs are opaque and actor-scoped where applicable.
4. Secrets, raw credentials, arbitrary local paths, and private runtime-home
   paths never appear in client-facing contracts.
5. Every mutation carries an idempotency or version rule.
6. Every streamed semantic event is typed and sequenced.

## 2. Canonical Entities

### 2.0C Task browser handoff

The original `ask_user` ToolCall may carry an explicit `browser` containing
the existing session and tab IDs. Its original ToolBatch decision and
continuation remain the only task wait authority. A browser wait has no
execution timeout; explicit return starts a fresh execution budget.
`BrowserSession` retains the matching request, Turn, attempt, tab, site origin,
state and monotonic lease version. It stores no login inputs or credentials.

The original BrowserSession update owner accepts explicit takeover, return,
same-origin replacement and end actions using the pending request and lease
CAS. Control actions lock the original Turn, ToolCall and BrowserSession in
that order and reject another actor, device, Topic or attempt. Lifecycle
reports cannot transfer a pending control lease. Closing or losing the host
retains its original wait; explicit replacement must use an owned live tab on
the original device and same site in that task.

An exact return replay may read the already committed lease after the original
decision settles. It still validates the actor, current attempt, request, tab
and preceding lease version; it never advances that lease or changes page
metadata. Every new control action requires the original pending wait.

The device Browser worker owns one complete transaction lock. Agent actions
hold it through page mutation, observation, artifact storage and Station
acknowledgement. Takeover drains that transaction before confirming human
control. A signed dispatch pins the current browser lease version; retired
versions and human-held sessions cannot act. An uncertain control commit stays
human-held locally until its exact original CAS is reconciled.

Return invalidates tab observation generations. The worker requires a new
original screenshot before another Agent mutation. The approved original
question result carries the returned session, tab and lease version with
that screenshot requirement; it carries no form input. Snapshot element names
exclude password values. Image admission continues to use the original
current-batch signed screenshot boundary in §2.0B.

### 2.0B Original browser screenshots

`TurnArtifact` uses `IMAGE` with `image/png` and a canonical
`BrowserArtifactSource` for a real browser screenshot. Its source pins the
Topic, Turn, attempt, tool call, device, capability session, browser session,
tab and generation from the signed request and locked original page. The
original receipt owner validates that tuple against the owned active browser
session before persisting it. Screenshots carry no workspace change facts and
require only the browser observation capability.

The original `browser.observe` binding authorizes navigate, snapshot and
screenshot; `browser.interact` authorizes click, fill and submit. Their single
manifest source instance identifies the original group, while each registered
tool retains its own schema. Runtime tool selection and dispatch consume the
same group mapping only for a client-native, client-owned browser manifest.
The binding never expands into another group, MCP source or Station executor.

The existing device ResourceRegistry owns immutable private PNG bytes
independently of the browser profile. The existing artifact upload and read
owners validate source, bounded PNG decoding, size and SHA-256 before use.
Scoped reads require the current selected Topic and canonical expected source.
A missing or damaged local original may use the same actor's verified Station
copy; absence of both copies returns explicit recovery without inventing bytes.

The original ordered tool-result row contains the image entry once at its
matching attempt and call. The artifact projection Store owns private preview
state and discards it on Session teardown. Preview embeds verified PNG only,
and Save reuses the existing native chooser and current-session checks.
The conversation layout includes the device workbench and the artifact preview
in its capacity calculation. When their shared width cannot retain the existing
chat-column floor, the existing preview drawer overlays the right area rather
than shrinking the conversation. Closing it retains the Browser and original PNG.
After the signed receipt creates the original artifact row, the same device
receipt reporter automatically uses the existing private upload owner for
images. Receipt replay reuses the same linked Station copy. Workspace files
retain their explicit upload action.

The original tool continuation admits only successful screenshot receipts from
its current batch, original Turn and attempt. It verifies the selected input's
exact ToolResult message and ToolCall ID, current owned browser/tab generation,
private OSS ownership, complete PNG decoding, MIME, size and SHA-256. Upload in
progress releases the original continuation claim without consuming pending
directions or provider budget. The original direction/dispatch transaction
rechecks capture-source ownership and current tab generation before committing.

For an image-capable OpenAI-compatible model, the original adapter appends an
explicitly attributed browser-image observation after the complete matching
assistant/tool receipt block. The initial user message and native call IDs stay
unchanged. Image bytes exist only in memory and the actual provider request;
history, events and runtime snapshots never contain them. Later batches do not
reuse the old image, while retries of the same request retain its exact bytes.
Unsupported capability/adapter, unavailable original, source drift and budget
exhaustion retain the artifact/task context and return a specific recovery error.

### 2.0A Same-attempt direction

`AgentTurnDirection` is a Station-owned immutable text admission bound to the
authenticated Topic, original Turn, current attempt, tool-batch ID and iteration.
It has its own idempotency key and ordered sequence; it is neither a
`TurnQueueEntry` nor a first-dispatch `AgentTurnAmendment`. Duplicate commands
return the original direction and current state. Withdrawal retains the text.

Direct execution accepts directions while that batch runs or after its receipts
settle, until the next provider dispatch is committed. Admission, withdrawal,
Turn cancellation, and consumption serialize on the original Turn lock. Unknown
effects, a consumed boundary, a superseded attempt and external runtimes cannot
receive new directions. Accepted but unconsumed text remains readable after
interruption, cancellation or a failed authority/budget check.

The original continuation owner validates the complete model input, reserves
its budget, persists applied direction messages and events, and marks the exact
leased continuation dispatched in one transaction. Original tools and receipts
retain their identity and bytes. Provider retries reuse that committed input;
later continuations read its persisted messages. These commands never modify
FIFO identities, positions or pending drafts.

### 2.1 AgentDefinition

Durable Station-owned Agent configuration.

| Field | Meaning |
|---|---|
| `agent_id` | Stable Agent identity |
| `ptid` | Owner |
| `name`, `description`, `avatar_ref` | Presentation metadata |
| `identity_prompt`, `agent_config_prompt` | Prompt layers |
| `default_runtime_ref` | Default provider/runtime/model profile |
| `memory_policy` | Retrieval/extraction effort and scope |
| `runtime_budget_policy` | Default bounded execution policy |
| `version` | Optimistic concurrency version |

Tool, Skill, Knowledge, MCP, and Connector relationships are not embedded
fields. They are `AgentCapabilityBinding` rows referencing versioned
`CapabilityManifest` entries. Existing embedded arrays/JSON are migration
sources only and are deleted after C12 cutover.

`identity_prompt` and `agent_config_prompt` are the only Agent-owned prompt
fields. `SOUL.md` and `AGENTS.md` are Desktop labels projected onto those
fields. `name`, `description`, `avatar_ref`, and `config_json` presentation
metadata never substitute for either prompt layer. Prompt aliases inside
`config_json` are accepted only by the one-time atomic migration; normal CRUD
and package import reject them.

Empty prompt strings are intentional values, not fallback signals. CRUD,
package export/import, restart readback, and optimistic-concurrency updates
preserve empty and non-empty values exactly. A stale version rejects the entire
mutation and cannot partially update either typed prompt or erase a client
draft.

Local selected-Agent and layout preferences are not fields of this entity.

### 2.1A KnowledgeResourceDescriptor

Station-owned resource identity used by Knowledge capability manifests.

| Field | Meaning |
|---|---|
| `resource_id`, `ptid` | Stable actor-scoped identity |
| `revision` | Monotonic descriptor revision |
| `resource_kind`, `title` | Resource class and user-facing label |
| `locator` | Oneof immutable `station_content_ref` or opaque `client_resource_ref` |
| `content_hash`, `index_revision` | Immutable retrieval provenance where Station-hosted |
| `availability`, `reason_code` | Typed source/index readiness |
| `created_at`, `updated_at`, `tombstoned_at` | Lifecycle and deletion evidence |

Rules:

- Every accepted descriptor revision publishes a Knowledge
  `CapabilityManifest` version whose `owner_ptid` equals the descriptor owner.
  Global catalog manifests keep `owner_ptid` empty; actor-owned manifests are
  visible, bindable, and mutable only by that actor.
- Binding policy lives only in `AgentCapabilityBinding`.
- A Turn pins descriptor identity through manifest version plus binding
  revision; `ExecuteTurnRequest` does not carry Knowledge descriptors.
- `client_resource_ref` requires the selected capability session and never
  exposes a raw path to Station.
- Package import either resolves each portable descriptor before Agent
  creation or returns an unresolved dependency plan; partial binding import is
  forbidden.
- Tombstoning a descriptor retires every published manifest revision so no
  historical revision can receive new admission.

### 2.1B McpServer And McpToolDescriptor

Station-owned actor-scoped MCP configuration and discovery identity.

```text
McpServer:
  server_id, ptid, name
  execution_owner = STATION | CLIENT_CAPABILITY
  transport = STDIO | HTTP | SSE
  command, args[] | url
  env_secret_refs{}, header_secret_refs{}
  enabled, revision
  runtime_status, runtime_epoch, last_error_code
  created_at, updated_at, tombstoned_at?

McpToolDescriptor:
  server_id, server_revision
  tool_name, provider_tool_name
  description
  input_schema, input_schema_hash
  manifest_id, manifest_version
```

Rules:

- `server_id` is stable and opaque; display name changes do not change
  identity.
- `execution_owner` and `transport` are independent dimensions.
- `command`, args, URL, and non-secret metadata are Station configuration
  truth. Secret values are stored only by the declared executor; Station
  persists refs and redacted key names.
- Discovery publishes one immutable manifest per Tool. The manifest owner
  equals the Server owner and its version binds Server revision plus tool
  schema hash.
- A Server owner change creates a new revision and new Tool manifests. Existing
  ToolCalls retain the owner pinned in their readiness snapshot.
- Client-owned readiness additionally pins a client capability session;
  Station-owned readiness never fabricates one.
- Tombstone retires all current Tool manifests, rejects new admission, and
  starts owner-local cleanup.

### 2.2 Conversation

| Field | Meaning |
|---|---|
| `conversation_id` | Durable conversation and runtime owner |
| `ptid`, `agent_id` | Ownership and Agent binding |
| `title`, `status` | User-visible lifecycle |
| `active_branch_message_id` | Selected message lineage head |
| `runtime_binding` | Direct or external runtime binding |
| `queued_turn_count` | Projection of bounded pending work |
| `version` | Mutation conflict protection |
| `created_at`, `updated_at` | Audit timestamps |

Pending Turn queue entries have a monotonic `revision`, initialized to 1.

Queue reads carry the generated complete `ExecuteTurnRequest` frozen at admission
or its latest committed edit. `Conversation.queue_paused`,
`queue_control_barrier` (typed barrier bytes) and `queue_run_next_entry_id` belong
to the original admission owner. The existing `RevisionCommand` stores
`control_turn_queue` payload hash and PENDING/APPLIED response.
The barrier records exact observed Turn/entry/revision and previous pause policy;
the response names the stopped Turn and its authoritative terminal status.
The one-use entry pin blocks competing edits until original promotion consumes it.
Internal `queue_control_checked_at` rotates the original worker's bounded batch;
failed cancellation checks cannot starve another Conversation and do not advance
its business version or user-visible last activity.
Text editing carries the entry ID, observed entry revision, observed
Conversation version and a distinct edit idempotency key. The existing
`RevisionCommand` also stores `cancel_queued_turn`: the deterministic complete
request hash and original `CancelQueuedTurnResponse` commit with the queue and
Turn cancellation. `agent_command.proto` owns `AgentCommand`, a generated oneof
of these original requests, the original ToolApprovalDecision request and
`AgentCreationCommand` carrying `CreateAgentRequest`, and `AgentMutationCommand`
carrying the original CAS update, sparse personal-details patch or reviewed
deletion request, with
a command ID equal to the inner idempotency key. Queue message names and field
numbers remain unchanged after extraction from `agent.proto`; placing the
envelope above the Turn and decision contracts avoids a circular import. Its lookup
returns the canonical wrapper hash, exact command snapshot and typed original
receipt. It reads the existing admission hash or RevisionCommand hash, never a
parallel command table. Decisions additionally bind Conversation/Turn to the
original ToolCall/approval under the authenticated actor before returning an
absence or receipt. Lookup reads `ToolDecisionCommand`'s original acknowledgement
without dispatch, expiry transitions, or duplicate-delivery accounting.
Receipt state describes mutation acceptance rather
than completion of the admitted model Turn.

Ordinary Agent creation stores its deterministic `AgentCreationCommand` hash
and the complete immutable `CreateAgentResponse` in the existing
`RevisionCommand` under `create_agent`. Its account/key transaction includes
`AgentService.createAgentTx`, so a missing receipt rolls the created Agent back.
Equal concurrent requests converge on that receipt; a changed request conflicts.
Unlike Turn commands, this lookup requires only the authenticated actor, not
a pre-existing Conversation. Native ordering uses the actor-scoped creation
partition; the command snapshot persists in the same encrypted ledger.
The original resource projection is shared by CRUD, creation receipts and tools.

`AgentMutationCommand` stores its deterministic complete envelope hash and typed
`AgentMutationReceipt` in the same `RevisionCommand` table under `mutate_agent`.
`AgentDetailsPatch` binds Agent ID and expected version to optional name,
description and personal instructions. The original update transaction merges
those fields into the current owned record only after CAS validation; all other
configuration and the original binding rebase remain unchanged. Deletion stores
`DeleteAgentResponse` with the final original deletion transaction after both
scope/approval checks and external cleanup. Reset commands remain with their
original owner; they are not mutation acknowledgements. Actor-scoped lookup does
not require the deleted Agent to exist. Native accepts only the original request
kind, owned Agent identity and expected next version, or a successful deletion
receipt, bound to the complete generated command bytes.

`RevisionCommand` ledger stores `edit_queued_turn` with the deterministic
request hash and typed original response. Same-key replay returns that response
even after promotion; changed same-key bytes conflict. Editing increments both
revisions. Text-only input changes `RequestPayload.user_input` plus the pre-bound
`AgentTurn.user_input`; full snapshots also replace the editable model/settings/
attachments and the Turn's admitted model pair after preflight. Cancellation and
promotion advance the entry revision. Original enqueue identity, lease and queue
sequence stay unchanged.

`TurnQueueEntry.capability_authority` stores the immutable device/signing-key/
capability-set and opaque workspace-grant anchor captured at enqueue. Promotion
may resolve a matching current signed lease without rewriting the original
request. Historical rows without an anchor retain original-live-session-only
behavior. Rejected ordinary input remains pending without an attempt, records
`admission_error_code/locale_key` and pauses the queue; its text/model/materials
can be repaired by the original edit command. Process-source rejection retains
the original eventless cancellation behavior.

Conversation status:

```text
ACTIVE <-> ARCHIVED -> DELETED
```

Archive and restore are versioned, actor-scoped mutations. `DELETED` first
creates an actor-inaccessible tombstone and fences new admission. Deletion
rejects with `ACTIVE_DEPENDENCY` while a Turn is running/waiting or a queue
entry is pending; hard deletion occurs only after active turns/operations are
terminal and runtime cleanup is acknowledged. Trace/evidence snapshots follow
the explicit rules in §6.

### 2.3 ConversationRuntimeBinding

#### Execution space and input resources — review candidate

Extend the original binding with a single `execution_space_ref`. The resource
owner keeps canonical paths private; the public projection carries a display
name, kind (`workspace`, `worktree`, `task_directory`, `sandbox`), execution
device and binding status. Creation validates and commits it with the original
Conversation/runtime binding. Only this execution-space identity is immutable
within that Conversation. Session ID, epoch and private session home retain the
original reset lifecycle. The executor's cwd resolves from the fixed space,
not the private home. Reset cleanup removes only owned session data; selected
projects and resource directories are never cleanup targets.

Turn input owns a separate ordered `resource_refs` collection:

| Field | Meaning |
|---|---|
| `ref_id` | Opaque resource-owner reference |
| `kind` | Directory, file, immutable attachment or connector resource |
| `source_id` | Original device/resource registry or plugin source instance |
| `display_name` | User-visible name, not an execution locator |
| `version` | Captured resource version when the source supports it |
| `read_extent` | Selected directory/subtree or connector scope; never shell/write authority |

The original device ResourceRegistry is extended with an actor/device-owned
stable input-reference record, separate from its existing session grants.
Multiple directories may coexist. The record retains canonical identity and
selected read extent privately. Short-lived read tickets pin input ref, actor,
source device/connector, extent, generation and expiry. Renewal requires exact
source identity and current permission; it cannot expand extent. Worker teardown
retires tickets while saved input intent survives. Revocation retires access
independently; missing/redirected roots or an unavailable device retain the
selection with a typed unreadable result.

The user can select a directory repeatedly for different Turns. Selection pins
its identity and read extent; directory content is resolved at context assembly
through the original registered resource-read channel,
and the ContextLedger records the actual included snapshot. Uploaded attachments
retain their existing immutable bytes and upload lifecycle.

The queue's original revision command updates text and resource references
atomically with the pre-bound Turn input. Its deterministic hash covers the
complete edit. Same-key replay returns the original response; changed bytes,
stale revisions or promotion reject the edit and retain the local draft.
Unchanged attachments, FIFO sequence, Turn ID and execution binding survive.
New read tickets are checked against the original actor/device resource owner.
Original execution-grant equality remains unchanged; resource tickets do not
join or relax that captured execution anchor.

Running changes extend the original typed Turn direction with resource refs,
input revision and an applied snapshot. They retain its exact attempt/batch/
iteration, idempotency, withdrawal and continuation fencing. Admission is limited
to Direct `running_tool` / `settled`; pre-dispatch amendment retains its separate
original guard. External, consumed, blocked and unknown-effect boundaries return
typed unavailable, preserving resources for explicit queue/follow-up. Accepted
direction and applied direction are distinct durable states.
A resource selected for a finished Turn creates a new
branch/follow-up input with a source Turn reference. Neither path mutates
already assembled context, tool receipts or historical attribution.

Plugin menu descriptors are a projection of the existing capability inventory:
`family_id`, localized label/icon, ordered action IDs, action kind and original
source/binding/readiness IDs. They own no credentials or lifecycle state.
Installation provenance remains in the existing package/catalog store; Agent
binding remains Station-owned.

```protobuf
message ConversationRuntimeBinding {
  RuntimeKind runtime_kind = 1;
  string provider_id = 2;
  string model_id = 3;
  string runtime_profile_id = 4;
  string external_session_id = 5;
  uint64 external_session_epoch = 6;
  string runtime_home_ref = 7;
  string capability_snapshot_hash = 8;
  string config_snapshot_hash = 9;
  google.protobuf.Timestamp bound_at = 10;
  ExternalRuntimeBindingState state = 11;
  string last_error_code = 12;
  google.protobuf.Timestamp updated_at = 13;
}
```

Rules:

- `DIRECT_MODEL` does not use `external_session_id` or `runtime_home_ref`.
- `EXTERNAL_AGENT` uses an opaque Station-private runtime-home reference.
- A newly installed external binding starts at epoch `1`; Direct Model remains
  epoch `0`.
- External session epoch increments after destructive reset or confirmed
  resume-unavailable recovery.
- Client cannot mutate opaque runtime identifiers directly.
- `RESET_PREPARED` and `CLEANUP_FAILED` block Turn admission.

### 2.4 Message

```protobuf
message AgentMessage {
  string message_id = 1;
  string conversation_id = 2;
  string turn_id = 3;
  MessageRole role = 4;
  MessageStatus status = 5;
  string content = 6;
  string parent_message_id = 7;
  string replaces_message_id = 8;
  repeated AgentAttachmentRef attachments = 9;
  google.protobuf.Timestamp created_at = 10;
}
```

Message status:

- `PENDING`
- `STREAMING`
- `COMPLETED`
- `PARTIAL`
- `FAILED`
- `CANCELLED`

Tool and reasoning data are typed turn events/trace records. UI projections
may render them beside an assistant message without flattening their domain
semantics into untyped message text.

`ListMessages` applies actor ownership, tombstones and the selected branch
before pagination. `after_seq` returns the earliest following messages;
`before_seq` returns the nearest preceding messages. Both responses remain
ascending by Station sequence. When more messages exist, `next_cursor` is the
last sequence for forward reads and the first sequence for backward reads.
At the end of either direction it is zero. The original limit remains at
most 200 messages per response.

### 2.5 Turn

```protobuf
message AgentTurn {
  string turn_id = 1;
  string conversation_id = 2;
  string ptid = 3;
  string agent_id = 4;
  string client_idempotency_key = 5;
  TurnStatus status = 6;
  string user_message_id = 7;
  string assistant_message_id = 8;
  uint32 active_attempt = 9;
  RuntimeSnapshot runtime_snapshot = 10;
  RuntimeBudget budget = 11;
  string terminal_reason = 12;
  google.protobuf.Timestamp submitted_at = 13;
  google.protobuf.Timestamp started_at = 14;
  google.protobuf.Timestamp ended_at = 15;
}
```

Turn status:

```text
SUBMITTED
  -> QUEUED | ADMITTED
QUEUED
  -> ADMITTED | CANCELLED | REJECTED
ADMITTED
  -> CONTEXT_BUILDING
CONTEXT_BUILDING
  -> RUNNING | FAILED | CANCELLED
RUNNING
  -> WAITING_APPROVAL | WAITING_LOCAL_TOOL | COMPRESSING
  -> FALLING_BACK
  -> COMPLETED | FAILED | CANCELLED | INTERRUPTED
WAITING_* / COMPRESSING / RETRYING / FALLING_BACK
  -> RUNNING | FAILED | CANCELLED | INTERRUPTED
FAILED / CANCELLED / INTERRUPTED
  -> RETRYING  # actor-scoped RetryTurn only
```

Attempt terminal states never transition. `RetryTurn` may reopen the aggregate
Turn through `RETRYING`, but it appends a new Attempt and leaves every prior
Attempt and terminal TurnEvent immutable.

### 2.6 TurnAttempt

One provider/runtime execution attempt within a turn.

| Field | Meaning |
|---|---|
| `attempt_id`, `turn_id`, `index` | Identity and ordering |
| `runtime_snapshot` | Immutable provider/model/runtime facts |
| `context_ledger_id` | Exact context build used |
| `started_at`, `ended_at` | Timing |
| `unknown_receipt_abandoned_at` | Authenticated owner's explicit end of unknown-receipt handling; not a resolved physical outcome |
| `status`, `error_code` | Outcome |
| `usage` | Attempt token/cost facts |
| `provider_request_ref` | Redacted diagnostic reference |

Retry creates a new attempt. Regenerate creates a new turn.

Turn-event recovery defaults to the current Attempt so an older terminal event
cannot close a reopened Turn. Immutable lineage readback may provide
`attempt_id`; Station then returns only that retained Attempt's events and
snapshot. Unbound legacy events remain available only through the default
current-attempt compatibility fence and are never inferred into an explicitly
selected historical Attempt.

The selected replay snapshot carries `attempt_id`, `first_sequence`,
`last_sequence` and `event_count` from the same authorized fence. Count includes
all durable events, not only text/tools. A reader rebuilding from sequence zero
verifies count and both boundaries before declaring completeness; a retried
attempt need not start at sequence one. Snapshot text is retained for API
compatibility and final-response identity, and has no authority to replace
ordered reader content.

`TextPayload.message_id` is assigned by the original text/message transaction.
Its raw source envelope and live event carry that same persisted ID. Neither
a caller-supplied ID nor matching text supplies message identity. The shared
ordered reader merges adjacent text only while its message identity agrees;
process and final-answer navigation retain their own original message anchors.
Legacy multi-message events without IDs cannot prove an exact message location.

### 2.7 RuntimeSnapshot

`provider_record_id`、`provider_adapter_version`、`provider_runtime_kind`
随 Provider 配置版本一起在准入时冻结，属于 attempt 的完整 hash。
后台 CLI Review 使用这些字段重新检查原执行器和当前授权；不能从同名
Provider 或当前 Topic 默认重建旧 Turn 的身份。

```protobuf
message RuntimeSnapshot {
  RuntimeKind runtime_kind = 1;
  string provider_id = 2;
  string model_id = 3;
  string runtime_profile_id = 4;
  RuntimeCapabilitySnapshot capabilities = 5;
  string provider_config_version = 6;
  string agent_config_version = 7;
  string external_session_id = 8;
  uint64 external_session_epoch = 9;
  string thinking_mode = 10;
  RuntimeBudget budget = 11;
  ToolApprovalRecoverySnapshot tool_approval_recovery = 12;
  string provider_record_id = 13;
  string provider_adapter_version = 14;
  string provider_runtime_kind = 15;
}
```

`TurnAttempt` pins `capability_readiness_snapshot_id`. Every `ToolCall` pins
`capability_id`, `capability_version`, `binding_id`, `binding_revision`, and
`readiness_snapshot_id`; replay and diagnostics never resolve these from the
current Agent configuration.

This snapshot preserves what actually executed even if configuration changes
later.

`ThinkingMode` is provider-portable and independent from reasoning effort:

```text
THINKING_MODE_AUTO
THINKING_MODE_ENABLED
THINKING_MODE_DISABLED
```

Agent configuration owns the durable default. A Turn may override it. Missing
or unspecified values normalize to `AUTO`; an explicit mode unsupported by the
selected provider/model catalog capability rejects before provider execution.
Provider adapters translate the effective mode to their wire format and must
not infer it from effort, display names, URL patterns, or observed thinking
deltas. Historical snapshots without the field migrate to `AUTO` and receive a
new canonical runtime snapshot hash.

Station persists `ConversationRuntimeBinding` and `RuntimeSnapshot` as the
generated protobuf contracts. The first successfully resolved attempt installs
the conversation binding; subsequent attempts must match it or fail before a
provider call. A `TurnAttempt` stores its full snapshot before execution and
diagnostic replay returns that stored value rather than rebuilding it from the
current provider or Agent configuration.

The portable hash representation is canonical UTF-8 JSON with recursively
sorted object keys and no insignificant whitespace:

- `capability_snapshot_hash` hashes the complete `capabilities` object from the
  portable `RuntimeSnapshot`;
- `config_snapshot_hash` hashes exactly `agentConfigVersion` and
  `providerConfigVersion`, both encoded as strings;
- `TurnAttempt.runtime_snapshot_hash` hashes the complete portable
  `RuntimeSnapshot`.

Direct-model bindings leave external-session and runtime-home values empty and
use epoch `0`; consumers hash the empty runtime-home value rather than receiving
a local path.

### 2.8 RuntimeCapabilitySnapshot

| Category | Fields |
|---|---|
| Input | text, image, file, audio |
| Output | text, image, structured |
| Runtime | streaming, reasoning, prompt cache, external resume |
| Agentic | native tools, parallel tools, local bridge |
| Limits | context tokens, output tokens, attachment count/bytes |
| Resolution | per-capability native, bridged, degraded, rejected |
| Provenance | discovery source, source version, observed timestamp |

### 2.9 ContextLedger

```protobuf
message ContextLedger {
  string context_ledger_id = 1;
  string turn_id = 2;
  string attempt_id = 3;
  repeated ContextSegment segments = 4;
  uint64 estimated_input_tokens = 5;
  uint64 reserved_output_tokens = 6;
  uint64 model_context_window = 7;
  string prompt_hash = 8;
  string prompt_version = 9;
}

message ContextSegment {
  string segment_id = 1;
  ContextSegmentType type = 2;
  repeated string source_refs = 3;
  string content_hash = 4;
  uint64 estimated_tokens = 5;
  ContextSegmentDecision decision = 6;
  string decision_reason = 7;
  string trust_metadata_ref = 8;
}
```

Segment types include identity, policy, model facts, memory, skill index, skill
body, history, summary, knowledge, workspace reference, attachment, tool
schema, and current input.

Content bodies follow their owning storage and access policy. The ledger stores
hashes/references unless full content is explicitly safe and required.

The internal `agent_context_windows` record belongs to Context Assembly.
Its unique `(conversation_id, branch_id)` key identifies one published effective
history, with stable ID, epoch, summary, ordered covered/retained original
references, source Topic version/head, generating Turn and canonical checksum.
References retain original row ID/sequence, Turn, role/status, branch/parent,
owner-maintained update version and original-row/metadata hashes. Original
history bodies are never modified by window publication.

The internal Turn fields `context_input_head_id`, `context_input_branch_id` and
`context_input_anchored` preserve the admitted input authority across recovery.
These are persistence details and do not introduce a public request override.
Retained pending rows may complete through their original owner; a completed
retained source or covered source that changes invalidates execution input.
Window checksums canonicalize JSONB references before hashing, excluding
storage timestamps and the checksum field itself.

The ordinary Chat projection is a separate redacted contract:

```protobuf
message TurnAttributionProjection {
  string turn_id = 1;
  string attempt_id = 2;
  string context_ledger_id = 3;
  string prompt_version = 4;
  TurnAttributionState state = 5;
  string reason_code = 6;
  repeated TurnAttributionEntry entries = 7;
}
```

Station derives entries only from the selected historical attempt's
`ContextLedger` and exact `ToolCall` lineage. Skill, Knowledge, Attachment and
Tool versions are resolved from immutable historical IDs; Memory uses the
persisted segment hash. The projection exposes no body, Prompt, credential,
local path, raw arguments or debug trace. Missing or malformed lineage produces
`UNAVAILABLE`; current Agent bindings never participate in projection.

The Composer command plane uses one Station-authored
`AgentCommandCapabilitySnapshot`. It binds actor, Agent version, exact
Capability manifest version, binding revision, readiness, creation and expiry.
Desktop may retain the last accepted snapshot as visibly stale, but cannot
reconstruct entries from local catalogs or current configuration.

### 2.10 RuntimeBudget

```protobuf
message RuntimeBudget {
  uint32 max_attempts = 1;
  uint32 max_agent_steps = 2;
  uint32 max_tool_calls = 3;
  uint32 max_identical_tool_calls = 4;
  uint32 max_delegation_depth = 5;
  uint64 wall_time_ms = 6;
  uint64 max_input_tokens = 7;
  uint64 max_output_tokens = 8;
  uint64 max_attachment_bytes = 9;
  optional double max_cost = 10;
}
```

Budget values are resolved from Station policy and Agent overrides. A client
may request a lower budget but cannot exceed its authority.

Large-payload admission validates attachment count, aggregate bytes, extracted
content budget, and provider limits before persistence or provider execution.
Rejected payloads return a typed error and leave no partial runtime binding.

### 2.11 ToolCall

| Field | Meaning |
|---|---|
| `tool_call_id`, `turn_id`, `attempt_id` | Identity |
| `tool_name`, `schema_version` | Typed capability |
| `execution_owner` | Station or a leased client capability session |
| `arguments_hash`, `redacted_arguments` | Audit-safe request |
| `risk`, `approval_policy` | Policy |
| `manifest_id`, `manifest_version` | Immutable capability contract |
| `binding_id`, `binding_revision`, `readiness_snapshot_id` | Admission facts |
| `approval_id`, `decision_id`, `decision` | Unique human/policy decision |
| `execution_claim_id`, `executor_lease_id`, `fencing_token` | Side-effect ownership |
| `side_effect_receipt_id` | Crash-safe execution receipt identity |
| `dispatch_sequence`, `dispatch_committed_at`, `payload_hash` | Deduplication and linearization |
| `execution_deadline`, `reconciliation_deadline` | Side-effect admission versus terminal settlement |
| `replay_policy`, `external_idempotency_key` | Station-pinned restart semantics |
| `status`, `result_id`, `result_ref`, `error_code` | Unique outcome |
| `cancel_requested_at`, `cancel_ack_at`, `cleanup_outcome` | Cancellation/cleanup |
| `started_at`, `ended_at` | Timing |

Constraints:

- unique `(tool_call_id)` decision and terminal result;
- unique active execution claim and one logical receipt ledger per ToolCall;
- receipt attempts are unique by `(tool_call_id, fencing_token)`;
- at most one receipt attempt may transition to `APPLIED`;
- lease takeover increments a fencing token;
- Station commits the execution claim before dispatch;
- the same Station transaction writes one unique outbox envelope and
  `dispatch_committed_at`; network delivery is at-least-once from that outbox;
- executor durably records `PREPARED(tool_call_id, fence, payload_hash)` before
  side effects and `APPLIED` after the side effect;
- executor validates claim, lease revision, fence, payload hash, and
  `execution_deadline` before side effects;
- replay policy is resolved by Station from the pinned capability
  manifest/readiness snapshot;
- external calls use the exact Station-issued `external_idempotency_key` only
  when replay policy permits;
- duplicate dispatch returns the existing claim/result;
- a `PREPARED` crash may replay only when the tool advertises external
  idempotency; otherwise it becomes `UNKNOWN_SIDE_EFFECT` and cannot be
  redispatched/taken over automatically;
- after `dispatch_committed_at`, revoke/cancel prevents a new dispatch but the
  existing claim must reconcile `APPLIED`, cancelled, or
  `UNKNOWN_SIDE_EFFECT`;
- late old-fence results are rejected audit evidence;
- success commits only after required cleanup succeeds.

`SideEffectReceiptAttempt` is append-only:

```text
tool_call_id, fencing_token, device_id, payload_hash
status=PREPARED|APPLIED|RECONCILED_UNKNOWN
external_idempotency_key?, applied_result_hash?, updated_at
```

`ToolCallDispatchEnvelope` is unique by `(tool_call_id, fencing_token)`. The
claim and envelope are committed atomically; an outbox worker may redeliver the
same envelope but cannot create another claim/fence. `dispatch_committed_at`
means this transaction committed, not that network delivery occurred.

Receipt reconciliation is not an old-lease business result. Before dispatch,
Station issues a short-lived, single-purpose `ReceiptRecoveryCredential` bound
to actor, device attestation key, ToolCall, fence, payload hash, nonce, and
expiry. It can only submit a signed receipt and cannot execute or request new
work. Capability-session revoke does not grant or broaden it; device trust-key
revoke invalidates it. Station consumes its nonce exactly once and CAS-applies
one receipt attempt. If no valid signed receipt is available, Station commits
`UNKNOWN_SIDE_EFFECT`; no automatic redispatch is allowed.

The first valid terminal digest consumes the nonce and stores its
acknowledgement. An identical retry returns that acknowledgement; a different
digest conflicts. The credential is usable only after a matching PREPARED row
and before `reconciliation_deadline`. It never authorizes PREPARED or a side
effect after `execution_deadline`.

### 2.12 AttachmentRef And ArtifactRef

`AgentAttachmentRef` is input provenance:

- Opaque object/storage reference.
- MIME type, size, checksum, filename.
- Authorization scope and expiry policy.
- Extracted-content or image-derivative reference.

`AgentArtifactRef` is generated output provenance:

- Type, title, MIME/language.
- Storage or deterministic message-range reference.
- Generating turn/message/tool.
- Integrity hash and export policy.

Neither may carry an arbitrary client filesystem path as shared truth.

File selections and line comments enter the original Topic input staging owner;
they retain a workspace-relative identity and exact captured source instead of
opening a viewer as a substitute for input. Durable admitted input, queue and
same-attempt direction remain owned by their original Station services.
The original `AgentAttachmentRef.source` carries the canonical relative path,
full-snapshot SHA-256, WORKTREE or BASE side, immutable Git revision for BASE,
and optional one-based inclusive line range. It is captured material metadata;
it never authorizes Station or a tool to reread a local path. The existing OSS
object and attachment checksum remain the authority for model-consumed bytes.
Station validates portable paths, digest, side/revision and selected line count,
clones this source at admission and retains it in the original context summary.
Whole-file source digest must equal the admitted object's digest.
Tool file feedback uses BEFORE/AFTER and `source_artifact_id` for the immutable
original, keeping these sides distinct from a Git BASE. The file owner retains
predecessor bytes before replacement and exact written bytes after replacement
through the dispatch's existing ExecutionControl/ResourceRegistry. Receipt
materialization never rereads a mutable path. The Portal maps original diff hunk
coordinates to the matching snapshot, uploads its original if needed, then stages
selected bytes and optional comments in the existing composer. Ordinary Send,
queue and direction retain submission ownership. Station revalidates the
original ToolCall/dispatch/receipt, path, role, full digest and exact inclusive
range against the original private OSS bytes; matching line counts alone cannot
authenticate tool selections. Topic or account changes retire reads and uploads.
Desktop's original read command captures at most 10 MiB through the authorized
directory capability, rejects NUL/invalid UTF-8, and returns actual bytes' hash,
side and root identity. Selection preserves CRLF, BOM and final terminators.
Original Git hunk coordinates resolve deletion comments to BASE bytes and
addition comments to WORKTREE bytes. Selection checks the displayed snapshot's
hash and hunk content before staging; a changed file requires reopening.
Deleted files retain their immutable BASE reader. Original draft storage and
message cache preserve source metadata across reload and request history.
The existing conversation message response returns the persisted `source` using
protobuf field names and named side values, including zero line bounds for a
whole file. It does not derive source from the current workspace or filename.
Admitted attachment checksums use `sha256:<hex>`; `source_sha256` remains the
bare full-snapshot digest, which can differ from a selected range's checksum.
The existing Topic Runtime clears the file projection on teardown; Session,
workspace and file-open generations reject retired reads and uploads.
File paste/drop uses that same attachment staging. Linux enables Tauri's original
native drop events because WebKitGTK may expose no DOM Files. The shared composer
adapter reads original bytes under that drop's per-file asset grants only for a
visible, enabled composer hit, then passes Files to the existing draft owner.
Other platforms retain their DOM File path with native interception disabled.
Topic/account/reset/unmount generations reject late reads; no renderer-supplied
absolute path becomes filesystem authority or grants arbitrary-path access.
Request and unresolved-question drafts are local Station/Actor-scoped intents,
not new conversation or wait authorities.
Request history is derived from admitted user messages, retaining their actual
text and admitted attachment references. Browsing history saves the unsent draft
and restores it on return; detaching a historical reference cannot delete its
previously consumed object. File search continuation retains unvisited entries
and the original authorized workspace identity.
Unresolved answers use the existing client draft storage domain, keyed by Topic,
ToolCall, request revision and payload identity. The tool Runtime owns that draft
projection and clears it when the original request settles. Station/Actor storage
scope survives remounts; Session generation fences hydration and late decisions.
Missing, queued or pending ToolCall projections during replay are not settlement
and must retain that intent until the same Station question is hydrated.
Only an accepted answer or a terminal ToolCall fact clears its draft.

Tool resources retain their original call/attempt, actual content type, size,
hash and opaque locator through receipt, authorized read, display and supported
model consumption. Browser source requirements in §2.0B still apply to browser
captures. Command output uses the device execution owner's retained logs,
cursor reads and actual byte counts; a bounded display is not the complete log.
Signed active execution reports use `ClientCapabilityExecutionState` from the
original capability pull. Station stores monotonically increasing byte counts
on the original ToolCall and appends one typed progress event per changed report.
Repeated reports emit nothing, and retired dispatches or terminal Turns cannot
publish progress. The progress transaction acquires Turn before updating ToolCall,
after the pull's lease transaction has released its lock. Original Turn replay
and the existing tool Runtime consume that same event; counts never settle a tool.
MCP stdio execution shares the command owner's process tree. Its original
transport module owns both pipe workers; the supervisor only observes the
admitted stop signal and deadline. Initialization succeeds before the final
request is written. Every return path stops/reaps the tree before joining both
workers, including a server that never consumes stdin.
The original HTTP MCP exchange owns one asynchronous runtime; cancellation drops
the active request and response future before it returns. It does not leave a
detached blocking transport.
Unix commands and MCP stdio share the isolated process-group owner. Windows
commands start suspended, enter one non-inherited kernel Job, then resume the
initial thread of that exact child. A failed assignment/resume cannot run the
command. Stop and handle closure terminate all Job members even after the leader
exits; output pipes are joined only after this cleanup.
Unix pipe workers use nonblocking I/O with the original execution deadline and
a fixed 250ms cleanup tail. Leaving the Unix process group escapes that group's
containment, but cannot leave local pipe workers blocked. Missing output EOF or
unconfirmed cleanup retains partial bytes and cannot settle as success. The tail
only closes owned resources; it never extends execution authority.
Browser tools consume the same worker stop signal and signed execution deadline.
Cancellation drops the current CDP future, then stops loading and running scripts
on the exact owned tab while retaining the original agent control guard.
Cleanup refreshes tab metadata, invalidates old observation refs and requires a
fresh screenshot. It preserves the session, cookies and form data. An unconfirmed
stop is an explicit failure and never implies no side effect or allows replay.
The connector execution owner checks the same stop signal before reading its
pinned connection projection and before publishing the result. Its currently
advertised resources are local connection status/profile reads; this contract
does not invent a provider request or another connector transport.
MCP wire content is normalized into proto-defined `ToolResultContents`.
Short text remains inline; complete embedded text, image, audio and binary
bodies become `ToolResultResource` references with original size, MIME and digest.
The original execution capture writes these bytes into the same L2 registry under
`MCP_RESOURCE`; URI labels never authorize a path read or network fetch.
Publishing the retained original uses that registry's validated MIME as the
existing OSS multipart file-part `Content-Type`. OSS retains the declared type
subject to its upload policy; the filename cannot replace resource MIME.
The same multipart owner carries the MIME declared by a native file upload.
Selected snapshot lines use `text/plain` even when their preserved filename
ends in `.md`; the file-path builder must not substitute its generic default.
Callers without a declared MIME retain `application/octet-stream` and Station's
existing inference. Bucket, visibility, conversation scope, streamed progress,
authentication and non-replayable submission remain in the original upload path.
Completion still requires the actor-private object's exact MIME essence,
size and SHA-256. A CAS hit with different original metadata stays rejected;
publication cannot rewrite an existing object or weaken the receipt checks.
Raw base64 bodies do not enter normalized continuation JSON. A server artifact
array cannot introduce local references. MCP `isError` and transport failures
use the original qualified `ToolExecutionFailure` adapter and FAILED receipt.
Finalized captured resources remain in that receipt even when normalization
fails later; reading their metadata cannot finalize a live partial writer.
Configuration and policy stay in the original MCP owner. The stdio exchange,
HTTP/SSE exchange, content normalization and transport checks are separate
modules; none creates a second configuration or resource authority.
`application/mcp/mod.rs` binds `stdio.rs`, `http.rs` and `contents.rs`; its
`tests.rs` module exercises those same compiled owners, including original media
bytes and text MIME normalization. Transport or content copies must not remain
inline in `mod.rs`, where they would disconnect the extracted implementation
and its regression coverage.
Native MCP proof stages its original stdio fixture once into the bound actor
filesystem. The same actor file owner observes actual calls and writes the
release marker, including on remote Runtime Cells; orchestrator-local files
cannot stand in for the Desktop receiver's call log or release state.
Generic PNG, JPEG and WebP originals use `IMAGE` plus `tool_source`; only
browser captures carry `browser_source`. Before media preview, the original
reader verifies the full size and digest and decodes the declared format with
a 20 MiB byte limit and a 20-million-pixel image limit. PCM WAV preview
validates its RIFF length, format and data chunks. Unsupported formats retain
their original download and do not enter a media renderer.
The tool content view decodes the qualified `ToolResultContents` envelope.
Each resource must match the original Task, Turn, ToolCall, size, MIME and digest
in the existing artifact projection before it opens the original Portal.
Inline text remains inert text. The Portal uses the shared Image and AudioPlayer
primitives; a verified resource read never turns a registry reference into an
OS path or a URI fetch.
The original `TurnArtifact.tool_source` identifies Conversation, Turn, Attempt,
ToolCall, Device, CapabilitySession, request, fence and content role.
`ResourceRegistry` stores original bytes incrementally in its existing actor/device
L2 database and publishes immutable metadata only after the digest is known.
Pending writes keep that same typed source in the registry. Only the original
receipt ledger's interrupted-request recovery may finalize their captured bytes;
opening the registry or reading a page cannot finalize a live writer.
Recovery selects the exact request and fence and retains `RECONCILED_UNKNOWN`.
Its resources do not create success, model continuation or a new side effect.
Identical resource replay preserves metadata; changed scope or bytes conflicts.
Upload consumes a bounded registry reader through the original Station multipart
owner. That reader verifies the complete digest before accepting EOF.
Creating missing parent directories stays inside the original approved workspace
and side-effect receipt boundary. Rust write/edit share `WorkspaceFile`: it opens
the canonical granted root once and performs parent creation, original-byte reads,
exclusive staging and atomic replacement relative to directory handles. Existing
parent/target symlinks are rejected; a concurrent parent replacement cannot
redirect mutation outside the opened directory. It does not broaden grants.
Known device failures retain the proto-defined `ToolExecutionFailure` in the
original bounded-result JSON. The qualified ToolCall receives a FAILED receipt
with its original code, specific reason and recovery hint; it is not recorded
as applied and cannot contribute successful file-version provenance. Captured
stdout/stderr and other original resources remain readable with the FAILED
receipt. The original durable
ToolResult supplies those same bytes to model continuation, replay and UI.
Child execution inspection reads the original task owner and returns to the
parent; it does not create another task execution or expose the legacy
orchestration surface.

Logical file versions use the existing Task Workbench
[original-source contract](../task-workbench/data-model.md#成果). A supported
document's filename is presentation metadata, never a fixed example-name
admission rule. Version readers, exports and later inputs consume the same
immutable bytes and version content type.
Desktop's common text reader consumes those bytes in File Dock, the original
artifact detail and the selected logical version. It renders Markdown, inert
CSV/TSV cells, JSON and highlighted source without executing HTML or formulas.
Structured rendering and source pages are bounded independently of full-original
copy/export. Original artifact preview reuses the authorized download owner:
exact local registry identity and digest or the owned OSS copy, with an 8 MiB
UTF-8 document limit for full document previews. Retained tool originals use
continuous byte cursors on the producing device and through the same private
OSS owner on other devices, at most 64 KiB and 500 lines per displayed page.
Remote ranges require the receipt's exact size and SHA-256, a matching ETag,
Content-Range and response length; a whole-file fallback is rejected.
Ranges stop at complete UTF-8 characters and preserve CRLF; their response binds
offset, next offset, total size, original digest and range digest. The existing
artifact Store retains only the current page body and cursor history. Retired
Session and superseded read callbacks cannot publish another page.
The common original-text reader displays those pages without parsing a partial
JSON/Markdown document. When the first bounded read contains the complete
original, the Store also verifies its full digest and content type, then supplies
the complete document to the common format reader without pagination metadata.
CSV/JSON previews and the source switch therefore remain available for small
tool resources. Copy means the displayed page; Download reads the verified
complete original. ToolCall records link to their own retained resources in the
original Portal. Registry locators never become OS file paths: retained-resource
actions use that viewer or the original scoped save/download command. Full
downloads stream through the original transport and verify size and digest at
EOF before atomically publishing the selected destination. Session changes or
integrity failures remove only the request-owned temporary output and preserve
an existing destination.
The browser PNG tuple and 20 MiB cap are unchanged.

### 2.13 TurnUsage And Feedback

Usage records:

- Input, output, cache, image, reasoning, and tool-definition tokens.
- Provider/model and tool call counts.
- Tool and provider latency.
- Optional provider/tool cost and currency.

Feedback records:

- Immutable `turn_id` and assistant branch.
- Actor/rater, source, rating, optional categories/comment.
- Created/updated timestamp.

Feedback attribution uses ContextLedger and ToolCall references, not inference
from current Agent configuration.

### 2.14 ClientCapabilitySession

```protobuf
enum CapabilityPermissionKind {
  CAPABILITY_PERMISSION_KIND_UNSPECIFIED = 0;
  CAPABILITY_PERMISSION_KIND_CLIPBOARD = 1;
  CAPABILITY_PERMISSION_KIND_FILESYSTEM = 2;
  CAPABILITY_PERMISSION_KIND_CAMERA = 3;
  CAPABILITY_PERMISSION_KIND_MICROPHONE = 4;
  CAPABILITY_PERMISSION_KIND_NOTIFICATIONS = 5;
  CAPABILITY_PERMISSION_KIND_SCREEN_CAPTURE = 6;
}

message ClientCapabilityLease {
  string capability_session_id = 1;
  string ptid = 2;
  string device_id = 3;
  ClientPlatform platform = 4;
  repeated ClientCapability capabilities = 5;
  google.protobuf.Timestamp expires_at = 6;
  string connection_id = 7;
  string lease_id = 8;
  uint64 lease_revision = 9;
  string capability_set_hash = 10;
  string device_signing_key_id = 11;
}

message ClientCapability {
  string capability_id = 1;
  string schema_version = 2;
  CapabilityPermissionState permission = 3;
  CapabilityConstraints constraints = 4;
  CapabilityPermissionKind permission_kind = 5;
}
```

Rules:

- Station authenticates actor/device and issues the session lease.
- Registration accepts only the client capability advertisement, connection
  identity, and device signing-key ID. Station ignores or rejects
  client-selected actor, lease/session ID, revision, or expiry and applies its
  own maximum TTL.
- Capabilities describe typed operations, not arbitrary commands.
- Permission kind and state are reported by the client capability owner in the
  signed advertisement. Station must not derive a permission kind from a
  capability ID.
- `DENIED` and `PROMPT` require a non-unspecified permission kind.
  Permissionless capabilities may use an unspecified kind only while granted.
- A selected exact capability/schema with `DENIED` produces terminal
  `CLIENT_PERMISSION_DENIED` before ToolCall persistence or dispatch, with
  only `capability_id` and the enum wire name in `permission_kind`.
- Renewal requires the same authenticated actor/device/session, active lease,
  expected lease revision, capability-set hash, connection identity, and device
  signing-key ID. It advances revision and expiry only.
- Capability or signing-key changes require a new session, never an in-place
  renewal.
- The lease expires on timeout, disconnect, logout, Station switch, or explicit
  revocation. Revoke/expiry stops pull, dispatch, and pre-PREPARED execution.
- Multiple devices require explicit target selection or deterministic policy;
  Station never broadcasts a privileged request.
- Mobile and Desktop may advertise different capabilities.

`ClientResourceRef` is an opaque reference scoped to one actor, device,
capability session, capability, permission grant, integrity hash, and expiry.
Only the owning client kernel may resolve it to a local path or native handle.
Desktop Rust persists that mapping encrypted in an actor/device-scoped local
registry. Station and Web persist only opaque identity and bounded metadata.
An entry may survive session expiry only when a matching PREPARED receipt and
declared-idempotent recovery require it, and never beyond reconciliation
settlement or expiry.

`ClientCapabilityRequest` and `ClientCapabilityResult` carry turn/tool IDs,
capability/schema IDs, opaque resource references, bounded arguments/results,
approval evidence, sequence, and typed error. A result from another session or
expired lease is rejected.

## 3. Turn Event Contract

```protobuf
message TurnEvent {
  string event_id = 1;
  string turn_id = 2;
  uint64 sequence = 3;
  TurnEventType type = 4;
  google.protobuf.Timestamp occurred_at = 5;
  oneof payload {
    TurnStateChanged state_changed = 10;
    TextDelta text_delta = 11;
    TextCheckpoint text_checkpoint = 12;
    ThinkingDelta thinking_delta = 13;
    ToolCallRequested tool_call = 14;
    ApprovalRequested approval = 15;
    ToolCallResult tool_result = 16;
    ContextBuilt context = 17;
    RuntimeFallback fallback = 18;
    UsageUpdated usage = 19;
    TurnError error = 20;
    TurnCompleted completed = 21;
  }
}
```

Delivery:

- Monotonic sequence per turn.
- At-least-once.
- Client deduplication by `(turn_id, sequence)`.
- Cursor reconnect with retained replay and current snapshot.
- `error` and `completed` are terminal and mutually exclusive.
- Text deltas may be compacted after a durable checkpoint.

## 4. Command Contracts

### SubmitTurn

Required:

- Conversation ID.
- Client idempotency key.
- User input or attachments.
- Optional explicit runtime/model selection intent.
- Optional explicit thinking-mode override.
- Optional lower runtime budget.
- Optional client capability session selected for device-local work.

Same actor, conversation, and idempotency key returns the original turn.
Different payload with the same key retains the Station
`IDEMPOTENCY_CONFLICT` domain classification and projects the user-facing
`ADMISSION_DUPLICATE_CONFLICT` typed error with only
`idempotency_key_hash` and `existing_command_id`.

The request must not carry Agent identity/system prompt, retry authority,
arbitrary CLI command, runtime backend, allowed filesystem roots, or a local
workspace path. Station resolves these from Agent, conversation, runtime,
provider, and capability-session truth.

### CreateConversationAndSubmitTurn

Used by Home Chat when no conversation exists. Required:

- Actor-scoped client idempotency key and payload hash.
- Agent ID and expected Agent version.
- User input/attachments and readiness snapshot ID.

The mutation atomically creates one conversation and submits its first Turn.
Duplicate same-payload delivery returns the original conversation/Turn.
Different payload under the same key returns `IDEMPOTENCY_CONFLICT`. No empty
conversation remains when admission fails before acceptance.

### CancelTurn

Cancellation uses the original Turn lock and authenticated Topic owner.
Ordinary terminal mutations remain rejected. For an interrupted, failed or
cancelled Turn with an unresolved `UNKNOWN_SIDE_EFFECT`, an explicit owner
cancel records `unknown_receipt_abandoned_at` through ToolDispatch and returns
the command acknowledgement `unknown_receipt_abandoned`. Repeating it retains
the same timestamp. It closes receipt recovery, dispatch and continuation
authority, without changing the original Turn, Attempt, message, receipt status,
error or result. Diagnostic Tool facts expose this decision after reopening.
Files and partial output remain retained; Retry still rejects the unknown
physical outcome. Internal execution cancellation cannot make this decision.

### Revision Commands (`MCA-D08A`)

#### RegenerateTurn

Requires source assistant message. Creates a new turn and sibling branch. It
does not delete the source response.

Request:

- `conversation_id`
- `source_assistant_message_id`
- `client_idempotency_key`
- `expected_conversation_version`
- optional lower `requested_budget`

Response returns the existing or newly created Turn, sibling assistant message,
and updated Conversation. The source message must be terminal, visible, owned
by the actor, and part of the named conversation.

#### RetryTurn

Requires one failed, cancelled, or interrupted `source_turn_id`. It creates a new
`TurnAttempt` under that same Turn and does not create a message branch.
Request carries conversation ID, source Turn ID, idempotency key, and expected
conversation version. Retry is rejected for non-terminal, completed, or
superseded Turns.

An explicit credential repair may refresh a direct runtime binding only for
the same original failed Turn with zero ToolCalls across all its attempts.
Admission records a credential-free fingerprint of the effective Provider
owner, record, HTTP endpoint, protocol, model source and execution behavior on
each attempt. A repair requires that original fingerprint and unchanged
Agent/profile, thinking mode, capabilities and budget; a later Turn refreshing
the conversation binding cannot bypass this check. The conversation binding
and new attempt commit atomically, retaining every previous snapshot. The
candidate keeps current resolver provenance and must pass the ordinary strict
authority check before dispatch. Historical attempts without a fingerprint
cannot admit a credential repair.
External HTTP plugins do not use the builtin endpoint fingerprint: their
configuration and installed adapter version may change execution behavior.
Until the plugin invocation owner supplies a secret-free behavior identity,
plugin revision changes cannot qualify as credential-only repair.

An attempt rejected before runtime admission retains its terminal error but
has no runtime snapshot. A subsequent Retry takes model identity and credential
repair evidence from the newest integrity-checked, runtime-admitted attempt
of that same owned Turn. An empty rejected attempt cannot become the runtime
authority or hide a corrupt admitted snapshot.

An attempt rejected before runtime admission retains its terminal error but
has no runtime snapshot. A subsequent Retry takes model identity and credential
repair evidence from the newest integrity-checked, runtime-admitted attempt
of that same owned Turn. An empty rejected attempt cannot become the runtime
authority or hide a corrupt admitted snapshot.

Bound snapshot reads select the newest integrity-checked attempt that matches
the current binding. External session reset may use its prior snapshot only
through the external-runtime owner's committed reset fence. Shared Provider
retirement checks use effective owner and model-grant resolution, so a personal
same-name record cannot replace a revoked Station-owned Provider.

#### EditAndResend

Requires a visible source user message. Request carries conversation ID, source
user message ID, revised text/attachments, idempotency key, expected
conversation version, and optional lower runtime budget.

One transaction creates:

1. A user sibling with `parent_message_id` equal to the source parent and
   `replaces_message_id` equal to the source user message.
2. A new Turn rooted at that sibling.
3. A new active branch head and incremented conversation version.

The source message and all prior descendants remain immutable and selectable.

#### SelectActiveBranch

Request carries conversation ID, visible target message ID, idempotency key,
and expected conversation version. Station verifies that the target belongs to
the same conversation and is a valid branch head. The transaction changes only
`active_branch_message_id`, increments conversation version, and emits a
revision event. It never creates, edits, or deletes a message.

#### TombstoneMessage

Request carries conversation ID, message ID, idempotency key, expected
conversation version, and explicit destructive confirmation.

The transaction sets immutable tombstone metadata (`tombstoned_at`,
`tombstoned_by_ptid`, reason), increments conversation version, and removes the
message from normal timeline/context projection. It does not rewrite content,
lineage, Turn, Trace, usage, feedback, approval, or tool evidence.

If the active branch points at the tombstoned message or one of its
descendants, Station atomically selects the nearest visible ancestor; if no
valid visible branch remains, the active branch becomes empty. Active Turns,
queued intents, unresolved approvals/tools, or retention locks return
`ACTIVE_DEPENDENCY`.

#### Shared Revision Command Semantics

All five commands:

- derive `ptid` from authenticated context, never request payload;
- require `expected_conversation_version > 0`;
- deduplicate by `(ptid, command_kind, client_idempotency_key)`;
- return the original result for identical replay;
- return `IDEMPOTENCY_CONFLICT` for payload mismatch;
- return `VERSION_CONFLICT` for stale conversation revision;
- return `NOT_FOUND` for missing or foreign resources;
- return `INVALID_SOURCE_STATE` for incompatible source role/status;
- commit message/turn/attempt/branch/version/event changes atomically.

### ResetConversationRuntime

Valid only for a stateful external runtime. Requires expected conversation
version and explicit destructive confirmation. It terminates the current
external-session epoch, cleans runtime state, increments epoch, and clears the
resume handle.

```protobuf
enum ExternalRuntimeBindingState {
  EXTERNAL_RUNTIME_BINDING_STATE_UNSPECIFIED = 0;
  EXTERNAL_RUNTIME_BINDING_STATE_READY = 1;
  EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE = 2;
  EXTERNAL_RUNTIME_BINDING_STATE_RESET_PREPARED = 3;
  EXTERNAL_RUNTIME_BINDING_STATE_CLEANUP_FAILED = 4;
}

message ResetConversationRuntimeRequest {
  string conversation_id = 1;
  uint64 expected_conversation_version = 2;
  string client_idempotency_key = 3;
  bool destructive_confirmed = 4;
}

message ResetConversationRuntimeResponse {
  Conversation conversation = 1;
  uint64 closed_external_session_epoch = 2;
  bool replayed = 3;
}
```

Station persists one `ExternalRuntimeResetCommand` keyed by
`(ptid, client_idempotency_key)`. It records payload hash, old binding tuple,
reset fence, lifecycle state, safe error code, and committed response.
`RESET_PREPARED` is durable before process/session/home cleanup starts.
Successful cleanup advances exactly one epoch and emits one sequenced
`runtime_reset` event. Failed cleanup preserves the old tuple and records
`CLEANUP_FAILED`; the same command may retry it.

### CreateAndStartAgentTask

Required:

- Actor-scoped client idempotency key.
- Agent ID and expected Agent version.
- Title/instruction and optional accepted topic reference.
- Readiness snapshot ID.

The mutation atomically creates one durable Task and admits its first run.
Duplicate same-payload submission returns the original Task/run. Reusing the
key with different input returns `IDEMPOTENCY_CONFLICT`. Cancellation targets
the Task/run ID and is idempotent; it propagates to the canonical Turn when one
has been admitted.

### Capability Operation Commands

- `CreateCapabilityOperation`: idempotency key, operation kind, capability
  version, payload hash, target capability session, deadline.
- `CancelCapabilityOperation`: operation ID, expected revision, cancellation
  reason.
- `ReportCapabilityOperationEvent`: operation ID, executor lease ID, monotonic
  attempt epoch, fencing token, sequence, progress/result/error/cleanup
  outcome.
- `ReconcileCapabilityOperation`: operation ID and event cursor.
- `TakeOverCapabilityOperation`: operation ID, expected revision, new
  actor/device/session lease; valid only in takeover-eligible states and
  atomically increments attempt epoch/fence. It must provide an idempotent
  recovery contract or request cleanup-only settlement when side effects may
  already exist.
- `TakeOverCleanup`: operation ID, expected cleanup epoch, same resource/device
  scope and new cleanup lease; valid only after cleanup lease expiry.
- `ReconcileSideEffectReceipt`: ToolCall ID, same-device receipt recovery
  session, receipt attempt/fence and receipt hash.

Tool invocation is not a `CapabilityOperation`. It remains a `ToolCall` inside
the canonical Turn. Capability operations cover install/configure/test/connect/
reconnect/uninstall and their local resource lifecycle.

The existing device-signed `PullClientCapabilityRequests` also carries observed
`ClientCapabilityExecutionState` entries for running ToolCalls. Station checks
each entry against the actor/device/session and original request, ToolCall,
fencing token, dispatch sequence and payload hash. It returns stop controls
from the persisted Turn and ToolCall state. Counters are observations; they
cannot grant execution, change its fence, or supply a terminal result.

The Desktop worker owns and joins its admitted execution thread. PREPARED
submission and lease renewal are serialized; after PREPARED, the original
envelope remains immutable while the worker renews and polls. Renewal may
replace an unacknowledged pending dispatch but must not invalidate or reissue
an acknowledged PREPARED dispatch. A terminal receipt under an older lease
revision uses that dispatch's original recovery credential. Terminal submission
and renewal are serialized to avoid accepting a local authority check before
a concurrent renewal retires it.
The original durable side-effect latch is the admission point. It holds the
existing lease gate while checking Stop, revocation, the current expiry of the
same targeted lease and the original execution deadline. Stop/revoke publication
uses that gate: publication first prevents admission; latch first records an
already-admitted effect that Stop must stop and reconcile. A valid same-scope
renewal extends expiry without changing the acknowledged request or its recovery
identity. The latch releases the gate before tool execution; Stop publication
releases it before network revocation or joining the worker. Existing PREPARED
and terminal submission serialization remains unchanged.

Consequently, J03 `ERR-O06` applies to the ToolCall
`ReceiptRecoveryCredential` expiry boundary. The similarly named J04 cell
applies to the independent `CapabilityOperation` cleanup lease. Formal
evidence must not project either record as the other.

### Evaluation Commands

- Create/update benchmark/dataset/case mutations carry actor-scoped
  idempotency key and expected revision.
- `CreateEvaluationRun` pins dataset revision and target Agent/runtime/config/
  readiness snapshots.
- `StartEvaluationRun`, `CancelEvaluationRun`, and `RetryEvaluationCases` carry
  run ID, command kind, expected revision, idempotency key, and payload hash.
- `CancelEvaluationRun` first commits cancel-intent CAS before dispatching case
  cancellation; completion requires no cancel-intent fence.
- Cancellation propagates to non-terminal case Turns and records each
  cancellation acknowledgement.
- Retry accepts only failed/partial case IDs and creates a child run with linked
  source attempt/result IDs; the terminal parent never transitions.

## 5. Typed Errors

Required categories:

- Admission: queue full, duplicate conflict, active mutation conflict.
- Ownership/auth: forbidden actor, unauthorized resource.
- Runtime: unavailable, incompatible capability, resume unavailable.
- Client capability: executor unavailable, lease expired, permission denied,
  target disconnected, invalid resource reference.
- Provider: credential missing, rate limit, model unavailable, timeout.
- Context: overflow, invalid reference, attachment rejected.
- Tool: unknown tool, approval denied/expired, loop/budget exhausted.
- Lifecycle: cancelled, interrupted, stale version, terminal mutation.

Every typed error has stable code, locale key, retryability, terminality, and
safe structured arguments.

`CLIENT_PERMISSION_DENIED` is non-retryable and terminal for the submitted
Turn. Its only safe details are `capability_id` and `permission_kind`.
Permission correction is a later user action and never causes automatic
resubmission. Browser renders the same Station payload for a selected native
executor while its own MCA-D19E session remains capability-empty.

## 6. Persistence And Retention

- Conversation, messages, turns, attempts, semantic events, traces, feedback,
  and runtime bindings are durable Station state.
- Runtime homes and external sessions are Station-private runtime assets with
  conversation lifecycle cleanup.
- Text event chunks may be compacted after completion.
- Diagnostic exports are generated views, not a second source of truth.
- Deletion must remove or tombstone dependent runtime assets according to
  policy and must never leave active provider/tool processes.

V2 deletion/retention:

- Agent deletion first fences new Turns/Tasks/Evaluation runs. If active work
  exists, deletion returns `ACTIVE_DEPENDENCY` unless explicit cancel-and-delete
  is requested; cancellation/cleanup must become terminal before bindings are
  tombstoned and Home references removed. Historical snapshots retain safe
  display metadata.
- Manifest retirement blocks new binding/admission. Active ToolCalls keep their
  pinned manifest/fence until terminal; force retirement cancels/fences them.
  Historical manifest versions remain immutable while referenced by retained
  trace/evidence.
- Binding deletion uses expected revision, blocks new admission, and either
  waits for active ToolCalls or explicitly fences/cancels them. It never changes
  historical ToolCall snapshots.
- Device/session revocation transaction invalidates readiness and blocks new
  dispatch. Claims not yet dispatch-committed are cancelled. A dispatched claim
  is fenced; if a side effect may already exist it reconciles to applied,
  cancelled, or `UNKNOWN_SIDE_EFFECT` without redispatch. Cleanup remains
  required and visible.
- Normal OAuth disconnect atomically increments connection revision, marks it
  `disconnecting`, and blocks new admission. ToolCalls dispatch-committed before
  that transaction may finish under their pinned old revision; undispatched
  calls cancel. Security/credential revocation uses force-disconnect and fences
  even dispatched calls, which then reconcile without redispatch. Resource
  manifests become unavailable after in-flight settlement. Historical ToolCall
  snapshots remain redacted and inspectable.
- OAuth revoke first commits local disable/revision so no new admission can use
  the token, then runs an idempotent provider-revoke operation with bounded
  retry. Provider acknowledgement sets `revoked`; provider rejection/timeout
  sets `revocation_unconfirmed` while local state remains disabled and visibly
  recoverable. It never auto-reenables. Repeated revoke uses the same provider
  idempotency key and exposes the final provider-safe error.
- Benchmark deletion is rejected while active runs exist. Dataset/case delete
  tombstones source definitions; terminal run/attempt/result snapshots remain
  while referenced by terminal runs. Draft runs may cascade-delete.
- Evaluation run deletion is a separate explicit evidence-retention action and
  never deletes canonical Turn/Trace records. Terminal run/result snapshots are
  retained while their Turn/Trace evidence exists; retention expiry tombstones
  identifiers before hard deletion.
- Runtime homes/processes are deleted on reset/conversation deletion; cleanup
  failure is durable and blocks completion.

## 7. `MODERN_CHAT_AGENT_V1` Capability Profile

Required:

- Station-owned Agent definition, conversation, messages, turns, and trace.
- Direct Model Runtime with true streaming and cancellation.
- Deterministic ContextLedger covering history, memory, skills, knowledge,
  attachments, and tools.
- Multi-turn continuity, compression, branch-aware regenerate, and restart
  recovery.
- Model capability negotiation with explicit degradation/rejection.
- Bounded attempts, steps, tools, queue, time, tokens, and payloads.
- Policy-controlled builtin/MCP tool loop with approval and audit.
- Platform-neutral client capability session with opaque local resource refs.
- Sequenced replay plus App/browser reconciliation.
- Usage, feedback, diagnostic export, and fixed quality cases.
- Actor, credential, attachment, and local-capability isolation.

Optional and separately advertised:

- Registered stateless model CLI adapter under `DIRECT_MODEL`.
- Stateful `EXTERNAL_AGENT` runtime. When advertised, all runtime binding,
  external-session epoch, isolation, reset, and cleanup contracts are required.
- Structured/image output artifacts.

Excluded from this profile:

- Multi-Agent orchestration, voice/video, marketplace, and Mobile UI.

Mobile UI is excluded from delivery, but Mobile-compatible shared contracts
and capability degradation are required.

No runtime may claim profile support when a required capability is absent or
implemented only through an unapproved local fallback.

## 8. V2 Contract Additions

These are architecture-level contract shapes. Implementation remains
proto-first under `model/domain/agent/`; generated files are never edited.

### 8.1 HomeWorkProjection

```text
HomeWorkProjection
  ptid, revision, generated_at, freshness
  pinned_agents[], recent_work[], readiness
  brief_items[], needs_user_items[], active_tasks[]
  capability_summaries[], slice_errors[]
```

`recent_work` references canonical topic/task IDs. Slice errors preserve valid
accepted slices. The projection is read-only and rebuildable from Station truth.

### 8.2 CapabilityManifest

```text
CapabilityManifest
  capability_id, version, source_kind, source_instance_id
  display_metadata, input_schema_ref, output_schema_ref
  execution_owner, required_runtime_capabilities[]
  risk_class, default_approval_policy, secret_boundary, availability
```

Manifest identity is `(capability_id, version)`; display labels are not
identity.

### 8.3 AgentCapabilityBinding

```text
AgentCapabilityBinding
  binding_id, ptid, agent_id, capability_id, capability_version
  enabled, approval_policy, expected_agent_version
  revision, updated_at
```

Mutations require expected versions. Bindings never contain credentials.

### 8.4 CapabilityReadinessSnapshot

```text
CapabilityReadinessSnapshot
  snapshot_id, ptid, agent_id, runtime_snapshot_id
  model_capabilities, binding_revisions[], connection_revisions[]
  selected_client_session_id?, capabilities[]
  created_at, expires_at
```

Each result is `ready`, `degraded`, `unavailable`, `blocked`, or `unknown`,
with authority and typed reason. Turn admission pins the snapshot ID.

Ownership rules:

- Binding actor must own the Agent and may reference only visible manifests.
- Connector manifest actor and OAuth connection owner must match.
- Client-local readiness names one authenticated device/session; another device
  cannot satisfy or report its operation.
- Actor, device, session, lease, capability ID/version, and payload hash
  mismatch are hard rejection with audit evidence.

### 8.5 CapabilityOperation

```text
CapabilityOperation
  operation_id, idempotency_key, payload_hash
  ptid, capability_id, capability_version
  target_device_id, capability_session_id, executor_lease_id
  operation_kind, status, attempt, attempt_epoch, fencing_token, revision
  deadline, last_event_sequence, cancel_requested_at?, cancel_ack_at?
  desired_terminal_outcome?, cleanup_lease_id?, cleanup_epoch?
  cleanup_fencing_token?, cleanup_deadline?, side_effect_started_at?
  progress, result_ref?, error?, cleanup_outcome?
  created_at, updated_at, terminal_at?
```

```text
pending -> dispatched -> running
pending/dispatched/running/disconnected/reconnecting
  -> cancelling -> settling_cleanup(cancelled)
pending/dispatched/running/disconnected/reconnecting
  -> settling_cleanup(timed_out | failed)
dispatched/running -> disconnected -> reconnecting -> dispatched | running
running -> settling_cleanup(succeeded | failed)
settling_cleanup -> succeeded | cancelled | timed_out | failed | cleanup_failed
                   | unknown_side_effect
```

Events carry operation ID and monotonic sequence; repeated delivery is
idempotent. `(operation_id, attempt_epoch, sequence)` is unique. Lease takeover
increments attempt epoch and fencing token; the old executor cannot report
accepted progress/result. A result is accepted only from the bound actor/device/
session/lease before lease/deadline expiry. Cancellation wins when its durable
fence commits before the result fence; otherwise the committed result wins.
Timeout commits a desired terminal fence and enters cleanup settlement.
Every outcome, including pending cancellation with no spawned resource, passes
through `settling_cleanup` (a no-op cleanup may acknowledge immediately).
Cleanup failure commits `cleanup_failed`, never rewrites another terminal
outcome. Late events are rejected audit facts.

Takeover is allowed only in `dispatched`, `running`, `disconnected`, or
`reconnecting`, before a terminal/cleanup fence. If no side effect started, the
new lease may execute. If side effects may exist, takeover requires an
operation-specific idempotent recovery protocol; otherwise state becomes
`settling_cleanup(unknown_side_effect)` and no repeat execution is allowed.
The old executor loses business progress/result authority but retains a scoped
`cleanup_lease_id` that can report cleanup only. The new executor coordinates
cleanup when the old executor is unreachable.

Cleanup settlement has an independent lease epoch/fence. `TakeOverCleanup` is
allowed only in `settling_cleanup` after cleanup lease expiry and only on an
authenticated compatible executor for the same device/resource scope. It
increments cleanup epoch/fence. Old cleanup reports are rejected. If no
compatible executor appears before cleanup deadline, Station commits
`cleanup_failed` with orphan-resource diagnostics; the operation never remains
non-terminal indefinitely.

### 8.6 ConnectorResourceManifest

```text
ConnectorResourceManifest
  ptid, connector_id, oauth_connection_id, connection_revision
  resource_id, resource_version
  scopes[], tool_manifests[], status, expires_at?
```

Tokens remain in the OAuth owner. Expiry or scope loss invalidates readiness.

### 8.7 Evaluation Aggregate

```text
EvaluationBenchmark
  benchmark_id, ptid, name, rubric, revision
EvaluationDataset
  dataset_id, benchmark_id, ptid, name, revision
EvaluationTestCase
  case_id, dataset_id, input, expected, rubric_override?, revision
EvaluationRun
  run_id, ptid, idempotency_key, payload_hash, revision
  parent_run_id?, command_kind, mutation_scope
  cancel_intent_fence?, cancel_ack_deadline?, terminal_fence
  dataset_id, dataset_revision, target_agent_snapshot
  readiness_snapshot_id, status, progress
  metrics?, metrics_version?, metrics_comparability?
  created_at, terminal_at?
EvaluationCaseAttempt
  attempt_id, run_id, case_id, attempt, idempotency_key
  source_attempt_id?, source_result_id?
  turn_id, status, output_ref?, score?, error?
  cancellation_ack_at?, terminal_at?
EvaluationResult
  result_id, run_id, case_id, attempt_id
  output_ref, score, rubric_version, terminal_status, created_at
```

```text
draft -> pending -> running
running -> cancel_intent_committed -> cancelling -> cancelled | partial
running -> completed | partial | failed
partial/failed -> create child retry run -> pending
client projection -> restoring -> authoritative running/terminal readback
```

Unique constraints:

- `(ptid, command_kind, idempotency_key)` for mutations. `mutation_scope`
  and all command inputs are part of `payload_hash`; reusing the key for another
  resource/case set/snapshot returns `IDEMPOTENCY_CONFLICT`.
- `(run_id, case_id, attempt)` for attempts.
- one `EvaluationResult` per terminal attempt.
- one active scheduler claim per `(run_id, case_id, attempt)`.

Duplicate scheduler delivery returns the existing attempt/Turn. Terminal
EvaluationRun states never transition. `restoring` is a client projection state,
not an aggregate transition. Retry creates a child run containing selected
failed/incomplete cases and links `parent_run_id`; the parent remains terminal.
`mutation_scope` is audit/routing metadata, never part of idempotency
uniqueness. Create-run uses `dataset:<revision>:target:<snapshot>`;
update/start/cancel uses `run:<id>`; retry uses `parent-run:<id>`. The selected
case set is payload and therefore changes `payload_hash`. Create benchmark/dataset/case
uses `benchmark:create`, `benchmark:<id>:dataset:create`, or
`dataset:<id>:case:create`. Update/delete uses
`benchmark:<id>`, `dataset:<id>`, or `case:<id>`.

For each case, metrics use the terminal result from the highest accepted
attempt inside that run. Terminal status, terminal fence, metrics,
metrics_version, comparability, and revision freeze in one Station transaction.
Completed metrics are comparable. Partial/failed/cancelled metrics include only
terminal results and are marked non-comparable with coverage counts.

Cancel uses CAS `(run_id, expected_revision, status=running,
cancel_intent_fence=null)` to commit `cancel_intent_fence` and `cancelling`
before cancellation is dispatched. Completion CAS requires
`cancel_intent_fence=null`, so it cannot pass a committed cancellation intent.
Results committed before the intent remain. Non-terminal case Turns acknowledge
cancel before the terminal cancellation transaction atomically freezes status,
terminal fence, metrics/version/comparability, and run revision.

Pending runs cancel atomically without case acknowledgements. Running
cancellation has a bounded acknowledgement deadline. At deadline, Station
fences unresolved case Turns as `interrupted`; if all local/external cleanup is
confirmed the run becomes `cancelled`, otherwise it becomes `partial` with
typed `CANCEL_ACK_TIMEOUT`/cleanup errors and non-comparable coverage metrics.
It never remains `cancelling` indefinitely.

Child retry run records `parent_run_id`; each child attempt records exact
`source_attempt_id` and `source_result_id`. Parent metrics never change.

### 8.8 V2 Typed Errors

- Home: projection stale, slice unavailable, readiness unresolved.
- Catalog: manifest missing/version stale/schema invalid.
- Binding: version conflict, capability unavailable, policy invalid.
- Operation: executor unavailable, lease expired, cancelled, timeout,
  disconnected, cleanup failed, unknown side effect, stale fence.
- Connector: OAuth expired, scope denied, resource removed, manifest stale.
- Evaluation: dataset revision conflict, target snapshot invalid, run not
  cancellable, case retry conflict, evaluator unavailable.

### 8.9 Fenced Client Capability Execution

The core contract is accepted by `MCA-D19`. The recovery additions below are
accepted by `MCA-D19A`; G1-C remains blocked until they are generated
proto-first and implemented in Station.

`ClientCapabilityRequest` extends the portable execution envelope with:

```protobuf
message ClientCapabilityRequest {
  string request_id = 1;
  string turn_id = 2;
  string tool_call_id = 3;
  string capability_session_id = 4;
  string capability_id = 5;
  string schema_version = 6;
  repeated ClientResourceRef resource_refs = 7;
  bytes bounded_arguments = 8;
  string approval_id = 9;
  uint64 sequence = 10;
  string attempt_id = 11;
  string target_device_id = 12;
  string decision_id = 13;
  uint64 decision_revision = 14;
  string execution_claim_id = 15;
  string executor_lease_id = 16;
  uint64 fencing_token = 17;
  uint64 dispatch_sequence = 18;
  string payload_hash = 19;
  google.protobuf.Timestamp execution_deadline = 20;
  string tool_batch_id = 21;
  ClientExecutionReplayPolicy replay_policy = 22;
  string external_idempotency_key = 23;
  ReceiptRecoveryCredential recovery_credential = 24;
  google.protobuf.Timestamp reconciliation_deadline = 25;
  uint64 capability_lease_revision = 26;
}
```

```protobuf
enum ClientExecutionReplayPolicy {
  CLIENT_EXECUTION_REPLAY_POLICY_UNSPECIFIED = 0;
  CLIENT_EXECUTION_REPLAY_POLICY_NO_REPLAY_AFTER_PREPARED = 1;
  CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY = 2;
}

message ReceiptRecoveryCredential {
  string credential_id = 1;
  string device_signing_key_id = 2;
  bytes nonce = 3;
  string scope_hash = 4;
  google.protobuf.Timestamp expires_at = 5;
}

message ReceiptRecoveryScopePayload {
  string actor_ptid = 1;
  string device_id = 2;
  string request_id = 3;
  string tool_call_id = 4;
  string execution_claim_id = 5;
  uint64 capability_lease_revision = 6;
  uint64 fencing_token = 7;
  string payload_hash = 8;
  ClientExecutionReplayPolicy replay_policy = 9;
  google.protobuf.Timestamp execution_deadline = 10;
  google.protobuf.Timestamp reconciliation_deadline = 11;
  string credential_id = 12;
  string device_signing_key_id = 13;
  bytes nonce = 14;
}
```

`scope_hash` is Station-computed over actor, device, request, ToolCall,
execution claim, lease revision, fence, payload hash, replay policy, and both
deadlines. It is descriptive input to the signature and is always checked
against the persisted credential row; it is not trusted from the client. The
terminal `result_id` is bound when the nonce CAS stores the first valid receipt
digest.

Envelope construction is two-stage to avoid a circular hash:

```text
payload_hash = SHA-256(
  deterministic-protobuf(
    ClientCapabilityRequest with
      payload_hash = ""
      recovery_credential = absent
  )
)
scope_hash = SHA-256(
  deterministic-protobuf(
    actor_id, device_id, request_id, tool_call_id, execution_claim_id,
    capability_lease_revision, fencing_token, payload_hash, replay_policy,
    execution_deadline, reconciliation_deadline, credential_id,
    device_signing_key_id, nonce
  )
)
```

Station computes `payload_hash` first, then creates the credential and
`scope_hash`, and commits both with the outbox. Client and Station verify the
same two-stage definition. The credential is integrity-checked against its
persisted row rather than recursively included in `payload_hash`.

The executor acknowledgement/result contract is:

```protobuf
enum ClientCapabilityReceiptStatus {
  CLIENT_CAPABILITY_RECEIPT_STATUS_UNSPECIFIED = 0;
  CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED = 1;
  CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED = 2;
  CLIENT_CAPABILITY_RECEIPT_STATUS_FAILED = 3;
  CLIENT_CAPABILITY_RECEIPT_STATUS_RECONCILED_UNKNOWN = 4;
}

message ClientCapabilityReceipt {
  string request_id = 1;
  string turn_id = 2;
  string tool_call_id = 3;
  string capability_session_id = 4;
  string target_device_id = 5;
  string decision_id = 6;
  uint64 decision_revision = 7;
  string execution_claim_id = 8;
  string executor_lease_id = 9;
  uint64 fencing_token = 10;
  uint64 dispatch_sequence = 11;
  string payload_hash = 12;
  string side_effect_receipt_id = 13;
  ClientCapabilityReceiptStatus status = 14;
  bytes bounded_result = 15;
  string error_code = 16;
  uint64 sequence = 17;
  google.protobuf.Timestamp occurred_at = 18;
  string result_id = 19;
  string tool_batch_id = 20;
  ReceiptRecoveryProof recovery_proof = 21;
}

message ReceiptRecoveryProof {
  string credential_id = 1;
  bytes nonce = 2;
  string device_signing_key_id = 3;
  bytes signature = 4;
}

message ReceiptRecoverySigningPayload {
  string domain = 1;
  string credential_id = 2;
  bytes nonce = 3;
  string device_signing_key_id = 4;
  string scope_hash = 5;
  bytes receipt_digest = 6;
}

message ClientCapabilityAdvertisement {
  string advertisement_id = 1;
  ClientPlatform platform = 2;
  repeated ClientCapability capabilities = 3;
  string connection_id = 4;
  string device_signing_key_id = 5;
  string device_id = 6;
}

message RegisterClientCapabilityLeaseRequest {
  reserved 1;
  reserved "lease";
  ClientCapabilityAdvertisement advertisement = 2;
  ClientCapabilityCommandProof command_proof = 3;
}

message RegisterClientCapabilityLeaseResponse {
  ClientCapabilityLease lease = 1;
  ClientCapabilityCommandErrorCode error_code = 2;
}

message RenewClientCapabilityLeaseRequest {
  string capability_session_id = 1;
  string lease_id = 2;
  uint64 expected_lease_revision = 3;
  string capability_set_hash = 4;
  string device_signing_key_id = 5;
  ClientCapabilityCommandProof command_proof = 6;
}

message RenewClientCapabilityLeaseResponse {
  ClientCapabilityLease lease = 1;
  ClientCapabilityCommandErrorCode error_code = 2;
}

enum ClientCapabilityLeaseRevokeReason {
  CLIENT_CAPABILITY_LEASE_REVOKE_REASON_UNSPECIFIED = 0;
  CLIENT_CAPABILITY_LEASE_REVOKE_REASON_USER_LOGOUT = 1;
  CLIENT_CAPABILITY_LEASE_REVOKE_REASON_STATION_SWITCH = 2;
  CLIENT_CAPABILITY_LEASE_REVOKE_REASON_WORKER_SHUTDOWN = 3;
  CLIENT_CAPABILITY_LEASE_REVOKE_REASON_DEVICE_KEY_REVOKED = 4;
  CLIENT_CAPABILITY_LEASE_REVOKE_REASON_ADMIN_POLICY = 5;
}

message RevokeClientCapabilityLeaseRequest {
  string capability_session_id = 1;
  string lease_id = 2;
  uint64 expected_lease_revision = 3;
  ClientCapabilityLeaseRevokeReason reason = 4;
  ClientCapabilityCommandProof command_proof = 5;
}

message RevokeClientCapabilityLeaseResponse {
  string capability_session_id = 1;
  string lease_id = 2;
  uint64 lease_revision = 3;
  google.protobuf.Timestamp revoked_at = 4;
  ClientCapabilityLeaseRevokeReason reason = 5;
  ClientCapabilityCommandErrorCode error_code = 6;
}

message PullClientCapabilityRequestsRequest {
  string capability_session_id = 1;
  string device_id = 2;
  uint64 after_sequence = 3;
  uint32 limit = 4;
  ClientCapabilityCommandProof command_proof = 5;
}

message PullClientCapabilityRequestsResponse {
  repeated ClientCapabilityRequest requests = 1;
  uint64 last_sequence = 2;
  ClientCapabilityCommandErrorCode error_code = 3;
}

message SubmitClientCapabilityReceiptRequest {
  ClientCapabilityReceipt receipt = 1;
  ClientCapabilityCommandProof command_proof = 2;
}

message SubmitClientCapabilityReceiptResponse {
  bool accepted = 1;
  bool replayed = 2;
  string result_id = 3;
  string continuation_id = 4;
  ClientCapabilityReceiptErrorCode error_code = 5;
  ClientCapabilityCommandErrorCode command_error_code = 6;
}

message SubmitClientCapabilityRecoveryReceiptRequest {
  ClientCapabilityReceipt receipt = 1;
}

message SubmitClientCapabilityRecoveryReceiptResponse {
  SubmitClientCapabilityReceiptResponse result = 1;
}
```

```protobuf
enum ClientCapabilityCommandDomain {
  CLIENT_CAPABILITY_COMMAND_DOMAIN_UNSPECIFIED = 0;
  CLIENT_CAPABILITY_COMMAND_DOMAIN_REGISTER_LEASE = 1;
  CLIENT_CAPABILITY_COMMAND_DOMAIN_RENEW_LEASE = 2;
  CLIENT_CAPABILITY_COMMAND_DOMAIN_REVOKE_LEASE = 3;
  CLIENT_CAPABILITY_COMMAND_DOMAIN_PULL_REQUESTS = 4;
  CLIENT_CAPABILITY_COMMAND_DOMAIN_SUBMIT_ACTIVE_RECEIPT = 5;
}

message ClientCapabilityCommandProof {
  string command_id = 1;
  string device_signing_key_id = 2;
  bytes nonce = 3;
  google.protobuf.Timestamp issued_at = 4;
  bytes signature = 5;
}

message ClientCapabilityCommandSigningPayload {
  ClientCapabilityCommandDomain domain = 1;
  string actor_ptid = 2;
  string device_id = 3;
  string command_id = 4;
  bytes body_hash = 5;
  bytes nonce = 6;
  google.protobuf.Timestamp issued_at = 7;
}

enum ClientCapabilityCommandErrorCode {
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_UNSPECIFIED = 0;
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_PROOF_REQUIRED = 1;
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_KEY_NOT_FOUND = 2;
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_DEVICE_KEY_REVOKED = 3;
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_SIGNATURE_INVALID = 4;
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_PROOF_EXPIRED = 5;
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_NONCE_CONFLICT = 6;
  CLIENT_CAPABILITY_COMMAND_ERROR_CODE_BODY_CONFLICT = 7;
}
```

Typed Station endpoints:

```text
POST /agent/capability/lease/register
POST /agent/capability/lease/renew
POST /agent/capability/lease/revoke
POST /agent/capability/requests/pull
POST /agent/capability/receipt
POST /agent/capability/receipt/recover
```

The active receipt endpoint requires actor JWT plus capability command proof.
The recovery endpoint requires a terminal receipt plus D19A recovery proof and
does not require a live actor JWT. It derives actor/device/key from the
persisted credential and ignores header identity. Both endpoints invoke the
same terminal-result CAS. Recovery is not exposed as an execution or lease
endpoint.

The active endpoint rejects `recovery_proof`; the recovery endpoint requires it
and has no generic command-proof field. This endpoint split prevents proof-mode
downgrade.

Canonical capability-command signing:

```text
body_hash = SHA-256(
  deterministic-protobuf(request with command_proof absent)
)
signed_bytes = deterministic-protobuf(
  ClientCapabilityCommandSigningPayload {
    domain,
    authenticated_actor_ptid,
    request_or_lease_device_id,
    command_id,
    body_hash,
    nonce,
    issued_at
  }
)
signature = Ed25519.sign(actor_device_private_key, signed_bytes)
```

Station resolves the current verified key by authenticated actor, signed device
ID, and signing-key ID. `X-Device-ID` must equal the signed device ID but never
selects authority. Proof age may differ from Station time by at most 60 seconds.

The new messages and field numbers above are reserved by accepted D19A.
Registration field 1 is retired rather than reused: an old embedded
`ClientCapabilityLease` payload must decode with no advertisement and fail
closed. Renaming wire field 20 from `deadline` to `execution_deadline`
preserves its field number and changes its semantics explicitly. No handwritten
transport type may replace this shared contract.

Canonical recovery signature:

```text
domain = "peers-touch/agent/tool-receipt-recovery/v1"
receipt_digest = SHA-256(
  deterministic-protobuf(ClientCapabilityReceipt without recovery_proof)
)
signed_bytes = deterministic-protobuf(
  ReceiptRecoverySigningPayload
)
signature = Ed25519.sign(actor_device_private_key, signed_bytes)
```

Station loads actor/device from the persisted credential, resolves the active
verified key by `(actor, device, device_signing_key_id)`, recomputes both
hashes, and verifies the signature. Client-supplied or header actor/device
fields never select the recovery key.

State transitions:

```text
ToolCall:
  waiting_approval
    -> approved/denied/expired
  approved
    -> dispatch_committed
  dispatch_committed
    -> prepared
  prepared
    -> applied | failed | unknown_side_effect
  applied
    -> result_committed
  result_committed
    -> batch_settled

ToolBatch:
  open
    -> ready_for_continuation | blocked

TurnContinuation:
  ready
    -> claimed
  claimed
    -> completed | ready | reconciliation_required

ReceiptAttempt:
  none -> PREPARED -> APPLIED | FAILED | RECONCILED_UNKNOWN

RecoveryCredential:
  issued -> consumed
  issued -> expired | invalidated_by_device_key_revoke

CapabilityCommand:
  unseen -> verified -> committed
  verified -> identical_replay
  verified -> nonce_conflict | expired | key_revoked
```

Transactional invariants:

- Decision submission uses
  `(approval_id, tool_call_id, decision_id, expected_revision,
  idempotency_key, payload_hash)`.
- The first valid decision increments `decision_revision`. Repeating the same
  key and payload returns the original decision acknowledgement. Reusing the
  key with another payload returns `IDEMPOTENCY_CONFLICT`; a stale expected
  revision returns `STALE_REVISION`.
- Decision, claim, dispatch sequence, and one targeted outbox envelope are
  committed before delivery. The same transaction persists one recovery
  credential/nonce record. No client claim command exists.
- Envelope payload and recovery scope use the two-stage canonical hashes above;
  neither implementation may hash a self-referential credential structure.
- `(tool_call_id, fencing_token)` identifies one receipt attempt;
  `(request_id, payload_hash)` is immutable.
- `result_id` identifies the immutable terminal payload for one ToolCall.
  `(tool_call_id, result_id)` is unique, and a ToolCall accepts at most one
  terminal result.
- `tool_batch_id` identifies all ToolCalls parsed from one provider response
  under one Turn attempt. It is generated and persisted by Station before any
  member dispatch.
- `PREPARED` is persisted by the selected client kernel before side effects.
  A duplicate envelope returns the existing receipt/result.
- `PREPARED` is accepted only from the bound actor/device/session/lease
  revision/claim/fence before `execution_deadline`.
- A terminal receipt before `execution_deadline` may use the active lease. A
  terminal receipt after lease revoke/expiry or execution-deadline expiry
  requires a valid recovery proof, matching PREPARED row, and unexpired
  `reconciliation_deadline`.
- Recovery accepts only `APPLIED|FAILED|RECONCILED_UNKNOWN`; it cannot create
  PREPARED, renew a lease, request work, redispatch, or continue a Turn.
- Nonce consumption and terminal ToolResult CAS are one transaction. Identical
  digest replay returns the stored acknowledgement; another digest returns
  `RECOVERY_NONCE_CONFLICT`.
- A late valid `APPLIED` receipt records the authoritative side-effect fact,
  but a cancelled, expired, or otherwise blocked Turn/ToolBatch remains blocked
  and cannot gain a continuation.
- For such a late receipt, immutable `ToolResult` stores the observed APPLIED
  fact while the already-terminal ToolCall/Turn lifecycle state remains
  cancelled or expired. Result truth does not rewrite lifecycle truth.
- Register, renew, revoke, pull, and active-lease receipt paths verify a
  capability command proof before reading or mutating lease/outbox/result
  authority.
- The command ledger binds `(actor_id, device_id, signing_key_id, nonce)` to one
  command ID and body digest. Identical write replay reconstructs the same
  durable response; another digest conflicts. Identical pull may re-read the
  same `after_sequence`.
- Revoking the verified device key invalidates all subsequent generic command
  proofs and recovery proofs for that key.
- Key revocation is checked synchronously on every proof verification.
  Outstanding PREPARED calls need no cross-subserver mutation hook; the
  reconciliation worker settles them UNKNOWN at deadline when no valid proof
  can arrive.
- Each terminal receipt commits its unique ToolCall result atomically. When the
  submitted receipt is the final member of a batch and every member is
  `APPLIED`, the same transaction marks the batch ready and creates the unique
  continuation key `(turn_id, attempt_id, tool_batch_id)`.
- A batch containing `DENIED`, `EXPIRED`, `FAILED`, `CANCELLED`, or
  `RECONCILED_UNKNOWN` becomes `blocked` and creates no automatic
  continuation. "Continue without tool" is a separate explicit recovery
  command and therefore cannot reuse or mutate the blocked continuation key.
- `SubmitToolApprovalDecisionRequest.recovery` binds the owned Topic, Turn,
  source attempt and expected Topic version. Its complete tuple participates in
  the original decision hash. Accepted recovery returns a typed acknowledgement
  containing the source/new attempts, continuation and committed Topic version.
  Revision admission, denied feedback messages, the new integrity-checked
  `RuntimeSnapshot.tool_approval_recovery`, Topic CAS and decision acknowledgement
  share the same transaction. The queue key is
  `(original_turn_id, new_attempt_id, original_tool_batch_id)`.
  The snapshot retains denied call/name/capability identities and feedback
  message IDs; those are policy feedback, never `ToolResult` or APPLIED receipts.
  The runtime snapshot hash includes the entire recovery object when present:
  source attempt, batch, decision, denied identities and feedback IDs. A changed
  recovery object with the original committed hash cannot authorize reading or
  dispatch. Snapshots without recovery retain their original hash representation.
  Original pending directions move to the new attempt without changing their
  text, sequence or command identity.
- Duplicate result delivery returns the original acknowledgement. It cannot
  append a second ToolResult event or schedule another model step.
- A Station continuation worker claims `ready` rows with a durable lease. An
  expired claim returns to `ready` only when no provider request was emitted.
  After provider request emission, replay uses the continuation key as provider
  idempotency identity when supported; otherwise an ambiguous crash becomes
  `reconciliation_required` and is never retried automatically.
- Completion persists the provider response and marks the continuation
  `completed` in one transaction. Restart recovery scans only `ready`, expired
  pre-emission claims, and provider-idempotent emitted claims.
- Lease takeover before `PREPARED` increments the fence and may redispatch.
  After `PREPARED`, takeover requires external idempotency; otherwise the
  terminal outcome is `UNKNOWN_SIDE_EFFECT`.
- Post-restart execution is never authorized by the local receipt ledger or
  recovery credential. For `REPLAY_WITH_EXTERNAL_IDEMPOTENCY`, Station may
  CAS-take over a PREPARED ToolCall only under a current matching lease and
  before the original execution deadline. It keeps ToolCall/decision/claim,
  immutable arguments, and the external idempotency key; increments the fence;
  rebinds lease/session/revision; and issues a new request/outbox envelope,
  payload hash, and recovery credential.
- The takeover transaction invalidates the prior recovery credential. Old-fence
  terminal submissions are audit-only rejects. Resource-bearing takeover fails
  closed until a separate cross-session resource-rebind contract is accepted.
- `NO_REPLAY_AFTER_PREPARED` never executes again after restart.
  `REPLAY_WITH_EXTERNAL_IDEMPOTENCY` requires a non-empty key and reuses that
  exact key; an unspecified policy fails closed.
- Reconciliation deadline expiry or device signing-key revoke converts
  unresolved PREPARED work to `UNKNOWN_SIDE_EFFECT` without continuation.

Delivery uses a Station-owned targeted capability-session outbox/stream. A
TurnEvent may project proposal, decision, and terminal result to Web, but the
executable envelope is consumed by the client capability kernel and is never a
Web execution command. Actor identity is derived from authenticated transport
context for lease registration, targeted pull, and receipt submission; it is
never accepted from these request bodies.

Station persistence adds:

```text
ClientCapabilityLease:
  actor_id, device_id, capability_session_id, lease_id, lease_revision
  capability_set_hash, device_signing_key_id, connection_id
  expires_at, revoked_at?, revoke_reason?

ReceiptRecoveryCredential:
  credential_id, actor_id, device_id, device_signing_key_id
  request_id, tool_call_id, execution_claim_id, capability_lease_revision
  fencing_token, payload_hash, replay_policy
  scope_hash, nonce_hash, issued_at, expires_at
  consumed_receipt_digest?, consumed_result_id?, consumed_ack_ref?
  consumed_at?, invalidated_at?

ClientCapabilityCommand:
  actor_id, device_id, device_signing_key_id, nonce_hash
  command_id, command_domain, body_hash, issued_at
  outcome_code, lease_id?, lease_revision?, response_ref?
  committed_at, expires_at
```

Unique constraints:

- one active lease revision per `(actor_id, device_id,
  capability_session_id, lease_id)`;
- one recovery credential per `(tool_call_id, fencing_token)`;
- one consumed terminal digest per credential nonce;
- one terminal result per ToolCall.
- one command digest per `(actor_id, device_id, device_signing_key_id,
  nonce_hash)`;

Typed receipt errors add `RECOVERY_REQUIRED = 8`,
`RECOVERY_CREDENTIAL_EXPIRED = 9`, `RECOVERY_SCOPE_MISMATCH = 10`,
`RECOVERY_SIGNATURE_INVALID = 11`, `RECOVERY_DEVICE_KEY_REVOKED = 12`, and
`RECOVERY_NONCE_CONFLICT = 13`.

### 8.10 Runtime Advertisement And Activity Snapshots

MCA-D19D adds production readback contracts:

```protobuf
enum RuntimeAdvertisementState {
  RUNTIME_ADVERTISEMENT_STATE_UNSPECIFIED = 0;
  RUNTIME_ADVERTISEMENT_STATE_READY = 1;
  RUNTIME_ADVERTISEMENT_STATE_DEGRADED = 2;
  RUNTIME_ADVERTISEMENT_STATE_NOT_ADVERTISED = 3;
  RUNTIME_ADVERTISEMENT_STATE_BLOCKED = 4;
}

message EffectiveRuntimeAdvertisement {
  RuntimeKind runtime_kind = 1;
  string runtime_id = 2;
  RuntimeAdvertisementState state = 3;
  string reason_code = 4;
}

message EffectiveRuntimeProfileSnapshot {
  string snapshot_id = 1;
  string ptid = 2;
  string agent_id = 3;
  string profile_id = 4;
  uint64 profile_revision = 5;
  string readiness_snapshot_id = 6;
  repeated EffectiveRuntimeAdvertisement runtimes = 7;
  google.protobuf.Timestamp observed_at = 8;
}

message RuntimeActivityCounters {
  uint64 runtime_bindings_created = 1;
  uint64 external_sessions_created = 2;
  uint64 runtime_homes_created = 3;
  uint64 processes_started = 4;
  uint64 workspaces_created = 5;
}

message RuntimeActivitySnapshot {
  string snapshot_id = 1;
  string owner = 2;
  string owner_instance_id = 3;
  string ptid = 4;
  RuntimeKind runtime_kind = 5;
  string runtime_id = 6;
  string counter_epoch = 7;
  RuntimeActivityCounters counters = 8;
  google.protobuf.Timestamp observed_at = 9;
}
```

Rules:

- Station returns every known conditional runtime candidate explicitly; omitted
  rows are `UNKNOWN`, never `NOT_ADVERTISED`.
- `runtime_id` identifies a registered candidate such as `external-agent` or
  `trae-cli`; it is not a command or executable path.
- Station activity counters are actor-scoped and monotonic within the Station
  counter epoch.
- Desktop activity counters are actor/device/boot-scoped and monotonic within
  the Desktop boot epoch.
- Snapshot requests are read-only and expose no reset, decrement, or arbitrary
  actor selector.
- Counter comparison requires equal owner, owner instance, actor, epoch,
  profile revision, and readiness snapshot identity.
- Values contain no local path, PID, command line, credential, or secret.

### 8.11 Trusted Package Catalog Snapshot

MCA-D20 defines an exact-byte signed discovery contract:

```text
CatalogTrustRoot:
  source_id, publisher_id
  signing_key_id, public_key
  trust_class

CatalogTransport:
  official_station:
    endpoint_path, distribution_id
  user_pinned_github:
    repository, branch, manifest_path

CatalogSourceRegistration:
  display_name, built_in, enabled
  trust_root
  transport

CatalogEnvelopeV1:
  schema_version = "peers.package-catalog.envelope.v1"
  payload_base64
  signing_key_id
  signature_base64

CatalogSnapshotV1 payload:
  schema_version = "peers.package-catalog.v1"
  source_id, publisher_id, revision, generated_at
  revoked_at?
  packages[]

CatalogPackageV1:
  package_id, package_type, version
  name, description, publisher_id
  artifact_encoding, artifact_content, artifact_sha256
  license?, homepage?, repository?, keywords[]
  revoked_at?
```

The Ed25519 signature covers the exact decoded `payload_base64` bytes with
domain separator `peers-touch/package-catalog/v1\0`. The verifier resolves the
public key only from `CatalogTrustRoot`, checks that envelope key ID matches the
pinned key, then validates source ID, publisher ID, schema, revision, package
IDs, semantic versions, artifact encodings, artifact hashes, and bounded sizes.
Transport metadata cannot modify the trust root.

MCA-D20A adds one proto-first Station distribution response:

```text
GetOfficialPackageCatalogResponse:
  envelope_json
  media_type = "application/json"
  distribution_id = "peers-official-station-v1"
  envelope_sha256
```

`envelope_sha256` validates transport bytes but never substitutes for the
publisher signature. The official endpoint is side-effect free and returns one
immutable envelope per Station build. An old Station, timeout, authentication
failure, invalid digest, invalid signature, or rollback leaves the last
verified snapshot visible only as stale.

The canonical signed asset is
`packages/agent-catalog/official-catalog.v1.envelope.json`. Desktop bootstrap
reads it directly; the Station byte projection is generated and must match it
exactly.

Derived projection fields are never accepted from the payload:

```text
signature_status = verified | invalid
trust_level      = official | user_pinned
scan_verdict     = passed | blocked
risk_level       = low | medium | high
install_policy   = allowed | confirmation_required | blocked
```

Pagination tokens bind source ID, immutable revision, filter, and next offset.
A token from another source/revision/filter is invalid. List responses never
mix revisions.

`MarketInstallRecord` is a cache/reconciliation record:

```text
source_id, catalog_revision, package_id, package_version
artifact_sha256, package_type
target_authority, target_id
installed_at, last_readback_at
revoked_at?
```

It may report `installed=true` only after target-authority readback succeeds.
Agent, Skill, and MCP catalog targets are Station-owned. MCP secret material
and process state remain in the Server's declared execution owner. Catalog
revocation blocks new mutation but does not delete the target. Explicit
uninstall deletes through the Station MCP service, triggers owner-local cleanup,
and removes the ledger record only after Station absence readback.

### 8.12 Formal Scenario Evidence

MCA-D21 makes one expanded runtime-matrix tuple the atomic evidence identity:

```text
ScenarioTuple:
  gate, row, platform, runtime
  cell, locale, ordering, sample_id

ScenarioExecution:
  scenario_execution_id
  tuple
  attestation_profile
  source_identity
  observed_at
  runtime_facts

RoleObservation:
  scenario_execution_id
  runtime_tuple_key
  role
  oracle_assertion_id
  observed_facts
```

`scenario_execution_id` is unique inside one Gate candidate. All role
observations for a tuple reference that ID. A primary command, Turn, ToolCall,
operation, Evaluation run, or contract-run identity cannot appear under a
second executable tuple.

The supported profiles are:

- `station_command`
- `station_control_plane`
- `station_turn`
- `client_capability_turn`
- `station_capability_turn`
- `contract_only`
- `unavailable_runtime`
- `orchestration_guard`
- `non_advertised`

Profiles contain only entities created by their production path. In
particular, `station_command`, `station_control_plane`, `contract_only`, and
`unavailable_runtime` never carry a synthetic TurnAttempt, ToolCall, client
lease, or receipt. `station_capability_turn` identifies the Station executor
without presenting it as a client device lease.

Each matrix row owns a complete role-policy partition:

```text
always + required + not_applicable = Gate scenario roles
```

The sets are disjoint. The validator compares every role's observation keys to
the exact applicable tuple set and rejects missing, extra, duplicate, or
cross-execution observations.

### 8.13 Agent Acceptance Scenario State

MCA-D22 through MCA-D24 define one ephemeral Station-owned scenario state that
exists only while an authorized Acceptance run is active:

```text
AgentAcceptanceScenario:
  run_id
  scenario_execution_id
  actor_ptid
  family = binding_j02 | governed_tool_j03 | mcp_j04 |
           connector_j05 | evaluation_j06
  runtime_attestation_profile
  cell
  platform
  locale
  ordering
  sample_id
  scenario_handle
  resource_ids[]
  active_barrier?
  selected_executor?
  executor_hook_ticket_digest?
  clock_milestone?
  created_at
```

This state is process-local coordination, not product truth or durable
evidence. Product manifests, bindings, readiness snapshots, ToolCalls,
receipts, MCP processes, Connector resources, Evaluation runs/results/metrics,
typed failures, and activity counters remain in their canonical owners. A
Station restart invalidates every handle except when the reviewed cell
explicitly requires handle restoration, and cleanup is idempotent.

The setup response exposes only opaque resource identities and a source
inventory hash. A selected executor may receive one short-lived, single-use
hook ticket whose secret is not evidence. Setup, barrier, clock, interruption,
and cleanup responses cannot contain expected outcomes, assertion booleans,
evidence roles, or candidate status.

The server derives every allowed barrier, lifecycle action, provider response
class, and clock milestone from the reviewed tuple. Callers cannot submit raw
methods, paths, SQL, timestamps, durations, state values, or expected results.
J03-J05 executor/provider hooks remain subordinate to the Station handle. J06
barriers observe canonical Evaluation CAS boundaries and cannot choose their
winner.

Capability catalog and binding failures use the existing enum families:

```text
CapabilityCatalogErrorCode:
  MANIFEST_MISSING
  MANIFEST_VERSION_STALE
  SCHEMA_INVALID

CapabilityBindingErrorCode:
  VERSION_CONFLICT
  CAPABILITY_UNAVAILABLE
  POLICY_INVALID
```

Their transport projection follows the shared typed-error contract: exact
stable code, locale key, retryability, terminality, and an allowlisted detail
map. Rejected commands preserve the latest authority revision and have zero
runtime execution count.

### 8.14 Retained Tool Resources

High-frequency file reads and directory listings render only original builtin
receipt fields. Read content, byte counts, missing-file probes and truncation
remain exact. Unknown payloads keep their original raw view. Search identifies
the actual `find`/`grep`/`rg` shell command and retains stdout, stderr, exit,
failure, truncation and original resource references; display does not invent
structured search matches.

A tool location is a reference, not filesystem authority. The original
workspace owner verifies the current Topic and Session, original ToolCall,
execution device and current authorized root before opening through the same
root-bound reader or directory owner. Opening reads the current file, not a
historical snapshot. It never adds another allowed root.

`DelegationResult` retains the original `child_conversation_id` and optional
`child_turn_id` alongside its task label. A failed executor retains an already
persisted child. The original Tool Registry publishes `delegate_task` through
the builtin Station capability manifest and normal Agent binding. Its schema
matches `DelegationTask` (`TaskID`, `Description`, `RequestedTools`); the original
Station Turn worker supplies parent identity and depth after committed dispatch.
The registry handler rejects direct execution, so registration adds no alternate
child executor or authorization path. Returning a child still waiting on tools records `RUNNING`,
without a fabricated end time. A terminal delegation result remains the
original call's observation; it is not rewritten by a later child read.
The committed parent worker passes its selected client capability session to the
child's normal Turn admission. The child establishes its own attempt and
readiness snapshot, revalidates that session and its current grants, and
intersects the authorized tools with the delegated toolset. It does not copy the
parent's readiness snapshot or authorized capability set. Workspace access
remains bound to that session's device grants; delegation adds no root.
The original Portal owner reads the actor-authorized child Conversation and
message pages, checks its actual parent, and shows original input/output and
tool records. Pages retain at most 200 visible rows; original history remains
in the Conversation owner. Turn evidence uses the existing diagnostics owner.
The parent Topic, draft and execution stay selected, and Return closes the
inspection or restores its preceding view. Session teardown clears child
records; late reads cannot publish across Topic or account replacement.

`TurnArtifact.tool_source` identifies one original admitted device dispatch by
conversation, Turn, attempt, ToolCall, device, capability session, request and
fencing token. Its role distinguishes complete output, stdout, stderr, file
before/after snapshots and MCP resources. This provenance cannot authorize
another execution or substitute another dispatch.

The existing device `agent-client-resources` L2 registry retains original bytes
in ordered chunks. A completed resource publishes immutable metadata with its
full byte count, MIME type and SHA-256. The opaque locator resolves through that
registry; no workspace path or plaintext log mirror reaches Station. Files
captured after a mutation are independent of later workspace edits.

The original signed terminal receipt carries these resource references even
when a command fails, times out or is cancelled. Its bounded stdout/stderr
preview is separate from the full retained streams. Oversized tool results
retain the complete original and return its reference in the bounded result.
Station validates the typed source against the stored original ToolCall before
persisting metadata. Stream roles require a shell dispatch, snapshot roles
require a file mutation and MCP roles require an MCP dispatch.

The original artifact list, preview, download and private OSS upload owners
continue to govern reads. Preview ranges use a byte offset and bounded limit in
the same immutable version, and require the selected conversation and exact
expected tool source. Scope and metadata are rechecked before reading. The
response carries the original digest, range digest, total size and next offset.
An account change retires the pending read before UI publication.

The existing ToolRegistry exposes `tool_artifact_read` for model text reads.
The model supplies an artifact ID and byte cursor, never a path or OSS key.
TurnArtifact resolves the same actor, conversation, original dispatch and its
applied/failed receipt before the original OSS reader opens a private byte
range. Each UTF-8 page contains at most 2048 bytes and returns the original
digest, range digest and next cursor. Missing uploads remain explicit
recoverable tool results; unknown-side-effect receipts never become model input.

The original Provider observation owner also consumes generic PNG/JPEG/WebP
and PCM WAV from a successful receipt's qualified `ToolResultContents`.
Each reference must match its original artifact metadata and dispatch; the
selected continuation must contain the exact tool message. Original private
bytes require matching length, digest, MIME and actual media decoding before
dispatch. Model image/audio capability, adapter, count and byte budget apply
to user attachments and tool observations together. The source is revalidated
when committing the continuation. Browser screenshots retain their additional
session/tab/generation check; generic media never claims that browser source.

OpenAI-compatible requests append the ephemeral observation after the entire
assistant/tool receipt block. Images use image input and WAV uses native
`input_audio`; neither replaces the initial user request nor becomes a new
history message. Unsupported models/adapters retain the original and return
specific recovery guidance. Only the current successful batch supplies automatic
media; failed and historical receipts remain explicit original reads.

### 8.15 Native Capability Composition

The original Agent proto package has one native Rust projection in
`client-capability-core::proto`; Desktop and Mobile consumers use those generated
types directly. `ActorRef` references use the original Messaging Actor
projection. This type sharing changes no wire fields or command identities.

The shared `ExecutionControl` is process-local state for one original admitted
dispatch. Its deadline is bound once to a monotonic `Instant`, cancellation is
an observation, and positive APPLIED state comes only from a supplied read of
the original immutable receipt. None is a capability grant or persisted
Station status. Receipt and resource schemas remain defined by their original
owners under [MCA-D31](./decisions.md#mca-d31-clients-compose-the-original-fenced-capability-owner).
