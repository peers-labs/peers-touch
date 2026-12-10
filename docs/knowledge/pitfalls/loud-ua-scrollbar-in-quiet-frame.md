---
kind: pitfall
title: UA-default scrollbars paint thick admin chrome inside the quiet frame
status: active
owns:
  - packages/ui/web/src/scrollarea.css
  - packages/ui/web/src/layout.tsx
  - packages/prototypes/shared/ui-system/design-directions.css
  - packages/prototypes/shared/ui-system/chat/chat.css
  - packages/prototypes/portal/src/App.tsx
  - packages/prototypes/portal/src/responsive.css
  - packages/ui/composite/src/search/search.css
  - tooling/scripts/ui-system/craft-battery.mjs
  - tooling/scripts/ui-system/suites/north-star.suite.json
related:
  - docs/architecture/platform/client/ui-system/prototype/north-star-frame.md
detected: 2026-11-03
owner: Client Platform / UI System
review-cadence: on-change
---

# UA-default scrollbars paint thick admin chrome inside the quiet frame

## Symptom

The contacts pane (and every other scrolling surface) rendered the browser's
classic scrollbar: a thick, solid, near-opaque gray gutter with a full-height
track, reported as "这滚动条，可以跑火车了". It visually overwhelmed the
hairline list rows and broke Quiet Protocol Minimalism.

## Root cause

The frame had no scrollbar grammar at all — no `scrollbar-width`, no
`::-webkit-scrollbar` rules. Every `overflow: auto` surface fell back to the
UA default, which on systems configured to always show scrollbars is the
classic thick bar. Fixing it per container would have left every new
scrollable surface to rediscover the same defect.

## Mitigation

One grammar, two scopes (they MUST stay geometrically identical — a thick
harness bar beside a thin product bar reads as two competing languages):

1. `.sk-theme` in `design-directions.css` — the frame and portaled overlays.
2. `.prototype-portal-preview-body` in `packages/prototypes/portal/src/responsive.css`
   — the harness scroll host is an ANCESTOR of `.sk-shell`, so scope 1 cannot
   reach it; this was the 2026-11-05 recurrence (the "粗的粗，细的细" report).

Both scopes:

- `scrollbar-width: thin` + `scrollbar-color` only for the standard fallback
  channel (`@supports not selector(::-webkit-scrollbar)`).
- WebKit channel: 10px transparent gutter, transparent track/corner,
  thumb painted as a 4px neutral pill inside the gutter
  (`border: 3px solid transparent; background-clip: padding-box`),
  resting alpha .16, hover .30, full pill radius. No arrows, no track fill.

Modern WebKit/Chromium can support both channels. Non-auto standard properties
override the inset pseudo-element skin, producing a wider solid thumb even
when computed pseudo styles report a thin pill. Both prototype scopes set the
standard properties to `auto` when WebKit pseudo-elements are supported.
Desktop does the same inside `.ds-shell` to neutralize the component-library
universal `thin` reset. Main conversation and thread scroll hosts must not
override the shared grammar with `--pt-subtle` white thumbs. Verify native
pixels as well as computed styles; the pseudo style alone cannot prove which
channel paints.

