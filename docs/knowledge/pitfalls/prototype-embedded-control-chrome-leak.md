---
kind: pitfall
title: Embedded controls leak square UA chrome into rounded glass frames
status: active
owns:
  - packages/ui/web/src/fields.tsx
  - packages/ui/web/src/selection.tsx
  - packages/ui/web/src/navigation.tsx
  - packages/ui/web/src/styles.css
  - packages/ui/composite/src/chat/ChatTextEditorSurface.tsx
  - packages/ui/composite/src/chat/chat-text-editor.css
  - packages/prototypes/shared/ui-system/DesignDirections.tsx
  - packages/prototypes/shared/ui-system/design-directions.css
  - tooling/scripts/ui-system/craft-battery.mjs
  - tooling/scripts/ui-system/suites/north-star.suite.json
related:
  - docs/architecture/platform/client/ui-system/prototype/north-star-frame.md
detected: 2026-10-30
owner: Client Platform / UI System
review-cadence: on-change
---

# Embedded controls leak square UA chrome into rounded glass frames

## Symptom

Inside the rounded, translucent desktop-prototype frame the owner kept
finding "boxes that do not belong": a hard square dark rectangle around the
search field on keyboard focus, a gray outset rectangle behind a heart icon
button, and hairline borders where the icon rail, top bar and conversation
rail meet. Each was reported individually ("方框圆角", "这个边界不要",
"怎么会这样") and each was initially fixed as a one-off, so the same class
of defect recurred across different elements over multiple rounds.

## Root cause

Native/global control chrome was allowed to paint *inside* a rounded
material host:

1. The global `.pt-ui :where(input,...):focus-visible { outline: 2px solid
   var(--pt-focus) }` rule has higher specificity than a bare
   `input { outline: 0 }`, so the 2px square outline rendered on a
   radius-0 `<input>` that visually lives inside a 12px rounded host.
2. A custom `<button>` without border/background reset inherited the UA
   `outset` border and system-gray face (`2px outset rgb(0,0,0)`,
   `rgb(239,239,239)`).
3. Chrome zones (icon rail / top bar / side rail) were separated with
   `1px` hairlines; in a glass material surface hierarchy strokes read as
   admin-frame tiling, while the intended separation is material
   (translucent surfaces + blur + shadow).

The deeper process failure was that owner-reported craft defects were fixed
at the instance layer and never promoted into deterministic gates, so the
next identical defect had to be noticed by a human again.

## Mitigation

### What was done in code

- `design-directions.css`: embedded search input neutralizes the global
  outline at sufficient specificity (`.sk-shell .sk-chat-search
  input:focus-visible { outline: none }`); the rounded HOST paints keyboard
  focus via `.sk-chat-search:focus-within { box-shadow: 0 0 0 2px ... }`, so
  the ring follows the 12px radius. The range control gets a pill-shaped
  focus shadow of its own.
- The heart button carries an explicit reset (`border:0; background:
  transparent; appearance` inherited from the frame button reset).
- `.sk-rail`, `.sk-feed-head`, `.sk-chats` have zero border width on all
  sides; zone separation is material-only.

### What guards against regression

- Craft battery rules in `tooling/scripts/ui-system/craft-battery.mjs`:
  C9 `embedded-control-square-focus` (focuses each text-like control,
  fails when a radius-0 input inside a radius-≥8 host paints a visible
  outline), C10 `chrome-zone-hairline` (rail/head/aside must have zero
  border), C11 `ua-button-chrome` (no visible button may keep an `outset`
  border).
- `tooling/scripts/ui-system/suites/north-star.suite.json` runs the battery
  against `.sk-shell` and asserts `outline-style: none` on the focused
  search input plus the rounded host focus ring.

## How to detect a recurrence

### Focus inspection must preserve the viewport

