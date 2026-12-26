---
status: active
owner: Client Platform Team
updated: 2026-12-24
review-cadence: quarterly
next-review: 2027-03-11
related:
  - docs/client/common/ui-identity/review-checklist.md
  - docs/client/common/ui-identity/components.md
  - docs/knowledge/pitfalls/loud-ua-scrollbar-in-quiet-frame.md
---

# UI Identity Layout

## 1. Purpose

Layout defines the user's reading and action path before component styling begins.

This document prevents pages from solving layout locally with arbitrary margins, nested cards, or empty gutters.

## 2. Layout Anatomy

Every client page must declare:

- Shell area: owned by the app frame, navigation, and persistent chrome.
- Page canvas: owned by the page route.
- Content rail: primary reading and task area.
- Action rail: primary and secondary actions.
- Trust rail: identity, station, audience, permission, moderation, or source explanation.
- Floating layer: popovers, menus, pickers, dialogs.
- Recovery layer: error, retry, degraded, offline, and partial-success states.

## 3. Content Rail

The content rail is the main vertical path for reading and task completion.

Rules:

- The rail must align page title, tabs, primary actions, composer, feed, detail, and empty states.
- The rail may be centered, split, or full-width only if the page contract states why.
- A blank side gutter wider than the active content gap is a layout defect unless owned by a split-pane or rail contract.
- Detail pages should preserve relationship to the list surface; do not create a detached mini-page inside the same rail.

### 3.1 Symmetry And Repeated Row Tracks

