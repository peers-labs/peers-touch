---
status: active
owner: Client Platform Team
updated: 2026-12-11
review-cadence: semiannual
next-review: 2027-06-11
---

# Agent UI Identity

## Product Identity

话题列表由公共 `AgentTopicRail` 提供，原型与 Desktop 只提供目录、翻译和原
Conversation 操作。Pin 与 Unpin 分区各自读取 `meta.sort_order`：数字固定位置、
未设置位置的原成员、`append:` 末尾成员；相同位置按创建时间和原 ID 稳定排序。
更新回复不改变位置。有保存位置的分区不再按日期分组，避免日期桶覆盖用户顺序；
未排序分区按创建日期分组。搜索只过滤呈现，不写回部分顺序。归档槽位由原完整
分区 Owner 保留，恢复后回原位置。搜索、改名和批量选择仍在固定 44px 顶栏，
列表行及菜单沿用原型的紧凑控件；展开与收起由原工作板宿主的固定锚点负责。

用户消息、回答和工具结果中的 HTTP/HTTPS 链接都交给同一工作板定位入口，
在当前 Topic 的右侧 Browser 打开。消息正文使用公共 Markdown；
链接动作不另建窗口或独立浏览器状态。

会话正文使用公共 `ScrollArea` 的操作显示模式：内容未溢出时不出现滚动条；
只有用户实际滚动时细滚动条以短过渡动画出现，停止滚动 600ms 后动画隐藏。鼠标经过、移动、聚焦与自动定位不唤出滚动条。
隐藏只影响绘制，保留原滚动容器、消息定位、内容宽度与 `scrollbar-gutter` 占位；
全局普通滚动区域遵循同一自动隐藏规则（见 `ui-identity/layout.md §9.1`）。输入区上方不画横向分隔线。

资源默认用于下一轮发送。空输入不常驻“用于当前输入”；在资源选择器中选择用途，
已有资源或编辑待执行/运行中轮次时才在输入区显示用途。运行空间仍由初始化固定。

模型选择使用公共 `ComposerModelPicker`，原型与 Desktop 仅提供各自的模型目录和
选择动作。列表按 Provider 分组，模型名单行展示；“跟随账号默认”与具体模型分别
选择。菜单按内容决定高度，达到上限才滚动，不为少量模型预留空白；宽度随名称
增长到视口上限，正常桌面宽度须完整显示 `Doubao Seed 2.1 Pro (Ark endpoint)`。
达到视口上限的长名明确省略并可查看完整名称。原型目录使用示例，真实客户端使用
账号已启用的 Provider/model，不从原型复制配置。

回答默认展示最终输出。同一轮的前序助手片段不留下独立标题或操作栏；
过程文字、思考与诊断、工具调用、命令、结果和参考来源保留在同一个
`>` Turn 记录入口中，默认折叠。折叠入口是一个 disclosure：chevron 与
工作时长（如“工作 5 分 2 秒”）共用同一语义动作，不再另显可见的
“Turn record”文字，记录名仅保留为无障碍名；时长未知时只显示 chevron。
记录与输出之间以松绿 `#2f6a50` 的 1px 结构分界线隔开，折叠和展开态都显示，
二者保持同一阅读起边。消息下方不再提供独立 Memory 按钮；来源详情中的记忆记录仍保留。
等待回答或授权的工具决定、错误与恢复动作保持可达，折叠不改变执行或权限状态。
消息操作栏只在消息 hover 或键盘焦点进入时显示，显隐不挤压正文或移动后续消息。
普通复制只复制最终输出；导出仍保留整轮过程和结果的原始顺序。
工具记录不叠画卡片边框。成功与运行状态使用中性文字和小图标，危险及需要处理的
状态保留语义色。诊断入口沿同一轴，标题使用统一行高。

一条助手消息按五块组织：Turn 折叠区（时长 + chevron）、松绿分隔线、
产出内容区、产出物区、消息工具区。产出物区列真实 TurnArtifact，
以及回答明确提到、原工具回执已读取或列出的文件；不从正文猜测文件路径。
文件名本身是带资源目标的 href（松绿文字 + 外链箭头，单一打开控件），
产出物经原 portal 打开，已有文件经原工具位置动作打开右侧文件板；
正文中出现的文件名只有在匹配本轮真实凭证时
才渲染为 href 链接，没有凭证的纯文本保持纯文本，不伪造产物或打开动作。

文件调用从执行中到完成保持同一个标题节点，实际回执到达时显示改动行数动画，
历史回执静态显示。标题与展开箭头分开；只有一个已应用文件时标题打开右侧文件板，
未取得路径或有多个文件时展开详情。标题与箭头共同遵守审批锁定及原因提示。

普通澄清记录的标题使用“回答问题”，正文先显示原问题、选项、其他回答和提交。
期限与失败原因保持可见；来源、执行方、审批策略、决策标识和就绪快照放在
“技术详情”内按需展开。折叠仅影响展示，不改变原 ToolCall、权限、决策或答案。
工具无法继续时，消息提示使用可理解的文案，引导查看该工具记录中的具体原因和
下一步操作，不能把内部批次原因码作为用户提示。

Agent is one Desktop product module with two sibling task surfaces:

