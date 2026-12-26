# Peers UI Web

Settings compose `ListSection` and `ListRow` for display, configuration and
lists. `toolbar` and `actions` share one in-body reading/action row.
Trailing card actions use `footer`, whose vertical insets consume
`--pt-list-row-y` and remain inside the same well in every control state.
`ListRow.layout="stacked"` supports multiline editing; below a 480px section
container rows wrap only when their meaning and control cannot fit. Insets consume public
`--pt-list-body-x`, `--pt-list-row-x`, `--pt-list-row-y`, and
`--pt-list-divider` inputs. There is no parallel page-owned row/card renderer.
`Tabs.extra` places related actions beside tabs outside keyboard tab selection.
Independent editors use one `Field` column in the shared Dialog.

Agent results compose Markdown, an inset file list and on-demand Dialog/CodeDiff.
`summarizeCodeDiff(before, after)` uses the same line comparison as CodeDiff;
partial or missing snapshots remain explicit at the domain boundary.
CodeBlock, CodeDiff and document code bodies preserve native text selection
inside non-selectable application chrome. Toolbars, line numbers and diff markers
remain outside that selection. The original Agent workspace Diff Journey proves
both sides by mouse selection; programmatic DOM ranges cannot prove this behavior.
`CopyButton.iconOnly` shares IconButton geometry with named/spoken confirmation.
HTTP previews without Clipboard API use a library-owned selection/focus-preserving
copy fallback; denied copy does not produce a success state.
`Checkbox.presentation="row"` owns a full-width selectable row with one native
checkbox and a shrinking content track; `labelClassName` targets the label while
the existing `className` continues to target the input.

`ReorderableList` uses stable `itemKey` identities and commits complete item
arrays. A handle owns pointer dragging and Space/Enter grab/drop; arrow keys
preview order and Escape cancels. `density="compact"` keeps named move actions
available on keyboard focus, and `renderActions` adds independent object actions.
Items arriving during interaction retain their positions; deleted items stay deleted.
An inset group can opt into a footer separator via `--pt-list-footer-border`.

`Select` owns a leading caption and fixed trailing chevron inside the Button
content slot. Long captions ellipsize and expose their full text via `title`.
`Collapsible` exposes `title`, `open` / `defaultOpen`, `onOpenChange`,
`keepMounted` (default true), and `triggerProps` for names/attributes. Its
shared chevron and title align to the start; its panel preserves the content
edge. Hidden controls leave Tab navigation and child focus returns on collapse.
`Accordion` composes this same owner with stable item ids and its existing
per-item `keepMounted` policy. Pages never render their own details/summary.

Public presentation components are exported from `src/index.ts`. Contract catalogue:
`../contracts/src/catalogue.ts`. Tokens, semantics and resource authorization remain with
their original owners.

DataTable owns one `columns` schema for headers and cells. Use
`presentation="embedded"` inside an existing card; the renderer owns its
quiet header and 8px/12px cell insets. With `responsive="collapse"`, secondary
`compactHidden` columns move into an owner-provided `compactSummary` below
the primary cell at 480px container width. Every collapsed value must remain
in that summary; approval, message content and actions stay available.
`TableColumn.align` applies identically to the header and its cells.

TextField and TextArea support `framing="inline-edit"` for identity fields:
focus reveals the shared rounded border and `characterCount`; rest remains
quiet. The right counter track stays reserved, uses the native `maxLength`
length unit and is associated with the input through `aria-describedby`.
Draft limits and composition completion remain with the Form/Domain owner.

`Button`, `Toggle` and `FilePickButton` expose `contentAlign="start"` for
left-aligned list actions. The library owns both the content track and its
alignment; centered commitment actions keep the default. Consumers do not
override button-content CSS or impose fixed-width child tracks.
Writing-dock send/stop actions use `IconButton appearance="composer"`, which
consumes the existing composer radius token. Chat and Agent share this variant.
Full-width actions use block-level flex layout so a grouped picker measures the
widest row, rather than summing the intrinsic widths of inline buttons.
Popover/Menu compose the trigger's original ref with their anchor. Input
triggers retain native focus and arrow-key editing; Escape restores the trigger.
`RetainedOverlayFrame` suspends hidden pages without discarding local state.
Its page-owned overlays leave the shared host's visible and focusable layers
on deactivation, including deactivation inherited from a parent frame.
Place shell-owned overlays outside the frame so navigation leaves them open.
TerminalSurface accepts a caller-owned `input` slot for a shell prompt. The UI
does not open a PTY or dispatch commands; those remain with the runtime owner.
Workspace shells use `appearance="embedded"` to share the pane's drawing plane;
the prompt follows the output instead of living in a separate start form.
`chrome={false}` removes the command/cwd/status meta bar for an interactive
workspace shell, whose working directory is expressed by its own prompt;
bounded tool logs keep the default chrome.
With `emptyLabel=""` and an input slot, the empty live output viewport reserves
no blank row. Embedded input owns one token inset; callers lay out their prompt
and input without adding another surface inset. The live log remains mounted
for the first output and bounded tool logs retain their default placeholder.
Tree supports controlled `expanded`/`onExpandedChange` and per-node `icon`/
`trailing` slots. Set `expandable` on nodes whose children have not loaded
and `expandOnActivate` when activating a folder should toggle it instead of
selecting it. `onExpandedChange` also identifies the toggled node so the
consumer can load that directory. Rows are always start-aligned on fixed chevron/label tracks;
nested groups own indentation and guide lines, so consumers never hand-roll
tree alignment or ARIA.

Social shared presentation:

- `identity-card.tsx`: IdentityCard, IdentityTrigger and controlled FollowButton.
  Consumers provide localized copy, canonical identity, relationships and command state.
- `image-grid.tsx`: bounded ImageGrid and its Lightbox. Consumers provide ResourceView
  or the original native resource renderer; the library does not resolve/download bytes.
- `moment-card.tsx`: MomentCard/Author/TrustMeta/ReactionBar, UserProfileHeader and StatGrid.
  Consumers supply localized labels, canonical identity, commands, content and inline-thread slots.
- `moment-comments.tsx`: canonical-identity comment rows, nested reply blocks and input/status composition.
  Thread order, drafts, mentions, IME and private/public commands stay in their original owners.
- `moment-scope-bar.tsx`: controlled scope, nearby search and a fixed action slot, shared by prototype
  and production. The library owns collapsed-field focus and geometry.
- `moment-composer.tsx`: controlled editor, images, audience and owner status/actions.
  `MomentComposerImages` also serves compact composers, with three columns and touch-sized remove controls.
  Consumers supply preview URLs and own the native picker, upload, draft persistence and audience validity.
- `moment-circles.tsx`: Circle card and draft editor; cancellation writes no membership.
  Original Circle command results and readback decide save completion.
- `feed-sort-float.tsx`: controlled reader order plus the scroll-host-bound back-to-top morph.
  The library owns listeners and intrinsic stage measurement; Runtime owns data order.

Prototype state samples live in `packages/prototypes/shared/ui-system/ElementSamples.tsx`.
Original runtime probes are `north-star.suite.json` and `boards.suite.json`; these prove
presentation behavior, not signed-feed or Native product acceptance.
