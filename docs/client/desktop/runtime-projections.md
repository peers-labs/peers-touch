# Desktop Runtime Projections

The allowlisted `agent.station.open` Search opener consumes only its original
Agent namespace, Conversation and exact message/sequence reference. Original
Conversation reads recheck Actor ownership and allow archived history. A cold
message target loads one window through the existing chat-cache serialization
owner; the original Search resolver requalifies its issued revision before that
window replaces accepted cache data. Failure or Session replacement cannot
publish a destination.

Desktop keeps full request history as its normal cache mode. An explicit search
window retains its original boundary through synchronization and new tail
traffic. Returning to ordinary Topic selection restores full history through
that same owner. The ordered reading projection exposes original process and
answer message IDs. MessageList waits for the exact node and measured landing
before focusing it; a folded bubble does not substitute for another assistant
leg. New pointer or keyboard input cancels the pending focus. TurnTranscript's
public `revealProcessKey` opens process once for a new navigation; subsequent
manual toggles remain owned by the shared component.

Topic Pin/Unpin submits the original typed ConversationCommand through the fixed
native placement entrypoint, preserving its idempotency key and exact version.
The Topic store accepts only the same original object/Actor and an advancing
version, fences retired Session callbacks, and does not roll back unrelated
projection changes after failure. The reader projection retains `sort_order`
verbatim, including original `append:` placement; consuming its complete order
in the Desktop rail remains an implementation obligation.

The existing Agent stream adapter transports domain events through one
Actor-scoped directory subscription owned by `agent-capability`. It replaces
the selected-first, four-Agent stream set and covers every owned Agent without
allocating a connection for each directory row.
The Station POST subscription flushes its connection frame, each replayed or
live original event and idle heartbeats through the existing HTTP response
owner. Write or flush failure closes that subscription; a successful subscription
command alone does not prove that the native listener received an event.
Its callbacks are fenced by Actor, Station, Session epoch and runtime generation.
Turn started/completed/failed/cancelled events, committed Conversation changes
and stream connection emit only a typed Topic invalidation. Agent creation,
deletion and authority changes also wake the original roster/capability read.
`agent-topic` refreshes the affected Agent's original Topic projection without
selecting another Agent or Topic; message, queue and artifact reads remain
limited to the current selection. It retains one
flight per Agent/generation; an invalidation during that flight requires one
trailing read. Selection and Session changes retire pending reads. Reconciliation
never creates a user message, admits execution or uses notification text as an
answer. The existing `chatRuntime` reading owner discovers synchronized Turn
identities and reads their original ordered events. Periodic reconciliation
remains the dropped-event backstop; components do not acquire another stream.

The Station directory subscription requires the authenticated Actor and refuses
mixed Agent/Task/cursor selectors. It has a 64-event buffer, at most four
directory connections per Actor and 1024 globally. Only the original event's
Actor receives it. Conversation mutations publish after original data and
immutable command receipts commit; failed commands and replay do not publish
another mutation. Notifications grant no read or execution authority.

The original reading owner retains every event and sequence while publishing
text and unchanged-row events within one paint budget. Thinking and progress
bursts cannot invalidate the reading tree for each event. Changed reading rows,
attempt/lifecycle boundaries and replay fences flush the preceding buffer.

The background-process follow-up interaction contract is:

```yaml
surface: desktop.agent.chat
scenario: original background process exits after its producing Turn
given:
  - current Topic has the original command receipt and an authenticated Session
when:
  - Station admits and completes the original process-exit follow-up Turn
then:
  - the current Topic discovers the new reply through lifecycle invalidation
  - original ordered reading displays its original output without a user send
  - completion during an older read triggers one trailing authoritative read
visual_invariants:
  - established Topic actions, composer draft and reading surface remain mounted
forbidden:
  - waiting for the periodic timer as the only discovery path
  - creating a synthetic user message, reply, admission or execution status
  - committing another Actor, Station, Session or retired selection callback
evidence:
  - agentTopicRuntime and agentCapabilityRuntime regression tests
  - original U05 fresh exit reply assertions and native screenshots
```

The original Portal Store owns child-execution inspection. Opening a parent
delegation updates the visible view before its authorized child read. It checks
the original parent ToolCall, real child Conversation parent, page owner and
advancing cursor. The read-only view uses original history/tool projections and
the existing Turn diagnostics entry. A folded assistant row keeps its first-leg
key; its visible body exposes the existing `contentMessageId` of the original
content leg. Native inspection locates that original content identity before
comparing its bytes. Diagnostics only expose receipt recovery
when the Portal explicitly supplies the original current-Topic message/Turn
action; child diagnostics receive no action. The Portal rechecks that identity
and Session before invoking `toolRuntime`. Inspection never switches the parent's Chat or
creates an Atelier surface. At most 200 message rows remain in the inspection.
Topic/Session/read generations fence late responses, and `agentTopicRuntime`
teardown clears the Portal along with other Agent projections.

The original workspace Store also owns tool-location opening. It resolves the
original message's ToolCall through the same `toolRuntime` projection as its
card, including after Provider-only history is restored. A projection must
match that message's Turn, ToolCall and tool name. It resolves only the actual
receipt's file or directory on the current device, checks the
authorized root and opens through its root-bound native reader. A result from
another device or root cannot expand workspace authorization. Read/list
presentations stay in tool details; shell searches retain their original
command/output/exit/error and artifact readers.
The native directory listing projects each tool's original current-root
resource ID from `workspace_grants`. The workspace opener translates only that
ID's relative suffix, preserving the original root-bound native read.
It never hashes grant IDs in the frontend or treats a foreign opaque locator
as a filesystem permission.

The existing `toolRuntime` consumes original typed `execution_progress` from
Turn events. Progress addresses one ToolCall and retains the dispatch request,
fence, sequence and payload identity; stale counts and retired dispatches cannot
replace it. Its JSON projection keeps uint64 precision in the existing chat
cache. Tool cards decode those same bytes to display actual output counts.
Replay restores progress; terminal tool facts remain the settlement authority.

