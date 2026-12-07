---
kind: pitfall
title: Chat target resolution and fault transport preserve canonical ownership
status: active
owns:
  - tooling/acceptance/fixtures/chat_reset_targets.py
  - tooling/acceptance/fixtures/chat_native_reset.py
  - tooling/acceptance/fixtures/chat_native_actors.py
  - tooling/acceptance/provisioners/native_tauri_embedded_webdriver.py
  - tooling/acceptance/drivers/native/runtime.py
  - tooling/acceptance/drivers/tauri.py
  - apps/desktop/src/store/socialChat.ts
  - apps/desktop/src/store/socialChat.peerProfile.test.ts
  - tooling/acceptance/tests/test_tauri_smoke.py
  - tooling/acceptance/gates/chat/native_interactions_runner.py
  - tooling/acceptance/gates/chat/native_product_closure_runner.py
  - tooling/acceptance/gates/chat/mixed_native_runtime.py
  - tooling/acceptance/gates/chat/mixed_native_text.py
  - tooling/acceptance/gates/chat/lifecycle_mixed_client_test.py
  - tooling/acceptance/gates/mobile/simulator_harness_contract.py
  - tooling/acceptance/provisioners/mobile_simulator.py
  - tooling/acceptance/gates/mobile/simulator_runtime_binding_test.py
  - tooling/acceptance/environments/chat-mixed-native.yaml
  - tooling/acceptance/environments/social-cross-station-mobile-desktop.yaml
  - tooling/acceptance/gates/chat/contact_message_resilience_runner.py
  - tooling/acceptance/tests/test_chat_reset_target_resolution.py
  - tooling/acceptance/provisioners/home_station.py
  - tooling/acceptance/gates/agent/native_agent_runner.py
  - tooling/acceptance/gates/agent/workspace_artifact_journey.py
  - tooling/acceptance/gates/agent/workspace_artifact_journey_test.py
  - tooling/acceptance/gates/agent/workspace_order_journey.py
  - tooling/acceptance/gates/agent/chat_conversation_scenarios.py
  - tooling/acceptance/gates/agent/chat_conversation_scenarios_test.py
  - apps/desktop/src/pages/ChatPage.tsx
  - apps/desktop/src/pages/ChatPage.search.test.tsx
  - apps/desktop/src/services/desktop_api.ts
  - apps/desktop/src/services/desktop_api.unlocalizedError.test.ts
  - tooling/acceptance/gates/agent/chat_native_suite.py
  - tooling/acceptance/gates/agent/chat_operation_contract.py
  - tooling/acceptance/gates/agent/chat_operation_contract_test.py
  - tooling/acceptance/gates/agent/native_agent_fault_test.py
  - tooling/acceptance/gates/agent/chat_identity_fixture_test.py
  - packages/ui/web/src/navigation.tsx
  - packages/ui/web/src/styles.css
  - packages/ui/web/test/collapsible.test.tsx
referenced-by: []
related:
  - docs/architecture/engineering/acceptance/execution-budget.md
  - docs/architecture/engineering/acceptance/decisions.md
detected: 2026-10-22
---

# Chat target and Direct fault ownership

## Symptom

A two-Station Fixture resolved a primary URL through the active secondary
Profile. After exact target resolution was repaired, product closure failed at
signed discovery because an HTTP fault proxy replaced the canonical Station
origin. Repeated lease and registry validations also consumed Gate work time.

## Root cause

The active Profile is not the owner of every bound Station URL. A transparent
HTTP proxy cannot become a signed origin: the upstream statement still names
the canonical Station. Revalidating the same operation at every helper boundary
adds process overhead without strengthening that operation's authority.

## Mitigation

