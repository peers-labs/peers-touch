---
kind: invariant
title: Unified tools retain original execution owners
status: active
owns:
  - packages/agent-tool-contracts/
  - apps/desktop/src-tauri/src/application/tools/
  - apps/desktop/src-tauri/src/application/terminal/
  - apps/desktop/src-tauri/src/application/desktop_executor_worker/fenced_executor.rs
  - apps/desktop/src-tauri/src/application/plugins/
  - apps/desktop/src/components/composer/WorkspaceSelector
  - apps/desktop/src/components/messages/ToolCallCard.tsx
  - apps/desktop/src/components/messages/AssistantMessage.resources.test.tsx
  - apps/station/app/subserver/agent/service/builtin_tool_contracts
  - apps/station/app/subserver/agent/service/authorized_capability_set.go
  - apps/station/app/subserver/agent/service/terminal_process
  - apps/station/app/subserver/agent/service/review_service.go
  - apps/station/app/subserver/agent/service/review_credential_test.go
  - apps/station/app/subserver/agent/service/provider_anthropic
  - apps/station/app/subserver/agent/service/prompt_caching_service.go
  - apps/station/app/subserver/agent/service/turn_admission_process.go
  - apps/station/app/subserver/agent/service/turn_process_source.go
  - apps/station/app/subserver/agent/service/plugin_capability_adapter.go
  - tooling/acceptance/gates/agent/workspace_coding_journey
  - tooling/acceptance/gates/agent/workspace_command_journey.py
referenced-by: []
related:
  - ../../architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md
  - actor-identity-boundary.md
owner: Agent
detected: 2026-12-01
review-cadence: on-change
---

# Unified tools retain original execution owners

## What must hold

[UT-D01–UT-D04](../../architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md)
govern the directory, file operations, background resources and plugin adapters.
Changes MUST preserve those original execution owners. A declaration, installed
package or lifecycle observation MUST NOT become another permission owner or
another Tool execution path.

## Why this is non-negotiable

A shared manifest can exist while its methods remain absent from the model's
authorized tools. Review the complete directory → manifest → binding → model
schema → dispatch path. Historical bindings retain their original versions;
native fixtures select the version actually advertised by their owned device.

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

## How to verify

- `python3 packages/agent-tool-contracts/generate.py --check` checks the
  Station projection against the only authored builtin asset.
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