The existing `chatArtifacts` Store owns original resource page state and read
generations. It consumes Station's typed `ToolArtifactSource`, checks each byte
range's identity, size, offset and digest, and replaces only the current body.
The shared `DocumentReaderSurface`, through `ArtifactDocumentReader`, renders the authorized page; it cannot infer
resource authority or parse partial structured documents as complete ones.
ToolCall cards use the original `TurnArtifactBar` and Portal opener, with the
exact Turn/ToolCall scope. That presenter owns placement: AFTER workspace files
and untyped historical files/images appear only at the final assistant node;
OUTPUT, STDOUT, STDERR, MCP and Browser originals appear only at their ToolCall.
BEFORE snapshots remain stored for inspection but are not produced-file entries.
Ordered reading retains the result timeline row without a second image list.
Validated typed resource IDs remain in the ToolCall's typed contents alone;
both general lists exclude them across the same Turn's assistant nodes.
Their exclusion consumes the same
resolved `toolRuntime` result as the ToolCall, including when its terminal
receipt arrives before message-cache catchup. The ID subscription keeps equal
selections stable rather than repainting on unrelated tool updates. Unknown
results retain their tool originals. Session teardown clears original bytes and cursors.
Retained local resource download uses the original scoped save command, never
an OS open operation on a `registry:` locator.

Workspace file inputs use the original `workspaceFs` and composer owners.
The read command returns captured UTF-8 bytes, full-snapshot hash, root identity,
Git side and immutable base revision. The selected inclusive range is staged
with `AgentAttachmentRef.source`; original Send, queue and current-task direction
consume that same ref. The original draft storage and message cache retain the
source metadata. `agentTopicRuntime` teardown clears the workspace projection,
and Session/workspace/file-open generations reject late reads. A late upload
cannot append into a replacement Topic or delete through another account.
Diff selection consumes original Git hunk coordinates and compares the displayed
rows to the captured side. A changed worktree fails before upload.

Topic model selection renders the original complete override or the exact
account default, preserving inheritance and unavailable selections. Catalog
suggestions cannot replace either choice. The original Turn Admission owner
freezes the effective tuple; later account/Topic changes affect later Turns.

`AgentSidebar` is the projection/command adapter for the public `AgentTopicRail`;
the prototype uses the same component. Its original numeric/inherited/append
placement is shared with Mobile through `client-chat-core`; reply activity does
not re-sort the list. The original workspace host retains the panel toggle.
Rename failure rolls back only its unchanged title projection; deletion and
rollback refuse retired projection/Session epochs. Shared UI retains failed
editing and deletion confirmation for retry.

The original Desktop Agent history cache resolves Station/PTID scope at each
operation, including callers retained before authentication. Original storage
keys include both identities and do not read the former unscoped keys. A scoped
page rechecks its identity before and after transport, and operation results
recheck the Session epoch before publication. Credential refresh for the same
identity retains the original serial cache owner; returning to that identity
can read its existing persisted history.
`agentTopics` model mutations retain the accepted Conversation version, update
time and complete override under their account/reset fence. The existing Topic
runtime immediately projects an advancing selected Topic revision into the chat
Store without reloading history. Older revisions, foreign selections and retired
subscriptions cannot overwrite the accepted command version. Native Conversation
updates omit untouched fields and retain explicitly supplied empty values in
the request. Station owns their mutation semantics.
If Send arrives while that Topic's model selection is being saved, the chat
Store waits for the original `agentTopics` mutation to commit before building
the Turn input. The waiting gesture retains its original Topic, Agent,
idempotency key, draft revision and attachment list. Duplicate gestures remain
suppressed during the wait. A rejected save dispatches no Turn and preserves
the composer for an explicit retry; retired Topic or Session work dispatches
nothing. Switching Topics does not redirect the submitted input or replace the
new Topic's visible messages. Stop continues to cancel only the existing
operation, leaving a sibling submission intact.
The chat Store clears accepted composer content only at its submitted
Topic and draft revision; newly selected Topics, later edits and new attachment
references survive. Draft promotion carries the revision with the original
text/references, and old session/reset callbacks cannot update the new scope.

Actual file versions remain owned by Station's original LogicalArtifactService.
`taskArtifacts` restores unresolved feedback with its exact original base;
an advanced head never silently rebases that feedback. `agentTopicRuntime`
reconciles the current Topic's file/version list and open version detail on
cold entry, events and periodic recovery. Session/reset generations reject
retired reads, claims and uploads; newer detail revisions outrank older
readbacks. File and version views clear transient busy/error/target state
when their actual identity changes. Explicit selected-version attachment
checks the immutable body's hash and UTF-8 size before using the existing
Topic attachment upload and composer owner.

History reads explicitly select `replay_only` on the original Turn replay
protocol. Station emits the captured original events, snapshot and
`catchup_done`, then releases the subscription without waiting for client
disconnect. Native and reading consumers finish that bounded read at catchup;
this does not make a running Turn terminal. Execution recovery keeps the
default replay-and-live-tail behavior.

Current-task directions use the original Station ToolDispatch boundary and
generated protobuf contract. `chatRuntime` owns their Station/Actor/Session
projection, immediate event invalidation, foreground and periodic readback,
and the durable idempotency request in the existing composer storage domain.
The selected conversation's unique admitted running operation identifies the
target; queued operations cannot become a task-adjustment target. Components
render the boundary and issue explicit submit/withdraw actions. They cannot
infer eligibility from streaming state. Failed or late submission preserves
the original composer; successful submission clears only the unchanged draft
in the same current scope. Reopen reads Station's retained directions and
restores the original command identity without automatically submitting it.
Late lists cannot overwrite a newer submit/withdraw receipt, and retired
Session callbacks cannot update another account.