The target owner validates one live lease per resolution and one registry
definition per candidate, then requires one exact reviewed target. Explicit
targets validate their own Profile. Deployment and reset authorization consume
the same result. Each new operation revalidates; no cross-operation cache exists.
The local-source branch checks whether the actual URL is a loopback candidate
before reading the active Profile. Remote targets cannot inherit an unrelated
active Profile lookup timeout. Explicit local requests retain their complete
mismatch check; unbound deployment fallback retains its existing owner.
Unknown, ambiguous, drifted or stable targets remain rejected with diagnostics.
Actor reads group accounts by exact Station. Each read validates the target
and both containers once, then verifies one local row per requested account.
Manifest hydration and the pre-contact drift check remain independent reads;
the optimization never reuses authority or identity across operations.
The Native Station attestation comparison records actual commit/protocol
mismatch, assigned Profile, deployment and endpoint with its recovery action.

Runtime Binding always launches, discovers and proves the canonical Station.
Native Agent Chat Suites also keep that canonical origin throughout their
session. They do not allocate an unused HTTP fault proxy or republish Station
with its ephemeral loopback origin after Binding has verified the Profile
origin. The models Suite on `032d72dab8ea4217f66f3493ea296c327b2b7132`
made those origins diverge; pre-submission renewal later rejected the signed
statement and fixture cleanup failed with `station_no_route`.
`NativeAgentCanonicalStationTests` executes the original constructor and native
start for every Chat area, checking that neither proxy allocation nor origin
replacement occurs. The stream-fault Journey retains its original proxy owner.
Real Native model and layout proof must independently complete their original
actions and cleanup; these source regressions do not establish product PASS.
Live Direct fault handles alter only dial multiaddrs. Chat uses the existing
TCP proxy after signed discovery. Reaction proof binds the unique new
message-scoped command, retained intent/outbox hash and ID, retry scheduling
count, restored connection forwarding, automatic submission and both visible
receivers. Successful submission retains the failure scheduling count.
An Agent Journey that temporarily replaces the signed origin must restore the
public origin and explicitly reconfigure its declared route on native reopen.
U07 uses `start(require_initial_route=False, restore_session=False)` while
preserving the same storage and Actor. The default preserved-session launch
skips route configuration; it can restore a healthy Relay route when the
manifest requires Direct, leaving the new client generation without binding
proof. Keep that Direct identity check and the original Topic/Attempt comparison.
Reprove the physical native close/reopen through the original U07 Gate.
Encrypted TCP evidence cannot establish HTTP path or wire command hashes.
The fault must begin after durable preparation. Metadata preparation performs
queue drain and authoritative plan validation over the real route; arming the
proxy before the UI action prevents a command from existing. Reuse the existing
actor-bound lifecycle pause, let the UI prepare while the route is healthy,
verify the unique pending command and matching intent/outbox hash, then arm and
resume dispatch. Restore any retained pause on every exit path.
Replacing the Direct dial route closes its previous transport connection.
Complete the actor-bound worker pause and join before applying that replacement:
closing a connection during an inbox claim can discard its returned consumer
epoch and leave later preparation fenced. Apply the route inside the same
pause-restoring `try/finally`; replacement failure must preserve its original
exception while restoring the pause. Keep the healthy proxy and every original
durable-command, loss, exact retry and bilateral receiver assertion.

Disposable Actor reset clears continuity roots and devices under retained preset
PTIDs. It must clear the original signed Social log family and its public
projections in the same reset transaction. Retaining a previous root's genesis
makes a new valid device fail `FEED_WRITER_NOT_AUTHORIZED`. Shared comment and
reaction tables delete only public rows; private schema activation retains its
existing separate owner. Stable Profile protection and the original live reset
lease remain mandatory. Production continuity never substitutes a new root.
The same reset transaction clears Recovery's actor heads alongside its
revisions and Key Exchange pools. Leaving a head behind makes the clean
Mobile fixture see an existing backup and correctly refuse to overwrite it.

The Agent lifecycle Suite resets disposable Actors before its first launch.
The original Chat profile/models/topics/conversation/layout/workspace Suites and
first-turn Journey use the same preparation reset, rather than relying on an
ambient retained seed. First-turn previously resolved an existing Alice identity
but launched an ephemeral client with no matching seed. Login retained its session,
while identity continuity correctly refused the new key and no Turn was submitted.
Its verified Actor Manifest reset policy selects isolated, run-owned identity
storage; the native product creates and registers the new canonical key.
It must not import a retained seed after resetting its Station continuity root.
Receipt and direction Suites use that same initial reset and native registration
before arming their original scenario-control Fixture. Reusing a machine-retained
key can fail after an earlier Suite changes the Station continuity root; resetting
only the Station then fails the retained-key prelaunch check. Cold restart preserves
the same Suite's identity, storage and session without another reset or import.
Other retained launch paths still require the exact Actor key and Station fingerprint.

