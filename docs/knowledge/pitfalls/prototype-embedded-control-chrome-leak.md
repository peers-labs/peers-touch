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
  - packages/ui/composite/src/mobile-agent/
  - packages/prototypes/shared/ui-system/DesignDirections.tsx
  - packages/prototypes/shared/ui-system/design-directions.css
  - tooling/scripts/ui-system/craft-battery.mjs
  - tooling/scripts/ui-system/suites/north-star.suite.json
related:
  - docs/architecture/platform/client/ui-system/prototype/north-star-frame.md
detected: 2026-10-30
updated: 2026-12-07
owner: Client Platform / UI System
review-cadence: on-change
---

# Embedded controls leak square UA chrome into rounded glass frames

Mobile 附件浮层曾用两个硬白框叠在输入区，随后改为整个 FieldFrame 提供
定位边界。2026-12-07 用户截图指出这一修正把浮层远离了 ＋ owner，输入区
越高，两者越疏离。当前合同以 ＋ 的真实触发控件为唯一定位锚点，浮层底边
距按钮上边 8px；删除本实例的外框定位覆盖。公共 Popover
继续负责定位、开关、碰撞和焦点返回，glass 只作用于容器，图标标签不变淡。
检查空输入、多行、附件就绪、窄短屏、缩放与手机框：距离按 ＋ 测量，
不能按输入框顶边判合格。选取和关闭保留草稿；浮层不盖住 ＋、模型与发送
操作。容器定位统一使用公共 `positionAnchor`，不是附件默认策略。

同日的 Agent 队列反馈还暴露了另一种边界问题：居中缩窄的队列用负间距
压住输入框顶边，展开标题重复说明显然可见的内容，成对图标则保留了多余
视觉间隔。仅确认公共组件引用或父容器 gap 不足以发现这些问题。
队列合同见 [Mobile Agent](../../architecture/platform/client/mobile/agent-capability-design.md)，
工艺原则见 [self-training methodology](../../architecture/platform/client/ui-system/prototype/self-training-methodology.md)。
几何检查须量到两者的真实边缘、输入框完整下边框、动作热区及字形；共享
`craft-battery.mjs` 的 `mobile-queue-*` 检查与 Mobile
`scripts/check-agent-queue-craft.mjs` 提供重叠边界、热区间隙和字形间距的
负例。保留编辑快照、普通草稿、暂停与排序的实操证据，不能用视觉修正
冒充原生 Agent 接线或生产 Surface 准入。

随后用户再次否决队列：短请求仍被白色大卡片包围，整行经过底色上又叠
单个按钮底板，下沿空白不说明等待内容。这证明 44px 热区与字形间距合格
不等于构图合格。共享队列现在复用排序组件的 content 外观，连续 44px
请求行贴合正文起边，整体融入不透明阅读底色；整行承担反馈，行内和下沿
动作保持透明并保留公共焦点、禁用语义。下沿直接显示待发送数量和有条件
状态。复验真实短请求、长请求省略、按钮悬停、深浅主题与窄短屏，并保存
整页与输入区截图；不要仅用没有悬停的截图掩盖双重反馈。

Mobile Agent 成果预览曾把大框版本 Button 与文字下载 Link 混排，并把
Copy / Share 接在正文末尾：短版按钮停在中间，长版挤到底部。公共
BottomSheet 的 footer 现在位于 body 外；公共 DownloadButton 的 control
外观复用 quiet Button，预览组合 compact Segmented 和图标短标签动作。
复查同一文件 v1/v2 的 footer y 坐标一致、正文实际滚动后 footer 不动，
下载字节与复制内容都随版本变化。其它表单/确认浮层也使用 footer，
触控仍需 44px，紧凑的是可见标签与轮廓。

小派请求抽屉最初用固定高度留下尾部空白，单侧 gutter 和原生 resize 角
也偏离共享控件。改为 auto、对称 ScrollArea 和 composer FieldFrame 后，
用户仍指出输入与抽屉不协调：标题、对象说明、输入和提示各占一段，
实际输入只有两行，尺寸检查通过却没有形成明确主体。
当前组合把对象纳入动作标题，正文保留四行输入与紧邻的辅助提示；
具体尺寸和文字层级见 [Mobile Agent 合同](../../architecture/platform/client/mobile/agent-capability-design.md)。
长输入在框内滚动，标题长名省略但可读取完整名称，原 footer 保持可操作。

短视口复验还发现 WebKit 的 flex 子项在 `stable both-edges` 下没有使用
对称起边；计算值虽然正确，真实左右距离仍差 20px。该单一写入组合改由
自然块流承载，公共 ScrollArea 继续负责滚动及留位，不加单侧补偿。
验证空文、短文、长文、清空、长标题、窄短屏与深浅主题的实际截图和边缘，
并实际走取消、关闭、继续、预览与来源返回。源码属性和面积比例只辅助判断，
不能替代构图审查或据此宣称原生流程完整。

