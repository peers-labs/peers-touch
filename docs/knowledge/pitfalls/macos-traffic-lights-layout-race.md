---
kind: pitfall
title: macOS traffic lights must share AppKit's title-bar layout pass
status: active
owns:
  - apps/desktop/src-tauri/src/application/traffic_lights.rs
  - apps/desktop/src-tauri/src/application/window_sizing.rs
  - apps/desktop/src-tauri/src/application/window_frame.rs
  - apps/desktop/src-tauri/src/application/window_presentation.rs
  - tooling/acceptance/gates/station_access/desktop_loading_motion.py
  - apps/desktop/src-tauri/src/interface/tauri_commands/native_surface.rs
  - apps/desktop/src/pages/login/authSurfaceAlignment.test.ts
  - apps/desktop/src/hooks/useWindowSurface.ts
  - apps/desktop/src-tauri/tauri.conf.json
  - apps/desktop/src/ui/northstar.css
  - apps/desktop/src/ui/chat.css
  - packages/prototypes/shared/ui-system/design-directions.css
related:
  - docs/client/common/ui-identity/modules/auth/desktop.md
  - docs/client/common/ui-identity/tokens.md
  - docs/architecture/platform/client/ui-system/prototype/north-star-frame.md
detected: 2026-11-14
---

# Traffic-light layout race

Manual button frames applied after resize, and Tao's content-draw traffic-light
inset, competed with AppKit's title-bar layout and clipped the cluster during
window resizing. Keeping the default spacing avoided the repositioning but
overflowed the fixed 60px icon rail.

The compact placement contract is in Desktop Auth UI Identity §2.1. Install
Auto Layout constraints on the original standard buttons in their original
container. Keep the native vertical center, actions and container geometry.
Do not reparent or clone the buttons, widen the rail, or shift stage headers
to compensate for the default cluster.

Verify with `authSurfaceAlignment.test.ts` and the actual `make desktop`
NSWindow: check button bounds within the rail at narrow/wide sizes and after
minimize/restore and fullscreen exit. Native screenshots must show whole
circles and no overlap with chat/settings controls. A programmatic resize
check does not prove physical live-drag frames; record that distinction.

AppKit's standard button cell keeps a 14pt drawing size even after reducing
width/height constraints or selecting a small control size. A smaller declared
frame therefore does not prove a smaller circle. Keep the native 14pt hit
target and scale the original button's drawing coordinates around its existing
center to the accepted painted diameter. Assign absolute drawing bounds so
repeated surface changes do not accumulate scaling. Do not use a layer
transform: AppKit owns and rewrites the view's layer transform during layout.
Verify the colored circle's pixel bounds in a normal development NSWindow,
not only Accessibility bounds. Diagnostic builds must retain the same native
Auth/Ready visibility and geometry transitions. Acceptance window slots affect
horizontal placement only, through the same native sizing owner.
Skipping the Ready chrome update left the two secondary lights hidden after
login even though the Chat shell was already visible.

Reproduce in the feature-enabled development NSWindow: enter Ready, apply
Auth then Ready through the original native surface commands, and inspect the
actual title-bar pixels. Auth must paint one circle; Ready must paint all three,
at narrow and wide sizes. `authSurfaceAlignment.test.ts` rejects a build-feature
guard in the chrome owner; it does not replace this native visual check.
WebKit may suspend animation frames in an occluded window while the document
still reports visible. The surface coordinator's paint barriers must settle
within a bounded task opportunity, and interrupted transitions must check
their epoch before invoking the native command. Otherwise the force-release
veil can reveal Ready content while the native window still has Auth chrome.
Verify a cold background launch as well as explicit surface command calls.
Waiting for a WebView frame before issuing native layout can prevent the
command itself during a cold occluded launch. Follow the startup order in
Desktop Runtime Projections: cancellation check, native confirmation, then
destination paint. `useWindowSurface.test.tsx` verifies that native layout
starts without a frame and that a stalled destination still retains loading.

A native surface command must read back the standard buttons' hidden state
after AppKit lays out the window on the main thread. An asynchronous dispatch
receipt only proves that work was queued. The WebView retains the loading
surface on rejection or a five-second response timeout and offers retry.
Only native confirmation and destination paint release it; late responses
cannot confirm a timed-out attempt. Native hidden-state readback does not replace the
painted-circle and live-resize checks above.

## How to detect loading-paint recurrence