Chat Suites prepare their original Agent with automatic thinking negotiation.
Their Direct prompt fixture does not advertise reasoning control, so inheriting
the legacy ownership Journey's explicit `disabled` mode makes Station reject
the request before HTTP dispatch. Keep that legacy mode confined to its own
Journey; Direct development Journeys retain their existing preparation owner.
Execute `NativeAgentThinkingSetupTests` against all eight Chat Suite areas,
legacy ownership, Direct preparation and rejected readback. Then run the
original Native Suite: unchanged request admission, FIFO, cancellation and
cleanup assertions must pass. A zero-request snapshot alone does not establish
a network failure; read the full Foundation trace's persisted
`errors_classified`, separately from the protobuf diagnostics replay.

Live workspace Journeys must configure and grant the original registered model
through the authenticated Dashboard owner after disposable Actor reset.
Artifact preparation starts and records that Dashboard once, then reuses
`configure_provider`; navigation must not start another Dashboard before its
Suite ledger is ready. Without a supplied key, retain the existing-model grant.
Do not create a temporary slim model definition: omitting the actual Ark
endpoint's reasoning control and forcing automatic thinking consumed the
original 300000 ms Turn budget after successful reads and a successful write.
Artifact retains `prepare_artifact_workspace`'s disabled thinking default;
current model authority must still reject unsupported explicit modes.
Run `NativeLiveProviderSetupTests` and `WorkspaceArtifactSuiteTests` to check
the original tuple, current projection, retained Dashboard and thinking default.
Reprove all original file-delivery, immutable-version, parent-creation and
parent-failure scenarios through the original Native Journey. A successful
write or unit regression alone cannot establish the complete delivery.

Agent Send/Stop observes queue admission before execution history. Admission
persists a distinct queued Turn, its original input and pending queue entry;
`ExecuteTurn` creates the user message after promotion. Requiring two user
messages while the first Provider request is held rejects a correctly retained
successor. Keep the original running Turn/input exact at that boundary and
record the pending queue/history readbacks. After Stop, require cancellation
of the original Turn, completion of the queue's exact `admitted_turn_id`, and
exactly one durable user message per input in dispatch order. A different
completed Turn with the same marker cannot substitute for that successor.
Execute `SendStopQueueHistoryTests` against missing/reused queue identities,
foreign completion, prematurely materialized input and missing/changed/duplicate
promoted input, then reprove the original Native Suite without changing
Station persistence, queue semantics or the Provider hold.

The original Layout Suite must record OS reduced-motion Send/Stop separately
from narrow navigation. Combining both into one scenario left three completed
scenarios against a four-scenario contract, so successful actions and cleanup
could not publish operation evidence. Coverage calculation is not a product
scenario. Keep the four real scenario identities aligned in the focused Task,
combined workspace contract, dispatch and operation mapping. Execute
`LayoutSuiteEvidenceTest`: four real actions complete the reusable Suite, while
a failed fourth action still prevents completion. Reprove the unchanged Native
actions before claiming current-source layout PASS.

The Suite's validation report must emit named assertions derived from its
selected operation coverage. A successful native run without these assertions
fails the unchanged Core proof contract. Select the area's operations once,
then derive both assertions and missing IDs from those rows; the combined
workspace must not mark proven child operations missing because of boolean
precedence. Keep global coverage diagnostic, final cleanup and Suite lifecycle
requirements intact. `LayoutSuiteEvidenceTest` checks the original report
builder with Core's `require_report_proof`: full evidence is accepted and a
failed fourth action is rejected. The workspace regression excludes unrun depth
operations. Reprove through the original Native runner and verify its outer
development result; inner Gate success alone does not establish that result.

## How to detect a recurrence