- Follow the [space-stability and visual-anchor principle](../../../architecture/platform/client/ui-system/prototype/self-training-methodology.md#2-自训练宪章硬规则).
  A task flow declares its primary visual anchors and their containing frame.
  At a fixed viewport, their position and size remain unchanged through loading,
  state changes, failure, recovery, content growth and internal scrolling.
  Arrange changing content within that common layout; do not recenter each phase
  independently. Viewport changes apply one shared adaptation across all phases.
- Same-purpose opposed insets are equal. Centered subjects and controls sit
  on the declared center axis; side-anchored surfaces inherit their source
  edge. Deliberate asymmetry requires a named content or platform reason.
- A repeated list owns the tracks for avatar, primary content, metadata and
  actions. Corresponding slots share start/end/center axes across all rows;
  metadata width and action count must not independently resize each row.
- Single and multiple actions occupy the same reserved action track. Absent
  actions leave an empty structural slot without adding fake or disabled
  controls. Resolve the widest allowed action form before row rendering so
  a decision or refresh cannot move the reading axes.
- Within a row, vertically centered slots share its center; metadata may
  instead follow a declared title baseline. Multiline content must preserve
  that chosen rule and balanced block padding.
- Metadata uses readable intrinsic or bounded shared tracks. Narrow layouts
  may move metadata to a secondary line when the contract declares the
  change; they must not compress primary text into one-character columns.
- Verification compares corresponding axes and opposed spacing within
  1 CSS pixel across wide/narrow, mixed action sets, multiline content,
  metadata expansion and state transitions. Compare each primary anchor's
  x/y/width/height within 1 CSS pixel at a fixed viewport, including transition
  frames and internal scrolling. Also inspect real screenshots
  for optical balance; do not encode literal screenshot coordinates.

### 3.2 Multi-phase overlay geometry

A dialog/sheet that walks through phases (e.g. QR → approval → processing →
complete) must keep one constant geometry; phase content swapping height is
the modal equivalent of a shifting row and is a defect.

Rules:

- Reserve the **terminal** geometry up front. All phases render inside one
  fixed-size stage using absolutely-positioned layers of identical bounds;
  only one phase layer is in the layout flow at a time.
- Status/error text occupies one reserved line (error merges into the status
  slot, never appends a second row).
- The footer action area reserves the real button height even when no
  action is available in the current phase; appearing/disappearing buttons
  must not grow or shrink the overlay.
- Verify with measured geometry across every phase transition, not a single
  state: the overlay width/height must be identical for all phases (the
  device-link modal is the reference, constant 400×557 since 2026-10-28).
  The size is set by the QR decode floor, not by taste: the v15 compact
  reference needs 4px modules, i.e. a 340px stage inside the modal. Growing a
  phase stage requires growing every layer and re-measuring all phases. See
  [review-checklist.md §13](./review-checklist.md#13-geometric-measurement-gate)
  and `docs/knowledge/pitfalls/qr-transform-measurement-density-budget.md`.

## 4. Header And CTA

Page header layout must make title, navigation, and CTA feel like one system.

Rules:

- The primary CTA belongs to the header action rail or composer action row, not an arbitrary corner.
- Header tabs and CTA must share vertical rhythm and tokenized button height.
- If a CTA is visually heavy, surrounding controls must support that hierarchy.
- Do not place a black filled button beside soft white tabs unless the theme defines that as the global primary style.

### 4.1 Module Gantry Symmetry

The desktop hierarchy is **App shell → global SideNav → Module Gantry
（模块门架，一个模块可有一个或多个/多层）→ module content**. The gantry is the
frame that carries a module's scope tabs, optional in-place search and
extension actions. It is framework chrome, not the module's business toolbar.

- **One frame contract.** Every gantry at the same hierarchy uses the same
  frame component and tokens for height, block/inline insets, background,
  hairline, radius and narrow-width collapse. Business pages MUST NOT
  re-implement the frame with page-private subbar/header classes or override
  its padding, background or height.
- **Slots are injected, never built in.** The gantry owns geometry and
  axes; the module injects `tabs` (any count, each with label/icon/count),
  `search` (present or absent with its own copy) and `actions` (any number of
  extension buttons). An absent search or action leaves the structural slot;
  adding or removing buttons must not move the tab axis, resize the frame or
  reflow the content.
- **Multiple gantries share the contract.** A module may stack a primary and
  a secondary gantry (for example a scope switch plus a Recent/Hot switch).
  Every instance uses the same gantry contract at its declared hierarchy,
  not a second bespoke bar with different insets.
- **Canonical owner.** Every desktop module gantry is `ModuleGantry` in
  `@peers-touch/ui-composite` (`packages/ui/composite/src/frame/ModuleGantry.tsx`)
  with the `bar` and `rail` presets; it composes the base `SubBar` layout atom
  and `Segmented` from `@peers-touch/ui`. Mobile uses `MobileScopedModuleLayout`.
  Extend these slots and contracts; do not add parallel frame components or
  page-local gantry skins. See
  [component-architecture.md](./component-architecture.md) and
  [component-deletions.md](./component-deletions.md).
- **Symmetry evidence.** At a fixed viewport the gantry box and tab-island
  metrics for the same hierarchy must match across modules within 1 CSS
  pixel; only injected content and action counts may differ. Verify
  wide/narrow, zero vs many tabs, search on/off and mixed action counts,
  including transition frames. A page-private gantry skin or asymmetric
  insets is a defect unless a named content/platform reason is recorded.

Concrete counterexample (2026-12-24 audit): Settings
(`.sc-settings__subbar`) and the Chat rail (`.sc-rail-header` /
`.sc-rail-tabs`) re-implemented the gantry frame with their own padding and
geometry instead of `SubBar`/`ScopeBar`; the same compact `Segmented` looked
like a different frame because the outer boxes diverged. This rule forbids
that split; the inner `Segmented` being shared does not satisfy gantry
symmetry. The 2026-12-24 `ModuleGantry` cut removed `ScopeBar`,
`MomentScopeBar` and `CatalogRailHeader` and migrated all five bars to it
(see [component-deletions.md](./component-deletions.md)); residual page class
names are surface hooks, not frame geometry.

## 5. Surface Boundaries

Surface boundaries should express semantic grouping.

Rules:

- Use spacing first, hairline second, soft shadow third, heavy border almost never.
- Do not wrap a feed item, its detail state, comments, and reply composer in unrelated nested cards.
- When a user opens comments under a post, the post and comments become one thread surface.
- If content is continuous, the visual boundary must be continuous.

## 6. Desktop Adaptation

Desktop may use:

- Wider content rails.
- Hover affordances.
- Popovers for low-risk secondary choices.
- Split panes when parallel reading is required.

Desktop must not:

- Inflate every page into a dashboard layout.
- Use large unused gutters as visual padding.
- Hide core social actions behind hover-only affordances.
- Let side navigation visually collide with the page content rail.

## 7. Mobile Adaptation

Mobile may use:

- Single-column rails.
- Bottom sheets for selection.
- Sticky composers or bottom actions.
- Full-width feed surfaces.

Mobile must not:

- Copy desktop popover density when it hurts touch usability.
- Hide trust or audience state below fold when it affects posting or interaction.
- Let keyboard, composer, or bottom navigation cover primary content.

Choose a Mobile module layout by interaction, not by navigation placement.
Modules with a scope switch, in-place search and a scrolling content area
use `MobileScopedModuleLayout` from `@peers-touch/ui-composite`. The layout
keeps its controls outside the scroll viewport; modules supply scope, actions
and content without rebuilding those controls. Profile's immersive header
and pushed detail pages keep their own layout roles. Other reusable module
layouts belong alongside this component in `mobile-module-layouts/`.

## 8. Covered UX Dimensions

This layout contract covers:

- Visual continuity.
- Spatial boundaries.
- Information hierarchy.
- Platform fit.
- Performance perception through stable layout.

Out of scope:

- Exact component rendering.
- Module-specific content ordering.
- Detailed keyboard accessibility, which is covered by component and platform contracts.

## 9. Scroll Chrome

### 9.1 Auto-hide scrollbars

整个应用体系的滚动条在不滚动时自动动画隐藏，滚动时动画出现；动画使用
`--pt-motion-fast` / `--pt-motion-out` 令牌，并遵守
`prefers-reduced-motion`（降低动态偏好下只切换可见性、不做过渡）。

The rule is scroll-driven, not hover-driven: pointer hover, focus, pointer
motion and programmatic anchoring alone MUST NOT reveal a thumb. Actual
wheel, keyboard, touch, scrollbar-drag and programmatic scroll events reveal
it briefly; the idle timer hides only paint. An active thumb drag MUST stay
painted until the drag ends and the idle delay elapses.

- Hiding paint MUST NOT change layout size: keep the reserved lane via
  `scrollbar-gutter: stable` (or an equivalent placeholder) on the scroll
  host, or keep the lane occupied with a transparent thumb. Never toggle
  `display`/`width`/`overflow` or replace the scrolling element to hide it,
  because that moves the reading track and content width.
- The shared `ScrollArea scrollbarVisibility="activity"` is the canonical
  host for product surfaces and owns `data-scrollbar-active` through its
  viewport ref/timer. Plain (non-`ScrollArea`) scroll regions use the shared
  global scroll-activity controller (`data-pt-scroll-active`) plus the same
  thin, low-alpha skin. WebKit and the standard `scrollbar-color` fallback
  must stay geometrically identical; see
  [`loud-ua-scrollbar-in-quiet-frame`](../../../knowledge/pitfalls/loud-ua-scrollbar-in-quiet-frame.md).
- The thumb fades (and, where the engine supports it, eases) in/out with a
  short token transition. No thick track, no arrow buttons, no grey gutter
  box.

## 10. AI Agent Checklist

- [ ] Can I draw the content rail and action rail before looking at component code?
- [ ] Are page title, tabs, CTA, composer, and feed aligned by one system?
- [ ] Is every module top bar the shared Module Gantry frame with injected tabs/search/actions (no page-private subbar skin, arbitrary action counts without axis shift) ([§4.1](#41-module-gantry-symmetry))?
- [ ] Does opening detail/comments preserve a continuous surface?
- [ ] Are gutters intentional and proportionate?
- [ ] Are floating layers bounded to the source surface?
- [ ] Does the narrow-window state preserve the same semantic hierarchy?
- [ ] Do scrollbars reveal only on real scrolling, fade on idle, and never shift content width?