The 2026-12-01 Search Return evidence clipped the wide reader header because
C9 focused its composer with browser scrolling enabled. The inspection moved
the outer page by 516px before measuring controls or taking screenshots.
Restoring the previous focus with `preventScroll` did not undo that scroll.

Both inspection focus and restored focus must use `preventScroll: true`.
Keep the focused computed-style assertion: disabling focus inspection would
hide the original square-outline defect. Verify the original Portal reader
before and after the battery, retaining viewport and nested scroll positions,
and a rounded-host test input whose square outline must still be rejected.
Use the Portal's existing full-screen preview for bounded Journey captures;
assert Return and the addressed reading anchor are fully visible through
their clipping ancestors and hit-testable before clicking.

### Settings choice and phase surfaces

The 2026-12-03 Lark screenshot showed that sharing a component name did not
guarantee its appearance: the prototype still privately repainted Dialog
while production inherited the older geometry. A broad account `span`
selector also changed the primary button's text to secondary gray.
Dialog geometry and its field/button recipe now live in peers-ui and
the token package; the prototype override was removed. Account metadata
selectors address only their direct text children. Cancel, Back and login
entry use filled Secondary buttons; final commitment uses Primary.
The battery rejects Dialog dividers, radius drift, unfilled Secondary
actions and child text color overriding the Button. Exercise the actual
portaled dialog as the battery root in both themes; compare prototype and
native screenshots, not just imported component names.

The follow-up MCP screenshot exposed a chevron stuck immediately after its
short caption and a page-owned native disclosure marker. `space-between`
on Select's outer Button did not align the two inner children because Button
renders one content wrapper. Select now fills that inner wrapper and reserves
the chevron's trailing track. Collapsible owns a controlled trigger/panel,
shared leading glyph and wrapping title; Accordion uses the same owner.
Settings AI navigation and MCP advanced forms compose Collapsible, with no
native details/summary or page-owned disclosure chrome.

Network 的折叠标题曾在悬停时画整行灰底，compact 按下和独立标题操作也存在同源填充。
共享 Disclosure 现在保持透明，仅用文字、箭头与键盘焦点反馈；Accordion 复用同一规则。
`disclosure-heading-added-fill` 与 `disclosure-heading-asymmetric-inset` 检查真实标题状态。
探针沿当前 heading 查找触发器，不能继续用已退役的直属 trigger 选择器而静默跳过。
复验默认、悬停、按下、展开、键盘焦点及长标题，覆盖普通、紧凑、内联和标题操作；
注入一处旧灰底确认探针确实拒绝。左右内距相等，状态变化不得移动文字。

账号身份卡的反馈是头像左边界与封面左边线重合，曾被误解成取消上下重叠。
头像保留原来的 `-38px` 上边距和分隔外圈，仅沿横向内缩，具体几何引用
[身份布局合同](../../architecture/platform/client/ui-system/prototype/north-star-frame.md)。
`profile-cover-avatar-left-edge-collision` 比较头像外圈与图片区的真实左边线；
`profile-cover-avatar-overlap-missing` 防止再次把头像整体下移。
原型和生产宿主需分别覆盖空态、上传中、完成态，不能用取消上下重叠来掩盖左边界碰撞。
移动端 Hero 的独立布局不由此探针判断。

The battery checks actual caption/chevron edges, title/panel alignment and
retired native settings markup. Check short/long values, both appearances,
both themes and narrow width. Collapse/reopen must retain drafts; validation
must reveal hidden errors. Enter/Space and controlled collapse must preserve
focus. Disable the inner fill in a browser probe and confirm that the
geometry rule catches the original defect; the presence of peers-ui imports
does not prove its rendered alignment.

An owner screenshot exposed the recovery card's disabled Create backup button
touching its bottom edge. The inset body had horizontal padding only; a raw
page-owned trailing group supplied margin-top but no bottom inset. Earlier
checks opened the action and measured page overflow without comparing the
painted control rectangle with the card rectangle.

