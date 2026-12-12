# Desktop Chat Layout Contract

Conversation name, introduction, local remark and member nickname use
`ChatTextEditorSurface` for their complete read/edit presentation. The field
uses the public TextField/TextArea frame and the edit action uses IconButton;
hosts supply values, permissions and persistence commands. They do not flatten
the field, draw another focus ring or squeeze a text button into an icon slot.
The introduction owns a 12px content inset; labels, fields and helper copy
retain a shared gap. Enter saves single-line fields, modified Enter saves
the introduction, and Escape cancels without committing its following blur.
An unchanged close does not write. Search retains its public search appearance;
message writing retains the shared embedded composer boundary.
Quick edits use `framing="inline-edit"` over the retained read-text slot.
Both states share its width, height, font and alignment. Leading icons, edit
action space, hints and canonical group-name metadata remain in place.
Long drafts scroll inside the allocated slot; starting, cancelling or closing
an unchanged edit cannot move member count, Station metadata or the next row.
The conversation header only displays the name. Group-name editing belongs
to the group details; the header does not offer another rename action.

The Chat input inventory includes the conversation rail search, find-people
search, create-group name, forwarding search, message search, group details,
main message composer and thread reply. Agent Chat also uses public fields for
conversation search, model search, worktree name, source feedback,
clarification and document editing. These fields use TextField or TextArea
without host-owned borders, focus rings or input padding. Search navigation and
document save/cancel use the public button controls. Hidden file pickers and
voice playback ranges retain their native input types because they do not
accept editable text. Queue editing reuses the conversation composer.
The Agent roster search, Topic rail search and inline Topic rename are also
part of this inventory. Rename settles once: Enter commits, Escape cancels,
and their following blur cannot submit another command.
Agent Profile name and introduction use the same public inline-edit fields.
Their header slots remain 38px and 64px high; long drafts scroll within those
slots without moving the section tabs. The existing profile store retains
draft and blur-save ownership.

> Status: Desktop platform-level contract.
> Audience: Desktop Chat implementers, reviewers, and AI agents.
> Updated: 2026-11-26.

## 1. Purpose

This document refines `docs/client/chat/chat-ux-contract.md` for Desktop.

Desktop Chat has more horizontal space than Mobile, but also more collision sources: side navigation, conversation list, detail panels, hover action bars, right-click menus, resizable panes, modals, and Tauri window size changes.

## 2. Required Surface Model

Desktop conversation surfaces MUST reason about these rectangles:

```text
DesktopChatSurface
├─ AppShellNavRect
├─ ConversationListRect
├─ ConversationPaneRect
│  ├─ ChatHeaderRect
│  ├─ MessageViewportRect
│  │  └─ MessageContentRect
│  └─ ComposerRect
├─ DetailPanelRect
├─ FloatingLayerRect
└─ WindowViewportRect
```

Rules:

- `MessageViewportRect` is the only vertical scroll container inside the active conversation pane.
- Side navigation, conversation list, and detail panel widths MUST be excluded from message content calculations.
- Pane resize MUST recompute bubble max width, action placement, and floating layer collision.
- The composer MUST be fixed to the conversation pane bottom, not the full app window bottom.

## 3. Desktop Message Actions

Desktop supports hover, right-click, keyboard, and explicit overflow actions.

Retry is an asynchronous command action in the message's metadata row. The
shared IconButton projects `pending` while its original command is in flight,
`succeeded` with an accessible “Retry requested” label for 2.5 seconds after
completion, or `failed` when the command rejects. Failed or delivery-unconfirmed
messages show one retry glyph beside the timestamp, with details only on hover.
They do not also show a sent checkmark or a persistent Retry/explanation block.
The same verdict renderer owns the mutually exclusive receipt/recovery display.
Repeated activation while pending submits nothing.
Unmount invalidates late action completions and releases confirmation timers.
The command owner reports errors; the control must not turn a rejection into
a success by losing the Promise along the row/timeline callback path.

This is transient interaction feedback. MP-D34 remains authoritative for
delivery: an accepted message with no receipt remains unconfirmed, and Retry
retains its original message, command, outbox and encryption identities. The
original `chat-native-submitted-command-recovery-e2e` must observe completion
from the visible control, verify those identities and prove receiver delivery.
A separate API invocation cannot corroborate a disconnected visible action.

Legal action patterns:

- Hover action bar outside the readable message body.
- Right-click context menu using collision-aware placement.
- Keyboard-accessible overflow menu anchored to `ActionAnchor`.
- Detached side popover when the message is near viewport edges.

Action-button transitions MUST name visual properties explicitly. They must not
animate inherited `visibility`: a toolbar becoming visible must make its
controls focusable immediately, including in a background WebView.

