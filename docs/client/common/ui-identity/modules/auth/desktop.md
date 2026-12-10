---
status: active
owner: Client Platform Team
updated: 2026-12-04
review-cadence: semiannual
next-review: 2027-06-04
---

# Desktop Auth UI Identity

## 1. Purpose

This document adapts Auth UI Identity to Desktop.

It does not redefine the Auth product model. It defines Desktop layout, surface,
and motion constraints for implementing it.

账号选择、登录与 Station 配置共享 `packages/ui/composite/src/auth/AuthSurface`。
原型宿主提供模拟数据；生产宿主接现有账号、PIN、访问条件与 OAuth 运行时。
宿主不重画 DOM 或 CSS。完整界面在原型总账登记为 `desktop-auth`。

Station 管理和首次连接沿用现有候选目录，展示环境、部署与签名配置提供的
建议。点击建议只进行签名发现并显示名称、地址预览；明确确认后才写入注册表
并选择已验证路由。配置过期、签名无效或预览后身份改变时保留当前注册表和
绑定，展示具体原因。离线的已保存 Station 仍可查看和移除；仅激活操作受在线
状态约束，禁用时说明如何恢复。当前 Station 不在预览中提供移除操作。

Settings Identity 的资料头像以白色边框与封面、卡片分隔，使用 `--pt-white`。
图片、姓名后备和加载态共享该边框；不得跟随卡片底色或通用灰色边框。

## 2. Desktop Auth Layout

Desktop Auth uses **one full-bleed surface that is the window content**. There
is no outer app canvas band and no floating card: outside the surface only the
OS window chrome remains — the traffic-light cluster and a transparent title
bar. The title text and the title-bar divider are hidden (see §2.1); the
traffic lights and native dragging remain.

### 2.1 Native window geometry and title bar

The login surface is a compact, phone-like native window, not a full-size app
window with empty space. Geometry is owned by the native shell
(`src-tauri/src/application/window_sizing.rs`), never by CSS.

- A new native window opens at **360×640**. While identity or critical runtimes
  are being checked, retain the observed native frame and show loading.
  A renderer reload inherits that frame; checking a valid session must never
  shrink a ready-sized window or briefly show the account gate.
- On entering the ready shell it expands to the **last user-adjusted ready
  size**, persisted in logical pixels under config storage
  (`window/geometry.json`); with no saved value it falls back to **1200×800**.
  Only a resolved account/PIN gate selects **360×640**.
  Fresh login retains that mounted surface for set/relink/skip PIN; completing
  the decision admits the ready transition.
- Native geometry follows a critically damped spring. Each frame uses the
  current outer-frame center: `x = centerX - width / 2`,
  `y = centerY - height / 2`. Retargeting retains the observed size and current
  velocity. Do not call screen centering during a surface transition.
  Reduced motion applies the final anchored frame immediately.
- Only user-driven resizes while in the ready surface are remembered, and they
  are debounced to a single final write. Starting any surface motion invalidates
  a pending write; the entire motion and its final configure events are excluded
  from persistence. Logging out keeps loading and the current frame until
  teardown completes, then selects the compact account gate.
- The HTML loading surface remains the same DOM instance from bundle loading
  through identity checks, native motion and the destination's first paint.
  Its original **96×96 app icon** stays at the exact content center on both
  axes. Preserve the white tile and transparent rounded corners; literal text
  cannot substitute for the logo. The small loading ring sits below the icon
  without contributing to its centering and retains its animation phase.
  The destination mounts under it only after native geometry and chrome settle;
  then loading fades out. Later surface transitions reuse the same instance.
  Native rejection or a response taking more than five seconds displays an
  actionable retry without confirming an unsettled surface. IPC cannot cancel
  the native request: its late response is discarded; retry requests a new
  native motion generation. Bundle failure and Share retain their own recovery paths.
  The pre-bundle document and Auth prototype consume
  `packages/ui/composite/src/auth/bootSurface.ts`; no second loading layout
  exists in the host. Renderer recovery observes release of this persistent
  surface, rather than waiting for its removal.
  Automatic document error listeners cannot reclaim the released surface for
  a runtime error. They keep the diagnostic log; an actual loading or recovery
  failure still uses the lifecycle owner's explicit error and retry path.
  On macOS, AppKit frame changes can precede WebKit's backing-surface update.
  Before native motion, the sizing transition prepares the original WebView
  at the destination layout size, centered inside the still-stationary window.
  Its last complete HTML picture covers this preparation until screen-update
  paint barriers settle. The picture is removed before the spring starts.
  During motion the original live WebView keeps its frame constant inside a
  native holder. AppKit resizes the holder's four margins equally, keeping the
  Logo at native scale and at the current content center without queuing WebKit
  position changes. The ring continues to animate; the blank edge of the HTML
  surface supplies the surrounding background. At the final anchored frame,
  restoring normal autoresizing changes no backing dimensions. Screen-update
  snapshots confirm paint without replacing the live animation during motion.
  Reparenting, holder removal and background cleanup belong to the current native
  motion generation. A paint timeout or interruption restores only that
  generation's layout and background, leaving recovery to the original HTML.
  No native logo, spinner layout or independent transition lifecycle is added.
