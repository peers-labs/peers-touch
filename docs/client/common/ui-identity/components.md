---
status: active
owner: Client Platform Team
updated: 2026-12-07
review-cadence: quarterly
next-review: 2027-03-07
---

# UI Identity Components

## 1. Purpose

Components should implement Peers Touch identity, not expose raw defaults from a UI library.

`@peers-touch/ui` and `@peers-touch/ui-composite` are the only component implementations for product surfaces and prototypes. antd, `@ant-design/*`, `@lobehub/ui` and `antd-style` are removed; do not reintroduce them. Visual theming goes through `--pt-*` tokens, never library defaults or app-layer overrides.

## 2. Component Priority

Implementation order:

1. Use existing `@peers-touch/ui` or `@peers-touch/ui-composite` component that already follows UI Identity.
2. Use an existing project/module component that follows UI Identity.
3. When the canonical package lacks required behavior, extend it once in `packages/ui` (variant/prop plus contract and tests); pages compose the new primitive and never fork an "almost the same" copy.
4. Create a module component only when the pattern is module-specific.
5. Before a second module or client form implements the same entity/pattern,
   extract its canonical shared semantics.
6. Share the React component only when anatomy and interaction are independent
   of Desktop/Mobile Presentation Policy; otherwise share headless logic and
   keep separate shells.

### 2.1 Base Component Locations (先找基础组件)

When building UI/UX, never invent a control/gesture that already exists.
Check these canonical locations in order, then register any new reusable
primitive here:

- **Cross-client primitives** — `packages/ui/web/src` (exported from
  `@peers-touch/ui`): Button, Icon, TextField/TextArea, Select, Dialog,
  BottomSheet, Toast/feedback channel, Spin, Empty, Avatar, Tabs, etc.
- **Mobile base components** — `apps/mobile/src/components/<name>/` with an
  `index.ts` barrel (co-located `.css` + tests): touch/gesture and mobile-shell
  primitives that do not fit the cross-client package.
- **Headless mobile logic** — `apps/mobile/src/features/<domain>/` for pure
  state machines/hooks (e.g. `features/chat/composerInputMode`,
  `features/chat/voiceMeter`).
- **Business/module components** — `apps/<client>/src/pages/<module>/` only for
  module-specific composition.

A pattern used by a second module/client MUST be extracted from the page into
one of the base locations above (see priority 5). New base components add a
row to this list and follow the token/reduced-motion/accessible-label rules.

| Base component | Location | Purpose / contract |
| --- | --- | --- |
| `PullToRefresh` / `usePullToRefresh` / `PullToRefreshIndicator` | `apps/mobile/src/components/pull-to-refresh/` | Generic touch pull-to-refresh for scroll containers. Resistance 0.45, threshold 56px, capped 76px; non-passive `touchmove` only at `scrollTop===0`; zero-height indicator when idle; reduced-motion safe. Caller injects i18n labels and `onRefresh`; no product copy inside. First consumer: Moments feed. |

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
- **Dense catalog action rhythm (plugin market).** When the same primary CTA
  repeats on every card of a dense grid, a row of near-black capsules is too
  heavy and fights the identity marks. Each card action instead takes the hue
  of that card's own mark/icon as a data-driven `--pt-primary` override (base
  `hsl(h 38% 36%)`, hover `hsl(h 38% 29%)`, white label; every catalogue hue
  keeps ≥4.5:1 contrast), and the confirmation dialog action follows the same
  hue. Chrome-level actions with no card identity (add source, retry) use the
  pine brand token. This is a catalog-grid rhythm, not a change to the global
  single-primary grammar: ordinary surfaces still use the neutral-ink primary.
- **Brand strong borders on header controls.** Icon tiles and secondary
  controls in a market sub-bar use a pine-tinted strong border
  (`rgba(47,106,80,.45)` at rest) that strengthens to solid pine on hover/open;
  a near-black strong border on these 36px tiles is a defect. Container/card
  hairlines stay neutral translucent — brand tint is reserved for interactive
  control borders, not structure. The change is made at the surface theme
  token (`--pt-borderStrong` / `--pt-primary`), never per-button hardcoded.