Forbidden patterns:

- Hover bar covering text selection, image body, file name, voice scrubber, or retry control.
- Context menu that overflows behind the composer or outside the Tauri webview.
- Absolute action controls that depend on a fixed window width.
- Action controls that appear only on hover without keyboard or screen reader access.

## 4. Split Layout Boundaries

Desktop Chat may combine multiple panes:

```text
Sidebar + ConversationList + ConversationPane + DetailPanel
```

Boundary rules:

- The conversation pane owns message width and composer width.
- Bubble max width MUST be based on `ConversationPaneRect`, not `WindowViewportRect`.
- Detail panel open/close MUST not shift scroll anchor unexpectedly.
- An open Details panel owns a continuous 1 CSS px left divider using the
  theme's secondary border token. It separates the panel from the conversation
  for Saved Messages, Direct, and Group in light and dark mode; closing,
  reopening, or resizing must not remove or cover it.
- Conversation list resize MUST not cause the selected message action menu to cover content.
- Empty, loading, error, and no-selection states MUST occupy the conversation pane rather than leaking into side panes.
- Agent's Workbench rail anchors to the existing Chat + Workbench container.
  Portal remains an outer sibling. Workbench resize, double-click reset and
  width observation measure that same container, excluding Portal width.
  The closed tool rail must not overlap any part of Portal's media controls.

## 5. Scroll And Virtualization

Desktop may use virtualized message lists, but virtualization must preserve the cross-client scroll contract:

- Loading older messages MUST preserve the visible anchor.
- A newly mounted Topic starts following its tail. Unmeasured row estimates MUST not detach that state; an actual reader scroll or explicit message navigation takes over.
- New message auto-scroll only applies when the user is at bottom.
- Chat and Agent use activity-only scrollbar paint. Empty content, pointer hover,
  focus and programmatic tail following never reveal a thumb. Actual reader
  scrolling reveals it briefly, and its disappearance does not change content width.
- Hover bars and context menus MUST remain anchored to the rendered message while virtualization updates.
- If the selected message unmounts due to virtualization, any attached floating action surface MUST close or re-anchor safely.
- The last message bottom edge MUST stay above `ComposerRect` with `chat.scroll.bottomClearance`.

## 6. Composer And Focus

Desktop composer requirements:

- Composer is fixed to `ConversationPaneRect` bottom.
- Main and thread writing shells consume the shared 8px outer inset on all
  sides, including the bottom corners. The 8px shell radius and internal
  writing padding are separate geometry.
- Conversation and thread scroll hosts consume the shell's quiet scrollbar
  grammar: a 4px painted neutral thumb inside a transparent lane. They must
  not define a white thumb or standard properties that override the WebKit
  inset styling. Chat and Agent reveal that paint only during actual reader scrolling.
- Reply/edit context rows are reserved above the input.
- Keyboard shortcuts MUST not steal focus from message text selection.
- Send, attach, emoji, mention, and voice/file affordances must be keyboard reachable when present.
- Composer expansion MUST reduce `MessageViewportRect` height instead of overlaying the last message.

## 7. Window And Density Rules

- Narrow windows MUST degrade toward the Mobile-like single conversation pane model.
- The shared `useDrawerAssembly` owns one stage width/height measurement,
  catalogue preference, pressure, main guide and inner guide. There is no
  720/960px pane swap. The allocation and stops are defined in
  [drawer-assembly.md](../../architecture/platform/client/ui-system/prototype/drawer-assembly.md).
  Catalogue paper stays finite; exposure retracts beneath the main guide.
  The 480px reading ideal is soft: catalogue and work share compression
  against complete 64px catalogue / 200px work minima, releasing catalogue
  space before sending excess width to work. The visible separator remains draggable under pressure;
  pointer and keyboard inputs address that visible boundary, and Back restores
  the finite catalogue with its handle at the restored edge.
  At 144px exposure, identity rows are left aligned; at 160px both tabs/search/new
  are restored. Segmented measures whether labels fit. These independent
  complete-element budgets do not depend on the expanded preference.
  Expanded preference and temporary collapse are separate; a larger frame
  releases collapse when remembered expanded paper fits. Drag release keeps
  the exact drawn width anywhere in the 160..360 usable band; only the 64..160
  gap snaps directionally to 64 or 160. Cancellation
  restores the pre-gesture rest without persisting pressure. Catalogue avatars are 36px
  with 6px radius, and session rows consume the shared 48px height with
  4px vertical padding. Compact rows use a centered 48px square selection
  surface, compact-control radius and a 1px selected marker.
  No-selection, direct-open intent and selected-conversation branches share
  a persistent guide and the same `WindowDragRegion > div` content root.
  Presentation Back preserves business selection, composer, attachments and
  reading position. Opening the same contact again reveals its existing
  conversation without discarding any of that state. Selecting a different
  object dismisses the old inner task.