- The hard window floor stays 320×440; persisted geometry below it or outside a
  sane maximum is discarded in favor of the default.
- Acceptance builds use the same Auth/Ready sizing owner. Closed window slots
  select the initial horizontal anchor using the ready frame's width; subsequent
  surface motion preserves that anchor. Linux records the slot before visibility
  and applies it after the native frame is configured, before the first surface
  motion; unmapped GTK dimensions cannot supply the initial anchor.
  A single client stays centered and Mobile
  clients do not consume Desktop slots. Native button
  visibility still follows the real Auth/Ready surface: Auth shows Close only;
  Ready restores Close, Minimize and Zoom, including diagnostic builds.
- macOS chrome uses `titleBarStyle: "Overlay"` with `hiddenTitle: true` and
  decorations retained. The web content fills the title bar, so the in-window
  headers rise into that band instead of leaving an empty strip. Geometry is
  split into two tokens: `--pt-titlebar-inset` (8px on macOS, 0 elsewhere) is
  the small top clearance for the list/chat/auth columns whose header sits
  beside the lights, while `--pt-rail-top` (40px) is the larger offset for the
  icon rail, the only column whose avatar sits under the lights. Each header is
  a slim 48px band marked `data-tauri-drag-region`. The original AppKit standard
  window buttons remain in their native title-bar container, with Auto Layout
  leading offsets **5/23/41pt**, **14pt** native hit targets and the container's
  native vertical center. Each original button's drawing coordinates paint a
  **12pt** circle around that same center. The visible circles
  start at **6/24/42pt** and end at 54pt, entirely inside the fixed
  60px icon rail, matching the WeChat convention. Adjacent chat/settings headers
  keep their normal padding. No manual button/container frames, reparenting,
  resize callbacks or Tao `trafficLightPosition` participate in placement.
  Auth shows only close; the ready shell shows close, minimize and zoom.
  `maximizable` stays `true` so the green zoom light is enabled rather than
  greyed out; it only affects user zoom, not the configured/remembered size.
  The platform flag is set synchronously in `kernel/hostPolicy` before first
  paint, so there is no layout flash.

Rules:

- The auth card fills the shell edge to edge at every size — no padding band,
  no card radius/border/shadow separating it from a backdrop. It is the
  surface, not a tile floating on one.
- The surface uses the shared paper-white or dark surface token; the shell uses the same token so
  overscroll never reveals a second background.
- Inner content (header, brand hero, form) keeps a fixed
  reading measure (`--pt-auth-card-width`, 336px) and centers, so wide windows
  do not stretch the controls even though the surface itself is full-bleed.
  Back stays at the header's right edge. Language sits at the bottom-left;
  the current Station forms the bottom-right switch control. The two footer
  controls share height, text size and vertical center, with equal outer
  insets. The Station control and Back share the same right edge.
- First-run Station setup uses the same surface. Checking an address only
  discovers a candidate; it must not write the registry or change the selected
  Station. The user checks the preview, explicitly adds it, then continues to
  sign-in. Back from Station management restores the originating view,
  account, drafts and focus. Existing Station routes and removal remain available.
  With saved accounts, changing a known current Station shows a re-login warning
  before activation; another route of the same Station does not. Saved account
  identities have no Station association and must not inherit the current Station.
  Address checking accepts Native-supported HTTP origins and private connection
  material. Preview displays discovered addresses; confirmation retains the exact
  checked material and the verified Station identity.
  Short windows scroll without clipping; the layout is size-independent.