Complete Search owns this grammar in its shared `search.css` for the result
region and portaled explanation. Both standard width and color must be `auto`;
an inherited non-auto color alone also overrides the pseudo-element skin.
The shared regions use `overflow-y: scroll` so short and overflowing lists
use the custom lane. Chromium also needs `scrollbar-gutter: stable` because
its overlay scrollbar otherwise reserves no space. WebKit instead uses
`auto`, selected by `@supports (font: -apple-system-body)`.
WebKit's `stable` gutter reserves
the 17px system width even with a 10px custom skin
([WebKit bug 286348](https://bugs.webkit.org/show_bug.cgi?id=286348)).
A component-level
`thin` override previously reserved 13px in Native and 0px in Chromium, while
inheriting different host pseudo-element widths. Verify original row and
metadata widths through both hosts; equal outer panels do not prove parity.

Horizontal: the preview host is `overflow-x: hidden`, and content surfaces
must REFLOW rather than rely on a fixed-width floor. `.sk-chat-feature` is
`min-width: 0` with a full `min-width: 0` shrink chain (main → conv-view →
stream → msg row/col/bubble → composer); the message stream is the only
scroll host and is `overflow-x: hidden; overflow-y: auto`, while bubbles
wrap (`overflow-wrap: anywhere`) and the meta row `flex-wrap`s. Below 720px
the feature swaps to single pane and the detail sheet goes full-bleed below
560px. A previous `min-width: 640px` floor was removed: it clipped the
self bubbles, avatars and status text at the frame edge under extreme
squeeze instead of reflowing.

Agent and IM conversations use the shared `ScrollArea scrollbarVisibility="activity"`.
Its idle thumb is transparent; scrolling following wheel, keyboard, touch or
scrollbar dragging reveals it. Hover, pointer motion, focus and programmatic
message anchoring alone never do,
then the owned 600ms timer hides only paint. `overflow:auto` suppresses bars for
short content. The original forwarded viewport and native scroll events remain
the owner of offset and message anchors. Never toggle scrollbar width/display
or replace the scrolling element to hide it: that moves the reading track.
The shared token retains the 10px lane and 3px thumb inset in both hosts.
Centered Mobile lists can otherwise look asymmetric because `stable` reserves
space only at the scrollbar end, including with short content. The public
`ConversationListViewport` consumes the public
`ScrollArea gutterAlignment="symmetric"` contract to reserve both edges;
WebKit keeps its existing `auto` exception. Do not compensate with page-local
negative padding or change scrollbar width on overflow. Verify row insets from
the phone content boundary before and after overflow; a symmetric outer viewport
alone does not prove the rows are centered.
Verify real wheel movement, idle paint, unchanged content width/offset, short
content and timer cleanup. C16 rejects an idle painted thumb or competing
standard properties that override the WebKit skin.

The original Linux U07 long-message Journey also exposed delayed idle paint:
the 600ms callback fired and cleared its timer, but React's `setActive(false)`
remained queued for over 15 seconds. No later scroll occurred and the viewport
remained connected. The primitive therefore owns `data-scrollbar-active`
through its viewport ref and timer, independently of business render commits.
React does not render that paint attribute; neither the page nor the observer
writes it. Mode changes reset intent and paint, and mode changes or unmount
clear the timer. Preserve forwarded refs and the native viewport across
message rerenders. Do not force unrelated pending React work to commit just
to hide a scrollbar. The regression test suspends a business transition and
checks idle paint before any React flush; the original Native Journey still
proves actual scrolling, visible pixels and cleanup.

## What guards against regression

Craft battery rule C16 iterates every scrollable element inside `.sk-theme`
AND every `.prototype-portal-preview-body`, and fails when the webkit gutter
exceeds 10px, the track alpha exceeds .05, or the resting thumb alpha exceeds
.4. The full north-star suite runs it across every surface state.

Implementation caveat: the battery body is a template literal that is
`eval`'d in the page. Regex backslashes must be doubled (`/\\/\\s*…/`); a
single `\s` collapses to a literal `s`, turning `/\/\s*/` into a `//` line
comment and producing a non-obvious `SyntaxError: Unexpected token 'if'` at
eval time. Computed colors also serialize as `color(srgb r g b / a)`, so the
alpha parser must handle the slash syntax in addition to `rgba()`.

## How to detect a recurrence

```sh
node tooling/scripts/ui-system/evaluate-specimens.mjs \
  --suite tooling/scripts/ui-system/suites/north-star.suite.json \
  --base http://localhost:3291
```

rollup must be `OBSERVED`; offenders `loud-scrollbar-gutter`,
`painted-scrollbar-track`, and `loud-scrollbar-thumb` must be absent.

## Crosswalks

- Frame grammar and gate:
  `docs/architecture/platform/client/ui-system/prototype/north-star-frame.md`
- Related control-chrome leak:
  `docs/knowledge/pitfalls/prototype-embedded-control-chrome-leak.md`