同日的工作过程反馈指出逐行时间轴、嵌套 disclosure、路径、状态和耗时
重复争夺注意力。当前共享 MobileAgentProcess 只显示公开说明与浅灰操作
入口；既有 BottomSheet 显示原记录详情，不在每行挂载终端或差异。
检查每一种操作、失败与重试顺序、子调用返回、未知退出状态、复制原字节、
长输出独立滚动，以及关闭后原入口焦点、阅读和草稿。不能把截图中的推理
文案当成公开记录，也不能为合并显示伪造执行批次。真实 Mobile 接线仍须
独立验明；共享 Web 的可搬迁结构不等于已安装产品可用。

用户随后圈出管理话题中的“返回原工作”：该来源导航复用了恢复入口的
secondary 边框按钮，使新话题顶部出现突出的独立白色块。来源返回现在
通过公共 quiet compact Button 表达，具体标签、图标与触控合同见
[Mobile Agent 合同](../../architecture/platform/client/mobile/agent-capability-design.md)。
不按容器名称推定操作权重；恢复连接仍是恢复动作。检查浅色、深色、窄屏、
悬停与键盘返回，返回资料页或提醒列表后原对象、工作与草稿均须保留。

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

### Mobile reading title and translucent scrolling

The scroll-container placement described here records the earlier title fix.
For current placement, apply the compact-header correction below: full-width
reading chrome is outside the body scrollbar lane, while body scrolling still
extends beneath it.

The Agent title was centered in the remaining flex track between unequal
back/action columns, so it was not centered on the screen. Use an explicit
start-aligned reading title when the surface has two context lines and several
trailing actions; both lines share the same start edge. Do not compensate with
a guessed margin. The title is primary, the Agent identity is secondary.

A transparent header outside the scroll plane cannot reveal moving content.
Keep the complete reading chrome in the original ScrollArea's sticky slot.
MobileNavBar owns translucent material through its canvas-tinted reading-header
and shared blur tokens; the title and controls remain opaque. A generic white
glass surface-alt made this header appear as a separate strip on the grey
canvas. Compare actual empty-edge pixels against the surrounding canvas in
both themes, then scroll real content beneath it to verify the retained blur.
Search positioning must
subtract the actual sticky chrome height. Check real submitted content passing
under the header, fixed control geometry, readback after Profile/files, narrow
long titles, both themes and the reduced-transparency fallback. An opaque
negative control must remove the visible underlay; computed alpha alone is not
proof that content passes behind it.

### Compact Mobile reading chrome

The follow-up header screenshot rejected excessive height and distant edge
actions. The 58px navbar combined 14px vertical padding with 44px targets.
Its placement inside a ScrollArea also inherited a 10px scrollbar gutter, so
the trailing action was farther from the screen edge than Back.

Use the public compact navbar role: 44px height, no vertical padding, 4px
horizontal inset, and 44px targets. The shared reading region owns one fixed,
full-width navbar; the body ScrollArea extends beneath it and uses the same
height token for initial content inset. Recovery owns a separate sticky row
below the navbar. The original combined sticky placement is replaced, not
kept as a fallback. Search restoration uses the actual navbar/recovery refs.
Measure both edge distances against the complete reading region, not the
scrollbar-reduced content width; recheck long titles, scroll underlay, search,
recovery, menu edge taps and retained reading/drafts in both themes.
The body scroller's top padding already contributes the navbar inset to its
sticky constraint. Recovery uses `top: 0`; repeating the 44px inset in its
sticky top produced a second empty band and overlap with the first message.
Verify recovery's actual top equals the navbar's bottom before and after scroll.

