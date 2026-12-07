---
status: active
owner: Client Platform Team
updated: 2026-11-17
review-cadence: quarterly
next-review: 2027-02-17
---

# UI Identity Components

## 1. Purpose

Components should implement Peers Touch identity, not expose raw defaults from a UI library.

Desktop uses LobeUI first. antd may be used when necessary, but it must be visually normalized into this contract.

## 2. Component Priority

Implementation order:

1. Use existing project component that already follows UI Identity.
2. Use LobeUI primitive and map it to UI Identity tokens.
3. Use antd only when LobeUI lacks the required behavior.
4. Create a module component if the pattern recurs within one module.
5. Before a second module or client form implements the same entity/pattern,
   extract its canonical shared semantics.
6. Share the React component only when anatomy and interaction are independent
   of Desktop/Mobile Presentation Policy; otherwise share headless logic and
   keep separate shells.

## 3. Buttons

Button roles:

| Role      | Meaning                     | Visual intent                         |
| --------- | --------------------------- | ------------------------------------- |
| Primary   | main user commitment        | strong but not visually alien         |
| Secondary | normal navigation/action    | quiet, readable                       |
| Ghost     | low-emphasis surface action | visible on hover or subtle background |
| Danger    | destructive action          | scoped, explicit, recoverable         |
| Icon      | compact repeated action     | accessible label required             |

Rules:

- A surface should not have multiple unrelated primary buttons.
- Primary buttons must share height, radius, and fill style across the page.
- Danger text must not sit inline with ordinary links unless the action is low-risk and reversible.
- Icon-only buttons need accessible labels and clear hover/focus states.
- Disabled buttons must explain why when the disabled state blocks task completion.
- User-facing icon buttons use rounded-square geometry. Circular icon buttons are not part of the Peers Touch product language.
- Buttons come from one canonical size scale, never bespoke per-surface
  numbers: 24 (inline icon), 28 (compact text), 30 (relationship decision
  icon pair), 32 (standard text), 34 (chat chrome), 36 (header icon),
  40 (hero CTA). Corner radius is 6/8/10/12 only.
- Action groups inside a row share one horizontal center line and one
  trailing edge (button bottoms and centers align); an action that floats
  off the shared line is a defect.
- List and catalog rows keep meaning on the left and operations on the far
  right of the row's content rail. Add, Remove and selection affordances
  share that right edge across rows; they must not follow the intrinsic
  width of the label or description.
- A Switch inherits its host's cross-axis alignment and has a minimum 24px
  pointer hit height; its visible track remains 36×20px.
  Coarse-pointer input grows the hit target to 44×44px while retaining that track.
  It must not force top alignment inside a
  centered list/action row. Visible `label` text is optional; an instruction used
  only as an accessible name belongs in `aria-label`.
- A list choice uses a left-aligned primary label, optional secondary context,
  and a stable selection track. It does not concatenate metadata into a
  centered action caption. Web list actions consume the public
  `contentAlign="start"` slot; menu ownership stays with the shared Menu.
- A Select's accessible field name reaches its actual combobox trigger and
  listbox, rather than only an outer container. Form-choice menus use an opaque
  reading surface (`--pt-reading`, falling back to `--pt-surface`) so underlying
  field text cannot mix with the option labels, including in a glass theme.
- Select captions align to the leading content edge; their chevron occupies
  a fixed trailing track at the opposite content edge. Long captions shrink
  and ellipsize without moving the chevron; the full caption remains readable.
  Form selects fill the field track, while ghost selects keep their row's
  allocated width. Alignment belongs to the shared trigger's inner content
  slot, not a page override on the outer button.
  Clearable selects place a named clear icon inside the field, immediately
  before the chevron; it appears only when a value exists and cannot activate
  while disabled. Clearing restores the placeholder and trigger focus.
  The clear action is separate from the choices, never a menu row. Selected
  and unselected option labels share one leading edge; checks occupy a fixed
  trailing track. The popup inherits the trigger's font and density, including
  compact ghost fields.
- Collapsible and Accordion use the same leading 14px chevron and start-aligned
  title track, with the shared small gap between them. Long titles wrap.
  Panels keep the parent content's leading edge and shared top inset. Enter
  and Space toggle; collapsed content leaves Tab navigation. Collapsing
  preserves drafts and returns child focus to the trigger. Page code composes
  peers-ui; it does not introduce native details/summary chrome.
- Settings with dependency-disabled controls explain the missing dependency.
  A prototype test cannot manufacture network/authentication success with a
  timer; a supported local preview labels its simulation and requires the
  corresponding explicit action.