The conversation follow-up fixture must call the real `local_file_write` tool.
Code fences are message text, not file delivery. Its Portal action uses the
original TurnArtifact ID and reads that file's immutable AFTER snapshot, then
compares complete bytes, size, hash, device and write receipt. Workspace
selection reuses `select_artifact_workspace` on the existing Suite client and
Agent; full artifact setup would repeat login and create a foreign Agent.
Tool arguments use a workspace-relative path; the staged absolute native path
is only the original-byte readback target. The Desktop path owner rejects
absolute paths before side effects, as it must. Preserve that rejection.
Before Reply now, the deterministic Provider returns to text-only mode so the
next suggestion cannot rewrite the original file. Run
`ChatConversationScenariosTest` and `WorkspaceArtifactSuiteTests`, then the
original Native conversation Suite. Inline code, private readback and a unit
PASS cannot replace the original visible Portal proof.

Conversation search ActionIcons pass explicit localized `aria-label` values.
The installed LobeHub primitive consumes `title` as Tooltip content; ordinary
ActionIcons do not gain a DOM title or accessible name from it. The original
conversation Journey locates the header-scoped button by role and name, checks
all search controls, and compares the actual focused node after closing.
`ChatPage.search.test.tsx` renders the real ActionIcon to protect its name and
tab stop. Keep the native position, actual-message jump and focus assertions;
a Tooltip attribute workaround cannot establish accessible interaction.

The conversation follow-up checks the ordinary menu on the assistant Turn that
produced its original artifact. A global More selector can select an unrelated
user toolbar whose parent intentionally has zero opacity and no pointer events
until hover. Scope the action through that artifact's original Turn and message
role, then require a visible opened menu before checking excluded inspector
actions. Keep the real native click and hit qualification. Do not force the
hidden user toolbar visible, synthesize hover, or count a missing menu as a
successful absence assertion.

The retry scenario disconnects the actual controlled Provider connection.
Station's existing `AGENT_5001` terminal payload must survive the shared Desktop
decoder used by live events and restored history. Rejecting that registered
generic code leaves only a "Could not complete" banner and no typed error.
Preserve its original reason, explicit terminal/no-retry flags and empty
details; this payload grants no recovery action. Localized actionable errors
still require their canonical fields. Run `desktop_api.unlocalizedError.test.ts`
against both direct and outcome envelopes, including unknown-code and malformed
payload rejection, then reprove the original Native retry action and draft.

The shared prompt Fixture is created and granted once through the authenticated
Dashboard. It already declares native tools and an 8192-token context. Approval
and clarification consume that same model and configure their controlled
Provider response. Suite setup must also prepare each original tool's permission
through `prepareChatSuiteToolApproval`: a `skills_list` binding cannot authorize
`ask_user`. Configuring the Provider to return an undeclared tool yields HTTP 422
before a question can appear. Repeating `model_update` through an Actor readback command
uses personal management and correctly fails when Station disables that policy.
Do not enable personal management or repeat shared model writes to prepare these
scenarios. Run `ChatConversationScenariosTest` for rejected personal mutations
and the original Suite's management boundary and tool permission preparation,
then reprove real approval, clarification, continuation and cleanup through the
original Native Gate.

The Conversation Suite must cancel its owned pending clarification before
deleting the temporary Agent, including when native answer input fails.
Reuse `cancelWorkspaceReadFixtureTurn` in the existing fixture cleanup owner.
Station correctly rejects deletion with `ACTIVE_DEPENDENCY` while that question
or queued work remains; never weaken the deletion contract to clear a fixture.

After a preserved Native restart restores the exact selected Topic, the
clarification Scenario must observe that restored question directly. Repeating
Agent navigation and Topic selection consumed the original 120-second approval
deadline before Submit. Retain the full process restart, exact draft/question
checks and original expiry policy; navigate only when another Topic is selected.
Record the post-restart runtime snapshot with the original Turn/Topic identity.
`ClarificationRestoreOracleTests` covers both restored and foreign selections.
Partial Scenario evidence must also reach the Suite's existing DOM diagnostics:
its completed observations omit a Scenario that raises. Keep original and
restored Turn diagnostics, runtime selection and actual tool-card markup there
before waiting for Submit. A cold-restart investigation must use the original
native process restart; a WebView reload cannot reproduce that lifecycle.