During Auth-to-Ready expansion, AppKit can publish the larger window while
WebKit still presents the smaller backing picture. A measured frame had a
784×751 native boundary but only a 606×704 painted canvas; the Logo appeared
about 89px left and 24px up even though every observed DOM center was correct.
Changing CSS centering or using AppKit's built-in resize animation did not
resolve this gap.

WebKit snapshots taken during resizing can also carry an older backing picture
inside newer snapshot bounds. Centering that entire picture still left one
dark-theme frame 9.5px left and 2.5px up. Snapshots also omit the loading ring's
CSS compositor rotation: the DOM transform advanced while every painted ring
frame remained identical. A refreshed snapshot cover therefore cannot preserve
the animation. Restoring the compact live WebView to destination dimensions at
the end also reproduced a final-frame displacement of 500px left and 130px up.
Prepare destination dimensions before native motion, under the last complete
HTML picture while the native window is stationary. Remove this preparation
picture after paint barriers, before starting the spring. Moving the fixed-size
WKWebView itself still produced a 5.5px displacement in a dark-theme frame:
WebKit's compositor position changed separately from the native boundary.
Keep the original WebView frame constant inside a native holder; only AppKit
moves the holder through four equally resizing margins throughout motion, so
normal autoresizing at handback needs no backing resize. Timeout and
cancellation restore the original parent and mask, then remove the holder and
preparation view and restore the parent background.

The native presentation rule is in Desktop Auth UI Identity §2.1. Verify the
actual process-owned window pixels during the original login Journey with
`desktop_loading_motion.py`, as consumed by
`station-access-desktop-oauth-native-e2e`. Require changing-size frames with the
original tile centered at native scale and matching blank background samples.
DOM geometry, a settled screenshot, or a static loading image cannot establish
those properties. Include opaque loading frames at the final native size,
before destination content appears; otherwise the handback can drift without
failing the check. Inspect the ring's painted phase through the same transition,
not only its DOM transform; the pixel oracle rejects a static ring after
allowing one pixel of native rounding. A failed paint barrier must restore full HTML
layout for retry, and an older motion must not restore the newer motion's layout.

## How to detect perimeter material recurrence

Deleting the left border left the top/upper-left corner painted with L2
`subtle` while L1 used a white translucent gradient. This produced two
different materials around the native lights and the rest of the perimeter.
L1 and the shell background/border must all consume `--pt-frame`.
The user-approved A palette supersedes the earlier surface-color constraint;
L2 consumes `--pt-catalog`, L3 consumes `--pt-reading`. The values and decision
remain in the structural color constitution, not in this pitfall.
Inset stage corners expose that same base; prototype wallpaper/background
layers must be inset and rounded too, or they paint over the base.

Check actual native screenshots at both narrow and wide sizes: sample blank
L1, its top edge, top/right/bottom surround and the exposed inner corner.
The chrome colors must match, while L2 retains its existing distinct surface.
Source assertions alone cannot prove painted pixel continuity.

Frame color derivations must resolve inside the UIProvider scope. A column
hairline declared on `:root` from `--pt-text`, which is supplied only by the
descendant UIProvider, becomes invalid and silently paints no separator.
Derive it on `.ds-shell` and inspect the actual header-bottom pixels after
making header and conversation surfaces the same color.

2026-12-26 continuity decision (user-confirmed, prototype-parity): rail-adjacent
directory columns (chat `.sc-sessions`, settings `.sc-settings__sidebar`, agent
workbench root, social `.pt-social`) share the continuous L1 frame base
transparently instead of painting opaque L2 fills (`--pt-catalog` / `--pt-subtle`
/ antd `colorBgContainer`). White reading/content fields and selected-row washes
carry the tonal step. `.ds-stage` therefore paints `--pt-frame`. Inner wells
(provider menu, create-group contacts, market composite) keep their own tokens;
the plugin-market composite is owned by parallel WIP and stays unchanged until
it lands. Guarded by `chromeTonalStepAlignment.test.ts`.

Same day, architecture chrome was banned from antd token sources entirely:
`architectureChromeNoAntd.test.ts` forbids `from 'antd'` / `useToken` /
`token.color*` in the shell allowlist (GlobalLayout, AppSideNav, PageHeader,
components/shell/*, ChatPage, AgentWorkbench, TopicRail, AppletContainerShell).
AgentWorkbench's antd Drawer migrated to `@peers-touch/ui` Drawer. Legacy
feature pages (Tasks/Groups/Canvas/Runtime/evaluation/portal/composer/Home)
still render antd components and remain on the component migration batch;
the Tasks/Groups/Canvas/Runtime root paints map to `--pt-frame` so those
pages cannot leak perimeter material.