- At 360×640 and 320×640, both sign-in methods show their complete controls
  above the fixed footer. Keep the 96×96 logo; budget the title, gaps and form
  together rather than reserving a large empty notice area.
  Preserve the original icon's rounded tile and transparent padding. A subtle
  contour using the shared border token separates its white edge from the
  surface without adding a second rectangular frame or changing its geometry.
  The account-gate flow declares the logo as its primary visual anchor.
  At a fixed viewport its x/y/width/height remain unchanged across account
  selection, Station setup and management, quick/email sign-in, PIN entry,
  set/relink/recovery, access conditions, device approval, configuration loading,
  OAuth progress/failure and completion. Determine the common anchor before
  arranging phase content; do not recenter the logo when the task changes.
  Quick and email sign-in share one grid stage. Both real panels contribute
  their natural size before selection; only the active panel is visible and
  operable. Do not impose a fixed empty minimum. The title, switching control
  and footer stay in place. Provider buttons, email/password field frames and
  submit use the same comfortable control height and width.
  At 320×440, growing task content scrolls below the logo; the logo remains
  visible at its declared anchor. All states use the same viewport adaptation.
  The brand, task title and short description share the center axis; controls
  and their explanations share the content rail. Quick sign-in explains the
  browser round trip and first-account creation beside its provider choices.
  Do not add a separate registration action when OAuth already creates the
  account. The prototype must reflect the actual client's supported actions:
  this client has no email-registration or password-reset action. Password
  recovery is a short note in the password field's description slot,
  directing the user to the Station operator. It does not offer a fake action
  or cover another field. Give each task its natural content height within the
  common layout; anchor stability takes priority over centering each task group
  separately. Preserve balanced spacing without reserving empty form slots for
  shorter phases.
  PIN recovery cancels back to the selected account's PIN entry. Fresh
  authorization during recovery leads to a new PIN; ordinary reauthorization
  with an existing PIN leads to PIN relink. Only first-time PIN setup can be skipped.
  First-run Station setup explains what a Station hosts and where to obtain
  its address or private connection code before requesting that value.
- Station selection, rows, preview and empty state use the shared `server`
  glyph. The globe belongs to language selection. Language changes go through
  the existing i18n owner with the resource codes `en` and `zh-CN`; the label
  and complete auth copy update together while drafts remain intact.
- Do not split the window into two equally-weighted halves. A side-by-side
  "illustration panel + form panel" reads as two products and is forbidden.

## 3. The Auth Card

Rules:

- The surface is the only foreground plane. Primary actions use the shared
  ink treatment; the pine accent marks connections and success quietly.
- Card internals follow shared component anatomy: logo, title, helper text,
  account rows, primary action, secondary action.
- Every auth and Station view keeps the existing 96×96 app icon centered.
  Hosts supply the original app-icon asset and its accessible name to the
  shared surface; a letter avatar cannot substitute for the brand. Preserve
  the icon's white tile, transparent rounded corners and existing radius,
  without adding a border or shadow.
- Account rows show avatar, friendly account name, and a quiet handle/email;
  the secured/trust affordance is secondary, not a colored banner.
- Popovers and arrows attached to the card must not cover account rows or the
  primary action.

## 4. Surface Treatment

The full-bleed model removes the separate backdrop/mesh layer; the surface is
the only background.

Rules:

- Single brand accent only. No cyan/green/amber/rose decorative set, no glow,
  no drop shadow on edges or nodes.
- The shared surface token is the calm background; decoration is confined to the centered
  content measure, never spread across the full window.
- Identity labels use friendly names. In explicit Station management, rows
  lead with the Station name; connection address and Station ID are secondary
  metadata at the same visual weight. An unnamed Station uses a friendly
  fallback instead of promoting its address or ID into the title.
- A header chip or status label is quiet metadata weight, not a badge that
  competes with the card title.

## 5. Motion

Desktop Auth motion is strictly limited.

Rules:

- Allowed: provider progress, focus feedback and view transitions supplied
  by the shared presentation.
- Forbidden: background sweeps, swaying gradients, pulsing halos on every node,
  dashed edge marching, or any motion whose purpose is to attract attention.
- `prefers-reduced-motion` must freeze presentation transitions.

## 6. Inline OAuth Progress

OAuth progress belongs to the provider action that started it.

Rules:

- The first provider click starts OAuth immediately; do not open a second
  confirmation card before opening the provider.
- Opening-browser, waiting, cancellation, account initialization, success, and
  failure/retry render inside the original provider action.
- The auth card and provider action preserve the same `x`, `y`, `width`, and
  `height` across those states. Icon, label, and trailing cancel/retry slots
  reserve stable geometry so copy changes cannot shift the page.
- A detached side card, popover, or inline row that expands the auth card is
  forbidden for routine OAuth progress and recovery.