- Action groups inside a row share one horizontal center line and one
  trailing edge (button bottoms and centers align); an action that floats
  off the shared line is a defect.
- Mobile preview actions occupy the BottomSheet footer, outside the scrolling
  document. Download, Copy and Share use the same quiet compact icon-and-label
  grammar with short captions; their order and baseline stay fixed across
  versions. Compact version selection stays beside the filename. Touch targets
  retain 44px without turning secondary actions into full-width outlined CTAs.
  Form confirmation uses this same footer with an intrinsic-width primary
  action and a quiet cancel action.
- Mobile attachment choices use a compact glass Popover directly above the
  plus trigger with an 8px gap. The trigger owns placement, dismissal and focus;
  growing the composer must not increase the distance from that owner.
  It must not cover the text field or bottom actions. Photo, Camera and File share three flat quiet rows with equal
  small icons, short captions and 44px targets. The popover fits those rows;
  it has no visible title, close button, scrim or drawer reservation.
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
- Mobile Chat and Agent catalogue rows consume the common
  `ConversationListViewport / ConversationList / ConversationRow` presentation
  from `@peers-touch/ui-composite`. Same anatomy shares geometry and paint;
  domain adapters supply unread/mute or phase/order behavior. See
  [ConversationItem](../../../architecture/platform/client/ui-system/specs/domain.md#ui.spec.conversationitem).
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
- Mobile 消息/联系人、动态/圈友、Tasks/Agents 使用同一 `Segmented density="compact" appearance="navigation"`：选中面可见高度 28px、岛可见高度 36px，文字 12px、图标 13px。实际点击盒为 44px，由公共 primitive 将点击范围与可见填色分开；触屏不得把选中面一起撑到 44px。顶部布局轨道保持原有 52px。
- 上述顶栏原位搜索使用 `TextField appearance="search" framing="navigation"`：
  可见输入外框与 tab 选中面同为 28px，输入命中范围保持 44px，展开/取消不改变
  顶栏轨道。焦点线只由可见输入外框绘制，不在外层 44px 命中盒再画一道框。
- 顶栏搜索的占位与输入文字、相邻“取消”统一使用当前 UI 字体、14px / 21px、
  regular 400；Agent 搜索结果标题使用同字体 14px / 600，分组、摘要和提示使用
  small 12px / 18px。字号取公共 typography 角色，不按入口另造字体或 13px 中间档。
  公共搜索控件保留原生 16px 输入，通过只缩放文字视口呈现 14px；原生 ref、选区、
  组合输入和焦点不改用代理。外框、图标、取消与真实输入命中范围不随文字缩小。
- 原位搜索的图标和范围由输入框表达；初始正文只承载低权重操作提示。
  查询后的无结果反馈使用公共 `Empty`，说明与下一步组成一组。不得把模块
  标题和大图标再堆成欢迎区；section 标题内距只用于实际分组，空态不继承。
- **自适应单行 header——严禁被动换行**。任何二级 sub-bar 都必须组合公共原语 `SubBar`（`@peers-touch/ui` 的 `leading` / `trailing` 两槽；统一拥有 `8px/10px` 纵内距、`--pt-subbar-px` 横内距、`nowrap`、`inline-size` 容器），不得在业务侧重写 flex/padding/容器几何；实例只允许设横内距变量与业务子元素样式。所有二级 sub-bar 在桌面宽度下外高恒为 54px（36px 控件 + 18px 纵内距）。任何宽度下都必须保持恰好一行；bar 与 Segmented 轨道都用 `flex-wrap: nowrap`。当类名与 `.pt-segmented` 在同一元素时，后代选择器（如 `.island .pt-segmented`）不会命中，必须用复合选择器（`.track.pt-segmented`），否则 primitive 默认 `wrap` 会静默导致换行。起始区（品牌 + 作用域 Tab）为 `flex:1 1 auto; min-width:0`，由它承担溢出算法：作用域条横向滚动、隐藏滚动条，并用约 22px 边缘 mask 只在「仍藏有内容」的边缘虚化，随滚动位置与 resize 在 起点/末端/双侧/无 四态间切换。末端区（搜索 + 图标操作）为 `flex:0 0 auto`，永不换行。当实测 bar 宽度不足以容纳可用输入框时，搜索收缩为 36×36、圆角 10 的圆角方形 icon；点击就地展开并聚焦，Escape 清空并收起，失焦且无值时收起，有查询词时常驻。所有独立 header 图标都是 §3 的 36×36 圆角 10 secondary 方框 tile，不得用 quiet 无边框字形。验收必须实测而非目测：宽度矩阵下 bar 满足 `scrollHeight <= clientHeight + 1`、所有作用域目标共用一条顶线、且 `bar.scrollWidth <= bar.clientWidth`（溢出由作用域条吸收，而非 bar）。参考实现：公共 `SubBar` 原语；实例为 `MomentScopeBar`（动态/圈友）、插件市场 `MarketHostInner`（`KindScroller` / `ResponsiveSearch`）、已安装插件启动器 `AppsHome`，以及打开应用后的 `MarketAppSurface`——后者同样使用 `pm-host-shell` + `SubBar`（返回 + 应用图标/名称/版本）+ token 化滚动内容容器，禁止再用内联硬编码底色与孤立返回钮另起一套容器。

## 6. Chips And Badges

Rules:

- Chips describe stable metadata or filters.
- Badges indicate count, status, or risk.
- Trust chips must not look like marketing tags.
- Audience, station, and reason chips should be quiet by default and expand on demand.

Mobile 阅读顶栏可使用 `MobileNavBar titleAlign="start" appearance="translucent"`。
Task/话题标题与 Agent 副行共用起边；右侧动作独立，长标题省略但保留完整名称。
会话可用 `density="compact"`：44px 高度、0px 纵向和两侧 4px 内距，控件热区
保持 44px。完整阅读区域拥有固定顶栏层，正文滚动面延伸到其下方，初始内容
以同一高度令牌避让；顶栏不受正文滚动条的占位影响。恢复提示固定于顶栏下缘，
搜索定位使用顶栏与提示的实际高度。不要用负边距补偿滚动条把按钮推离边缘。
顶栏底色使用 `--pt-mobile-reading-header`，从当前 canvas 取色，静止时与页面
背景连续，不使用白色或其它色相的独立条带。透光与模糊仍由公共控件的材质
角色提供，不能以降低整个顶栏 opacity 使
标题与按钮一起变淡。减少透明度偏好或浏览器不支持模糊时回退不透明 canvas。
这项材质不用于菜单、输入框或其它页面的默认顶栏。

## 7. Inputs And Composers

Rules:

- Inputs inside one semantic field share one parent boundary.
- Composer input, attachment controls, audience selector, and publish action form one action surface.
- Placeholder text should guide the task, not replace labels.
- Error and loading states belong to the composer surface before child controls show local state.
- Inputs use bounded rounded rectangles, never full pills. Adjacent send/tool buttons use the same radius family rather than circular geometry.

Mobile 的多行写入区使用 16px 外框圆角，沿用既有 Mobile composer 合同；
四角、描边与 focus ring 由同一个 `FieldFrame appearance="composer"` 拥有。
外框通过公开 `--pt-composer-frame-radius` 消费 `composer.mobileRadius`；
Mobile 写入动作使用 `IconButton appearance="composer" density="compact"`：
44px 热区内绘制 28px、8px 圆角的发送/停止标点，使用既有 accent/onAccent
松绿角色；禁用为中性，附件 ＋ 仅保留 16px 字形与轻量反馈。此小面积发送
标点属于接受/回答语义，普通主动作仍沿用墨黑角色。相邻热区直接衔接，
不用额外空白撑大操作栏，也不把整个按钮热区涂成实心方块。
模型选择与发送靠右组成一组；模型触发器按内容收宽，长名称可收缩，剩余
空间留在附件与这组动作之间。公共 `ComposerModelPicker` 通过
`--pt-composer-model-trailing-inset` 保留默认内距，Mobile 相邻动作上下文消费
0px 末端内距；模型箭头与发送可见面之间只留下发送的热区内缩，不积累两段留白。
按钮继续使用自己的圆角，不能跟随外框半径放大为圆形。输入、附件和动作
保留在单一外框内部，不增加第二道输入边框。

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
- **Derivative companion ↔ owner symmetry.** When a hover detail card is a
  side companion to a menu/panel (master–detail), it is anchored to the OWNER
  PANEL's live rectangle — never to an inner label span, which sinks the card
  by the row padding and breaks the shared edge. For a left/right companion,
  share the owner's top edge exactly (measured `topDelta = 0`) with an 8px
  gutter; reuse the owner's radius, hairline and float-shadow tokens so the
  two read as one family; give the companion a fixed width (URLs wrap at
  `/`/`-` opportunities) so switching rows never resizes or jumps it. A
  near-equal-height pair with aligned top/bottom edges is the target; a card
  that hangs below or is offset from its owner is a defect. Verify with
  getBoundingClientRect deltas, not eyeballing.
- **List-row owner ambiguity requires a caret.** When the owner is a list
  element and the derivative is aligned to the whole panel (not the row), the
  association to a specific row is ambiguous — render the shared caret
  (`Tooltip`/`Popover` `arrow`, with `arrowOffset` set to the live row-center
  offset) so a small directional arrow points at that row. The base primitive
  owns the caret geometry/theme (`.pt-overlay-arrow`, four placements,
  `--pt-overlay-arrow-bg/-border` overrides) and renders it in an unclipped
  `.pt-overlay-anchor` wrapper so `overflow:auto` never cuts it; do not
  hand-roll a `::after` caret per surface. Auto `arrow` centers on the anchor;
  pass `arrowOffset` for master–detail companions whose panel edge differs
  from the owner row.
- Popovers must not cover the content the user is acting on unless no safe position exists.
- A menu/select panel hugs its content: its width is exactly `max(anchor width, widest item)` plus the panel's own padding. Arbitrary fixed min-widths (e.g. a hardcoded 220px under four short options) that paint dead space are prohibited; text-to-container proportion is owned by this rule, not per-call-site guesses.
- 公共 Menu 的短动作列表必须按最长一行的图标、文字及既定内距自然定宽，不能保留 180px 等固定下限。触发控件较宽时以其宽度为下限；窄屏由原浮层边界约束。核对实际文字到右边缘的距离，不能用菜单行 `width:100%` 作为“贴合内容”的证明。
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
- A Dialog or BottomSheet task that navigates to a replacement surface supplies the public
  `returnFocus` resolver; the Overlay Owner resolves it after close. Cancel
  returns to the original trigger. App pages do not add competing focus timers.
  A non-null task destination explicitly requests focus after modal inert is
  released, including a new branch composer on Mobile. Null retains ordinary
  navigation restoration and does not reopen the old soft keyboard.
- Overlay triggers retain the consumer's original ref, including callback-ref
  cleanup. Input triggers keep native focus and arrow-key editing; Escape
  restores the live trigger, while outside click preserves the newly chosen
  focus target.
- Modal bottom sheets use the modal surface role, like dialogs: glass mode
  keeps the near-opaque modal fill; flat mode is opaque. Underlying text must
  not compete with the sheet's fields or choices. Opening and Tab traversal
  preserve the host frame's scroll position; focus reveals controls only in
  the layer's own scrolling content.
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
