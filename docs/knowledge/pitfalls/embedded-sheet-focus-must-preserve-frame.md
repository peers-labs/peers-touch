---
kind: pitfall
title: Embedded sheet focus must preserve the host frame
status: active
owns:
  - packages/ui/web/src/overlays.tsx
  - packages/ui/web/src/styles.css
  - packages/prototypes/mobile/chat/src/mobilePrototype.css
related:
  - docs/client/common/ui-identity/components.md
  - docs/knowledge/invariants/app-layer-must-not-restyle-primitives.md
  - docs/knowledge/playbooks/ui-primitive-promotion.md
detected: 2026-12-06
owner: Client Platform / UI System
review-cadence: on-change
---

# Embedded sheet focus must preserve the host frame

## Symptom and cause

Opening the Mobile Agent attachment sheet moved the phone's navigation by
353–460px. Initial focus scrolled an `overflow:hidden` ancestor during the
sheet's entrance transform. Fixing initial focus alone was insufficient:
ordinary Tab traversal later scrolled the same ancestor by 128px.

The standalone Mobile product inside Portal also used a full viewport height
below the Portal's 48px toolbar, putting its bottom navigation outside the
viewport. A 390×500 viewport proved this was host sizing, not missing tabs.
Finally, the modal sheet consumed the ordinary translucent card fill, exposing
underlying conversation text behind choices.

## Owner and mitigation

`OverlayLayer` owns modal focus: initial focus and every Tab move use
`preventScroll`. Traversal reveals the target only inside scrollable content
within that layer, never in the surrounding phone. Dismissal uses the existing
focus restoration owner. Do not compensate with page-specific scroll resets.

`MobilePrototype` sizes its Portal-embedded provider to the remaining host
height; its standalone viewport sizing stays separate. `BottomSheet` consumes
the existing modal surface token, which is opaque under the flat material.
The component grammar is in UI Identity; this entry records the recurrence.

The answer-menu branch Journey also exposed a competing restoration: focusing
the new composer during render lost to modal cleanup and the old trigger.
BottomSheet now exposes the same task-owned `returnFocus` resolver as Dialog.
The shared Overlay Owner resolves a deliberate destination after inert is
released. Null preserves normal Mobile navigation focus; pages must not add
focus timers or bypass the modal with a second focus owner.
The Mobile consumer records the explicit fork action and consumes that request
once, after verifying the new topic's origin and actor generation. Persistent
origin and selected-answer IDs must not stand in for a pending focus request:
they survive later artifact, AI settings and rename sheets.

## How to detect a recurrence

Use `make run-prototype` and verify the serving worktree before testing.
Open the canonical Portal with `?site=mobile&scenario=agent-long-content`,
choose full-screen preview, and set actual widths 320, 390 and 430, including
390×500. Fill a long request, open attachments, traverse all controls forward
and backward with Tab, then dismiss with Escape.

Assert the actual product width equals the viewport, navigation remains within
the viewport and has unchanged y, `.ma-scope.scrollTop === 0`, focus stays in the
sheet while open and returns to the product after close, and the draft remains.
Scroll the sheet itself to check offscreen choices. Check light and dark pixels:
underlying text must not show through the sheet. A smaller outer viewport around
a fixed 390px board phone is not a narrow-product positive control.

These focus/geometry and visual checks require a real browser; the reducer
regressions in `agent-management.test.ts` separately prove topic/actor callback
isolation and never substitute for the browser checks.
Also create a branch from an answer menu: the new composer must receive focus,
the original topic draft must remain unchanged, and ordinary menu close must
return to the original action instead of opening the old soft keyboard.
Then open and close an artifact, AI settings and rename in the new branch.
The artifact link and AI navigation action regain focus; no later close focuses
the composer. `scripts/check-agent-focus.mjs` retains this sequence and the
source draft assertion against the same MobileApp.