Run the existing target, reset authority, Runtime Binding, Native interaction,
product closure and Node Connectivity regressions. Both implicit targets must
resolve with the secondary Profile active. Each operation validates the lease
once and each candidate once; explicit resolution checks only its Profile.
The same remote resolutions must succeed when unrelated active Profile lookup
raises a timeout, without calling that lookup. Local mismatch and unbound
fallback regressions must still pass.
Prelaunch handles must leave canonical origin and proof unchanged.

Live qualification must deploy and read back both assigned Profiles at the
current source, acquire the canonical Fixture lease, verify the borrowed child
FD, resolve and reset both targets, read back Actors and seal actual mismatch
diagnostics. The real product scenarios separately prove Direct interruption,
UI failure, recovery and cleanup. Fixture routing alone is not product proof.
The reaction's durable-before-loss observation must precede the proxy loss and
worker resume. Failed and recovered hashes must equal that prepared command's
hash. An error surface with zero new commands does not prove outbox retry.
Run the route-switch regression with a binding that refuses replacement while
its worker is active, then inject a replacement failure. Both paths must enter
after pause completion and restore the pause; the original error object survives.
Real Native qualification still requires durable preparation before loss and
the complete reaction recovery, not just a successful keyboard selection.
The message metadata rail retains a reaction-state slot even when settled;
its value is `idle`. Recovery must observe the exact mounted message, one
`idle` slot and no retry control after both receiver reactions converge.
Waiting for every reaction-state attribute to disappear cannot succeed.
Retain the actual recovery-state predicate as a durable Step observation.
Batch read regressions must reject missing/duplicate accounts and invalid
container identity or volume. Actual three-actor timing must retain both
independent read phases. Product closure records durable Step and login/device
boundaries; already-hydrated login identity is checked without a second
hydration. Neither timing nor intermediate observations establish product PASS.
Transcript/thread diagnostics must also retain individual send, Reply and
Thread UI boundaries, the raw rejected receiver rows, expected message IDs and
actual summary/transcript projections. Nested failures preserve the innermost
first failed boundary; an outer Step must not overwrite it. Sampling changes
neither predicate nor polling budget, and a partial observation never proves
the remaining product Journey.
Avatar proof must classify bundled inline images before checking downloaded
cache identity. Reuse the existing bundled-square classifier and require the
rendered data URI to equal its declared source exactly. Downloaded sources
retain their cache identity check on the local asset filename, not a hash
substring in a foreign URL or query. Apply the same predicate to every PTID
surface and group slot; keep exact bilateral sources, image load state and
deterministic slot order. An inline preset has no downloaded cache filename.
Direct fault injection can also interrupt the Social runtime's profile refresh.
A failed refresh must retain the same Actor/Session's last successful profile,
not replace it with an empty cache entry and wait for the next periodic refresh.
Profile reads and authoritative resolve completions must reject changed Actor,
Session epoch, or Social reset generation. Regression covers transient refresh
failure, eventual successful replacement, avatar removal, and late completions
after reset or account switch. The Native identity observer retains each
surface's rejected and accepted snapshot under the original polling budget;
it does not fetch profiles itself or relax exact loaded-avatar proof.
Product closure must read replies from both real Thread panels after opening
them through visible UI. The timeline exposes bounded summary count/IDs, not
individual reply previews. Initial proof and recovery share one panel reader;
receiver content, identity and order remain exact. Regression must reject
divergent Bob content and ensure no obsolete preview selector survives.
After both panel reads, capture the contract's Alice localization checkpoint
once while her panel is still open, then close both panels. Use the real
checkpoint owner in regression so duplicate capture cannot be hidden by a mock.
Interactions must retain actual pane, visible rows, scroll geometry and open
Thread roots when a requested message is not mounted. These observations stay
separate from the nullable message result: useful diagnostics cannot turn a
missing receiver message into a satisfied predicate.
On a cold timeline, an authoritative reply count can exist before any reply IDs
are loaded. Do not wait for those IDs before opening the Thread. The summary
must consume the same loaded Thread surface as the panel; reading only timeline
messages leaves its IDs empty forever. Preserve exact summary/panel ID and count
equality after the on-visit load for both actors and recovery. Regressions cover
cold timeline hydration, stale timeline replies, and a deliberately divergent
Bob summary. No eager reply load or relaxed identity assertion is permitted.
Restored attachment metadata can precede local image decoding. A real Native
restart exposed `complete=false` and zero natural width, then loaded the same
in-viewport cached image without scrolling or retry. Recovery snapshots must
wait for the exact attachment row and all image load states through the shared
observer before comparing clients. Preserve count, identity, image presence,
decoded dimensions, byte proof and full snapshot equality. Regressions reject
missing, broken and foreign rows and retain the rejected-to-ready transition;
the original offline/restart product Gate remains required.
After a preserved-client restart, retain separate Chat-entry, exact Group-item
presence and exact Conversation-pane presence boundaries. The presence samples
must retain mounted Group/pane identities and actual Chat-route state without
adding a product refresh. Offline recovery records both actual transcripts
before exact equality and offline-message presence are judged. Keep the original
180-second windows and respective 0.5/0.25-second polling intervals; an expired
outer budget with no rejected projection cannot establish a product hang.
Semantic keyboard input must yield between keys. The real action toolbar moves
focus and renders the picker through React effects; a synchronous four-key loop
targets stale controls before those effects run. Use one async WebView sequence
with the same explicit inter-key interval as native input, including a task yield
when the interval is zero. A regression must execute the actual emitted script
against deferred focus and control creation. Reaction selection must durably
retain actual focus, key/click events and the overlay Message ID when its
predicate rejects, plus failed screenshot/DOM, without relaxing keyboard proof.
Semantic mouse clicks must deliver press and release to the visible hit target
through the existing Selenium Actions SDK. The embedded driver's element-click
command only emits `click`; controls that open on `mousedown` remain closed.
Use an element-origin pointer sequence, not an OS pointer or a product-specific
DOM event workaround. Regressions inspect the actual SDK W3C payload and reject
fallback after a failed action. Native qualification must retain actual events,
rendered options, selected-value readback and cleanup; a targeted observation
does not prove the rest of product closure.
Prepared local Native Cell credentials belong to binding construction, not the
first client launch. A product Gate may read source and binary identity before
launching any client. Lazy launch-time consumption incorrectly reports a
parent-equipped executable as unavailable. Regression must read the real
prepared identity before both client launches, reject missing or foreign Cell,
lease, platform and input-mode identities at construction, retain source/binary
drift rejection, and assert that no child invokes the build owner.