Unknown tool receipt handling is owned by Station ToolDispatch. The existing
`toolRuntime` projects its explicit abandoned timestamp through authorized
diagnostics, immediately after the original cancel command and through periodic
reconciliation. A stale read cannot clear an accepted disposition; Session
generation fences late commands and reads. Receipt details render the original
unknown outcome and dispatch the user's end-handling action. They never invent
a cancelled Attempt or a successful receipt, and retained output stays readable.

The original artifact Store consumes exact-source byte pages from the producing
device or its authorized Station copy. It retains one body and cursor history;
old page reads cannot replace a newer selection. Full downloads preserve the
original response reader through native Save, check Session identity while
copying, and publish only after EOF size/digest verification.

Unsent Agent composer text and Station attachment references use the original
`desktopAgentComposerDrafts` owner, attached by `chatRuntime` after Session
authentication. The existing storage domain is scoped to both Station and Actor.
Session epoch fences late hydration; edits and explicit clears during hydration
outrank saved values. Teardown and account reset clear only the projection.
Already captured writes retain their original repository, and returning to an
account waits for those writes before restoring its drafts. The unscoped legacy
document cannot be attributed to an account and is never hydrated or deleted.

Pending Agent queue editors are local intents owned by `chatRuntime` through
`chatQueueEdits`. Hydration and teardown use the authenticated Station, Actor
and Session epoch, and persistence uses the existing actor-scoped composer
storage domain. Topic/entry keys keep edits separate from the unsent composer.
Views only render the draft and dispatch explicit save/read-latest/discard.
Reopen restores unsubmitted text without submitting it. Late commands cannot
commit into another account; stale queue reads cannot replace a newer observed
Conversation version. Station's original Turn Admission Service owns all queue
state and mutations.

Queued Turn terminal projection uses the original replay snapshot as well as
execution events. A cancelled queue binding with no attempt, event, dispatch,
Provider call or ToolCall remains an eventless cancellation. Receiving its
terminal snapshot clears the assistant's waiting state and queue marker;
component mounting or a queue-tray refresh does not settle execution.

Queue synchronization binds each pending operation to its original Turn through
the accepted input's idempotency key before opening the FIFO head's replay tail.
The original replay transport assigns its stream ID and monotonic generation;
`chatRuntime` registers that identity before delivery. Native send callbacks
retain their own operation key across draft promotion and validate the original
idempotency key before updates or completion. Empty transport control fields
cannot erase an admitted Turn identity or claim a sibling operation.
Enqueue cannot replace a different active Turn's recovery slot. Its original
tail remains attached through terminal settlement; terminal-triggered queue
sync then follows the next original FIFO head from its own replay cursor.
Cancelling a waiting sibling cannot detach the running predecessor.
If a pre-bound waiting Turn disappears from the pending queue, synchronization
keeps that operation pending and follows its original replay before the next
FIFO head. Absence from the list is not completion. The original terminal
snapshot settles the operation and removes its waiting marker; periodic sync
can retry attachment while the running predecessor still owns the recovery slot.

## 1. Purpose

Native file input is a view-bound adapter. Linux enables Tauri's native
drag-drop handler because WebKitGTK can expose dropped file URIs without DOM
Files. Tauri grants its existing asset protocol access to the actual dropped
paths before emitting the event. The shared composer adapter checks the visible
hit target in CSS coordinates and reads those bytes into Files; Agent and Chat
continue staging through their existing attachment draft owners. Other platforms
retain DOM file drops. No new upload API or general filesystem grant is added.
Pending reads block Send. The draft owner's Topic/conversation, Session and
clear/reset generation fences discard stale files and errors, including A → B → A;
unmount removes the view-bound listener and retires its pending reads.

Desktop UI state is a set of runtime projections over Station truth, local Rust state, and local UI interaction state. A projection is not allowed to stay correct only because a page mounted, a tab was clicked, or a component called a one-off refresh.

This document is the Desktop platform source for how runtime components consume events, refresh derived business state, and reconcile missed updates. It also defines the **kernel contracts** (`Runtime`, `Page`, `Boot`) that all new pages and projection owners must follow.

Cross-end architecture source:

- `docs/architecture/platform/client/frontend-runtime/README.md` defines the cross-client frontend runtime model: scheduling lanes, page/section/applet lifecycle, hidden-tree budget, and performance evidence.
- `docs/architecture/domains/social/runtime/README.md` defines the Desktop/Mobile shared social runtime abstraction. This Desktop document refines that abstraction inside `desktop-web` kernel/runtime contracts.

Read this before changing:

- `apps/desktop/src/kernel/runtime.ts`, `kernel/page.ts`, `kernel/boot.ts`, `kernel/PageHost.tsx`, `kernel/usePrefetch.ts`
- `apps/desktop/src/runtimes/socialRuntime.ts`, `momentsRuntime.ts`, `searchRuntime.ts`, `settingsRuntime.ts`
- `apps/desktop/src/runtimes/messagingRuntime.ts`
- `apps/desktop/src/services/socialRealtime.ts`
- `apps/desktop/src/services/messagingRealtime.ts`
- `apps/desktop/src/services/appRuntime.ts`
- `apps/desktop/src/store/socialChat.ts`
- `apps/desktop/src/store/notification.ts`
- `apps/desktop/src/store/navigationBadges.ts`
- chat/contact pages and components that display social state

## 2. Runtime Ownership

Station owns cross-device business truth. `desktop-rust` is the local command and gateway runtime. `desktop-web` owns view rendering and local projections.

Inside `desktop-web`, long-lived runtimes own projection freshness:

| Runtime | Owns |
|---|---|
| `messaging` | Chat command lifecycle, native projection events, scoped reset, cold sync, and periodic reconciliation |
| `messaging-recovery` | Authenticated backup status before Messaging activation, Session/Station-scoped reset, committed profile activation publication, post-restore identity refresh, and periodic reconciliation |
| `socialRealtime` | Friendship, contact, profile, presence, and Social notification projections |
| `momentsRuntime` | Moments HOME / Public / Circles projection bootstrap, periodic reconciliation, and actor-scoped reset; Page merges acquired HOME/Public windows into one timeline |
| `agent-capability` | Provider, model, Agent, applet, MCP, Skill, Tool, and versioned Commands & Skills snapshot bootstrap |
| `agent-topic` | Selected Agent topic/message bootstrap, lifecycle invalidation, historical Turn attribution readback, Agent-switch refresh, and periodic reconciliation |
| `agent-tool` | Station-authored ToolCall proposal, approval-decision, and result projections; user decision-intent submission through Desktop Rust |
| `home` | Station-authored Home projection bootstrap, actor-scoped reset, exact recent-conversation handoff, and periodic reconciliation |
| `evaluation` | Station-authored benchmark, dataset, case, run, result, metrics, and recovery projection; actor-scoped reset, event consumption, and periodic reconciliation |
| `x-config` | App-scoped signed snapshot cache, secure rollback watermark, bounded foreground refresh, non-authoritative Station suggestions, and non-executable release metadata |
| `stationConnection` store | Local Station identity, binding, active route, and realtime connection projection from native registry reads and kernel events |
| `federation` | Authenticated profile and Federation context reads, invalidation on Session or projected Station identity changes, and visible Network reconciliation |
| `notification` store | Notification list, unread counts, notification presentation state |
| `navigationBadges` | Cross-surface unread and badge projection |
| Page components | Rendering, selection, local interaction state only |

Capability-session warmup refreshes the lease and affected capability
projections only. It must not reload Provider, model, Agent or applet catalogs
each second. Model Settings uses the account default's own loading lifecycle;
unrelated Agent loading cannot replace an established empty model view.

Steady reconciliation preserves accepted UI projections, including empty
ones. Identical Agent, model, Topic and message reads retain their array/row
identity through TanStack Query's structural sharing. A selected Agent is
identified by canonical ID, not by the roster array's allocation. Background
Topic loading keeps its action strip mounted; only first loading without an
accepted Topic projection may show preparation feedback. Topic reconciliation
is single-flight per Agent and performs one authoritative message refresh;
cache bootstrap belongs to cold entry. Draft reconciliation never clears local
rejection or composer state. Selection changes refresh affected capability
authority without reloading global directories. Periodic and event recovery
remain active and must publish actual changes.

Composer readiness feedback follows its admission projection. An Agent with
no enabled capability bindings remains ready during capability-session warmup;
an unrelated background request cannot replace that state with checking.
Saving and unresolved required capabilities retain their checking feedback.

Atelier is temporarily withheld pending product design. Shell navigation and
both applet launcher sections omit it; restored/direct Atelier or orchestration
routes return to Agent Chat. Its package, installation and user data remain
owned by the applet runtime.

Pages may trigger a first-screen fallback load, but they must not be the primary mechanism that keeps business projections fresh.

## 3. Projection Rules

Every business state change visible in Desktop must have two update paths:

1. **Event consumption path**: the runtime consumes a typed event or notification and updates the owning store immediately.
2. **Periodic reconciliation path**: the runtime periodically reloads or syncs the authoritative projection to cover dropped SSE events, reconnects, hidden windows, and process pauses.

If a feature only refreshes on component mount, tab switch, or button click, the implementation is incomplete.

Station registry reads replace the local Station projection even when the
Station-switch event was missed. A changed identity, including unbinding,
clears the previous Station's realtime observations. Reads started before a
known Station or Session change cannot replace the new projection; a failed
read retains the last successful snapshot in the same scope.

Federation reconciliation first awaits the Station registry read. The
Federation runtime observes the resulting Station identity and clears its
profile, contexts, and actor Station directory when that identity changes.
This invalidates pending Federation responses before new reads begin.
Only an authenticated session with an active Station starts those reads;
runtime teardown also prevents a pending Station read from starting them later.
The visible Network surface requests observation interest, and the runtime
owns the 30-second reconciliation timer and releases it while hidden.

## 4. Social Runtime Contract

`messaging` is the only Desktop Web owner of Chat projection freshness after
login:

- own the authenticated Device Messaging Engine scope and command facade;
- consume `messaging.profile_activated` after native recovery commits, verify
  its Actor, Session epoch, Profile, Home Station and Endpoint against current
  native readback, and rebuild scope through the Messaging owner;
- keep the periodic timer installed when bootstrap lacks an Engine so a missed
  activation wake retries native scope resolution;
- consume native Messaging projection invalidations;
- reconcile conversations, messages, receipts, typing, membership, settings,
  and attachments after dropped events, reconnects, and foreground resume;
- invalidate queued work and reset Chat projection state immediately on Session,
  Station or Endpoint replacement; every read and command completion is fenced
  by the current Session epoch and activation generation, including teardown;
- keep pages and `socialRealtime` from installing Chat consumers.

`socialRealtime` is responsible for keeping Social projections current after login:

- own the `/events/stream` supervisor lifecycle after authentication, independent of page or presence-hook mounts;
- bootstrap current user profile, friend requests, relationship state,
  notification counts, and notification list;
- consume presence, relationship, profile, and Social notification events;
- acquire the complete original blocked-Actor list at bootstrap and periodically;
  relationship status and blocked-list reads share Actor, Session epoch and Station reset fences.
  Confirmed block commands update the original projection and emit `relationship.changed`;
  periodic status readback emits the same invalidation after a dropped block event.
  Status, command and complete blocked-list publication share the relationship Store's
  per-target revision arbitration. Complete-list absence retains the known edge floor
  and fences status requests begun before that list publication, including unseen
  higher revisions. The list response revision is a page maximum, not a global
  mutation clock. Unchanged status reconciliation must not supersede a concurrent
  complete-list read; real membership changes and newer decisions retain that fence.
- consume notification-derived social signals such as friend request and friend accepted notifications;
- periodically reconcile friendship, profiles, presence, and notifications;
- keep UI components as pure readers of the owning stores whenever possible.