- **Chat**: select an execution unit, converse, and configure its profile.
- **Atelier**: operate goals and tasks, compose multiple Agents, and inspect execution progress.

These surfaces share identity, navigation, panel behavior, density, and interaction primitives. A child surface must not introduce another global navigation system.

Atelier is currently withheld pending product design. The shipping Shell and
Shell prototype expose Chat only, omit Atelier/Orchestrator launch actions,
and return old Atelier/orchestration routes to Chat. Existing applet data and
implementation are retained. Atelier-specific contracts below describe the
withheld surface, not a currently available user Journey.

## Shell Contract

```text
Desktop Shell
  Agent Module Navigation
    Chat
    Atelier
  Active Surface
```

- The Agent module navigation is owned by Desktop Shell and remains visually stable across Chat and Atelier.
- Surface-local navigation may switch tabs, tasks, topics, or panels, but must not duplicate the module navigation.
- Agent Profile is a route within Chat, not a third sibling module.
- Orchestration is an Atelier-owned work mode, not a global or Agent sibling destination.

## Panel Contract

- All collapsible left and right panels use the shared `PanelToggleDock`; it owns the canonical `PanelToggleButton` and its anchor.
- A panel toggle keeps one stable anchor across states: left-panel toggles stay at the lower-left panel corner; right-panel toggles stay at the upper-right panel corner.
- Bottom-anchored left toggles share the Desktop Shell bottom-action baseline. Top-anchored right toggles use the same top inset in expanded and collapsed states.
- Expanding or collapsing a panel must not move its toggle anchor.
- Canonical anchors are `left: 10px; bottom: 14px` and `right: 10px; top: 14px`.
- Closed desktop panels may retain a compact rail only when it contains meaningful navigation.
- Left navigation panels remain layout columns and yield to the conversation's
  400px reading floor: Topic rail 238→48, then Agent roster 230→48. Below the
  ultra-narrow breakpoint both move to transient drawers. Opening Workbench
  reserves its 260px floor and card insets in this budget; folding restores
  preferred left-rail choices without discarding their state.
- `WorkbenchLayout` owns the conversation and right work area as separate
  rounded cards. Both have an 8px outer inset, identical top/bottom edges and
  one 8px gap; File, Browser, Terminal and other tools use this same frame.
  With at least 804px available they sit side by side, reserving 520px for
  the reading card (including navigation, content insets and the floating
  tool lane) and 260px for tools. Smaller containers use a full-width overlay
  with the same insets and corners. The shared `ResizablePanel.resizeEdge=start`
  handle grows left and shrinks right; default width is 420px. The current
  container bounds visible width while retaining the preferred split width.
  The overlay fills the work area instead of leaving a cropped strip of
  conversation visible; folding returns to the unchanged conversation.
  Draft, execution, selection and scroll state survive opening, switching and
  folding. Only a fully covered narrow conversation becomes inert; the left
  rails remain accessible. No dimming backdrop or modal is introduced.
  Prototype Dock data belongs to `useWorkbench` in the Agent module, so File
  tree choices, Browser tabs/history and Terminal drafts survive folded-view
  unmount. Native Dock data retains its existing stores and workers.
- File rows and tool headings stay on one line. Names and paths consume the
  flexible space and ellipsize with their full accessible label retained;
  counts, location state and actions keep their intrinsic width. Produced
  files use compact borderless rows, with location/change metadata on the
  right. Read previews scroll horizontally inside the code body, preserving
  the toolbar and copy action. Message content does not reserve a second
  toolbar lane or a second avatar indent. Inline disclosures reserve their
  leading indicator footprint (`14px + space.xs`) inside the clipping body,
  so both the arrow and the title remain visible native hit targets.
- Collapsed rails keep only the shared toggle and meaningful rail navigation; no backdrop or drawer overlay is used.
- The Agent roster is module-owned and remains mounted beside both chat and Profile editing. Selecting, creating, editing, searching, or deleting an Agent must not remove the roster.
- Expanded and collapsed roster states share the same creation header, search slot, group spacing, row heights, and scroll container. Every Agent avatar keeps the same vertical center; the `+` creation entry remains visible in both states.
- Agent operations preserve the user's expanded/collapsed choice. Width changes are owned by the shared toggle or a genuine viewport breakpoint crossing, not a content-route change.
- Selecting an Agent row opens that Agent's Chat. Agent Profile is entered only through the explicit identity/Profile action; the row overflow menu contains Agent Profile and, when allowed, Delete, and stays anchored to its source row.
- The Topic rail does not repeat the selected Agent name or mount an eyebrow action header. Agent identity and Profile remain reachable in the Agent roster; the selected Topic title stays in the left rail, without a repeated conversation header.
- Agent roster, Topic and Workbench tab controls share one 44px
  top baseline and vertically centered title/action tracks. Rail headers use
  balanced 4px top/bottom insets around the 36px search field; collapsed creation
  controls retain the same center. Both left-rail collapse/expand buttons consume
  compact 28px density and the same absolute dock owner, with matching rendered
  top/bottom edges. A default 36px control inside a nominal 28px dock is invalid.
  With no
  selected Topic, New topic remains available in the Topic rail. The reading
  surface has no title header or blank top reservation. Workbench tabs occupy their own top line; there is no blank
  reservation above them or repeated tool title in the body. The working body
  uses the opaque `--pt-reading` paper surface so covered content cannot ghost
  through it. Launcher rows contain only a tool icon and name.