Agent identity regression must execute the real native start for a verified
fresh reset with no retained seed available. Verify no import occurs, the
local identity root remains run-owned even when an old root is configured,
and a subsequent preserved restart keeps its restore policy. Unverified resets,
missing retained secondary keys and invalid private retained directories still
fail. All lifecycle Gate manifests, including receipt/direction Suites, must use
the original initial reset owner. Receipt/direction fault injection, cold restart
and recovery preserve the state created by that Suite; no reset or seed import
occurs after its original receipt boundary is armed.

Agent Native launch also prepares its run-owned local fixture directory before
either launch branch. The Runtime Cell branch bypasses local profile writing,
so that writer cannot own fixture-directory creation. Synthetic workspace and
ZIP inputs use this directory, then Binding stages them into the actual Cell;
local fixture storage never substitutes for native output. Execute
`NativeAgentFixtureRootTests` to verify fresh input creation, unchanged input
on preserved restart, and absence of a local native-storage mirror. Terminal
Agent cleanup releases the local fixture root only after Binding proves native
process release, and records `localFixtureRootReleased`. Failed native release
retains staging; failed local deletion remains a failed cleanup. The same
regression covers successful deletion, untouched sibling data, native audit
failure, a live process, and rejected local deletion.

The macOS Binding creates and reads native fixture files through the existing
`native_actor_files.actor_file_request` owner. Resolve the bound actor root
before choosing a fixture path: macOS `/tmp` is a system symlink. Keep each
requested path inside that canonical root, reject symlink targets and existing
files on creation, and verify the write digest and original readback bytes.
The Gate must not write directly around a missing Binding method. Run
`LocalMacOSActorFileTests`; their result proves file operations, not native
editor input or model behavior.