- Chat and Agent send actions use the same public `IconButton` recipe:
  `iconId="send"`, `iconSize={16}`, `emphasis="primary"`,
  `appearance="composer"` and default density.
  Page CSS does not restyle their geometry or paint.
- Quick text edits use `TextField/TextArea.framing="inline-edit"` inside the
  existing text slot. Read and edit share typography, alignment and dimensions;
  icons, action tracks and adjacent metadata keep their places. The public
  field owns the rounded focus border and ring. Long drafts scroll within the
  slot; only saving different content can change the surrounding layout.
- Across repeated rows, metadata and actions follow the list's shared
  tracks ([layout.md §3.1](./layout.md#31-symmetry-and-repeated-row-tracks)).
  Different action counts do not move time labels or primary content.
  Validate the visible control edge as well as its wrapper rectangle.

### 3.1 One entity, one component

A product entity has exactly one visual component across every surface.
"Friend request in Contacts" and "friend request in Notifications" are the
same entity — they must render the same row/item and the same decision
controls, not two hand-built look-alikes.

- Recurring entities (relationship request, contact row, session row,
  identity block, decision pair, status tag) live in one shared component;
  surfaces compose it, never restyle it.
- Desktop and Mobile may wrap the same entity semantics in different shells,
  but action contracts, accessibility labels, stable markers, and state
  derivation remain one shared asset.
- Entity components carry a stable `data-entity` contract marker and their
  controls carry stable `data-decision-action` / role markers, so the
  geometry gate can prove cross-surface identity (same size, radius, control
  set) instead of eyeballing each surface.
- A surface-specific wrapper may change layout context around the entity,
  never its internal control geometry or colors.

## 4. Cards And Surfaces

Dialog is one shared tool surface in `@peers-touch/ui`. Its panel uses an
18px radius, a 16px content inset, 12px header inset and 10px footer inset;
header and footer do not draw decorative dividers. Normal fields and buttons
use 36px height and 8px corners. Fields use the neutral hairline and soft
focus ring. Secondary actions have a subtle neutral fill without an outline.
Cancel, Back and entry navigation use Secondary; the final commitment uses
Primary with the paired action fill and foreground tokens. Quiet remains
available for low-emphasis utilities and the close icon.
Prototype and product inherit this recipe from the primitive, including
portaled content. Hosts provide theme tokens and content layout only;
descendant text selectors must not overwrite a button's foreground.

`Dialog.companion` adds an auxiliary card in the same modal focus scope.
`companionWidth` controls its width; the primitive aligns both vertical edges
and uses the shared spacing between cards. At narrow widths the card covers
the same Dialog boundary and its content provides a return action.

Surface roles:

- Reading surface: post, message, row, item.
- Action surface: composer, settings group, command area.
- Floating surface: menu, popover, picker.
- Recovery surface: empty/error/retry/degraded state.

Rules:

- Feed cards should not look like form panels.
- Detail surfaces should not duplicate the same border hierarchy as list surfaces.
- Nested cards are allowed only when each level has a separate user intent.
- Card internal actions must align to the same action row model.
- The Mobile Me and Desktop Account profile headers use the same transparent
  dashed frame when no cover is set. Each client owns its crop and edit
  control. A custom image replaces the frame; the frame is never saved as
  profile data.
- Settings navigation and the selected list item identify the current subject.
  Do not repeat that subject as a detail heading or repeat a one-row label above
  its card. Keep an accessible region name when the visible heading is omitted.
  Subgroup headings remain when they distinguish separate user tasks. Explain
  each setting once beside its control; retain prerequisites, state and recovery
  guidance. Filters/search and creation/import actions share the `ListSection`
  in-body toolbar: reading/filtering starts left, actions finish right.
  A title-free action toolbar stays inside the related well, without an empty
  title slot or a floating spacer row. Its divider is the only line before
  the first ListRow; the row must not add a second adjacent hairline.
  Tabs put related actions in their public
  `extra` slot outside the tablist's keyboard and selection model.
  Trailing card actions use `ListSection.footer`. The shared renderer owns
  their vertical inset using `--pt-list-row-y`; painted controls must retain
  that distance from the inner bottom edge in empty, disabled, pending and
  completed states. A page-owned trailing flex group with only margin-top
  does not establish card containment. Footer actions are bounded by the
  available track width and can wrap. A flex-hosted container-query section
  needs an allocated inline size; the base specimen must demonstrate that
  allocation rather than allowing its text column to shrink to zero.
  All Settings sections compose the same `ListSection` / `ListRow`; the
  feature must not draw a second section/card/row implementation.
  Display values use the row's value zone; configuration uses that zone for
  its control; repeated entities use flat rows or one schema-driven table.
  Multiline editing stacks intentionally; below a 480px section container,
  configuration rows wrap only when the actual control and meaning do not
  fit. A short Switch stays beside its label. Independent resource
  forms use `Field` in a single 16px-gap column inside the shared Dialog.
  Per-method form grids, nested entity cards, stretched charts and private
  dialog field chrome are forbidden. A short page sizes to its actual content.
- A record table defines its headers and cells through the same `DataTable`
  column schema. A header names the primary field below it; a task name must
  not sit under an Agent header. Data, dates, status and actions keep stable
  tracks across all rows. Only actions and numeric quantities use right
  alignment, with the matching header aligned identically.
  Embedded tables reuse their parent's paper and hairlines. Below a 480px
  table container, secondary fields may move into the primary cell's summary;
  their headers and cells collapse together. Message content, approval state
  and row actions remain available. Headless capability lists retain their
  simpler row form, with common identity/type/action tracks.
- Foreground identity elements that overlap a cover keep their separation
  contour visible on every edge and rounded corner. The cover, clipping, and
  transient menus must not erase it or hide the face. A separation ring is
  structural, not a trust or selection cue.
- Validate overlapping boundaries in the browser's painted output and hit
  testing; declared borders, rectangles, and `z-index` alone do not establish
  visibility.

## 5. Tabs And Segmented Controls

Rules:

- Tabs define content scope, not decoration.
- Selected tab must be visible without heavy contrast.
- Tabs and primary CTA must share one header rhythm.
- Do not mix pill tabs, underlined tabs, and segmented buttons in one module without a module contract.
- **Cross-module hierarchy symmetry (spatial symmetry).** Controls at the SAME navigation hierarchy level across DIFFERENT modules must be the same primitive with the identical geometry — component, density, height, font size, icon size, corner radius, sub-bar insets. In the desktop prototype every level-2 surface partition (moments 动态/圈友, chat 消息/联系人, settings 通用/网络/AI/通道/高级) is the **compact-density** peers-ui `Segmented` island (36px island / 28px targets / 12px / 13px icon / 6px radius) — the thin grammar, never one module's underline tab beside another module's thicker default-density pill. "Same level, same expression" is judged by the whole-app hierarchy, not by a surface-local renumbering. A new level may introduce a new grammar; a reused level may not drift in size or thickness per module. Geometry equality across surfaces is machine-asserted, not eyeballed.

## 6. Chips And Badges

Rules:

- Chips describe stable metadata or filters.
- Badges indicate count, status, or risk.
- Trust chips must not look like marketing tags.
- Audience, station, and reason chips should be quiet by default and expand on demand.

## 7. Inputs And Composers

Rules:

- Inputs inside one semantic field share one parent boundary.
- Composer input, attachment controls, audience selector, and publish action form one action surface.
- Placeholder text should guide the task, not replace labels.
- Error and loading states belong to the composer surface before child controls show local state.
- Inputs use bounded rounded rectangles, never full pills. Adjacent send/tool buttons use the same radius family rather than circular geometry.

## 8. User Identity And Avatars

Rules:

- Every person avatar uses the shared platform avatar primitive and rounded-square geometry.
- Avatar radius is derived from size and remains visibly below half the avatar dimension.
- Navigation and catalogue use the shared 36px / 6px role. An identity action
  uses `Button appearance="identity"`; its image fills the whole control
  without extra padding, border or shadow. Profile and feed roles retain their
  own size-derived geometry.
- The same canonical actor identity must project the same display name, avatar asset, and deterministic fallback color across feeds, comments, chat, contacts, and notifications.
- Feature code may supply a DTO fallback, but it must not create a second avatar primitive or display a raw PTID when a canonical profile is available.
- Native profile cards pass avatar resource references through the shared avatar
  resolver and renderer. A Station-relative file reference is not a browser
  image URL; direct `<img src={profile.avatar}>` bypasses local materialization
  and failure fallback.

## 9. Popovers And Menus

Rules:

- Floating surfaces must visually attach to the source control.
- A side-anchored popover declares its aligned edge against the source
  button's live rectangle. Bottom-aligned popovers share the source button's
  bottom edge across resize and content changes; fixed viewport offsets alone
  cannot establish this relationship.
- Popovers must not cover the content the user is acting on unless no safe position exists.
- A menu/select panel hugs its content: its width is exactly `max(anchor width, widest item)` plus the panel's own padding. Arbitrary fixed min-widths (e.g. a hardcoded 220px under four short options) that paint dead space are prohibited; text-to-container proportion is owned by this rule, not per-call-site guesses.
- Reaction pickers must remain compact and reversible.
- Reaction cells use the shared control and spacing scale. Selection stays inside
  each cell's border; keyboard focus remains distinct. Floating panels stay inside
  the anchor's clipped content box, excluding its border, scrollbar and padding.
  Positioning measures layout dimensions independently of entrance transforms,
  and narrow panels wrap their cells rather than compressing or clipping them.
- Menus need keyboard access and focus restoration.
- Independent resource creation, import, joining, and multi-field editing use
  the shared Dialog with labeled fields and Cancel/Save in its footer. Opening
  a task must not insert a form above an existing list or move its rows.
  Intrinsic row editing and adding an item inside an active draft (arguments,
  key/value entries, tags) stay inside that editor. The accepted direct Agent
  creation path keeps its full Profile editor.
- Advanced configuration starts collapsed. Transport/auth switches preserve
  inactive drafts, but Save commits only the selected configuration. Errors
  inside a collapsed group reveal it. Escape/outside close retains the draft
  for reopening; the explicit Cancel action discards it. These drafts remain
  section-local in the prototype and are released when the section unmounts.
- Assembly previews take raised/modal surface colors from the shared
  `northStarVariables` palette after the legacy skin bridge. Light fallback
  values must not overwrite dark roles in portaled Dialogs; verify text and
  field-label contrast as well as geometry in each theme.
- A Dialog task that navigates to a replacement surface supplies the public
  `returnFocus` resolver; the Overlay Owner resolves it after close. Cancel
  returns to the original trigger. App pages do not add competing focus timers.
- Overlay triggers retain the consumer's original ref, including callback-ref
  cleanup. Input triggers keep native focus and arrow-key editing; Escape
  restores the live trigger, while outside click preserves the newly chosen
  focus target.
- Expanding a compact preview into a complete viewer replaces the preview
  with one dialog and retains the same data and row components. Search and
  pagination preserve the dialog's bounds; closing restores source focus.

## 10. Empty, Loading, And Error States

Rules:

- Empty states must tell the user what the surface is for and what they can do next.
- Loading states should preserve layout geometry when possible.
- Error states must include context, recovery, and stable localized text.
- Trust-related empty states must distinguish "no data" from "hidden by policy".

## 10. Network Settings Ownership

Desktop has four Settings groups: General, AI, Channels and Advanced.
**Advanced → Network** is a read-only view for recognizing the current Station,
understanding connection trouble and identifying available federation contexts.
This replaces the former separate Network group and its Station / Discovery /
Federation management sections. Operator capabilities remain in Station Dashboard.

- Show the human Station name first. An access endpoint is an address, not the
  Station identity; the copyable Station Peer ID belongs in technical details.
- Separate binding state, realtime-channel connectivity and the current access
  route. Resolve that route by the binding's active route ID. An absent route is
  not established; do not pick a candidate to make the page look connected.
- Direct / relay and historical route verification are useful read-only facts.
  They do not establish overall service health or the last successful user action.
- Available federation contexts show only name, service-enabled status and a
  folded copyable ID. Enabled does not mean online, joined by the user or reachable.
- Loading, failure and a genuinely empty result are distinct per section.
  Retain observations on a failed refresh only within the same account and Station,
  mark them as previous observations, and retry automatically while visible.
  Invalidate immediately on either identity changing and reject late responses.

Use shared list, copy and disclosure components; retain the Settings scroll owner
and compact geometry. No refresh, join, leave, switch, discovery, device-management
or operator controls appear here. Do not render keys, tokens, registry internals,
invented latency, peer counts, membership roles or synchronization progress.

## 11. Covered UX Dimensions

This component contract covers:

- Visual continuity.
- State ownership.
- Interaction discoverability.
- Feedback and recovery.
- Accessibility at the component role level.

Out of scope:

- Module-specific copy.
- Backend data ownership.
- Exact implementation file structure.

## 12. AI Agent Checklist

- [ ] Is every button role named before styling?
- [ ] Are library defaults normalized through token roles?
- [ ] Does each card/surface represent one user intent?
- [ ] Are tabs, CTA, and page header aligned as one system?
- [ ] Are popovers anchored, bounded, and keyboard-recoverable?
- [ ] Are empty/loading/error states designed, localized, and recoverable?
- [ ] Do all user avatars use the shared rounded-square primitive and canonical identity projection?