Chat/Messaging event consumption (messages, receipts, typing, mutations, group membership, group federation, conversation settings, cold resync) has been extracted to the `messaging` runtime (see §4.x Messaging Runtime Contract below).

The group member projection reads the current Actor's nickname from that
Actor's MemberSettings. Other members retain their roster nicknames. An empty
MemberSettings nickname clears the current Actor's projected nickname.

Thread reply identity is projected from `socialChat.threadMessages`, independently
of the top-level timeline in `socialChat.messages`. The message summary and Thread
panel both consume `client-chat-core.buildChatThreadSurface`; the summary retains
the authoritative reply-count floor while exposing the loaded reply IDs in the
same order as the panel. Opening the Thread owns its on-visit load. Rendering a
summary must not fetch all replies or flatten them into the timeline. After
refreshing a conversation's message projection, the store also reloads the
currently open Thread only when its active conversation and kind still match.
Typed invalidation and periodic reconciliation use this same refresh path;
summary counts alone cannot keep an already open Thread payload current.
Actor or Messaging scope reset invalidates pending message, Thread payload,
and Thread count reads before they can repopulate the new scope. Native
proof checks summary/panel count and ID equality after that load, including
offline and restart recovery.

Thread read cursors use the current conversation's loaded root message and
that Thread's loaded replies. An explicit last-read message uses its committed
authority sequence; otherwise the highest positive sequence in those projections
is used. An empty reply list can therefore read the loaded root. Pending or
unloaded messages cannot supply a cursor, and the store submits nothing until a
positive sequence exists. Unrelated timeline messages do not advance the Thread
cursor; Engine validation of positive sequences and the authority head remains
the final command boundary.

Friend request handling specifically belongs here. A notification saying "User B sent a friend request" must cause the social projection to refresh friend requests and related counters without waiting for Contacts to remount.

Peer public profile is also part of this projection. The chat layer needs the rich public profile (display name, bio, avatar/header, region, tags, links, counts) of any peer it can converse with. The cache lives in `socialChat.peerProfiles` and is filled by `loadPeerProfile(did)`; UI panels (Contacts detail, Chat detail) call it lazily on view, while authoritative invalidation must come from the runtime — when an `actor.profile.updated` realtime signal lands (or, until then, on supervisor resync) `socialRealtime` must call `loadPeerProfile(did, true)` for every peer currently visible in `sessions`/`groupMembers` so the next render sees the new profile.

Profile read completions are fenced by the authenticated Actor, Session epoch,
and Social profile reset generation, including the subsequent authoritative
Federation resolve. A failed refresh supplies no newer profile truth and retains
the same scope's last successful profile; it clears the loading state and records
the failure. An initial failure may retain an empty projection until the owning
runtime retries. A successful authoritative response replaces the previous
profile, including an explicitly removed avatar. Account/session changes and
Social reset discard old read completions; Messaging-only reset does not own
Social profile invalidation.

## 4.1 Moments Runtime Contract

`momentsRuntime` is responsible for the first runtime-owned Moments projection slice:

- observe authenticated actor edges and reset actor-scoped Moments / Discovery state on identity switch;
- bootstrap the viewer identity, original HOME/PUBLIC feed windows, circles and circle member previews;
  the Page composes one deduplicated temporal feed plus a Circles scope;
- traverse the original Circle and member pages completely before publishing member projections;
  retain the last complete projection after failures, gate editing on acquisition errors,
  and fence late reads across local Circle mutations and identity changes.
  Member ordering is `(added_at, actor_ptid)`; the cursor binds the Circle.
  Runtime reconciliation reloads existing memberships and resolves member profiles in bounded batches;
- refresh detail projection when the user opens a Moment (`post + comments`);
- acquire painted inline comment threads through `acquireMomentComments`;
  the section binds viewport and PageHost visibility, never calls a first-read API on mount;
  the Runtime loads the original thread once and reconciles visible public threads after missed events.
  Closing, scrolling out, hiding the page and identity reset release interest;
- refresh author projection when the user opens an actor page (`author feed + followers/following`);
- refresh current-actor aggregates through the original `social_get_my_stats` owner; failed or
  unacquired values remain unknown, and Actor reset fences late aggregate responses;
- periodically reconcile the same projection until Station projection events and cursor sync land;
- consume Desktop eventBus Moment events (`moment.created`, `moment.deleted`, `moment.commented`, `moment.reacted`, `moment.resync_requested`) and refresh affected projections while keeping periodic reconcile as the missed-event safety net;
- preserve the typed reaction target through Native, EventStream and Runtime: a
  `moment.reacted` with `commentId` refreshes its original thread; a post reaction
  refreshes only the post summary. Private command status is keyed by
  `(postId, commentId, kind)` in the existing private Moments Store. Private
  Comment Store consumes the Native committed target projection; it never
  toggles a count optimistically. Unknown outcomes expose an explicit retry
  of the same durable command. Actor, renderer and Native-session replacement
  fence completion and clear these projections.
  The existing private Moments Store projects per-kind recovery eligibility,
  exact command ID, absolute backoff deadline and live flight. Its single
  deadline wake-up refreshes painted availability without a UI policy timer.
  Pending unknown outcomes and retained retry failures recover the same command;
  terminal rejection has no retry action. Exact retry callers share their flight,
  while a direct retry cannot overlap the original submission. Ballots remain
  separate from post-reaction presentation and admission.
  An equivalent Native-session snapshot retains the current private Moments
  activation identity. A newer Native generation or explicit reactivation
  replaces it, including reactivation with the same Actor and renderer values.
- merge private Comment content generation and reaction revision independently,
  including replacement pages and Native snapshots; a delayed reaction updates
  only the currently retained target and cannot recreate a deleted row or restore
  old plaintext. Equivalent Native-session bootstrap retains activation identity;
  reactivation with equal field values still fences old command completions.