- Agent Chat owns a sibling Topic rail between the persistent Agent roster and the dominant conversation rail. It is present only in Chat; Profile keeps the Agent roster and uses the remaining work surface without mounting Topic history.
- The expanded Topic rail is 238px. `Topics <count>`, Search, selection/organization and Start new topic occupy the fixed top toolbar above the grouped list. Only Collapse stays in the bottom dock. Moving these list actions to the bottom was rejected by the user; the top position is restored. The grouped list fills the remaining space, without the roster's absolute-dock padding.
- Batch mode exposes a Select-all checkbox beside the selected count. It acts on the currently visible (search-filtered) topics, including rows inside collapsed groups; the control is unchecked with none selected, fully checked when every visible topic is selected, and indeterminate for a partial selection. Unchecking removes only the in-scope ids and preserves selections outside the filtered set; an empty result disables the control.
  Search replaces the same fixed top toolbar with the compact field, scoped batch-selection entry and Cancel; batch mode replaces it with Select-all, selected count, Delete and Cancel. The header reservation and list position stay constant. Its `.pa-rail__head` and field frame reuse the roster geometry; the trailing controls consume their actual space. Escape clears and closes only the owning search, without escaping to the prototype shell. Batch mode retains the filtered query and Cancel returns to that search.
  Grouped rows retain status, Pin/Unpin, Edit, single Delete, and explicit selection checkboxes in batch mode.
  Its 48px compact form keeps Start new topic and a
  count-bearing Topics entry; selecting a Topic does not unmount the rail.
- Below the compact breakpoint, Agent and Topic rails may both remain visibly
  collapsed. Expanding one collapses the other. Below the ultra-narrow
  breakpoint, both desktop rails leave the conversation: the chat owns the
  full module content, Back opens the full-width Topic list, and Switch Agent
  opens a transient left-side full-height drawer. Mobile/ultra-narrow must not preserve a
  48px desktop rail beside the reading path.
- Each Agent restores its last selected topic, composer draft, and pending attachments after Agent/Profile navigation.
- Composer resource controls share the same compact IconButton, 16px icon,
  quiet hover fill and one short Tooltip. “Add” and “Attachment” never combine
  a browser title with a second hover popup. The Tooltip wraps only its
  trigger; the picker remains outside that tooltip's React subtree so menu
  focus cannot leave a stale hint after selection or dismissal. Add opens a content-sized,
  three-row picker: File search, Attachment, Recent. Root rows have no
  descriptions, separators or reserved content width; only file/history views
  grow for their search and list. List items keep title and metadata on one
  truncated line. The shared presentation owns both controls, back navigation
  and menu density; Desktop retains workspace authorization, upload drafts and
  real topic selection. Commands and extensions retain their existing entry
  points rather than adding future, unwired categories to this picker.
- Conversation branches are independent Topics, not superseded replies or
  sub-agent tasks. A user-message fork copies history strictly before the
  selected prompt and restores that prompt, attachments and send-time context
  to a new composer; full-history copy creates an idle Topic. Source history,
  unsent draft, pending inputs and execution remain unchanged. Branch creation
  focuses the new composer; switching changes the actual history and draft.
  The workbench lists only real related Topics and exposes searchable history
  selection, source return, rename, pin and confirmed single-topic removal.
  Nested branches retain their family when an ancestor is removed.
  The UI-system prototype persists this workspace in browser-local storage;
  refresh cancels interrupted simulated turns and pauses pending inputs instead
  of replaying them. Production persistence and execution remain unproven.
- Workbench tools stay reachable through the floating rail even at ultra-narrow
  widths. The rail is one raised rounded card, inset 16px from the top and right
  edges, with 4px inner padding and gaps, compact 28px controls, the shared large
  corner radius and soft shadow. The reading body reserves its actual width
  and edge spacing; the card must not sit flush against the frame or cover text.
  The rail starts at the reading surface's top inset without a header,
  and Search is its first item. It keeps that anchor across widths and after folding the workbench.
  The rail is the collapsed launcher for the right work area and is mutually
  exclusive with the Workbench panel: opening a tool mounts the bounded right
  work area and unmounts the rail (mirroring production `toolRailVisible =
  !workbenchPanelOpen`); folding the panel restores the rail at the same anchor.
  The panel replaces the rail rather than rendering a second adjacent strip, so
  opening it must not leave the rail mounted or reserve its dead lane width.
- Every actionable element is verified as a causal chain: trigger → emitted menu/dialog/state → decision or mutation → return/focus/draft consequence. Rendering an affordance alone is not completion evidence.
- Production pending-input editing uses Station's original queue entry, not
  cancellation and resubmission. While running, `Add to queue` explicitly sends
  `QUEUE_ONLY`; Enter, ordinary Send and Stop retain their separate duties.
  An entry editor uses the public TextArea and keeps local text separate from
  the unsent composer. It saves with the observed entry/Conversation revisions,
  preserving Turn identity, order, attachments and lease. Stale or already
  promoted entries retain unsubmitted text and explain the conflict. Transport
  retries reuse the exact command key; an unconfirmed response remains
  unconfirmed. `chatRuntime` hydrates and clears Station/Actor-scoped local
  queue drafts. Reopening never submits them automatically.