The next Profile screenshot exposed a second shared defect: unequal flex side
widths moved centered titles by 24px, default comfortable density changed the
height between pages, and an Agent-wide h1 rule leaked 23px type into navbar
titles. The public navbar now owns equal measured side tracks, compact defaults
and title roles; the unused business h1 rule is removed. The contract is in
[navigation](../../architecture/platform/client/ui-system/specs/navigation.md#mobilenavbar).
`check-mobile-navbar.mjs` compares six actual pages and exercises the real shared
primitive with dynamic actions/labels and viewport changes. Its negative controls
reject the original centering, padding, touch-size and type defects. Never verify
only the explicitly start-aligned Agent conversation and infer sibling alignment.

### Search guidance is not a chat welcome

The Mobile Agent search screenshot exposed a large repeated search glyph,
module title and caption with inconsistent left edges. The surface reused the
chat welcome layout, while a broad `.list h2` rule added section-heading padding
only to its title.

Initial search already identifies its purpose through the input icon and
placeholder. Keep one low-weight instruction in the content rail. Render a
result-empty message only after a nonempty query, using the public Empty
composition for its title, advice and recovery action. Clear returns focus to
the original input. Scope list-heading insets to real section headings, not
all descendant headings. Check idle, whitespace, no result, clear, matching
results, open/back and cancel, with narrow/short viewports and both themes.

### Navigation search thickness

The Mobile header search feedback showed that matching the toolbar's total
height did not match the control's visible height. Coarse-pointer growth was
applied to both the input hit box and its painted border.

Use the public `TextField framing="navigation"` with search appearance.
Measure its visible frame separately from the native input rectangle, at rest
and focus; the input keeps its comfortable touch target. The outer hit box
must not add a second focus outline. Check open, typing and Cancel against
the same navigation track; the craft battery checks these separate bounds.

### Navigation search typography

Coarse-pointer input rules grew the placeholder to 16px beside a 14px Cancel;
Agent helper copy introduced a third 13px size. Compare rendered typography,
not just family inheritance or the toolbar height.

Navigation search uses body 14px / 21px / 400, matching Cancel; Agent result
titles use body/strong and supporting copy uses small 12px / 18px. The original
native input keeps 16px for the existing iOS focus policy. Scale its text
viewport by body/touchInput, compensate width and round native height up so
the rendered input still measures at least 44px. Do not shrink the frame or
replace the input with mirrored text; refs, caret, selection and IME stay on
the same element. The focus guard must inspect the FieldFrame across the
nonfocusable viewport wrapper, including its painted pseudo-element radius.
Verify mixed-language input, selection editing, Cancel, result return and all
five toolbar contexts. Chromium evidence does not prove iOS keyboard behavior.

### Mobile writing-frame corners

The Mobile Agent corner feedback exposed an outer frame using the default
compact composer radius while the inner send action already had a larger
skin radius. Reusing one radius for both would also enlarge the action when
softening the outer frame.

Keep frame and action geometry separate through the public
`--pt-composer-frame-radius` input. Its Mobile role comes from
[UI Identity §7](../../client/common/ui-identity/components.md#7-inputs-and-composers),
not a page-owned border override. Verify all four computed corners at rest
and focus, one rounded focus boundary, and the original action shape.
The craft battery guards the actual Mobile frame and rejects circular actions.

### Mobile action paint versus hit area

The follow-up Mobile Agent feedback rejected a 44px black send square and the
oversized plus spacing. Comfortable hit bounds must not define visible paint.
Public composer compact actions now keep a 44px target with a 28px, 8px-radius
pine send/stop mark; quiet plus has a 16px glyph and no resting plate. The
ordinary ink primary role remains unchanged. Measure outer and inner bounds,
resolved accent/onAccent, disabled paint, both themes, and send→stop continuity.
The craft battery rejects large paint, small hit bounds and a filled hot area.

`IconButton` must forward its public appearance to `Button.appearance`, rather
than spreading a `data-appearance` that Button then replaces with `control`.
The public markup regression covers this original loss of the composer role.

The next feedback found the model selector visually detached from Send: a
flex-fill trigger centered its content, leaving 43px for a long name and 115px
for a short name between the chevron and painted action. Keep model + action
as a content-sized trailing group; free space belongs between attachment and
that group. Consume the shared model trailing-inset variable for this context,
and measure the chevron-to-painted-action gap separately from the button boxes.
Long/short names, both themes, narrow/short viewports and Send/Stop must retain
the same gap and adjacent, non-overlapping touch targets.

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

### Execution policy must not become an input mode

Mobile Agent exposed “下一轮 / 补充本轮” because the execution owner supported
direction injection. That backend capability did not establish a product need
for a permanent selector. Natural input now has one stable send meaning:
capture text, materials and model, then queue in the original topic while busy.
Original Desktop direction readbacks remain original execution facts.

Stop also conflated current-turn cancellation with queue pause. The actual stop
icon now owns a compact choice for current or all; the consequence copy states
whether the next request continues or the current topic queue pauses. Dismissal
issues no command. Capture actor generation, topic and turn at opening; bind the
acknowledgement to a unique request and turn. Never start the next request before
that acknowledgement, nor let run-now/edit/resume bypass it. Current-stop keeps
FIFO, all-stop retains the paused requests; both retain partial output and drafts.
Verify dismissal, both scopes, pending admission, stale/duplicate confirmations
and hidden-topic settlement rather than judging only the stopped screenshot.
Pending command identity must also survive a newer original-task readback.
Do not require the display phase to remain `stopping` before accepting an exact
acknowledgement: readback may already report running, complete, failed or read-only.
Retain that newer content and terminal facts, settle the stored queue scope, and
continue to enforce execution/read-only eligibility at admission.

### Standalone action owners must look and behave like controls

Mobile's “继续这次请求” used quiet text and looked like answer prose. Recovery,
refresh and configuration owners now use the public secondary Button with an
action icon and resting border. Menu entries and inline links retain their own
grammar; do not globally add plates to every quiet control.

In a short viewport the floating queue also covered the same action target.
The reading surface now observes actual queue height and reserves scroll
clearance; expanded queue height is bounded by the space left after navigation,
recovery chrome and a complete action row. Observe resize and release observers
when the owning surface changes. Verify full owner bounds, actual point hits,
keyboard activation and writing-dock stability with folded and expanded queues.

## Crosswalks

- Design grammar (radius on the painting layer, material-not-hairline
  chrome, focus follows host radius):
  `docs/architecture/platform/client/ui-system/prototype/north-star-frame.md`
- Generic craft geometry gate: `tooling/scripts/ui-system/craft-battery.mjs`