- Detail/thread belongs inside the main work bay, fills a compressed bay and
  docks at the shared leaf width when a readable parent remainder fits.
  A docked leaf reserves its full width in the conversation pane throughout
  its motion, so messages, composer and Send remain inside the uncovered pane.
  Once docked, both tasks are interactive. A compressed leaf covers the parent
  completely; that parent and moving regions are `inert` and `aria-hidden`.
  Retain the current inner task while parked to preserve its draft/scroll.
  Back closes the deepest task first. The leaf guide owns the full-height
  divider, including its header and bottom edge.
- Push and pop use `motion.navigation` / `motion.ease.drawer` from UI
  Identity. Reduced motion disables the transition. The navigation state and
  business selection are independent of animation completion.
- The moving stage MUST use `overflow: clip` on both axes, with
  `scrollLeft` remaining zero throughout navigation. Message tail anchoring
  MUST set only the message viewport's `scrollTop`; `scrollIntoView` can
  scroll ancestors and cancel the pane's actual horizontal travel. Verify
  screen-space pane bounds relative to the stage, not only its CSS transform.
- Very wide panes SHOULD cap bubble max width through Chat tokens.
- High-density layouts MUST keep `MetaRow` readable and separated from content.
- Metadata flows onto additional lines when its localized verdict cannot fit.
  Constrain the verdict's tooltip anchor to the message column, wrap long
  reason codes, and keep Retry whole and keyboard reachable. Neither a fixed
  metadata height nor clipping may discard the recovery action.
- Composer controls stay whole inside the writing dock. Tool and send groups
  wrap when their combined width exceeds the pane, including upload labels.
- Header tools enter a complete, keyboard-accessible menu below the shared
  work-tools budget; video/detail cannot be silently removed. Short height
  bounds composer context and input separately. `TextArea` owns auto-growth
  and remeasures when the parent budget changes.
- Dark mode, high contrast mode, and reduced motion mode MUST not change collision semantics.

## 8. Desktop Acceptance Matrix

Every Desktop Chat UI change should be checked in these states:

| State | Expected outcome |
| --- | --- |
| Hover text message | Hover actions do not cover text. |
| Hover image message | Hover actions do not cover image body. |
| Right-click near top | Context menu remains inside viewport. |
| Right-click near bottom | Context menu does not collide with composer. |
| Detail panel open | Bubble width and scroll anchor remain stable. |
| Details in Saved Messages, Direct, and Group | A continuous theme-colored 1 CSS px divider spans the panel's left edge. |
| Details light/dark, closed/reopened, window resized | Divider remains visible; panel stays adjacent to the conversation without covering it. |
| Agent Portal audio open | Workbench rail does not overlap the audio host; resize excludes Portal width. |
| Window resized narrow | Actions re-place or collapse safely. |
| Virtualized history loading | Current reading anchor is preserved. |
| Failed send | Retry remains readable and keyboard reachable. |
| Keyboard navigation | Message actions are accessible without mouse. |
| Text selection | Selection is not hidden by hover actions. |

The focused divider unit is
[`chat-details-panel-boundary`](../../../tooling/acceptance/features/chat-details-panel-boundary.yaml).
It reuses the original one-Station, two-Desktop Direct journey and requires
geometry plus screenshot pixels after open/reopen. Group uses the same oracle
in `chat-native-group-mls-e2e`. Native theme, Saved Messages and resize states
remain unproven until observed; synthetic oracle tests are supporting checks.

```sh
python3 tooling/scripts/acceptance-run.py --feature chat-details-panel-boundary \
  --runtime-cell desktop-macos-native --station-profile station-four=your-profile
```

## 9. AI Agent Notes

When changing `apps/desktop/src/components/chat/`, `apps/desktop/src/pages/SocialChatPage.tsx`, `apps/desktop/src/pages/ChatPage.tsx`, or legacy Chat components, an AI agent MUST:

1. Read `docs/client/chat/chat-ux-contract.md`.
2. Read this document.
3. Read `docs/knowledge/invariants/chat-message-boundaries.md`.
4. Read `docs/knowledge/invariants/desktop-chat-layout-boundaries.md`.
5. Identify which pane owns each measurement.
6. Avoid action placement that assumes a single fixed viewport.

## 10. Change Record

- 2026-11-26: Added Details divider regression states after the production panel
  lost the boundary present in the Chat prototype.
- 2026-06-09: Created Desktop-specific Chat layout contract for pane boundaries, hover/right-click actions, virtualization, focus, and Tauri window resizing.