- While one provider is opening, waiting, or initializing, other login entries
  are disabled. Cancellation restores all entries without navigating away.
- Failure keeps recovery local: the provider action becomes retryable and
  exposes a fixed trailing cancel action. Request failures use the containing
  window's bottom-right feedback layer; failure to load login methods uses its
  top feedback layer and one explicit “Reload sign-in methods” action.
  This reload is distinct from retrying a particular OAuth attempt. Existing
  email accounts remain usable when provider discovery fails.
  Both layers can be dismissed without changing drafts, errors or recovery
  availability. A dismissed unresolved occurrence does not reappear on render
  or language change. Field-format validation stays on its field.
- After account initialization succeeds, show a short in-place success state
  and continue through the existing identity/PIN pipeline automatically.

## 7. State Coverage

Auth must represent each state on the same calm backdrop:

- Logged out: email/OAuth sign-in.
- Account picker: one account, multiple accounts.
- PIN entry, PIN set, PIN relink.
- Expired-session re-auth (revoked vs. continue).
- Active station known vs. unknown (friendly placeholder, never raw host).

The outer Station gate resolves a single surface with this priority (first
match wins), implemented in `resolveAuthGateStage`:

1. Before the Station registry hydrates, stay on Station setup to avoid a
   login-form flash.
2. Any existing signed-in account → the auth surface (account list card),
   even when no Station is configured. Account presence outranks Station setup.
3. No account but a Station already configured at startup → sign-in directly.
4. No account and no Station → inline Station setup. Adding the first Station
   preserves this card and enables “Continue to sign in” after configuration
   completes. Activating that control advances to credentials.

## 8. Acceptance States

Every Desktop Auth implementation must capture or manually verify:

- Account picker with multiple accounts.
- Sign-in form (email and OAuth entry points).
- PIN entry and PIN set/relink.
- Expired-session re-auth banner.
- First-run Station setup shows the configured Station and enables “Continue to
  sign in”. From credentials or the account picker, the bottom-right Station name opens
  Station management in the same surface and Back restores the auth view.
- Long account name and long station name.
- Narrow desktop window (full-bleed surface holds; content stays centered at the reading measure).
- Original app-icon asset loads at 96×96 on the window's center axis. Footer
  controls have equal opposed insets and a shared center line; Back and the
  Station control share their right edge in every view that contains both.
- At each fixed viewport, compare the logo's x/y/width/height across the complete
  account-gate state matrix, transition start/intermediate/end frames, content
  growth, failure/recovery and internal scrolling. Each delta is at most
  1 CSS pixel. Repeat at standard, narrow and short window sizes; state-by-state
  screenshots alone do not prove anchor stability.
- Reduced-motion enabled.
- First-run address-source guidance, actual unsupported actions, one provider
  discovery reload, request-error dismissal and recovery with retained drafts.
- OAuth idle, waiting/cancellable, failure/retry, initializing, and success
  states with identical auth-card and provider-action geometry.
- Valid-session cold launch and renderer reload: loading remains continuous,
  no account-gate paint occurs, and every measured outer-frame center differs
  by at most one physical pixel.
- User resize followed by restart, logout/login and interrupted native motion:
  remembered ready size contains only the final user size; retargeting preserves
  position and velocity. Check normal and reduced motion.

## 9. AI Agent Checklist

- [ ] Is the auth surface full-bleed (the window content), with no outer canvas band or floating card and no side-by-side panels?
- [ ] Does the window open compact at 360×640 and only expand on entering the ready shell, restoring the remembered size without persisting any programmatic resize?
- [ ] Is the title bar an overlay with the title/divider hidden, traffic lights aligned to the slim header row, and each column header reserving the inset and acting as a drag region?
- [ ] Does the centered content keep the fixed reading measure and use the brand accent only at full strength on the surface?
- [ ] Is the shared surface token the single calm background with no separate backdrop/mesh layer or decoration outside the content measure?
- [ ] Are all labels friendly names, never raw IP/host/port/keys?
- [ ] Is motion limited to data flow and the station-swap transition?
- [ ] Does reduced-motion stop the data flow?
- [ ] Does every auth state stay on the same full-bleed surface with one primary action?
- [ ] Does the 96×96 logo retain the same anchor across every account-gate state,
  transition frame and internal scroll at each fixed viewport?
- [ ] Does OAuth progress remain inside the original fixed-size provider action?
- [ ] Do state transitions avoid card growth, provider-action resizing, and page shift?