Interrupted preserved-session restart must retain its missing-successor failure
while still releasing run-owned state. TauriSession remembers the actual launch
PID after launcher shutdown, and final stop releases state retained by an earlier
preserve stop. A repeated final release retains the original failure, not a new
success. Proxy identity comes from the actual bind and remains readable after
close. Product cleanup has one terminal evidence writer and repeats the original
result/failure without another audit or publication. Binding releases transport
endpoints before their proxy and checks ports/processes under one remaining
deadline. Storage, staging and logs remain when an owned process is still live.
Run Native lifecycle, Tauri smoke, product closure, Runtime Binding and Direct
proxy regressions; then prove real cancellation and normal Journey cleanup.

Transient feedback is not global input interception. A real Product closure
wait observed the background Modal leaving in 200 ms with pointer events
disabled, while unrelated LobeHub Toasts retained `role="dialog"` for about
five seconds. Waiting for every dialog to disappear consumed the Toast
lifetime twice without proving that the next control was blocked.
The Journey now supplies its next selector and waits for that control's
visible, enabled, connected, positive-sized center to hit the control or one
of its descendants. A foreign modal or Toast covering that center still blocks;
missing targets and original DOM failures cannot become readiness.
Keep the original ten-second wait and polling interval, then use the same
real click path. Do not destroy feedback, change animation or Toast duration,
or skip target qualification. Execute the actual emitted JavaScript against
unrelated and blocking feedback, target descendants, absent/hidden/disabled
controls, zero geometry and read failure. The complete current-source Native
Journey must independently prove its next clicks and receiver outcomes.

The product closure and mixed-client preserved-session launches must pass their restore policy
through `NativeLaunchOptions.restore_session`. Skipping password login in the
caller alone still lets Runtime Binding rediscover and reconfigure Station.
For restoration, observe the persisted binding and produce a fresh live proof
for the new client generation; keep Actor, device and successor ownership exact.
Normal launches retain configuration and login. Regression executes the real
caller and lifecycle ledger for initial launch, restoration, device drift and
original launch failure. The mixed-client restart regression must also assert
the typed restore policy, not only a mocked authenticated result. Full Native
restart qualification remains required.

If a restored Mobile auth scope is active but its messaging endpoint remains
inactive, collect `lifecycle.waitReady` with `includeDiagnostics` through the
same runtime before cleanup. Preserve the endpoint failure and the lifecycle
owner's underlying error chain. Auth scope readiness alone is not messaging
readiness; an unavailable diagnostic must not turn the original failure into
success or trigger a replacement login.
The shared child action contract and each mixed environment must both declare
`lifecycle.waitReady`. Otherwise the original Binding rejects the diagnostic
before it reaches the parent. The admission regression must invoke the real
Binding for Chat and Social, retain `includeDiagnostics`, check the environment
declaration, and still reject parent-owned topology mutations.

Each disposable mixed Suite creates a fresh Desktop actor seed, while installing
an iOS package retains the previous application's database and Keychain.
`_prepare_shared_actor_identity` copies the new seed into the Mobile Keychain;
an old messaging device certificate then correctly fails actor identity
continuity. A new fixture epoch must start from an empty dedicated Acceptance
device through the original Machine Dev resource owner and an exact authorized
reset. Package installation alone does not establish that precondition.
Do not weaken production continuity, substitute a login, or reset during a
Journey that must prove retained-session restart. After reset, verify the same
provider UUID, empty application content and no holders or sessions; after the
Journey starts, preserve its data and credentials through every restart.