- keep merged Feed / Circles / Detail / User views as pure readers for first-screen data;
- allow explicit user actions (`Load more`, sort switch, comment submit) to call store actions, because those are interaction-driven pagination/write flows rather than mount-time projection freshness.

## 5. Implementation Pattern

When adding or fixing a runtime-backed feature:

1. Identify the domain owner and source of truth.
2. Identify the `desktop-web` runtime/store that owns the projection.
3. Add immediate event/notification consumption in that runtime.
4. Add low-frequency reconciliation for missed events.
5. Keep page/component changes limited to rendering and user actions.
6. Verify by testing both live event delivery and reload/reconnect recovery.

Do not fix stale runtime state by only adding `useEffect(...load...)` to a component. That is acceptable only as a defensive fallback after the owning runtime has a proper consumer and reconciliation path.

## 6. Kernel Contracts

The kernel formalizes **how** projections, pages, and the boot sequence relate. These contracts are not optional; new pages and new projection owners must conform.

### 6.1 Runtime Contract

`apps/desktop/src/kernel/runtime.ts`

```ts
interface RuntimeDescriptor {
  id: string;                       // 'social' | 'search' | 'settings' | ...
  scope: 'app' | 'session';         // app: lives for process; session: per-actor
  install(): void;                  // register subscribers / timers (idempotent)
  teardown(): void;                 // reverse install (idempotent)
  bootstrap(actorId: string | null): Promise<void>;
  reconcile?(reason: string): Promise<void>;
  acquirePage?(pageId: string, reason: 'activate' | 'prewarm'): void | Promise<void>;
  releasePage?(pageId: string, reason: 'explicit-close' | 'evict' | 'unmount'): void | Promise<void>;
}
```

- A runtime is the SINGLE owner of one domain's projection store(s). No two runtimes own overlapping fields.
- `searchInvalidations` is a declared read-only observer of the original Social
  owners. Public/private Store subscriptions and identity-qualified Moment events only
  invalidate Search source IDs. They must not acquire or mutate Moments Stores,
  bootstrap Moments or reconcile its projection. The Social EventBus contract
  checks both `subscribe` and `subscribeMany`; this observer does not create a
  second Moments projection owner. Equivalent retained content and scope copies
  do not invalidate Search. Comment loading, acquisition and cursor bookkeeping
  alone do not change read authority; actual comment content, refusal state,
  removal and identity changes still invalidate immediately.
  Passive signed-feed acquisition also invalidates on retained Post/author/
  Comment content, HOME/Public feed membership and integrity refusal changes.
  A tombstone can remove a feed ID while retaining its normalized Post, so
  membership must be observed independently. Feed loading, cursors and read
  timestamps never supply content invalidation or a second refresh owner.
  An invalidated Search frame remains `idle` until the Search owner reacquires
  it, even when a pinned remote no-store source exposes no monotonic revision.
  Only a `ready` response can present a completed empty query.
- The existing Search Query and Open operations publish read-only observations
  in the Search store. A displayed frame retains each row's actual request UUID,
  source and complete ResourceRef, including revision, parent and anchor.
  Accumulated pages keep their own reads; equal row-object reuse installs the
  new issuance. The completed response read remains observable for an empty
  page. Concealment removes completion and prunes hidden rows and unused reads;
  cache admission, budget and no-store cleanup own the observation lifetime.
  A progressive Open receives the final row and read from the same flight's
  promise, which may settle before store publication. It never reissues FIND.
  `searchRuntime` records one latest Open UUID, its initiating generation and
  identity, original resolve binding and actual target outcome. Cancellation
  fences late completion; identity reset and teardown clear it. Successful
  Search close retains this metadata, without plaintext, until the next Open
  or reset. The original Chat Harness observes the displayed frame and reads
  that Open by explicit UUID; it does not resolve, read the target, change
  focus or dispatch another operation. A replaced UUID returns superseded;
  missing or changed identity cannot return a different successful operation.
  The same runtime retains the current action and at most 64 preceding actions,
  so a multi-event input can retain every call started before its final draft.
  Eviction exposes the removed sequence floor; a reader cannot infer lost calls.
  The monotonic
  sequence identifies the original input/filter/submit/refresh/retry/More
  handler; it is not a native request ID. Only calls actually started by that
  handler enter its bounded call vector, including failed calls and intermediate
  no-store reconstruction pages. Successful calls retain their original
  qualified response's partition and complete source vector even when that
  page is absent from the final display. Failed calls cannot supply such a
  response. Cached displays keep their prior reads and
  record zero new calls. Passive reconciliation is not attributed to the last
  action. Supersession and identity changes fence late writes; reset clears the
  observations. Call truncation remains explicit and cannot qualify replay provenance.
- `install` runs once at boot. `bootstrap` runs once per `(actorId, runtime)` pair; the registry guards against duplicate concurrent bootstraps via per-runtime sequence numbers.
- `app`-scope runtimes (social, moments) do not depend on the active actor at install time; their data either is identity-independent, is itself the source of truth for the active actor, or observes authenticated actor edges through its own bridge logic.
- `channel` is app-scoped and observes authenticated actor changes through the
  session bridge. The app runtime registers it, installs it in the deferred
  projection lane and tears it down on application shutdown. It owns connection
  list/detail freshness, foreground recovery and periodic reconciliation.
  Successful connection mutations await a fresh authoritative read after any
  older in-flight snapshot; pages only render the store and select connections.
- `settings` is `session`-scoped. Its L1 projections (active account, Agents) are Station-owned; its L2 personalization (language, chat shortcut, provider list filter) is read from the identity-scoped `config.preference` storage per authenticated actor and reset to identity-independent defaults on teardown. See [Client Settings Ownership](../../architecture/platform/client/settings-ownership.md).

  The session owner carries the canonical Station PeerID from completed native
  binding. Bootstrap follows the session epoch, including same-actor replacement;
  Settings is excluded from app-scope deferred bootstrap. Every asynchronous
  projection, error and native preference effect validates its initiating scope
  and reset generation at commit. Local and cross-window identity transitions
  pass the outgoing scope explicitly to the same cleanup pipeline.