- A running turn may block sends elsewhere, but the blocked composer must explain why and provide a direct return to the running topic. Silent global locks are forbidden.
- A running turn keeps Stop reachable and preserves any text entered in its
  composer. Later sends enter a visible serial queue outside and immediately
  above the composer. The compact first row shows the count, request text,
  Edit, Pause/Start, Delete and, when needed, Expand. Editing pauses admission
  and never borrows the unsent draft. Pause retains requests; Stop cancels only
  the current turn and pauses later requests. Each request retains its own
  attachments, workspace, permissions, model and capability selection.
- Composer resource redesign candidate: writing stays above the action baseline.
  Bottom-left owns `+` and Access; bottom-right owns model and Stop/Send.
  `+` opens one compact entry per plugin family. General owns file/directory
  selection, upload, recent context and binding; third-party families own their
  contributed actions. The menu does not classify by MCP/HTTP/CLI transport.
  Selected files, directories and capabilities appear once as compact removable
  chips above writing, with an explicit target when editing another Turn.
  Configuration and credentials remain in their original Settings/Profile flow.
  Returning from that flow preserves the target, text, resources and focus.
  Access contains only approval policy. Execution space is selected once at
  Conversation creation and later shown read-only; resources never change it.
  Narrow layouts wrap controls inside the composer without a repeated header.
- Structured user input and tool approval remain in the conversation reading
  path. A decision produces a terminal card, a system receipt, and Agent
  continuation; cancellation must not be presented as success.
  Once the original ToolCall exposes a waiting decision, that card owns the
  progress surface. Generic connecting/thinking feedback must not appear above
  it while waiting or disappear later and move its controls. Streaming progress
  resumes when the original decision settles.
- Reasoning is a quiet, borderless projection that never competes with the
  reading column. While a turn is thinking it shows only a spinning
  "Thinking" label and the single latest reasoning line on a one-line
  ellipsis row (the last non-empty line of the stream), with no panel,
  disclosure control or duplicate "generating" text. When the turn completes
  it collapses to one lightweight `Reasoning` disclosure entry; the full
  reasoning renders only after the user explicitly expands it, and the
  chevron rotates to signal state. Narrow containers keep the live line at
  one row height rather than wrapping into a tall block.
- Conversation navigation groups submitted requests into one compact vertical
  track at the LEFT edge of the reading column (the floating right tool rail
  keeps its own reserved lane; the opened list opens toward the reading column
  and uses the glass surface).
  There is exactly one dot per request — no rounding or compression — and the
  track scrolls internally with a hidden bar when history is long. At rest,
  only the dots are visible: the track has no capsule border or filled shell.
  Its hit target keeps the same footprint. Dots remain close together; a short
  history does not stretch them across the available height. There is exactly
  one emphasized dot at a time: the single effective index is
  `previewIndex ?? activeIndex`; the committed dot stays a quiet gray marker
  while a preview differs. The active dot is the magnifying lens (scaled with a
  soft halo), and the dot and highlighted list row are always vertically
  center-aligned by one owner routine that clamps to the scroll range. The dots
  and the request list share one highlight state through callbacks: hovering or
  moving across dots highlights and scrolls the corresponding row, and hovering
  a row scales/colors its dot. Hovering or focusing that same track opens the
  request list toward the reading column, and selecting a row locates its
  original message. Escape closes the list; a navigation key reopens it while
  focus remains on the track. The borderless list shows at most 25 graphemes
  per request, followed by literal `...` when truncated; original labels remain
  accessible. There is no separate list button or per-message navigation control.
- The composer has no slash toolbar button. `/` remains ordinary draft text,
  including when it is the entire message. Suggestions require a non-empty
  prefix matching an available command at the cursor; unknown commands,
  paths, prose and composed text retain their original bytes. Opening
  suggestions never deletes `/`, moves focus away from typing, or selects a
  capability. Tools and skills are shown only for an explicit command in that
  category. Dismissal preserves the draft and does not reopen until it changes.
- The pending queue is a borderless, fill-less list inside the composer card,
  never a stack of boxes. Each row shows one waiting glyph, the
  message summary on a single ellipsis line, and always-visible edit,
  pause-start (first entry) and delete actions; a compact `Queue · N` header
  with the expand chevron appears only for multiple entries and the collapsed
  default shows the first row. Actions use uniform 16px line icons on one
  shared baseline with relaxed spacing, including touch and paused states.
  Rows have no border, fill, blur or shadow at rest; hover adds only the
  Material Elevation contract's quiet wash. The workbench add menu stays compact
  (≤220px),
  narrower than its host panel and clamped inside the viewport by the overlay
  positioning owner.
- Attachments remain bound to the owning Agent/topic before send and become readable message metadata after send; they must not disappear merely because the file chooser closed.
  A selected source shows its actual working-file, Git-base, tool-before or
  tool-after label alongside the path and line range. A turn's produced-file
  list excludes tool-before inspection snapshots; those originals remain
  available to the snapshot feedback reader.
  Tool-after workspace files and historical files/images appear once at the
  final assistant node. Command output and Browser/MCP originals appear once
  in their corresponding tool record; ordered result rows do not add another
  image list. The original artifact presenter owns this placement rule.