Trailing actions now use the public ListSection.footer slot, which owns
vertical insets via the existing row token. The battery measures the actual
inner-bottom gap of every visible painted control in the settings wells.
Reproduce the initial disabled, generated, backed and restored states; all
must preserve the same lower-edge floor. Check every live sub-tab, including
expanded content, in both themes and narrow/wide layouts. Do not treat the
presence of a CSS padding declaration as geometry proof.

The footer's base stage also needs a definite inline size in its flex host:
container-type:inline-size removes intrinsic content sizing, so an unallocated
section can compress its meaning column to a few pixels. Allocate the specimen
track explicitly, bound footer children to that track, and check all sides
with long labels rather than measuring only the lower inset.

User follow-up found the wider settings family still mixed private section/row
markup, nested Agent cards, detached import actions, per-method wizard grids
and independently restyled dialog fields. Settings now composes one public
ListSection/ListRow grammar; ListSection owns toolbar/actions and Tabs owns
extra actions beside its tablist. Resource forms use the same Field column.
The battery rejects retired private layout markup and nested entity-card
paint. Check every live section and every resource dialog in both themes and
narrow/wide bounds; a prior page/geometry pass does not establish whole-family
consistency.

The same pass found a nested membership action supplying both `onClick` and
`onActivate`. Button uses the activation callback, so the separate propagation
guard was skipped and opening confirmation collapsed its source item.
Keep the guard and state transition in one activation callback; item keyboard
handlers only consume events targeted at the item itself. Verify pointer and
Enter activation, Cancel preserving the expanded source, and confirmed removal.

The 2026-11-17 full settings sweep found Select menus mixing option text with
the fields underneath, an aria-label stranded on the outer Select wrapper,
and a device-link modal changing from 405.75 to 257.75 to 175.25 to 232.25px.
Select now transfers the field name to its actual trigger/listbox/search
input and paints its menu with the opaque reading role, falling back to the
base surface when that role is absent. The generic raised role can be
translucent in a glass theme and cannot guarantee readable choices. Recheck
both the canonical assembly and the legacy glass entry after the popup is
visible; sampling opacity-zero entrance frames can miss this defect.
The shared craft
battery rejects transparent Select reading surfaces. Phase layouts reserve
one dialog height and footer rather than deriving their geometry from each
phase's text. Recheck the real popup, actual combobox name, repeated Escape,
and all denial/retry/complete transitions; a CSS declaration is not evidence.

### Identity controls and catalogue presentation

The 2026-11-16 comparison with WeChat exposed a 44px self tile plus private
button chrome, 40px catalogue avatars, and centred avatar-only rows despite
208px of exposed paper. Stable drag preference was incorrectly used as the
row-presentation threshold, with another threshold hiding all header tools.

The frame contract now separates preference from presentation. Shared avatar
roles and `Button appearance="identity"` own the complete contour; app CSS
only positions the control. Avatar radius must never override the general
control radius. Verify real exposure just below/at/above 200px, both tab
glyphs plus search/new, label restoration, identity hover/keyboard activation,
and the current native screenshot. A browser pass is not OS-resize proof.
See [the frame contract](../../architecture/platform/client/ui-system/prototype/north-star-frame.md)
for the current values.

### Select affordance follows the label

A full-width Tags Select left its chevron immediately after a short
placeholder: only the outer Button distributed space, while its inner
content remained intrinsic and centred. The shared Select content now fills
the trigger, lets the label shrink and reserves the trailing glyph.
`select-affordance-off-track` and `select-label-overlaps-affordance` in the
craft battery measure the actual arrow edge and label bounds, including RTL.
Check short/long/selected/empty values and expanded panels at wide and narrow
sizes; never repair this through Settings-specific `.pt-*` overrides.

