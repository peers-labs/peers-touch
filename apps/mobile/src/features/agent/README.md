# Mobile Agent presentation adapter

`AgentPresentation` renders the shared `MobileAgentSurface`; this directory
does not define another layout or execution owner. `agentProjection` maps the
generated Agent/Conversation/queue and original ordered reading records to that
surface. `agentViewStore` routes mutations to the session-owned Agent runtime
and keeps presentation intent fenced across navigation and actor replacement.

Cold page and bounded Back-stack restoration consumes the generated local
checkpoint validated by `runtimes/agentViewCheckpoint.ts`. The original encrypted
replica owns persistence. Decisions, overlays and input focus are not restored.

Ordinary Agent creation uses `runtimes/agentManagement` and the original native
command ledger. The shared form's request is captured once, restored acceptance
reads the same Station object before acknowledging, and later form edits are
not erased by an older completion. Creation does not start a Conversation.
The Station product builtin key is `peer`; display names do not identify it.

Management entry prepares a separate Peer conversation through the original
Conversation owner and encrypted draft store. The visible draft includes a
read-back target ID/version. Continue only prepares this draft; Send uses the
original Turn admission and model-generated ToolCalls, and approvals authorize
only the original bound call. Late preparation does not navigate over a newer
page. The typed view checkpoint retains the source return location; deletion
or ownership changes make the return fall back to the directory.

Agent update/delete use the original immutable command receipts. Deletion
preview preserves the original scope hash and removed/retained/blocking impact;
the native transport exposes only the fixed preview operation. Runtime directory
reads are factored into `runtimes/agentDirectory`; they remain part of the session
Runtime, with no separate store. A deleted selection releases its reader,
removes draft restoration consumers and drops inaccessible projections.

Conversation create, sparse rename/model update, archive/restore and deletion
use `runtimes/agentConversations` and the original command ledger. Mobile's
former raw creation/update transport operations are removed. Recovery validates
every immutable receipt member, reads the current original object and refreshes
the directory; it never navigates to a recovered creation or restores an old
object version. Deleted topics clear their original encrypted draft and cache
after current readback. The model command and composition revision are retained
in the same typed draft, so a lost acknowledgement updates an unchanged draft
while preserving later typing and model edits. Cursor writes do not advance
composition revisions. Rename, archive and delete callbacks retain the original
topic/navigation intent; an older completion cannot dismiss a newer form.

Tasks placement consumes the original `Conversation.meta.pinned` and
`sort_order`, not presentation memory. Pin and whole-partition reorder use
the same reliable Conversation commands. Archived members retain their
slots; the active visual order replaces only active slots. Filtered or
duplicate orders are refused before submission. Directory reads page every
accessible Agent and reject shifting pages instead of publishing an incomplete
list. Default placement uses creation identity, so background replies cannot
reorder it. Newly moved members append; explicit reorder normalizes positions.

Global search consumes the original `agent_search.proto` Conversation query
through `runtimes/agentSearch`. Its presence disables local Topic scanning.
Query, cancellation, next-page and resolve belong to the session Runtime;
changing query or closing search retires pending navigation. Open revalidates
the original Actor/Agent/Conversation/message/seq/revision before loading the
bounded original cache window. Failed locators preserve the former page.
Search pages and snippets are never message or capability authority.
Text events retain the message ID assigned by the original Station transaction.
Request, process text and answer anchors use those exact IDs; a process hit
opens the same Turn disclosure before scrolling. Reading checkpoints retain
the actual user/assistant ID, including eventless messages without a Turn.
An assistant-only history window still consumes its original Turn replay.
Old multi-message events without message identity cannot claim a precise
location; the view reports the missing record instead of guessing by text.

Materials consume the original native picker through `services/agentMaterials`
and the draft-owned `runtimes/agentMaterials` capability. The shared surface
keeps one attachment row for uploaded, failed and uncertain materials. Unknown
upload confirmation only reads the original resource; queue materials and
ordinary composer materials remain separate. Native paths never cross this adapter.

Artifacts use generated LogicalArtifact/ArtifactVersion and TurnArtifact metadata.
The runtime owns twelve bounded metadata catalogs in the original encrypted
replica and only one in-memory preview. Every preview and OS output re-reads
the original authorized version or OSS bytes through native. Download and share
never consume a browser URL or cached preview body. Unuploaded Desktop files,
oversized files and missing permission have explicit unavailable states.
Retained original version references survive removal of a source Topic; the
source navigation separately requires an accessible Topic.

The current implementation and unproven capabilities are recorded in
[`implementation.md`](../../../../../docs/architecture/platform/client/mobile/proposals/20261207-agent-production-preparation/implementation.md).
Source checks do not prove a native Journey or authorize unavailable actions.