- Opening Terminal enters the current task workspace directly and presents an
  interactive shell prompt; that is the whole surface. There is no shell-start
  form, custom-command launcher, status tag, cwd header, kill button or
  placement footer. The always-visible zsh tab strip (`zsh 1`, `zsh 2`, …) is
  the only chrome, and `+` opens another shell in the same workspace with no
  intermediate menu; the working directory basename is expressed by the prompt
  itself (e.g. `peers@agent <dir> %`). Each shell keeps its own output and
  pending input across tab switches, and folding or changing workbench tools
  retains the workspace's shells. Prototype sessions remain explicitly
  simulated; production launch and PTY lifetime belong to the runtime.
  An empty output log reserves no blank line; the shared terminal input owns
  one inset. Long prompt basenames truncate at 60% of the row, keeping the
  command input usable at the minimum overlay width.
- The Browser workbench follows conventional browser anatomy from first open:
  horizontal page tabs and `+` on the top track; Back, Forward, Reload, one
  flexible omnibox on the second track; the viewport fills
  all remaining height. Tabs shrink within the horizontal strip before overflow
  scrolling; the active tab stays visible, and titles truncate inside their own
  tab. There is no centered session-start form or separate “Go” submission
  button. Enter commits the address; hostnames navigate and
  ordinary text searches. Per-tab address drafts, history and current selection
  survive workbench tool switches and folding. Closing the last page leaves a
  blank tab, and Ctrl/Cmd+Shift+T reopens the latest closed page at its URL.
  Live history comes from the browser host; reopening a closed page does not
  promise restored form state or credentials. The tab-strip `+` is the only visible new-page entry;
  the omnibox track has no three-dot menu.
  Ctrl/Cmd+L/T/W/R, Ctrl/Cmd+Shift+T, Ctrl+Tab and Alt+Left/Right operate only
  while focus belongs to this browser surface. The prototype displays no
  fabricated webpage or verified-host claim; live CDP rendering remains unproven.
  Blank tabs have an empty address value and a translated address/search hint,
  never a prefilled scheme. Browser use is a task action and does not require
  sending an unrelated chat message first. A page opened from a draft retains
  that exact draft association on the device; Station records the owning actor
  and device without storing a local draft key as a conversation ID. When Chat
  promotes that draft, the same browser session binds to the owned conversation.
  Actor, device and existing conversation ownership cannot transfer during binding.
- Thread reading uses a quiet left margin of thin horizontal ticks distributed
  over the available reading height. The current request has a longer ink tick.
  Hover or keyboard selection reveals one preview: a single truncated question,
  at most three lines of the original assistant text, and the request time.
  Clicking or Enter locates that request without moving input focus. Arrow keys,
  Home/End and PageUp/PageDown select previews; Escape dismisses them.
  The shared overlay keeps the preview inside the reading surface in narrow windows.
  The main conversation retains its separate compact grouped request index.
  Thread navigation adds no list button, permanent card or duplicate request list.
  New Thread views begin at the tail; manual reading or navigation disables
  automatic following until the user scrolls back to the tail.
- A production task requesting human browser work shows its original waiting
  question with Take browser control and Return to Agent. The same Dock renders
  the original page; login input belongs to that page. The task ToolCall runtime
  recovers the browser wait from Station diagnostics and reconciles its session.
  A lost tab explains the missing transient page state and offers explicit
  same-site replacement within that task, or ending it while retaining history.
  Return confirmation preserves the original Turn/attempt and requires a fresh
  screenshot before Agent page actions. No answer textarea collects credentials.
- The workspace file tree is the public peers-ui `Tree`, not a hand-rolled
  list. Root entries share one left edge regardless of name or badge width;
  each depth owns one indent track and nested groups render guide lines, so
  leaf and folder labels align on fixed chevron/icon/label tracks. Folders
  toggle on activation and files open the preview; both expose
  `role=tree/treeitem`, `aria-level` and arrow-key navigation. Directory
  change counts and file git status are trailing badges; the Changes tab uses
  the same start-aligned row track. Root, Tree/Changes selector and Refresh
  share one compact toolbar. Selecting a file, or activating a completed file
  change in the conversation, opens that exact file in the right File tool.
  A compact filename/Back row sits above the full-width code reader with line
  numbers; the explorer does not consume reader width. Diff and source reference
  controls remain reachable below the content. Back returns to the same explorer.
  The preview replaces the explorer toolbar with its path/Back row;
  Tree/Changes controls reappear when returning to the directory.
  Per-workspace selection, expansion and Tree/Changes mode are owned by
  Workbench and survive width changes, tool switches and folding; heavy
  preview views are not kept alive.
- Workbench tool selection uses one left-aligned track language. The compact
  launcher and the header `+` add menu both consume the public
  start-aligned button variant; icons and labels share fixed tracks and never
  center with content width. The add menu splits tools into divider-separated
  workspace (summary/file/browser) and session (terminal/memory/branches)
  groups; search keeps the surviving group's divider logic, so a single
  matched group never renders a stray top hairline.