The 2026-12-04 Lark detail exposed another shared Select defect: the selected
check preceded its label, the compact trigger and portaled options inherited
different typography, and Clear was rendered as an extra menu row. Select
now places an independent clear action inside the field before the chevron,
reserves its caption space, and puts option checks in a fixed trailing lane.
The popup copies the live trigger font because its portal has a different
ancestor. Controlled `undefined` is an empty value, not a fallback to a stale
local selection. Component tests cover clearing, disabled and numeric-zero
values, multi-select, keyboard activation and query reset. The existing craft
battery checks clear geometry, option fonts, label axes and the retired menu
row; verify field/ghost, long labels, both themes and narrow bounds.
WebKit under-sized the flex option's intrinsic CJK width even when Chromium
kept the short language label on one line. Option label and check now use
explicit grid tracks; verify short language labels in WebKit as well as
bounded long labels before the native installation.

### Embedded writing insets and expanded bounds

The 2026-11-15 Desktop composer put its caret against the curved upper-left
edge. Its app class declared wider padding, but the shared embedded
`FieldFrame` descendant selector won the cascade with `8px 4px`. That same
selector reset min/max height, leaving the expand button pressed while the
editor stayed one line tall.

Embedded TextArea now consumes public `--pt-textarea-padding`,
`--pt-textarea-caret-color`, `--pt-textarea-min-height` and
`--pt-textarea-max-height` inputs. Chat binds the shared `12px 16px 8px`
writing inset and accent caret; Desktop passes its existing height bounds.
The default embedded geometry and comfortable touch floor still apply to
other callers. Never fix this by increasing the app selector's specificity.
The writing dock's shared radius is 8px. The craft battery checks resolved
padding and caret paint, so a source-only assertion cannot hide another
cascade override. Check an empty native editor, expansion and collapse, plus
single-line/multiline text and narrow geometry on the current source.

### Embedded composer touch height

The 2026-11-13 whole-product native iOS run failed `chat.direct-thread`:
the comfortable Message textarea measured 40px despite its 44px parent.
Embedded framing had removed the textarea's minimum height, and auto-growth
used only one 24px text line plus 16px padding. The parent's touch target
does not enlarge its child's input hit area.

The shared comfortable embedded textarea now inherits the 44px control token.
Auto-growth clamps both row limits against the computed minimum height and
re-measures when it changes. Page-level height overrides are forbidden.
The craft battery's `composer-input-touch-height` guards the actual input;
repeat the complete native usability inventory after the affected batch
to verify real WebView hit areas and containment.

```sh
node tooling/scripts/ui-system/evaluate-specimens.mjs \
  --suite tooling/scripts/ui-system/suites/north-star.suite.json
```

rollup must be `OBSERVED`. A human-only screenshot pass cannot replace the
gate: focus-state defects are invisible in static screenshots.

### Quick text editing must retain the reading slot

Group-name editing replaced a short title with a normal form field, changing
height, weight and adjacent metadata. The fix uses the public `inline-edit`
framing over a retained text slot. That framing removes normal form minimums
and inherits typography; it must not override the host's allocated height.
Leading icons, action tracks and canonical-name metadata retain their geometry.
Compare root and next-row rectangles before editing, after long input and after
Escape, in both themes and narrow layouts. The craft battery also compares the
focused frame to its retained slot and checks identical typography.

Cron 的就地搜索曾把 36px 工具栏撑到 39px：普通输入的最小高度与纵向留白
叠进了搜索外框。normal 搜索现在由公共外框使用同密度控件高度，内部输入只填充
该框。`search-normal-control-height` 检查完整外框；复验展开、筛选、Escape 和关闭，
对比工具栏与「+」按钮的矩形，不以 CSS 声明代替实测。

## Crosswalks

- Design grammar (radius on the painting layer, material-not-hairline
  chrome, focus follows host radius):
  `docs/architecture/platform/client/ui-system/prototype/north-star-frame.md`
- Generic craft geometry gate: `tooling/scripts/ui-system/craft-battery.mjs`
