# Desktop Search continuity

Search is one Shell overlay. It inherits shared UI Identity; no separate
Search module skin is defined. Its main subject is the readable result list,
with the input as the action rail and the field as the loading-feedback owner.

The complete UI is shared with the confirmed prototype through
`GlobalSearchSurface` and its `search.css`. Desktop adapts the existing
presentation/actions and supplies retained selection/scroll; it does not own
a competing Search layout. The shared panel uses the confirmed 660px width,
18px radius and 200ms entrance, with the fixed viewport-bounded tracks below.

The opacity-only entrance runs once when the overlay mounts in a visible
document, unless reduced motion is requested. Its component-local marker
retires on animation completion or when the document becomes hidden. Mounting
in the background and returning to the foreground show the settled panel;
a suspended WebView animation must not retain an invisible Search surface.

## Input and display

- The input reflects every keystroke immediately. IME composition does not
  dispatch queries until composition ends.
- A printable character typed on a focused result, including Space, returns
  focus to the input and continues its draft. Space must not activate the
  result's button; Enter remains the explicit keyboard open action.
- Message result rows omit the leading icon and its reserved space. The group
  already identifies them as messages; their text starts at the row's inset.
- Message rows show one sender identity and its timestamp on the right.
  Do not add the private conversation's contact name as a second owner label.
  `renderSearchMetadata` in the shared Search UI owns newline presentation.
  Adapters supply plain metadata; a host component that subscribes to identity
  projections also uses this renderer rather than creating another line layout.
- Draft density target (feedback-pr193-search-result-density): result rows use
  a 44px rhythm, one clipped content line on the left and owner/time/context
  or function metadata in at most two lines on the right. The metadata track
  takes 30% of the actual row container, bounded to 100–190px. Preview text
  fades over its final 12% (at most 2.5em); complete text remains in the data
  and accessible name. Do not cut previews by a fixed character count.
  Messages, functions, posts and comments share this grammar. Verify both
  themes and actual wide/narrow containers, including long metadata, before
  confirming this target. Native data projection and destination verification
  remain separate from the prototype's local sample index.
- The shared result region and explanation keep an always-present scroll lane
  with `overflow-y: scroll`. Chromium reserves the custom lane with a stable
  gutter; WebKit uses `auto`, selected through its Apple system-font capability.
  Both hosts use the existing quiet grammar: a transparent 10px WebKit gutter
  with a 4px inset neutral thumb, resting alpha .16 and hover .30.
  Standard `thin` and color properties apply only where WebKit scrollbar
  selectors are unavailable; both standard properties stay `auto` in WebKit.
  Its `stable` gutter reserves the system width rather than the custom width,
  so host resets and system gutter metrics cannot define this shared lane.
  Short and scrolling result lists retain the same content and metadata widths.
- Input admission is debounced by 120 ms. Enter submits the current draft
  immediately.
- Until the newest response arrives, keep the previous readable results,
  order, highlight query, group title, selection and scroll position.
- Per-source progressive events do not replace a committed frame, including
  an empty result. They present first loading or resume after the authority
  owner has concealed that frame; the fused response commits new input.
- Commit the result, its query and its mode together. A new result query/mode
  resets list selection and scroll once; refreshing or appending the same
  query preserves position.
- Never relabel old results with the new draft. Enter on a changed draft
  submits it even if a retained row was selected.
- An empty response is a completed query, not a transient loading state.
  Retain its query-specific empty state until the next response commits.
- A request lasting 200 ms displays a localized status indicator in a fixed
  input-field slot. Fast requests do not flash a spinner. Loading must not
  insert space above the result list or resize the overlay.
- The panel has a state-independent height bounded by the current viewport.
  The input and filter rails cannot shrink; results scroll within the remaining
  space. Search is a temporary overlay: opening a result closes it. It has no
  permanent footer toolbar, refresh button or bottom keyboard badges. Coverage
  follows results inside their scroll region, and full source explanations
  open from the input field. Opening feedback uses the existing field status
  slot; errors keep their retry action beside the error. Initial content,
  pending queries, results, empty/error states, coverage changes, refresh and
  opening feedback must not move or resize the panel, input, filters or result
  viewport. Coverage text remains readable by scrolling the result region.
- Errors preserve draft text. A background-query error may retain a result
  only while the native read validity still permits it.

## Runtime and authority

`runtimes/searchQueries.ts` uses the framework-independent TanStack Query
Client/Observer for request subscriptions, AbortSignal cancellation, query
storage and previous-data projection. The lifecycle owner is `searchRuntime`;
the Zustand store exposes semantic presentation state only.

Native Search/Messaging remains the authority for read scope, source revision,
expiry, permission, cancellation and opening. Check native read state before
cache admission and after a read. Placeholder data never extends its native
lease. Clear private projections and query partitions on scope, session or
Station replacement. A matching source invalidation immediately conceals that
source and leaves Search idle until a fresh original-owner read completes.
It releases the prior epoch's shared read-state check so that check cannot
consume the new invalidation wake. Equivalent checks within the current epoch
still share completion; late checks cannot clear or publish over their replacement.

Reconcile on focus/visibility, source invalidations and stored-response lease
expiry. Same-scope expiry reacquisition retains the qualified display while
checking the original owner; unreadable/unknown state fails closed.
Owner-checked no-store frames have no periodic or expiry replay timer.
Focus or visibility reconciliation keeps an active query or continuation
running under its original read-state checks and deadline. A check that began
before that request also yields after its read-state await. Source invalidation,
new user intent and identity changes still cancel at their existing owners;
a loading state without an active request may start the required read.

Query storage is bounded to 32 frames/640 items, with at most 200 displayed
items. Partial results do not become reusable complete cache entries.
Resource row identity uses authority, object kind/id and navigation anchor,
independent of mutable content revision. Same-session close/open restores
readable data and scroll; it cannot bypass native validity checks.
The store retains one selected row key; the overlay derives its rendered index.
Temporary source concealment changes visible content only. It preserves the
last qualified traversal, selected key and scroll, and DOM scroll clamping
cannot overwrite that context. User selection among remaining readable rows
remains authoritative. A qualified new intent resets context; a qualified
same-intent page clears selection only if the selected key actually disappeared.
Arrow-key navigation scrolls the chosen row into view as part of that user
action. Reacquisition, refreshed row positions and overlay remount restore
the retained viewport; they do not scroll to the selected row.

## Regression journey

Given a native Desktop account with synchronized Chinese message history:

1. Search a known query and obtain real rows.
2. Type and backspace through overlapping queries; capture each rendered
   frame and DOM mutation. Before commit, rows and highlights stay attached
   to the previous displayed query. Only the newest draft may commit.
3. Repeat a cached query and close/reopen; validate readable result reuse and
   stable scroll. No delayed request may overwrite a later query.
4. Measure a fast request and a delayed real response: the latter shows
   status after 200 ms without moving the panel, field, filter rail, result
   viewport (tolerance 1 CSS px at a fixed viewport). Coverage remains readable
   within that viewport; there is no footer or action row.
   Compare initial, result, empty/error and source coverage/recovery frames;
   resize checks compare stability separately at each actual native viewport.
5. Exercise IME, no-hit, changed-draft Enter, pagination and original-message
   open. Validate that auth/expiry/invalidation immediately removes private
   content. A missing runtime cell remains `UNPROVEN`.

Evidence consists of real response identity, input/commit trace, screenshots
and geometry. Synthetic fixture data, a prototype, or an API response alone
does not prove the receiver-visible journey.