- Profile uses one compact two-column identity grid: a 64px left track, 12px column gap, 8px row gap, and one flexible right content track. The 36px Back button centers on the avatar's left-column axis; the name occupies the same 38px first row. Name and description share the same text start within 1 CSS pixel. The 64px avatar and embedded description share both top and bottom edges; long descriptions scroll inside that fixed field, preserving the Tab position. The title inherits the existing 23px/750 page-title typography through its context, rather than setting a font only on the input. Tabs follow the grid with one 12px gap. SOUL/AGENTS editors fill the remaining desktop height and stack on narrow containers.
- Profile title is limited to 30 characters and description to 120, for
  both creation and editing. Both consume the shared `framing="inline-edit"`
  field: focus reveals the rounded border and a right-aligned live
  current/maximum counter. Rest is quiet; border and counter space remain
  reserved so focusing never moves the identity grid or Tabs. IME candidates
  remain intact until composition ends, then the input limit applies.
- New Agent opens directly in this same Profile editor from one roster `+`
  activation, including the compact rail and ultra-narrow drawer entry. No
  intermediate creation menu or Dialog exists. A blank name, description,
  avatar, instruction documents and bound extensions form one module-owned
  draft; only the page's Create action commits a named Agent into the roster.
  That action occupies the trailing name-row track; description still spans
  the full right content track. Before a valid name it explains the prerequisite.
  Returning to Chat or selecting another Agent preserves the pending creation
  draft and original conversation. Successful creation stays in the configured
  Profile and retains its instruction documents and bindings; model selection
  continues to belong to Settings/Topic rather than this editor.
- SOUL/AGENTS editor columns are chosen through the public Grid API from the
  actual editor container width: below 680px they stack, preserving readable
  full-width fields. Viewport CSS must not compete with the Grid's inline
  column definition. Resizing changes columns without remounting editor drafts.
- Agent Profile is the single owner of Agent name, description, avatar,
  instruction documents and per-Agent capability bindings. General Settings
  has no separate Agent management list, editor or fixture registry.
  Settings → AI prepares personal capabilities; Profile binds them to the
  selected Agent. Switching Agents must preserve each Agent's identity,
  documents and bindings independently, and returning to the conversation
  must retain its Topic and composer draft.
- Profile has no “effort” setting. Sharing scope stays absent until actual
  sharing and authorization exist; only then may it enter Profile's advanced
  configuration under the same Agent identity.
- Profile does not display the internal Agent ID. Identity and Extensions tabs follow the name/avatar/description area directly, without an identifier row or reserved gap.
- The Profile content and its prototype page/frame ancestors keep a `min-width: 0` shrink chain. Changing the active section must not widen the preview canvas or move the header; content is bounded by the available window width.
- Autosave feedback is transient Shell toast feedback, never a persistent line that changes the identity row height. Successful and failed identity, document, avatar, extension, and Provider saves use the same LobeUI notification owner at the Chat-standard bottom-right placement.
- Agent avatar is one persisted identity value (`initial | emoji | image`) projected consistently into roster and Profile. Upload validates image type and 2 MB size, previews before Save, and preserves the old value on Cancel. An immediate preview with progress on production media uploads follows [../../patterns/optimistic-commit.md](../../patterns/optimistic-commit.md).
- The avatar picker Dialog owns one fixed viewport height shared by all three tabs (initial / emoji / upload). Each tab panel flexes into the same remaining space and scrolls internally, so switching tabs never resizes or recenters the Dialog (no-shift layout principle). The short initial-mode content centers vertically; emoji and upload panels stay top-aligned.
- Profile does not own model configuration. Provider→Models is the model directory source of truth; Settings owns the global default and a new Topic inherits it. The composer exposes a searchable list of usable models for an optional Topic-local override. Model names stay on the primary track, Provider identity stays on the secondary track, and non-chat entries do not occupy this picker.
- Model recovery guidance uses the shared inline Alert and keeps the whole sentence readable when Topics expands in a compact window. A status Tag cannot carry this recovery sentence. The active UI-system north-star frame (`DesignDirections` → `AgentFeature` → `Composer`) uses the same Alert and localized copy when a saved selection is unavailable; Send stays disabled until a usable selection returns. Empty-chat quick actions must remain fully visible and clickable beside the closed Workbench tool rail; the original Native layout Journey checks text bounds and hit targets at compact and ultra-narrow widths, plus the resulting composer draft. Drawer screenshots wait for the actual open position and completed transitions.
- Provider Settings is an end-user view, not a connection admin surface. Provider connection administration — API keys, base URLs/commands, reachability checks, Direct/CLI typing, provider/model provisioning (add provider / add model), adapter args and environment — is owned by the Station dashboard and must never render in the Agent client. The client receives the catalog and only exposes: the provider list (name + availability dot, no type tag or add action), one provider enable/disable switch, and per-model enable/disable switches with the model-kind tag. Model switches are honestly disabled while their provider is disabled. Provider and model availability has one shared owner consumed by Settings and the composer. Disabled entries leave the usable picker immediately; the saved pair and unsent draft remain intact, with explicit recovery guidance rather than silent model replacement. AI / Models owns only the default-model selector and does not duplicate the Provider model tree. The full connection-management schema (Direct key/URL, CLI adapter/advanced subtree, check/restore) remains valid only inside the Station/dashboard administration prototype, not the Agent end-user surface.
- Profile Extensions shows only capabilities already bound to that Agent. Each Skills/MCP group exposes one icon-only `+` action with tooltip/ARIA; the Settings-owned catalog opens only after that action, selection adds one bound row, and that row owns enable/disable and remove.
- A bound Skill row displays its pinned version. A newer personal-library version offers an explicit upgrade on that same row; publishing does not change the binding. Upgrade uses the existing binding ID and revision check. The picker offers the numeric latest version only for Skills without a live binding.
- Extensions compose the same flat `ListSection` / `ListRow` primitives used by Settings. Name and description share the left text track; the public control slot aligns each Switch and Remove on one center line. Section Add and row Remove share the trailing edge. Switch instructions are accessibility names (`aria-label`), not visible row copy. Long names/descriptions truncate with full-text titles; an empty group retains its Add action.
- Skill and MCP pickers consume the public start-aligned full-width Button
  track: semantic icon/name/description stay left, with the Add glyph in the
  trailing slot at the row's right edge. Mixed-length labels, filtering and
  narrow layouts cannot move this shared action axis.