- `search` is session-scoped and boots after Messaging. Its `searchQueries` owner uses one headless TanStack Query Client/Observer for bounded result storage, subscriptions and cancellation, with native original-owner read-state checks and expiry timers. Input and displayed query/mode are separate semantic projections; only readable prior data survives a pending query. The Shell owns one on-demand overlay; no Search page is registered. Identity/session/Station scope transitions clear its projection and query partition; closing and page navigation preserve same-session query, order, selection and scroll. Interaction rules: [Desktop Search continuity](./search-experience-contract.md).
- `session`-scope runtimes are created by registering a descriptor with `scope: 'session'`; the BootPipeline calls their `bootstrap`/`teardown` on the authenticated-actor edge.
- `agent-tool` bootstraps in the authenticated-critical lane before `agent-chat`.
  Chat recovery and Topic history can already restore ToolCall projections during
  startup. A later idle ToolRuntime bootstrap would clear those original facts;
  its critical registration excludes that second initialization. Session teardown
  and actor replacement still clear its projections and fence retired reads.
- `agent-chat` is an authenticated-critical session runtime. Its stream consumer and actor-bound recovery projection MUST finish install/bootstrap before Agent turn commands are exposed; otherwise early sequenced events can be observed by the transport but dropped by the recovery owner.
  Its ordered reading owner (`runtimes/chatTurnReading.ts`) uses the completed
  Station PeerID, actor and Session epoch. It consumes original live/recovery
  facts, coalesces visible-history replay with concurrency two, and validates
  attempt/count/first/last boundaries. Components read `chatTurnReading` only.
  Its transport-free reducer is shared with Mobile in
  `packages/client-chat-core/src/orderedTurnReading.ts`; the Desktop runtime
  continues to own its Session lifetime, replay concurrency and publication.
  Snapshot status can reconcile execution; snapshot text cannot replace ordered
  reading. Cache eviction retains active/in-flight records. Account/Station
  teardown aborts replay and discards the entire scoped reading cache.
  A ready nonterminal fence remains eligible for periodic reconciliation. FIFO
  promotion can move the Topic's live tail to another Turn; the prior Turn's
  visible settlement also triggers a coalesced full event read. Only a verified
  terminal fence retires this backstop, and folded message bytes never substitute
  for the missing original events.
  A successful same-Turn retry publishes its returned attempt through the
  original admission event. The runtime refreshes the verified reading and
  reattaches the original replay tail from sequence zero; a prior terminal
  reading or retired transport cannot own the retried answer.
- `messaging-recovery` is authenticated-critical and bootstraps before
  `messaging`. Backup reads require the authenticated Session, not an active
  Engine. Typed profile readiness validates Actor binding and may project a
  null local identity. Store completions are fenced by Actor, Session epoch and
  reset generation. The runtime resets on accepted Session or Station edges;
  the recovery form is Actor-keyed so phrase drafts cannot survive an identity
  switch. A successful native restore publishes its committed Actor/Profile/
  Home Station/Endpoint binding before fetching backup status. Messaging alone
  resolves and activates the new runtime scope. Status failure cannot suppress
  this activation wake. It changes no authentication phase or inbox lane
  sequence; the existing periodic owner covers a missed wake.
- `acquirePage` / `releasePage` are optional page-resource lease hooks for dynamic runtime instances. They do not replace `install/bootstrap/reconcile`; they only let the owning runtime acquire or release page-scoped resources when PageHost proves a page needs them.
- Ordinary page switches do not trigger `releasePage`. `keepAlive:{lru}` means the page is hidden but cached; resources are released only for explicit close, LRU eviction, or true unmount.
- Runtime entries live in `apps/desktop/src/runtimes/*Runtime.ts` and are registered through `services/appRuntime.ts → registerKernelRuntimes`.

### 6.2 Page Contract

`apps/desktop/src/kernel/page.ts`

```ts
interface PageDescriptor {
  id: string;
  factory: () => ReactElement;       // pure renderer
  preload: 'eager' | 'idle' | 'on-visit';
  keepAlive: 'forever' | { lru: number } | 'none';
  runtimes: ReadonlyArray<string>;   // ids of RuntimeDescriptors this page reads
}
```

- A page is a **pure renderer** over its runtimes' stores. Pages MUST NOT trigger first-load API calls in mount-time effects. Mount-time `useEffect` is reserved for view-bound side-effects (focus restore, transient subscriptions, P2P transport status).
- `preload: 'eager'` mounts on first render (use for the landing page only).
- `preload: 'idle'` mounts during `requestIdleCallback` after first paint; this is the right default for any heavy keep-alive page.
- `keepAlive: 'forever'` keeps the DOM alive across tab switches (visibility flipped via `display: contents | none`); destroying complex trees on every navigation is the primary cause of perceived lag and is forbidden for high-frequency surfaces.
- Pages declare `runtimes: ['social', ...]` so the kernel can guarantee install + bootstrap before the page becomes visible (current implementation defers to `appRuntime` install order; declarative gating is the future contract).
- Page descriptors live next to their page modules: `apps/desktop/src/pages/<Name>.descriptor.tsx`. They are registered via `pages/registry.ts → registerKernelPages` (idempotent, called once from `<ReadyView />`).

### 6.3 Boot Pipeline

`apps/desktop/src/kernel/boot.ts`

| Phase | Trigger | Owner |
|---|---|---|
| `shell` | `main.tsx → bootstrap()` start | `main.tsx` |
| `identity` | account picker / OAuth / restore | `useAppLifecycle` |
| `runtime:critical` | authenticated actor accepted | `useAppRuntime` (`installAuthenticatedCriticalRuntimes`) |
| `firstPaint` | Ready view code and critical runtime bootstrap complete | `App.tsx` / `ReadyView` |
| `runtime:idle` | install non-critical session-scope runtimes | `App.tsx` (`scheduleIdle → installIdleRuntimes`) |
| `pages:prewarm` | mount `preload: 'idle'` pages off-frame | `PageHost` |
| `steady` | runtimes own their own reconcile timers | each runtime |