A preserved Desktop session can authenticate before the Chat projection has
restored its canonical PTID. A one-shot endpoint read after session readiness
fails on that valid intermediate state. The original mixed restart owner must
observe the original endpoint within the same identity deadline, then compare
the complete predecessor identity. Keep the device-drift rejection and original
read exception when the deadline expires. Do not hydrate the Store, log in again,
or extend the wait. Regression covers pending-to-ready projection, one shared
deadline, and a foreign device; the full Native restart remains required.

The mixed action boundary replaces native `deviceId` with its SHA-256
`deviceIdentityDigest`; raw device IDs do not leave that boundary. Cleanup must
compare this projected digest with the retained client identity. Checking the
removed raw field rejects a successful revoke after its processes have stopped.
The cleanup regression must use the real `call_action` projection with a fake
native transport response. Mocking `call_action` itself hides the contract.
The matching device must retire before release; unsuccessful revocation, a
foreign Actor or device and a missing ID remain cleanup failures. Then run the
original mixed Native Journey and require its terminal cleanup.

Mixed typing and message failures capture both original native surfaces before
cleanup, then read the corresponding projections without reconciliation.
Typing failure records its conversation and direction without inventing a
message ID. Capture errors cannot replace the original failure or allow sending
to continue. Keep the real composer action, visible typing predicate and original
wait budget; the rejected UI and typing maps must guide the next diagnosis.
An unknown Agent receipt can be visibly present while recovery cannot resolve
its original tool. The tool card places its canonical tool-call attribute on
the shared Collapsible root; a wrapper accepting only title and children drops
that identity along with owner-controlled expansion and trigger locking.
The Disclosure renderer must forward root attributes, honor controlled open,
and keep a locked unknown receipt expanded. Its hidden content preserves
drafts by default; conditional content and completed height transitions release
only the presentation subtree. Closing returns any owned child focus to the
trigger. Styling and the reversible transition belong to the UI primitive.
Run the UI-owned disclosure regression against the committed source, then the
original Native receipt recovery Gate. Keep the exact tool/Turn identity,
one physical side effect, cold restart, original receipt lookup and final
model continuation assertions. A visible unknown card alone is partial proof.

The Conversation Scenario's preserved native restart returns once its Harness
is callable; this can precede Agent loading and the restored chat page. A real
restart returned an authenticated snapshot with no messages or operation while
the window still showed the startup spinner. Reading Agent-bound Turn evidence
at that point failed with `agent.acceptance.agentMissing`. Qualify the visible
application navigation first: cold restart may open the ordinary Chat page,
where waiting for an Agent composer prevents the required navigation. Reuse
the original Topic only when its Agent composer is visible; otherwise navigate
to the original Agent and Topic before waiting for that composer and reading
Agent-bound evidence. Keep the original question deadline, full
process restart, unsent answer, original tool identity and continuation checks.
The restore oracle must include both a callable Harness with an unloaded Agent
and a ready Chat page without an Agent surface. The complete Conversation Native
Gate remains the product proof.

The same restored waiting surface needs one native PNG capture, shared by its
question and unsubmitted-draft evidence names. Repeated remote captures and
redundant option/Other toggles consumed the remaining approval budget after a
successful full restart; the twentieth Conversation run submitted 196 ms after
the original two-minute deadline. Exercise option selection before drafting
Other, then edit the restored real input directly. Keep Station's pending
decision and exact draft/question observations before Submit; the unchanged
Topic identity read may finish after submission. Never extend the product
deadline or skip the full restart to repair evidence overhead.
`ClarificationRestoreOracleTests` rejects a second capture of the same pending
surface and retains changed-question and changed-decision refusal.

Clarification results also belong to the ToolCall ledger and can be outside
the selected display history. The twenty-first Conversation run had the exact
saved answer, one APPLIED result and a completed Provider continuation, but its
history-text assertion rejected that valid result. Read the original ToolCall
through the existing Turn diagnostics owner and require unchanged Turn, Topic,
call and approval identity, one decision revision, succeeded status, a result
ID and exact answer bytes. Keep the separate native saved-answer and actual
Provider-input/continuation assertions. The restore oracle must cover this
Conversation branch without the optional decision observer, including missing,
foreign and changed result refusal; adding the answer to display history would
change product lineage instead of repairing the oracle.