- Conversation Search is the first right-side vertical tool. Its drawer animates to the left of its trigger, with a focused input, result list and no-match state. It matches message text and attached content labels within the current Topic; selecting a result or pressing Enter/Shift+Enter locates the original message through the same measured message-navigation owner. Escape/close returns focus to the trigger. Topic changes clear search. Conversation content uses the available width with small side insets and the actual rail footprint, without a fixed reading-width cap or duplicate title header.
- Conversation task navigation derives one destination from each submitted user message, in original conversation order. The compact left-side request track opens its single-line list on hover or keyboard focus and virtualizes long histories. Selecting a destination reveals and briefly highlights the real message; repeated selection works. Search and task navigation share the message list's measured jump owner. Tool events do not become tasks, streaming never pulls a reader away from a selected earlier message, and Topic changes discard the previous index's hover, selection, timers and measurements.
- A large capability catalog is a lazy picker, not Profile content. It must provide search and bounded/incremental results; 100 available skills must not mount or display as 100 Profile rows.

Canonical widths:

| Surface | Expanded | Collapsed |
| --- | ---: | ---: |
| Agent roster | 230px | 48px |
| Agent Chat Topic rail | 238px | 48px |
| Atelier task rail | 230px | 48px |
| Atelier context rail | 230px | 48px |
| Profile Builder | remaining center work surface | remains beside the collapsed roster |
| Atelier orchestration Agent library | 230px | 48px |
| Atelier orchestration context rail | 230px | 48px |

## Continuous Workspace Contract

- Chat and Atelier use the same continuous split-workspace anatomy: left rail, dominant center rail, and optional right rail.
- Chrome zones separate by MATERIAL, not hairlines (north-star grammar 2). The roster rail paints `--pt-glass-surface-alt` with the shared backdrop blur; Workbench paints its header glass over its own opaque paper plane so the covered conversation cannot show through either header or body. The topic rail stays transparent. They are never independent rounded cards with page gutters. Hairlines remain legal only for in-zone content grouping (count bars, tab strips, list separators).
- Surface-local headers are compact rows inside their owning rail. They must not duplicate the Desktop Shell module navigation.
- The center work surface owns its own scroll boundary. Its composer or prompt input remains fixed at the bottom of that center rail.
- Reversing a tool disclosure restores the reader's position even when the
  temporarily shorter message range clamps scrolling. The message list retains
  that position until it becomes reachable; a new reader scroll, wheel gesture
  or task destination replaces it. Tail following stays with the existing
  message-list owner.
- Left and right rail content scroll independently from the center work surface.
- Empty states use compact item-title and helper-text typography; browser-default heading margins and sizes are forbidden.

## Surface Lifetime Contract

- Background reconciliation does not replay page entry or replace established
  content/actions with loading feedback. Identical projections retain row
  identity; real changes update only their affected projections. Topic actions,
  reading position, focused composer and draft survive periodic reconciliation.
- `Chat` and `Atelier` mount on first visit and remain mounted while the Desktop Shell is alive.
- Module-tab switching changes frame visibility; it must not conditionally replace the active surface tree.
- Local drafts, selected inner tabs, panel state, scroll position, and canvas state survive sibling surface switches.
- A hidden alive surface must ignore zero-width `ResizeObserver` samples.
- Responsive collapse runs only when crossing from wide to narrow, not whenever a hidden surface becomes visible again at the same width.

## Content Rail Contract

- The central conversation, editor, or canvas is always the dominant reading and action rail.
- Chat and Atelier composers align to the central content rail and remain fully usable at narrow widths.
- SOUL / AGENTS cards stack vertically when two columns would make editing cramped.
- Atelier orchestration mode collapses secondary rails before the execution graph becomes cramped; opening one narrow rail closes the other.
- No surface may preserve fixed side columns that leave the central rail clipped or narrower than its primary controls.

## Atelier Orchestration Contract