Each phase is observable via `kernel/boot.ts → markPhaseStart/End` (logged through the unified `log.info('boot', ...)` channel) so cold-start cost is measurable in dev console.

The initial App module does not import the authenticated Ready tree. Its
`useReadyView` hook loads that code when identity enters Ready; code and critical
runtime readiness must both settle before App projects the Ready target.
Loading code does not mount pages or acquire business runtime ownership.
An interrupted identity edge or a timed-out load cannot publish its late result.
Load failure or the thirty-second load deadline uses the existing HTML error
and retry surface. The original initial React bootstrap watchdog is unchanged.
The accepted component identity stays stable across ordinary shell updates;
PageHost and page descriptors continue to own page lifetimes.

The HTML loading surface survives React's initial commit. `useWindowSurface`
retains it during identity, code-loading and critical-runtime checks, then asks the native
sizing owner for the resolved Auth/Ready target. Native motion preserves the
outer-frame center and confirms geometry and chrome before the destination
mounts. Loading exits after that destination commits and receives a paint
opportunity. The coordinator checks cancellation after a microtask before
issuing native layout; it does not require an earlier WebView animation frame.
The two destination paint barriers remain mandatory after native confirmation.
`ReadyView` continues to own `firstPaint`; loading visibility never
decides identity or runtime readiness. See Auth Desktop §2.1 for geometry,
motion and size-memory invariants.

The pre-bundle document and Auth prototype use the same `bootSurfaceHtml`
presentation with the original app icon. The Logo itself stays at the content
center; the loading indicator sits below it without moving that center.
`loadingSurface` owns cover/release state. Wake recovery reads that state and
observes release attributes instead of requiring the retained HTML node to
disappear. Installing recovery starts a new first-paint observation from the
current document.
Automatic HTML error listeners may show startup errors only while that surface
still covers the destination. After release they retain diagnostic logging;
the runtime error listeners own ongoing error observations. Explicit
`failLoading` still covers and presents an actual transition failure with retry.

Initial module loading is owned by this boot pipeline. Native resume recovery
must wait until the renderer has registered its wake listener and acknowledged
through `desktop_wake_ack`. Before the shell has painted once, resume confirms
JS liveness without starting a paint-recovery reload. A native initial resume
must not cancel cold-start module or stylesheet requests. After first paint,
the existing native liveness and renderer paint-recovery budgets still apply.

The five-second bootstrap boundary marks a runtime as degraded and releases
first-paint ownership; it does not authorize the idle pipeline to enqueue the
next native bootstrap while the same underlying operation is still in flight.
Idle session bootstraps remain actor-scoped, single-flight, and serial until the
bounded transport operation settles. Acceptance may observe this readiness
barrier, but must not install or bootstrap runtimes itself.

PageHost also owns page-resource lease dispatch:

- `activate`: active registered page needs runtime resources.
- `prewarm`: idle-prewarmed page needs runtime resources.
- `explicit-close`: page requested resource release without waiting for LRU eviction.
- `evict`: `keepAlive:{lru}` dropped a cached dynamic page.
- `unmount`: `keepAlive:'none'` page left active state and unmounted.

### 6.4 Page-local Prefetch

`apps/desktop/src/kernel/usePrefetch.ts`

`usePrefetch(key, loader)` is for one-shot, page-local data that is too heavy to bootstrap eagerly but still benefits from being warm by first click (Statistics, Tools, Search Providers, Help). Use cases:

- The data is read by a single section, never by a runtime consumer.
- The loader is idempotent and the cache value is small.
- The data does not require runtime-driven invalidation (otherwise: own it in a Runtime).

Prefetch is **not** a substitute for a runtime — runtimes own *long-lived* projections; prefetch caches *one-shot* fetches.

## 7. Migration Status

| Page | PageDescriptor | Runtimes | Status |
|---|---|---|---|
| Search overlay | `components/search/SearchHost.tsx` (Shell overlay slot) | `search` (session) | on-demand; no route |
| `chat` | `pages/SocialChatPage.descriptor.tsx` | `messaging`, `social` | migrated |
| `settings` | `pages/SettingsPage.descriptor.tsx` | `settings` | migrated; AI owns Discover and Memory as lazy sections |
| `applets` | `pages/AppletsPage.descriptor.tsx` | `applets` | migrated internal launcher; no primary-nav entry |
| `applet:*` | `pages/AppletRuntimePage.descriptor.tsx` | `applets` | migrated dynamic route; `appletsRuntime` owns `acquirePage/releasePage` session lease |
| `moments` | `pages/moments/MomentsApp.descriptor.tsx` | `moments`, `social`, `messaging` | migrated |
| `agent` | `pages/AgentChatPage.descriptor.tsx` | `agent-capability`, `agent-topic`, `agent-tool`, `social` | migrated (`preload: idle`, `keepAlive: forever`); page is a pure `AgentWorkbench` renderer |
| `home` | `pages/HomePage.descriptor.tsx` | `home` | migrated (`preload: eager`, `keepAlive: forever`); page renders the Station Home projection |
| `evaluation` | `pages/EvaluationPage.descriptor.tsx` | `evaluation`, `agent-capability` | migrated internal/Acceptance surface (`preload: on-visit`, `keepAlive: lru(1)`); no user navigation entry |
| `agent-profile`, `agent-orchestration` | — | — | legacy `PageRouter` fallback; orchestration is an internal Atelier-owned mode with no standalone navigation entry |

New pages that fit the contract should ship as descriptors from day one. Adding a page to the legacy `PageRouter` requires an explicit reason in the PR description.