- The left rail owns recent runs and participant selection. It must not become a separate template marketplace or duplicate Agent administration.
- The center rail is lifecycle-owned: participant composition in `draft`, generated read-only execution graph from `plan_ready` through execution, and acceptance coverage in terminal states.
- The generated graph is inspectable but not a generic manual workflow editor.
- Runtime stages expose participant attribution, state, exit criteria, and evidence without showing long Agent transcripts by default.
- `awaiting_human` appears inline at the blocked stage with reason, evidence, cost, rollback impact, recommendation, and explicit choices.
- `replanning` shows a bounded graph patch that distinguishes retained, reset, and added work.
- `resuming` identifies the accepted checkpoint and reused work; accepted nodes must not look as if they are executing again.
- `completed`, `partially_completed`, `failed`, and `cancelled` replace the center work surface. A detached result dashboard must not be appended below the three-rail workspace.
- The right rail is a contextual inspector for the selected run, stage, participant, evidence, decision, or coverage item.
- Human-readable collaboration method and selection rationale may be shown. Internal engine ids, policy names, reducer configuration, and convergence rules are progressive technical detail, never the primary product model.

## Identity And Components

- Agent identity uses square rounded tiles, never circular avatars.
- One purple action role is used for selection and the primary action; metadata remains neutral.
- Tabs, segmented controls, panel toggles, cards, and composers must reuse shared anatomy across Agent surfaces.
- Borders are hairline boundaries; shadows follow the three-level elevation contract below rather than being reserved only for floating layers.

## Material Elevation Contract

The Agent surface consumes the north-star glass material roles (`--pt-glass-*`), never raw color values. The frame bridges these roles from its skin variables; non-glass skins leave them undefined and every role falls back to its opaque library default, so the same markup stays flat outside the glass skin.

- **Paper floor**: the shell paints `--pt-surface` over the neutral canvas; it never adds its own blur.
- **Chrome zones** (roster rail, conversation top bar, open workbench): `--pt-glass-surface-alt` plus `backdrop-filter: blur(--pt-glass-blur)`, with no separating hairline against neighboring chrome.
- **Content cards** (assistant message bubble, composer): `--pt-glass-surface` + blur + `--pt-glass-border` hairline + `--pt-glass-shadow` (top inner light plus soft outer lift). Focused/hovered cards keep the top light and exchange the outer shadow for `--pt-shadow-soft`. The floating workbench rail uses `--pt-shadow-soft` at rest so its lift remains visible on the reading paper. Pending queue rows are explicitly excluded: they stay borderless list rows inside the composer card.
- **Nested wells** (attachments, clarification card, extension rows, metrics, memory/branch/provider/cron cards): `--pt-glass-tile` fill with the glass hairline; wells do not stack a second backdrop blur.
- **Pending queue rows**: the queue is a borderless, fill-less list inside the composer card, never a stack of boxes. Rows carry no border, fill, blur or shadow at rest; hover paints only a quiet `--pt-subtle` wash with `--pt-radius-md`. Row actions (edit / pause-start / delete) are always-visible uniform 16px line icons on one shared baseline with relaxed spacing, not hover-revealed controls.
- **Raised layers** (library Popover/Menu/Dialog/Drawer): the primitive owns frosted glass via `.pt-overlay` consuming `--pt-raised`/`--pt-glass-*`; page panels inside it stay transparent and only set padding and corner radius.
- **Pressed selection** (capability toggles): neutral `--pt-primarySubtle` wash, `--pt-borderStrong` hairline, and an inset top light from `--pt-glass-top-light`. Pine never fills a selection; the top-light token adapts per theme, so no hand-written dark override exists.
- Hover washes and transient tab selections keep `--pt-subtle` without blur; only persistent chrome and cards frost.
- Corner geometry follows the radius family; content cards use `--pt-radius-lg`, wells and toggles use `--pt-radius-md`.

## State Matrix

Each Agent surface must verify:

| State | Required behavior |
| --- | --- |
| Default desktop | Parallel rails remain readable without excess gutters |
| Narrow container | Left rails remain addressable; Workbench uses the same inset frame as a bounded overlay |
| Panel open | Shared leading-edge resize and trailing Fold; covers up to the full conversation; no backdrop or navigation overlap |
| Empty | Explains the surface and next available action |
| Awaiting human | Blocking stage, evidence, impact, recommendation, and recoverable choices remain in one reading path |
| Replan / Resume | Retained work and accepted checkpoint are explicit; accepted nodes do not appear to rerun |
| Partial result | Missing acceptance evidence remains visible and completion is not implied |
| Long labels/content | Truncates metadata without hiding the primary action |
| Keyboard/focus | Icon controls are labeled; closing a drawer restores task context |

## AI Agent Checklist

- [ ] Desktop Shell owns `Chat / Atelier` inside the Agent module.
- [ ] No nested global navigation exists inside a child surface.
- [ ] Every collapse/expand control uses `PanelToggleDock`.
- [ ] Chat and Atelier preserve drafts, inner modes, and panel state across switching.
- [ ] Compact desktop rails remain layout-owned and mutually exclusive when expanded; ultra-narrow uses chat → Topic list → left-side full-height Agent drawer navigation with no retained desktop rail.
- [ ] The center rail remains usable after every panel transition.
- [ ] Agent tiles are square and rounded.
- [ ] L2 evidence covers Chat, Profile, and Atelier orchestration mode at desktop and narrow widths.
- [ ] L3 evidence covers module switching and every panel open/close path.
