import type { CapabilityRecord } from './index';
/** Contract presence and source implementation are never product proof. */
export const capabilityCatalogue: readonly CapabilityRecord[] = [
  {
    id: 'ui.spec.drawerassembly', title: 'DrawerAssembly / ResizeHandle / ChatLeafSurface',
    category: 'layout', owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.drawerassembly',
    exports: ['useDrawerAssembly', 'resolveDrawerAssembly', 'ResizeHandle', 'useResizable', '@peers-touch/ui-composite/chat#ChatLeafSurface'],
    implementationRefs: ['packages/ui/web/src/drawer-assembly.ts', 'packages/ui/web/src/use-drawer-assembly.ts', 'packages/ui/web/src/resize-handle.tsx', 'packages/ui/composite/src/chat/ChatLeafSurface.tsx'],
    specimenRef: 'packages/prototypes/shared/ui-system/chat/ChatFeature.tsx; frontend-eles desktop drawer assembly',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx guide adapter implemented' }],
    evidenceStatus: 'UNPROVEN', implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Shared UI owns measured guides and gestures; hosts own object selection, commands, content and preference storage.',
    anatomy: 'Fixed frame / finite catalogue paper / exposed catalogue / main work bay / one current inner task; shared leaf envelope owns one full-height 1px neutral edge inside its allocated width.',
    statePolicy: 'Pressure changes exposure, gesture changes preference, selection changes navigation. Back retains business selection.',
    invalidCombinations: 'Viewport breakpoint pane swaps, unbounded catalogue, snapping during pointer movement, child admitted before parent, covered input.',
    lifecycleAndCleanup: 'One observer and cancellable RAF guides per host; current leaf retained for closing travel/draft; observer and frames release on unmount.',
    accessibility: 'Named separator; arrows/Home/End; Escape/pointercancel rollback; deepest Back; inert hidden regions; preventScroll focus restoration.',
    variantAxes: ['input=frame/gesture/navigation', 'leaf=detail/thread', 'pressure=continuous', 'motion=system/reduced'],
    geometryAndMotion: 'geometry.chatRail and geometry.drawer; 200px row/tool presentation is independent of 240px stable preference; Segmented measures label budget; parent snapshot conserves width; resize immediate; navigation monotonic and retargetable.',
    extremeData: '390..1600 width, short height, compact/expanded preference, midflight reversal, long title, draft and failed-send Retry.',
    publicContractFields: 'initialPreference/onPreferenceCommit/focus; surface/pose/preferred/open/leaf/leafContent/navigation/leafProgress/reveal/back/setLeaf/setCatalog/gesture intents'
  },
  {
    id: 'ui.spec.momentcomposition', title: 'MomentComposerSurface / AudiencePicker / CircleCard / CircleEditor',
    category: 'identity', owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.momentcomposition',
    exports: ['MomentComposerSurface', 'MomentAudiencePicker', 'MomentCircleCard', 'MomentCircleEditor'],
    implementationRefs: ['packages/ui/composite/src/moments/moment-composer.tsx', 'packages/ui/composite/src/moments/moment-circles.tsx', 'packages/ui/composite/src/moments/moments.css'],
    specimenRef: 'packages/prototypes/shared/ui-system/ElementSamples.tsx; north-star.suite.json moments-compose / moments-circle-*',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx renderer' }],
    evidenceStatus: 'UNPROVEN', implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Consumers own draft, upload, audience validity, identity, original Circle commands and readback.',
    anatomy: 'Composer editor/images/toolbar/audience/status/footer; Circle name/description/members/candidates/save/delete.',
    statePolicy: 'Selections are controlled drafts; cancel performs no member writes; pending actions disable edits; save errors retain draft.',
    invalidCombinations: 'UI-originated API calls, fake saved membership, private plaintext upload, selected actor without canonical identity.',
    lifecycleAndCleanup: 'Dialog/Select own focus and dismissal. Consumer owns draft persistence and async generation fences.',
    accessibility: 'Named image remove/retry, audience and target controls, actor aria-pressed, named circle member actions and keyboard dialog.',
    variantAxes: ['target=none/circle/group', 'actors=allow/deny', 'circle=create/manage', 'pending=true/false'],
    geometryAndMotion: 'Existing glass role geometry: five image columns, three below 400px; Circle card 16×18 inset with narrow stacking.',
    extremeData: 'No targets/people, nine images, long names/descriptions, failed upload and save, narrow dialog.',
    publicContractFields: 'editor/images/toolbar/audience/status/footer/copy/onRemoveImage; value/options/target/people/actorIds/onToggleActor; id/name/description/members/onOpen; id/draft/onChange/people/onSave/onDelete/candidatesHeader/candidatesStatus/pending/copy'
  },
  {
    id: 'ui.spec.momentcard', title: 'MomentCard / author / trust / reaction / inline thread',
    category: 'identity', owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.momentcard',
    exports: ['MomentCard', 'MomentAuthor', 'MomentTrustMeta', 'MomentReactionBar', 'MomentCommentRow', 'MomentCommentComposer', 'ModuleGantry'],
    implementationRefs: ['packages/ui/composite/src/moments/moment-card.tsx', 'packages/ui/composite/src/moments/moment-comments.tsx', 'packages/ui/composite/src/frame/ModuleGantry.tsx', 'packages/ui/composite/src/moments/moments.css'],
    specimenRef: 'packages/prototypes/shared/ui-system/ElementSamples.tsx#MomentCardStage; north-star.suite.json moments-*',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx renderer' }],
    evidenceStatus: 'UNPROVEN', implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Feed/Identity/Resource owners provide text, canonical author, trust labels, resource and thread slots; commands never originate in UI.',
    anatomy: 'Author/menu/trust/notice/body/media/action/inline-thread/dialog slots; actions precede comments. Inline rows provide canonical avatar/author, text/time/actions, one nested reply block and owner composer slots.',
    statePolicy: 'Comments and per-kind reactions are consumer-controlled. UI never toggles business truth.',
    invalidCombinations: 'Fixture data or Native IO in UI; copied card anatomy; unknown/private plaintext rendered as verified public text.',
    lifecycleAndCleanup: 'Menus and reaction popovers release focus/listeners on dismiss/unmount; author forwards the original trigger ref. commentsOpen hides the retained owner slot; owner pauses reads. Row arrival retires after animation or a bounded fallback even while hidden.',
    accessibility: 'Named keyboard author/menu/reaction/comment actions, aria-pressed and expanded, localized copy, preserved origin focus.',
    variantAxes: ['embedded=true/false', 'comments=owner slot', 'execution=per-kind', 'resource=owner slot', 'scope=value/query/disabled', 'pickerLayout=pointer/touch'],
    geometryAndMotion: 'Confirmed glass 16×18 card inset, 48px author, 320-character expansion; wrapping reaction chips and one stable action row. Only explicitly new comment rows fade and move 4px within their own slot; reduced motion disables arrival.',
    extremeData: 'Long name/text/source, nine images, zero comments/reactions, pending and unavailable kind, narrow card.',
    publicContractFields: 'postId/copy/author/text/trust/notice/attachments/content/actions/comments/commentsOpen/dialogs/menuActions/embedded; reactionBar reactions/commentCount/commentsOpen/pickerOpen/onPickerOpenChange/pickerLayout/onToggleReaction/onToggleComments/trailingAction/status; commentId/avatar/author/content/time/actions/replies/composer/own/depth/highlighted/arrival/reaction(count,liked,label,pending,error,onActivate,retry(label,onActivate)); composer children/status/invalid; scope value/options/onChange/query/onQueryChange/copy/actionId/onAction/disabled'
  },
  {
    id: 'ui.spec.socialprofile', title: 'UserProfileHeader / StatGrid',
    category: 'identity', owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.socialprofile',
    exports: ['UserProfileHeader', 'StatGrid'],
    implementationRefs: ['packages/ui/composite/src/moments/moment-card.tsx', 'packages/ui/composite/src/moments/moments.css'],
    specimenRef: 'packages/prototypes/shared/ui-system/ElementSamples.tsx#SocialProfileStage; north-star.suite.json moments-self-profile-stats',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx renderer' }],
    evidenceStatus: 'UNPROVEN', implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Canonical Actor owner supplies identity, counts and actions; navigation and aggregate reads stay in Runtime.',
    anatomy: 'Avatar/name/station/bio/statistics/actions; separate controlled statistic grid.',
    statePolicy: 'Unknown counters use an explicit dash; self and availability supplied by owner; no fake relation or counter.',
    invalidCombinations: 'Transport handle as canonical name; guessed counters; self follow/block.',
    lifecycleAndCleanup: 'No request or retained business data in UI.',
    accessibility: 'Semantic profile section, readable labels/counts and named owner actions.',
    variantAxes: ['inline=true/false', 'isSelf=true/false', 'loading=true/false'],
    geometryAndMotion: '72px profile portrait or 36px inline; four statistics columns, two in a narrow Moments container.',
    extremeData: 'Long localized names/counter labels, unknown counts, unavailable actions.',
    publicContractFields: 'name/station/bio/avatar/tone/statistics/actions/isSelf/inline/loading/loadingLabel/refreshing'
  },
  {
    id: 'ui.spec.feedsortfloat', title: 'FeedSortFloat',
    category: 'identity', owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.feedsortfloat',
    exports: ['FeedSortFloat'],
    implementationRefs: ['packages/ui/composite/src/moments/feed-sort-float.tsx', 'packages/ui/composite/src/moments/moments.css'],
    specimenRef: 'packages/prototypes/shared/ui-system/ElementSamples.tsx#FeedSortStage; north-star.suite.json moments-feed-sort-morphs-to-top',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx renderer' }],
    evidenceStatus: 'UNPROVEN', implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Runtime owns reader order and data sorting; UI owns scroll affordance, width measurement and morph.',
    anatomy: 'Right-anchored capsule, one intrinsic grid stage, sorter/back-to-top layers.',
    statePolicy: 'Recent is consumer default; hot requires an explicit reader action; top role follows supplied scroll host.',
    invalidCombinations: 'Engagement default; page-owned width/morph; invisible incoming layer; measurement from animated clip.',
    lifecycleAndCleanup: 'Cancel animation frames, disconnect observer and remove scroll listener on unmount.',
    accessibility: 'Named segmented selection and back-to-top; reduced motion; hidden layer cannot receive input.',
    variantAxes: ['value=recent/hot', 'scrollRole=sort/top', 'copy=localized'],
    geometryAndMotion: '4px inset, 28px nonshrinking stage, 36px top tile; right edge remains anchored through morph.',
    extremeData: 'Long localized labels, narrow frame, fast scroll roundtrip, font/size replacement.',
    publicContractFields: 'value/onChange/scrollRef/copy'
  },
  {
    id: 'ui.spec.identitycard',
    title: 'IdentityCard / IdentityTrigger',
    category: 'identity',
    owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.identitycard',
    exports: ['IdentityCard', 'IdentityTrigger'],
    implementationRefs: ['packages/ui/composite/src/identity/identity-card.tsx', 'packages/ui/composite/src/identity/identity-card.css'],
    specimenRef: 'packages/prototypes/shared/ui-system/ElementSamples.tsx; north-star.suite.json moments-author-card-* and chat-message-avatar-identity-card',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx renderer' }],
    evidenceStatus: 'UNPROVEN',
    implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Identity/Relationship/Resource Owner supplies truth, actions and localized copy; UI owns presentation and popover lifetime.',
    anatomy: 'Avatar/name/station/bio/counts/recent moments/action slots; one semantic trigger and one popover.',
    statePolicy: 'Closed/open/closed; unknown relations supply no fake count or enabled command; pending follows owner execution.',
    invalidCombinations: 'Self follow/block; invented profile/relationship; duplicate app-owned card; native cache inside UI.',
    lifecycleAndCleanup: 'Popover dismisses before navigation and restores surviving origin; no persistent business state.',
    accessibility: 'Named semantic trigger; keyboard popover; action labels; Escape and focus return.',
    variantAxes: ['isSelf=true/false', 'resolved=true/false', 'placement=bottom/right/top', 'avatar=renderer-slot/fallback'],
    geometryAndMotion: 'Confirmed glass identity card: 264px, 44px avatar, up to three 72px recent tiles; responsive viewport bound.',
    extremeData: 'Long name/station, zero recent posts, missing profile, unavailable follow/block.',
    publicContractFields: 'copy/name/avatar/station/bio/followers/mutual/isSelf/resolved/moments/action callbacks/execution/availability'
  },
  {
    id: 'ui.spec.followbutton',
    title: 'FollowButton',
    category: 'identity',
    owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.followbutton',
    exports: ['FollowButton'],
    implementationRefs: ['packages/ui/composite/src/identity/identity-card.tsx'],
    specimenRef: 'packages/prototypes/shared/ui-system/ElementSamples.tsx#FollowButtonStage',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx renderer' }],
    evidenceStatus: 'UNPROVEN',
    implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Relationship Owner owns optimistic command, rollback, reconciliation and scope fencing.',
    anatomy: 'Toggle label/icon/execution; one action id.',
    statePolicy: 'Controlled following; UI does not acknowledge a server command or store a second relationship.',
    invalidCombinations: 'Self follow; unknown relation shown as known false; in-flight double activation.',
    lifecycleAndCleanup: 'No request, timer or business cache in UI.',
    accessibility: 'aria-pressed, named action, focusable disabled reason and pending state.',
    variantAxes: ['following=true/false', 'compact=true/false', 'execution=owner controlled'],
    geometryAndMotion: 'Existing Toggle geometry; label stays stable during execution.',
    extremeData: 'Long localized label, unavailable relation, failed command with retained state.',
    publicContractFields: 'actionId/following/label/compact/execution/availability/onActivate'
  },
  {
    id: 'ui.spec.imagegrid',
    title: 'ImageGrid / Lightbox',
    category: 'identity',
    owner: 'Client Platform / UI System',
    specRef: 'docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.imagegrid',
    exports: ['ImageGrid', 'Lightbox'],
    implementationRefs: ['packages/ui/web/src/image-grid.tsx', 'packages/ui/web/src/image-grid.css'],
    specimenRef: 'packages/prototypes/shared/ui-system/ElementSamples.tsx#ImageGridStage; north-star.suite.json moments-lightbox',
    platformSupport: [{ renderer: 'web', status: 'implemented' }, { renderer: 'lynx', status: 'unsupported', reason: 'No Lynx renderer' }],
    evidenceStatus: 'UNPROVEN',
    implementationStatus: 'PRESENTATION_IMPLEMENTED',
    ownerBoundary: 'Resource Owner resolves and authorizes bytes; UI renders bounded resources and owns the modal.',
    anatomy: 'Source-keyed grid cells, one Lightbox, image/count/previous/next/close.',
    statePolicy: 'Zero is absent; 1–9 bounded cells; selected source follows reorder and removal closes the viewer.',
    invalidCombinations: 'Raw native path resolution in UI; unauthorized bytes; stale selected index after source replacement.',
    lifecycleAndCleanup: 'Modal and keyboard listener released on close/unmount; no global cache or native request.',
    accessibility: 'Named image actions and alternatives; modal focus trap; Escape and scoped left/right arrows.',
    variantAxes: ['count=1..9', 'columns=1/2/3', 'resource=available/loading/failed/unavailable', 'renderer=Image/native resource adapter'],
    geometryAndMotion: 'Confirmed glass: 6px gaps; single 380px 16:10, two/four 430px two columns, remaining 520px three columns; 620px modal clamped by Dialog.',
    extremeData: 'Zero/nine images, narrow layout, missing or failed resources, reordered/removed selection.',
    publicContractFields: 'images/copy/renderImage/index/onIndexChange/onDismiss'
  },
  {
    "id": "ui.spec.button",
    "title": "Button / SplitButton",
    "category": "action",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/action.md#ui.spec.button",
    "exports": [
      "Button",
      "SplitButton"
    ],
    "implementationRefs": [
      "packages/ui/web/src/actions.tsx",
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/ButtonContractSpecimen.tsx (bound in FoundationSpecimens#ui.spec.button; probe suite tooling/scripts/ui-system/suites/button.suite.json)",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管激活和外观；Form、Messaging、Agent 与 Domain runtime 各自管校验、幂等和终态",
    "anatomy": "Label/Icon/ExecutionSlot 与唯一 control contour；SplitButton 的 Main/Menu 是两个具名触发区。",
    "statePolicy": "activate→pending→owner 确认 succeeded 或 failed；失败保留对象；retry 绑定业务恢复意图；stop 请求与 stopped 终态分开。详见 B01–B20。",
    "invalidCombinations": "href 与 action 混合、pressed 持久值、多个无关 primary、未具名 icon、pending 隐藏取消；完整反例见 B01–B20。",
    "lifecycleAndCleanup": "清理自身反馈 timer；卸载不冒充取消业务；identity 变化拒绝旧对象回调。",
    "accessibility": "Enter/Space 激活；IME 未结束不提交；单一焦点轮廓；触摸命中区不重叠；读屏具名动作和真实 pending。Split 菜单关闭返回菜单 trigger。",
    "variantAxes": [
      "emphasis=primary/secondary/quiet/inline；默认 secondary；主要承诺用 primary。",
      "behavior=action/submit/reset；默认 action；提交、恢复初值显式。",
      "tone=neutral/danger；默认 neutral；按实际影响选 danger。",
      "appearance=control/identity/composer；默认 control；identity 图像就是命中区，无二次边框、垫边或阴影；composer 将图标写作控件的角色传给同一个 Button renderer。",
      "execution=idle/pending/succeeded/failed/recovering；默认 idle，消费外部投影。",
      "Web contentAlign=center/start；默认 center；列表选择显式 start，alignment 由 UI Owner 绘制。"
    ],
    "geometryAndMotion": "24/28/30/32/34/36/40 既有视觉尺度按角色使用；圆角方形；fast 颜色反馈，pending 不换宽。",
    "extremeData": "超长本地化标签、批量对象数、零可提交内容、别端已处理与200%文本。",
    "publicContractFields": "actionId/label/behavior/emphasis/tone/density/appearance/availability/execution/onActivate；Web renderer 另有 contentAlign；Split 另有 defaultActionId/alternatives"
  },
  {
    "id": "ui.spec.actionicon",
    "title": "IconButton",
    "category": "action",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/action.md#ui.spec.actionicon",
    "exports": [
      "IconButton"
    ],
    "implementationRefs": [
      "packages/ui/web/src/actions.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#actionicon",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管具名激活；对象 action owner 执行命令",
    "anatomy": "Glyph/optionalHint/ExecutionSlot；IconButton 自身拥有 label、边界与焦点。",
    "statePolicy": "idle→pressed→pending→结果；menu-trigger 则 closed→open→closed；禁用原因不只在 Tooltip。",
    "invalidCombinations": "没有label、用选中背景冒充Toggle、仅hover可用、glyph点击与父行导航双触发。",
    "lifecycleAndCleanup": "反馈 timer与menu anchor卸载释放；虚拟行复用后 label与命令对象必须同时更新。",
    "accessibility": "Enter/Space 激活；菜单 ArrowDown 打开；触摸有可见入口；读屏 label 指定对象；glyph aria-hidden。",
    "variantAxes": [
      "density=inline/header；默认 inline；头部工具用 header。",
      "intent=command/menu-trigger；默认 command；触发菜单不同时执行命令。",
      "emphasis=quiet/secondary；默认 quiet；频繁关键承诺用文本 Button。",
      "Web appearance=composer；输入发送/停止消费 composer radius；compact 使用 44px 热区内的 28px 松绿发送标点，quiet 附件无常驻底板，其他图标动作不受影响。"
    ],
    "geometryAndMotion": "glyph16/18/20 按密度；外框24/36按角色；composer compact 44px热区、28px可见面、8px圆角，发送/停止使用accent/onAccent，小面积语义标点，disabled为中性；不采用圆形按钮；fast颜色变化。",
    "extremeData": "多个同行图标、长动作名称、触摸放大和无鼠标场景；仅 Tooltip 不算触摸说明。",
    "publicContractFields": "iconId/label/actionId/density/execution/availability/onActivate/optionalMenuId；Web renderer 另有 appearance=composer"
  },
  {
    "id": "ui.spec.actionicongroup",
    "title": "ActionGroup",
    "category": "action",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/action.md#ui.spec.actionicongroup",
    "exports": [
      "ActionGroup"
    ],
    "implementationRefs": [
      "packages/ui/web/src/actions.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#actionicongroup",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管组和溢出；Domain Owner 供竞争关系",
    "anatomy": "GroupLabel/ActionSlots/OverflowTrigger；子动作有各自命令与状态，组不是大按钮。",
    "statePolicy": "每项 pending 独立；同对象竞争动作由owner锁定；溢出迁移不丢菜单或焦点。",
    "invalidCombinations": "整个组onClick、不同对象动作混组、busy一项锁所有不相关动作、复制两套命令定义。",
    "lifecycleAndCleanup": "ResizeObserver与快捷键按scope释放；动作进入overflow后保持同actionId。",
    "accessibility": "inline顺序Tab；toolbar采用roving箭头/Home/End；触摸可发现所有命令；读屏组名与独立label。",
    "variantAxes": [
      "layout=inline/toolbar；默认 inline；多项键盘工具用 toolbar。",
      "overflow=wrap/menu；默认 wrap，空间不足按优先级进入 menu。",
      "ordering=semantic-priority；默认按任务频率，禁止按图标宽度重排。"
    ],
    "geometryAndMotion": "同轨高度、相同glyph基线；gap来自spacing；溢出测量不动画抖动。",
    "extremeData": "一项/零项/几十项、200%标签、窄面板；零项不留空操作轨。",
    "publicContractFields": "groupLabel/actions/actionPriority/layout/overflowPolicy"
  },
  {
    "id": "ui.spec.copybutton",
    "title": "CopyAction",
    "category": "action",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/action.md#ui.spec.copybutton",
    "exports": [
      "CopyButton"
    ],
    "implementationRefs": [
      "packages/ui/web/src/actions.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#copybutton",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管反馈；Clipboard adapter 管写入；Credential Owner 管秘密",
    "anatomy": "PayloadDescriptor/Trigger/ResultHint；敏感载荷由 SecretValue 授权，不呈现在隐藏DOM。",
    "statePolicy": "idle→copying→copied/denied/unavailable；成功以adapter返回为准；失败允许手动选择可公开内容。",
    "invalidCombinations": "await前显示已复制、复制过期秘密、错误把敏感值写进toast、空载荷伪成功。",
    "lifecycleAndCleanup": "取消成功提示timer；payload identity变化清旧结果；不缓存秘密到组件state/日志。",
    "accessibility": "Enter/Space复制；不强行覆盖原文字选区；触摸具名入口；polite播报一次结果。",
    "variantAxes": [
      "format=plain/code/reference；默认 plain，引用明确包含出处。",
      "sensitivity=ordinary/secret；默认 ordinary；secret走受限port。",
      "feedback=inline/toast；默认 inline，避免复制按钮宽度跳变。"
    ],
    "geometryAndMotion": "用IconButton或文本Button轮廓；success glyph不跳尺寸；fast提示，计时与动效分离。",
    "extremeData": "空内容、超长代码、无clipboard权限、富文本转纯文本、敏感载荷过期。",
    "publicContractFields": "payloadId/format/sensitivity/resolvePayload/clipboardPort/resultLabel"
  },
  {
    "id": "ui.spec.downloadbutton",
    "title": "DownloadAction",
    "category": "action",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/action.md#ui.spec.downloadbutton",
    "exports": [
      "DownloadButton"
    ],
    "implementationRefs": [
      "packages/ui/web/src/actions.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#downloadbutton",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Resource/Export Owner 管内容权限、取消与终态；UI只投影",
    "anatomy": "ResourceSummary/Trigger/Progress/Cancel/Failure；进度来自资源owner。",
    "statePolicy": "idle→preparing→transferring→handoff/confirmed-save；取消requested不等于cancelled；失败按准备/传输/保存分层。",
    "invalidCombinations": "浏览器启动即声称已写盘、重复点击多份export、无限retry、下载URL作为持久资源identity。",
    "lifecycleAndCleanup": "卸载释放受限资源handle；是否后台继续由owner决定；只清任务拥有的临时资源。",
    "accessibility": "具名下载和取消可键盘/触摸；进度节流播报；原入口焦点不因更新丢失。",
    "variantAxes": [
      "mode=save/export；默认 save；生成新文件用 export。",
      "Web appearance=inline/control；默认 inline；文件操作栏用 control，复用 quiet Button + download icon。",
      "progress=known/unknown；默认 unknown，已知总量才显示百分比。",
      "destination=browser/native；由platform能力注入，业务不传OS路径。"
    ],
    "geometryAndMotion": "Trigger按Button密度；真实Progress；不可测写盘不画100%完成动画。",
    "extremeData": "零字节、未知总量、重复文件名、过期URL、磁盘满和无保存权限。",
    "publicContractFields": "resourceId/exportIntent/progressView/destinationCapabilities/onSave/onCancel/onRetry; web source/filename/label/appearance/actionId/density/availability"
  },
  {
    "id": "ui.spec.confirmaction",
    "title": "ConfirmAction",
    "category": "action",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/action.md#ui.spec.confirmaction",
    "exports": [
      "ConfirmAction"
    ],
    "implementationRefs": [
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#confirmaction",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Domain Owner 定风险和补偿；UI Owner 管确认交互",
    "anatomy": "Trigger/ConsequenceSummary/Confirm/Cancel/optionalUndo；短确认不隐去对象。",
    "statePolicy": "idle→asking→executing→confirmed/failed；取消asking不提交；撤销有期限且须owner支持。",
    "invalidCombinations": "超时默认批准、只写确定、不可逆伪Undo、确认与实际目标集合不一致。",
    "lifecycleAndCleanup": "anchor失效关闭询问；提交后关闭不取消命令；undo计时用owner时间。",
    "accessibility": "焦点默认落安全选项；Escape取消询问；触摸不靠hover；读屏对象、影响和期限。",
    "variantAxes": [
      "risk=reversible/irreversible；默认 reversible；不可逆转ConfirmDialog。",
      "placement=anchored/dialog；默认 anchored；长范围或复杂后果用dialog。",
      "resolution=pending/confirmed/cancelled/expired；以owner为准。"
    ],
    "geometryAndMotion": "短浮层用Popover轮廓/normal；Confirm和Cancel同轨；danger依影响不依颜色喜好。",
    "extremeData": "对象已删除、权限变化、长名称、多对象数量与undo期限归零。",
    "publicContractFields": "actionId/targetSummary/consequence/reversibility/undoDeadline/onConfirm/onCancel"
  },
  {
    "id": "ui.spec.overflowtoolbar",
    "title": "OverflowToolbar",
    "category": "action",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/action.md#ui.spec.overflowtoolbar",
    "exports": [
      "OverflowToolbar"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#overflowtoolbar",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管布局；产品Owner定动作优先级",
    "anatomy": "VisibleActions/OverflowMenu；唯一actions模型同时驱动两处。",
    "statePolicy": "测量→分配→渲染；动作pending仍绑定原intent；菜单打开时重排保持稳定focused actionId。",
    "invalidCombinations": "通过CSS隐藏仍可聚焦、复制命令回调、把primary不可逆动作无说明藏入溢出。",
    "lifecycleAndCleanup": "释放ResizeObserver；窗口变化不重注册重复命令；unmount关闭所属menu。",
    "accessibility": "roving箭头导航；overflow Enter打开；触摸更多可见；读屏菜单和工具栏同一action名称。",
    "variantAxes": [
      "priority=required/frequent/secondary；默认 secondary；required先保留。",
      "layout=inline/toolbar；默认 toolbar。",
      "overflow=menu；宽度不够搬移低频动作，不缩小命中区。"
    ],
    "geometryAndMotion": "同轨高度与gap；Resize跟随无弹簧；不得把动作压成不可点细条。",
    "extremeData": "极窄只剩更多、全为required、超长标签、缩放200%、RTL。",
    "publicContractFields": "actions/priorities/minVisibleActions/availableWidth/overflowLabel"
  },
  {
    "id": "ui.spec.input",
    "title": "TextField / NumberField / PinField / PasswordField / TextArea",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.input",
    "exports": [
      "TextField",
      "PasswordField",
      "NumberField",
      "TextArea",
      "OTPField",
      "FieldFrame",
      "Field"
    ],
    "implementationRefs": [
      "packages/ui/web/src/fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#input",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管输入语义与FieldFrame；Form/Domain Owner 管draft、值有效性和提交",
    "anatomy": "FieldFrame统一Label/Prefix/Value/Suffix/Helper/Error；TextField、NumberField、PasswordField、PinField、TextArea独立值合同，共用frame。",
    "statePolicy": "edit产生dirty draft→validate→commit pending→saved/transportFailed；非法数值不提交；Pin验证失败保持可重输政策；secret显露由owner控制。",
    "invalidCombinations": "placeholder代label、Number用truthiness丢0、逐字符IME校验、密码进日志、PIN六个独立错误ring、readonly被禁用。",
    "lifecycleAndCleanup": "draft归Form/composer owner；debounce与验证请求可取消；切换账号清敏感值；旧校验不能覆盖新draft。",
    "accessibility": "Tab至语义输入；TextArea Enter换行，提交另有明确快捷键；Number箭头按step；PIN粘贴整串且Backspace连续；触摸inputMode匹配；读屏label/helper/error一次。",
    "variantAxes": [
      "kind=text/number/password/pin/multiline；必选，不用一个type万能接口。",
      "editing=editable/readOnly/disabled；默认 editable；readOnly允许阅读复制，disabled解释原因。",
      "commit=explicit/blur；默认 explicit，IME期间禁止提交。",
      "validation=untouched/checking/valid/invalid；默认 untouched，与transport分离。",
      "appearance=field/search；search共享主题accent焦点，reveal仅在原位展开时淡入；normal搜索外框与同密度IconButton共用control.normal高度，内层输入不叠加表单高度。",
      "TextField.framing=navigation 仅用于 search：28px 可见外框、至少44px真实输入命中范围；占位/输入显示同UI字体body14px/21px/400，与取消统一；原生16px输入仅缩放文字视口并补偿宽高，不缩放外框/图标/操作，不改变ref/选区/IME；替换同层tab不增厚、不改变顶部轨道。",
      "FieldFrame.appearance=composer；一个外框包含工具、embedded TextArea和发送；唯一焦点边界。外框半径可通过--pt-composer-frame-radius消费平台令牌，按钮半径独立。",
      "TextArea.autoGrow=false/true；true由控件测量内容与宽度，minimumRows/maximumRows控制展开和滚动。",
      "TextField/TextArea.framing=inline-edit；继承文字槽的字体、对齐与高度，不应用普通表单的最小高度；静止透明，聚焦共享圆角边框与ring；长草稿在槽内滚动；characterCount在右侧保留轨、仅聚焦显示，通过aria-describedby关联maxLength计数。"
    ],
    "geometryAndMotion": "同意图一个外框和focus ring；composer默认8px圆角、6px内距；Mobile多行外框消费composer.mobileRadius=16px，--pt-composer-frame-radius只改变外框，不改变内部按钮。embedded输入不画第二个边框或ring，发送保留primary语义；聊天文字通过--pt-textarea-padding消费composer.inputPadding（12px 16px 8px），游标通过--pt-textarea-caret-color消费accent，其他embedded输入保留默认留白；autoGrow以实际字体/内容/宽度计算行限，上下限服从控件最小高度，超限内部滚动；comfortable embedded输入至少44px触控高度；search原位160ms ease-out淡入，焦点32% accent边框、2px 9% accent光晕，140ms cubic-bezier(.22,1,.36,1)；减弱动效关闭动画和过渡；comfortable/触控输入16px防iOS缩放；不加位移动画。",
    "extremeData": "空与0、负数/指数/小数精度、中文IME、emoji组合字符、长URL、粘贴带空格、200%字；PIN长度不写死为6。",
    "publicContractFields": "各kind独立value类型；fieldId/label/draft/validation/readOnly；number有min/max/step/precision；pin有length/alphabet；onEdit/onCommit"
  },
  {
    "id": "ui.spec.autocomplete",
    "title": "Autocomplete",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.autocomplete",
    "exports": [
      "Autocomplete"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#autocomplete",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Query/Directory Owner 管候选授权与查询；UI管编辑与选择",
    "anatomy": "TextField/Listbox/ActiveOption/QueryStatus；自由文本与候选entity不混值。",
    "statePolicy": "typing→querying→suggestions/empty/failed；过期结果忽略；选中填值，是否提交按合同；查询失败允许自由文本或要求重查。",
    "invalidCombinations": "自由文本伪entity、第一项自动批准、旧结果盖新查询、只有鼠标可选。",
    "lifecycleAndCleanup": "取消旧query和debounce；dismiss不清typed draft；entity范围切换废弃旧候选。",
    "accessibility": "焦点保留input，Arrow移动候选、Enter选择、Escape关；IME不触发select；触摸点击候选；读屏expanded与数量。",
    "variantAxes": [
      "selection=free-text/entity；默认 free-text；实体提交必须选真实identity。",
      "source=local/remote；默认 local；远端需query identity。",
      "commit=submit/select；默认 submit；选建议与提交业务分开。"
    ],
    "geometryAndMotion": "FieldFrame唯一ring；候选等高轨道、身份副文；normal开合不影响输入跟手。",
    "extremeData": "同名实体、零建议、上万本地候选、过期请求逆序、长查询与空白。",
    "publicContractFields": "draft/queryId/sourcePort/options/selectionMode/selectedEntity/onEdit/onChoose/onSubmit"
  },
  {
    "id": "ui.spec.checkbox",
    "title": "Checkbox / CheckboxGroup",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.checkbox",
    "exports": [
      "Checkbox",
      "CheckboxGroup"
    ],
    "implementationRefs": [
      "packages/ui/web/src/selection.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#checkbox",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管三态；Form/Selection Owner 管集合范围",
    "anatomy": "Input/Label/Helper；Group有Legend，父级mixed只表示部分选择。",
    "statePolicy": "toggle改draft→Form提交；mixed激活默认选择全部，清空需再激活；远端失败按Form恢复，不自行显示保存成功。",
    "invalidCombinations": "mixed当第三个可提交布尔值、全选越权、Checkbox与链接同一次激活、未勾选条款默认同意。",
    "lifecycleAndCleanup": "选中集按stable value持有；过滤不默认清隐藏选择；scope变化由owner裁定。",
    "accessibility": "Space切换，Tab每个可操作项；label同命中区但不包独立链接；读屏checked/mixed和Legend。",
    "variantAxes": [
      "value=checked/unchecked/mixed；默认 unchecked；mixed仅聚合投影。",
      "mode=single/group/tree-summary；默认 single。",
      "commit=draft；默认进入表单草稿，立即设置优先Switch。"
    ],
    "geometryAndMotion": "方形check轮廓、check/mixed自有glyph；fast状态色；触摸外扩不跨相邻项。",
    "extremeData": "零项、部分禁用、全选受限、长条款、多行label和200%字。",
    "publicContractFields": "checked/valueSet/items/label/disabledReason/onDraftChange/groupLabel"
  },
  {
    "id": "ui.spec.radio",
    "title": "Radio / RadioGroup",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.radio",
    "exports": [
      "Radio",
      "RadioGroup"
    ],
    "implementationRefs": [
      "packages/ui/web/src/selection.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#radio",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner 管互斥选择；Domain/Form Owner管可选值",
    "anatomy": "GroupLegend/RadioItems/Descriptions；一个group拥有一个值。",
    "statePolicy": "选择替换draft值→显式提交；required未选为未完成，不自动选高风险授权。",
    "invalidCombinations": "多个checked、用颜色区分无语义、disabled选项被默认提交、选项移除静默换值。",
    "lifecycleAndCleanup": "stable values；候选更新保留仍有效选择，无效交owner提示而非选第一项。",
    "accessibility": "Tab入组、箭头选下一项、Space选当前；disabled不参与选择；触摸label可点；读屏group与checked。",
    "variantAxes": [
      "selection=required/optional；默认 required；可空时提供明确“无”选项或清空。",
      "layout=stack/inline；默认 stack，短选项可inline。",
      "presentation=plain/descriptive；默认 plain，复杂权限用描述。"
    ],
    "geometryAndMotion": "Radio识别圆点属输入语义，不能推广圆形IconButton；同描述轨道；fast颜色。",
    "extremeData": "单项、全禁用、长描述、已选项被删除、RTL箭头方向。",
    "publicContractFields": "value/options/required/groupLabel/onDraftChange/disabledReasons"
  },
  {
    "id": "ui.spec.switch",
    "title": "Switch",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.switch",
    "exports": [
      "Switch"
    ],
    "implementationRefs": [
      "packages/ui/web/src/selection.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#switch",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Settings Owner 管持久值与乐观回滚；UI Owner管switch",
    "anatomy": "Label/Description/Switch/SaveStatus；label说明设置本身，不随值换成两个命令。",
    "statePolicy": "on/off→pending desired value→owner confirmed/failed rollback；pending不等于禁用原因，竞争toggle按owner政策。",
    "invalidCombinations": "乐观值当确认值、失败不rollback、Switch等待大表单提交、label只写开/关。",
    "lifecycleAndCleanup": "pending意图由设置runtime持有；组件卸载不撤销保存；旧账号回调丢弃。",
    "accessibility": "Space切换；焦点保持；触摸整体label命中；读屏switch checked及保存失败，不仅颜色。",
    "variantAxes": [
      "commit=immediate；固定，统一提交表单用Checkbox。",
      "execution=idle/pending/failed；默认 idle。",
      "availability=editable/locked；默认 editable，locked有原因。"
    ],
    "geometryAndMotion": "intrinsic 36×20 track / 16 thumb，在 stretch 父容器内保持尺寸不拉伸；on 用角色墨色 token（--pt-switch-on，皮肤可覆写，默认 primary 中性墨），色相只留给语义事实；surface-out 140ms thumb 位移，reduced 静态；按钮为透明命中盒、track span 承载视觉 pill，coarse pointer 下命中盒放大到 44×44，视觉轨道几何不变。",
    "extremeData": "远端旧值、极慢保存、离线、连续点击、账号切换与受策略锁定。",
    "publicContractFields": "settingId/confirmedValue/desiredValue/execution/lockedReason/onToggle"
  },
  {
    "id": "ui.spec.select",
    "title": "Select / MultiSelect",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.select",
    "exports": [
      "Select"
    ],
    "implementationRefs": [
      "packages/ui/web/src/selection.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#select",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Directory/Model/Form Owner供真实候选和权限；UI管选择投影",
    "anatomy": "FieldFrame/ValueSummary/Trigger/Listbox/QueryStatus；ValueSummary 占剩余宽度并截断，展开箭头固定在触发器 trailing slot；可清空时，独立具名图标位于框内箭头前，菜单不含清空行；选项文字起边一致、勾号占固定末边槽。",
    "statePolicy": "closed→open→querying/options/failed→choose→draft；multi选择不每次关闭；失效已选值保留可读信息并要求修正。",
    "invalidCombinations": "自由文本当合法ID、多选截断无数量、菜单关闭自动保存、加载时清空既有选择。",
    "lifecycleAndCleanup": "query取消、选中按stableID；dataset切换不把旧ID解释为新对象；关闭不清已选draft。",
    "accessibility": "具名field传给实际combobox、listbox与搜索框；Arrow/Enter选择、Escape返回trigger；输入搜索用activedescendant；chip Backspace先定位再删除；触摸sheet适配；读屏value/数量/原因。",
    "variantAxes": [
      "selection=single/multiple；默认 single；多值明确MultiSelect合同。",
      "appearance=field/ghost；默认 field（描边输入框，用于真实表单）；ghost 用于扁平设置行——静止透明无边框，仅 hover/open 起 neutral well，30 高，不制造 SaaS 输入框。",
      "search=none/local/remote；默认 none，小集合优先Radio。",
      "clear=allowed/required；默认 required，清空不造未知值。",
      "commit=choose/draft；默认 draft，由Form决定提交。"
    ],
    "geometryAndMotion": "field 填满字段轨；ghost 保留所在行分配宽度、静止无框、open 起 well；Button 内部 content 槽填满，caption 靠起边、chevron 固定末边，长值省略且 title 可读全文；清空图标与箭头垂直居中，禁用不可激活，无值隐藏；菜单继承触发器字体与密度，采用不透明 reading 表面（缺省回退 surface），surface-in 且收在 anchor 裁剪框内。",
    "extremeData": "同名、无项、上万项虚拟、已选不可见、全部选中、长chip与RTL。",
    "publicContractFields": "valueId/valueIds/options/appearance/queryPort/clearPolicy/clearable/clearLabel/selectionMode/onChoose/onRemove"
  },
  {
    "id": "ui.spec.searchbar",
    "title": "SearchField",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.searchbar",
    "exports": [
      "SearchField"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#searchbar",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Query Owner管数据和范围；UI Owner管查询编辑",
    "anatomy": "QueryInput/Scope/Clear/SubmitOrCancel/QueryStatus；scope与关键词合成一个查询意图。",
    "statePolicy": "draft→composition end→querying→results/empty/failed；新queryId覆盖旧查询；clear和cancel不是同一动作。",
    "invalidCombinations": "清空即退页、旧请求覆盖结果、断网显示无结果、IME Enter提交半句。",
    "lifecycleAndCleanup": "debounce/query observer释放；返回页面恢复query和scroll由Page owner负责。",
    "accessibility": "Enter仅submit模式提交；Escape先关建议再退出；清空保留input焦点；触摸键盘search；读屏查询范围和结果摘要。",
    "variantAxes": [
      "mode=live/submit；默认 submit；小列表本地筛选用live。",
      "scope=local/global/entity；显式供label。",
      "resultPolicy=replace/retain-stale；默认 retain-stale并标旧结果。"
    ],
    "geometryAndMotion": "FieldFrame含search glyph、清空和status；忙碌不挤短输入；不对每键做动效。",
    "extremeData": "空查询、拼音IME、长关键词、反复相同词、无结果与断网不同。",
    "publicContractFields": "query/scope/mode/queryId/resultStatus/onQueryChange/onSubmit/onClear/onCancel"
  },
  {
    "id": "ui.spec.form",
    "title": "Form / Field / FieldGroup",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.form",
    "exports": [
      "Form",
      "FormField",
      "FormGroup",
      "FormFooter",
      "useFormController"
    ],
    "implementationRefs": [
      "packages/ui/web/src/form.tsx",
      "packages/ui/web/src/fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#form",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Form/Draft Owner管聚合、校验和提交；FieldFrame语义归UI",
    "anatomy": "FormTitle/FieldGroups/FieldFrame/ErrorSummary/Submit/Cancel；父Form只聚合，字段拥有本地错误ring。",
    "statePolicy": "pristine→dirty→validating→submitting→saved/field-invalid/transport-failed；校验与写入失败分离；dirty退出明确保存/丢弃/继续。",
    "invalidCombinations": "保存先清draft、每字段单独重复提交、隐藏错误无路径、schema错误当网络错误。",
    "lifecycleAndCleanup": "draft和保存归runtime；关闭不擅自终止保存；异步校验按field revision取消旧结果。",
    "accessibility": "submit Enter有明确submitter且IME保护；错误摘要链接首错误；Tab按视觉顺序；触摸键盘不挡footer；reader关联label/error。",
    "variantAxes": [
      "save=explicit/immediate-group；默认 explicit；即时设置拆SettingRow。",
      "validation=local/remote；默认 local，远端有checking。",
      "close=clean/dirty/pending；由draft事实判定。"
    ],
    "geometryAndMotion": "组标题/字段/页脚共享轨道；一个意图一个frame；错误不改变相邻control高度基线；动效只用于局部反馈。",
    "extremeData": "长表单、隐藏字段错误、部分权限、动态字段移除、重复提交和服务器值冲突。",
    "publicContractFields": "draft/initialSnapshot/fields/validationSummary/saveView/onEdit/onSubmit/onRequestClose"
  },
  {
    "id": "ui.spec.editabletext",
    "title": "InlineEdit",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.editabletext",
    "exports": [
      "InlineEdit"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#editabletext",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Entity/Draft Owner 管版本与保存；UI管读写切换",
    "anatomy": "ReadValue/EditTrigger/TextField/Save/Cancel/InlineStatus。",
    "statePolicy": "reading→editing dirty→saving→reading/failed；Escape恢复旧值；失败停在editing并保留draft。",
    "invalidCombinations": "blur无条件丢草稿、双击唯一入口、远端未保存就退出、行导航与编辑同触发。",
    "lifecycleAndCleanup": "保存callback绑定entity与revision；列表虚拟回收不得丢draft，由owner保存。",
    "accessibility": "编辑按钮可Tab/Enter；进入选定文本；IME Enter不保存；触摸可见编辑；读屏编辑状态与错误。",
    "variantAxes": [
      "commit=enter/explicit/blur；默认 enter；blur需无损退出政策。",
      "layout=single/multiline；默认 single，长内容用Editor。",
      "activation=button/double-click；默认 button，double-click仅补充。"
    ],
    "geometryAndMotion": "读写同轨宽度，frame不挤跳行；成功无整行缩放。",
    "extremeData": "空名、超长、重名、对象被删、另一端改名。",
    "publicContractFields": "entityId/value/draft/commitPolicy/editState/onEdit/onSave/onCancel"
  },
  {
    "id": "ui.spec.colorpicker",
    "title": "ColorPicker",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.colorpicker",
    "exports": [
      "ColorPicker"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#colorpicker",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Module Owner准许自定义范围；UI Owner管颜色输入",
    "anatomy": "FieldLabel/SaturationValue/Hue/Alpha/TextValue/Preview/Validation；Preview不单独提交。",
    "statePolicy": "drag/text-edit→valid draft→commit；非法字符串保留用于修正，不直接变黑色；远端失败保留选择。",
    "invalidCombinations": "色板改变全局品牌、非法值静默归零、只靠色面鼠标操作、alpha不支持仍可调。",
    "lifecycleAndCleanup": "drag capture释放；预览临时token在取消时恢复；主题scope不泄漏。",
    "accessibility": "色面有箭头替代及数值输入；触摸拖动不抢页面滚动；读屏数值和颜色名辅助，不只读hex。",
    "variantAxes": [
      "format=hex/rgb/hsl；默认 hex；转换显示不丢精度。",
      "alpha=opaque/allowed；默认 opaque，透明仅特定场景。",
      "commit=draft/explicit；默认 draft。"
    ],
    "geometryAndMotion": "色面与滑条有独立语义焦点；跟手0ms；合法值才更新preview；不覆写品牌token。",
    "extremeData": "纯黑白、透明0、颜色空间转换、粘贴大小写/短hex、色弱。",
    "publicContractFields": "colorValue/format/alphaPolicy/onDraft/onCommit/onCancel/validation"
  },
  {
    "id": "ui.spec.colorswatches",
    "title": "ColorSwatches",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.colorswatches",
    "exports": [
      "ColorSwatches"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#colorswatches",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Asset/UI Owner管色板；Module Owner管可选范围",
    "anatomy": "GroupLabel/NamedSwatches/SelectedMarker/optionalCustomEntry。",
    "statePolicy": "选色改draft→owner提交；palette更新若旧色缺失保留自定义已选说明。",
    "invalidCombinations": "色名仅tooltip、未注册品牌颜色、用背景色当唯一selected。",
    "lifecycleAndCleanup": "palette scope按模块；不持久复制全局token；卸载无网络责任。",
    "accessibility": "单选roving箭头；Space选；触摸命中；reader读名称和选中；高对比保留check。",
    "variantAxes": [
      "selection=single/read-only；默认 single。",
      "palette=semantic/approved-custom；默认 semantic，集合由owner供。",
      "display=name+color；固定，不纯颜色。"
    ],
    "geometryAndMotion": "统一方形swatch，选中轮廓与颜色对比；fast marker更新。",
    "extremeData": "同色不同语义、零色板、旧色缺失、暗色不可辨和200%名称。",
    "publicContractFields": "paletteId/items/value/onChoose/customEntryPolicy"
  },
  {
    "id": "ui.spec.datepicker",
    "title": "DateField / DateRangeField",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.datepicker",
    "exports": [
      "DateField",
      "DateRangeField",
      "DateTimeField",
      "DateTimeRangeField"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#datepicker",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "DateTime/Form Owner管日期与时间语义；UI管日历导航",
    "anatomy": "FieldFrame/DateText/CalendarTrigger/MonthNav/DayGrid/RangeSummary；date-only与instant分开。",
    "statePolicy": "edit/open→partial range→valid selection→draft；end早于start显示错误或明确交换提案，不静默改日；远端保存归Form。",
    "invalidCombinations": "date-only转UTC导致偏日、范围半值提交、不可选只灰无原因、用本地时间推断远端期限。",
    "lifecycleAndCleanup": "日历关闭保留partial draft政策；当前日期时钟从owner注入；禁止用动画时间判到期。",
    "accessibility": "日历箭头/Home/End/PageUp/Down；Escape回field；触摸日期命中；reader读完整日期/不可选原因；文本可直接输入。",
    "variantAxes": [
      "value=date-only/range；默认 date-only；instant需TimeField和时区。",
      "range=inclusive/exclusive-end；默认 inclusive，查询口转换由owner。",
      "entry=text/calendar；默认二者等价。",
      "restriction=min-max/disabled-dates；显式，不能只有灰色。"
    ],
    "geometryAndMotion": "月份标题与weekday共享7列轨；日期selected与today分开；月份切换normal，不误当保存。",
    "extremeData": "闰年、跨年、DST边界、空端点、时区变更、locale日期顺序。",
    "publicContractFields": "dateValue/rangeValue/calendarSystem/locale/restrictions/rangeBoundaryPolicy/onDraft"
  },
  {
    "id": "ui.spec.timefield",
    "title": "TimeField",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.timefield",
    "exports": [
      "TimeField"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#timefield",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "DateTime Owner管时区与范围；UI管时间输入",
    "anatomy": "FieldFrame/Hour/Minute/optionalSecond/ZoneSummary/Validation；时段范围有Start/End。",
    "statePolicy": "partial input→valid time→draft→commit；缺AM/PM不成完整值；DST冲突由DateTime owner回传选择。",
    "invalidCombinations": "time-only默认UTC、跨午夜当负时长、缺AMPM猜测、系统timezone变化静默改已选。",
    "lifecycleAndCleanup": "zone变化由owner重新解释而非控件换UTC；旧校验按revision丢弃。",
    "accessibility": "可整串输入；箭头按精度；Tab分段但父frame单ring；触摸时间键盘；reader单位与时区。",
    "variantAxes": [
      "value=time-only/instant-context/range；默认 time-only；instant需日期和zone。",
      "precision=minute/second；默认 minute。",
      "clock=12h/24h；locale决定展示，内部值不歧义。"
    ],
    "geometryAndMotion": "各段同基线，冒号装饰隐藏读屏；不让滚轮误改聚焦值；拖动跟手无easing。",
    "extremeData": "00:00、23:59、跨午夜范围、12h午/午夜、DST跳时/重复时、秒精度。",
    "publicContractFields": "localTime/precision/clock/zoneContext/dateContext/rangePolicy/onDraft"
  },
  {
    "id": "ui.spec.hotkeyinput",
    "title": "ShortcutField",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.hotkeyinput",
    "exports": [
      "ShortcutField"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#hotkeyinput",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Command Registry/Platform Owner管冲突；UI管录入",
    "anatomy": "CommandLabel/CaptureTrigger/ChordPreview/Conflict/Reset/Clear。",
    "statePolicy": "idle→recording→candidate→checking→valid/conflict→save；Escape取消录制；modifier-only未完成。",
    "invalidCombinations": "录制触发真实命令、静默覆盖别人绑定、禁用Escape退出、把展示⌘字符串当keyCode。",
    "lifecycleAndCleanup": "录制监听立即释放；保存后仅Command Registry注册，不在控件重复绑定。",
    "accessibility": "进入录制后拦截限定scope命令；Escape退出；触摸提供选择预设；reader逐键名与冲突命令。",
    "variantAxes": [
      "scope=global/window/editor；必选。",
      "capture=single-chord/sequence；默认 single-chord。",
      "reserved=reject；固定，由platform清单判断。"
    ],
    "geometryAndMotion": "keycaps沿ShortcutHint；焦点在capture owner；录制不闪烁。",
    "extremeData": "OS保留键、布局不同、Cmd/Ctrl映射、辅助技术快捷键、重复序列和纯修饰。",
    "publicContractFields": "commandId/scope/chord/platformPolicy/conflictPort/onCandidate/onSave/onReset"
  },
  {
    "id": "ui.spec.imageselect",
    "title": "ImageChoice",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.imageselect",
    "exports": [
      "ImageChoice"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#imageselect",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Asset/Module Owner管集合；UI管图像选择",
    "anatomy": "GroupLabel/ImageTiles/Caption/SelectionMarker/ResourceStatus。",
    "statePolicy": "选择assetId→draft；加载失败不清选择identity；提交按owner验证资源可用。",
    "invalidCombinations": "用src当对象ID、未加载等于不可选无说明、整tile链接又勾选、裁切隐藏关键内容。",
    "lifecycleAndCleanup": "resolver handle释放；选择按stableID不按index；返回保留draft。",
    "accessibility": "单选roving，多选按checkbox；触摸点tile不双触发；reader图名/选中/不可用原因。",
    "variantAxes": [
      "selection=single/multiple；默认 single。",
      "availability=ready/loading/failed；每asset独立。",
      "fit=cover/contain；默认 contain，截裁需preview清楚。"
    ],
    "geometryAndMotion": "固定ratio格子避免图片迟到跳位；marker与边界不只色；加载无自播放。",
    "extremeData": "同图异ID、缺图、极端宽高、超长说明、选择图被删除。",
    "publicContractFields": "options/assetIds/selectionMode/fitPolicy/resourceViews/onChoose"
  },
  {
    "id": "ui.spec.rate",
    "title": "Rating",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.rate",
    "exports": [
      "Rating"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#rate",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Feedback/Metric Owner管量尺和保存；UI管评分交互",
    "anatomy": "ScaleLabel/RatingItems/ValueText/optionalClear；量尺语义必须说明。",
    "statePolicy": "preview hover不提交→choose draft→owner save；失败恢复确认值或留待重试draft，需声明。",
    "invalidCombinations": "0当空、半分仅鼠标、同星数不同量尺不解释、只读星仍按钮。",
    "lifecycleAndCleanup": "hover清理；量尺变化旧值不可偷映射；保存归Feedback owner。",
    "accessibility": "箭头步进、Home/End至界值；触摸点选；reader读“3/5，含义”；只读不进Tab。",
    "variantAxes": [
      "mode=editable/read-only；默认 read-only。",
      "precision=whole/half；默认 whole，半分有读屏支持。",
      "scale=declared min/max/labels；无量尺不渲染可评分。"
    ],
    "geometryAndMotion": "星形只是rating专用glyph；选中有数值；fast预览，reduced静态。",
    "extremeData": "0分与未评分、半分、最大变更、无权限和长尺度描述。",
    "publicContractFields": "value/scale/precision/mode/labels/onDraft/onCommit"
  },
  {
    "id": "ui.spec.segmented",
    "title": "SegmentedControl",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.segmented",
    "exports": [
      "Segmented"
    ],
    "implementationRefs": [
      "packages/ui/web/src/selection.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#segmented",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Page/Query Owner管模式和数据；UI管单选指示",
    "anatomy": "GroupLabel/Segments/SelectedIndicator；视图值与draft筛选值明确。",
    "statePolicy": "选择模式→view更新或filter draft；数据未到显示新模式loading，不混旧数据；失败可回原模式。",
    "invalidCombinations": "多选伪segment、立即远端重操作却无pending、只有图标无label、切换默认销毁草稿。",
    "lifecycleAndCleanup": "view state归Page owner；面板生命周期不由Segmented私自unmount。",
    "accessibility": "单Tab入组，左右箭头/Home/End；manual Enter提交；触摸segment；reader选中模式。",
    "variantAxes": [
      "purpose=view/filter；默认 view；完整页面内容用Tabs。",
      "appearance=control/navigation；navigation 使用 compact 可见选项和 comfortable 触控盒：28px 选中面、36px 岛、44px 触控盒；高度不随 coarse pointer 放大。",
      "activation=automatic/manual；默认 automatic仅本地轻视图。",
      "selection=single；固定，格式多选用ToggleGroup。",
      "overflow=wrap/scrollable；默认 wrap；scrollable 为单行灵动岛：永不换行、组内横滚、滚动条隐形、选中项自动入画，挤压时平级元素相对位置不变。"
    ],
    "geometryAndMotion": "等高轨道，long label可自适应非机械等宽；normal指示；reduced instant。",
    "extremeData": "一项/多于舒适容量、全禁用、长语言、RTL；过多值用Select（wrap）或 scrollable 岛（必须保序的同级范围切换）。",
    "publicContractFields": "value/items/purpose/activation/onChange/contentStatus"
  },
  {
    "id": "ui.spec.slider",
    "title": "Slider / SliderField",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.slider",
    "exports": [
      "Slider"
    ],
    "implementationRefs": [
      "packages/ui/web/src/selection.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#slider",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Value/Media Owner管提交；UI管范围编辑",
    "anatomy": "Label/Track/Thumb/ValueLabel/optionalNumberField；Range有两个具名Thumb。",
    "statePolicy": "pointer/key edit→draft→release commit→confirmed/failed；低/高不可无政策交叉；精确值通过NumberField。",
    "invalidCombinations": "float累积漂移、两个thumb无名字、拖动每帧网络、越界无原因、视觉宽度当业务值。",
    "lifecycleAndCleanup": "pointercapture/unmount释放；旧保存不覆盖新drag；未commit draft归owner。",
    "accessibility": "箭头按step、Page按大步、Home/End；双thumb按名字Tab；触摸capture且滚动冲突处理；reader值/单位/范围。",
    "variantAxes": [
      "range=single/interval；默认 single。",
      "step=continuous/discrete；默认 discrete，step必供。",
      "commit=live/release；默认 release，昂贵远端不每像素提交。"
    ],
    "geometryAndMotion": "跟手0ms；thumb目标可外扩；track不只色；normal仅放手落位。",
    "extremeData": "min=max、0/负数、极小step精度、两个thumb重合、RTL和放大。",
    "publicContractFields": "value/range/min/max/step/unit/commitPolicy/onDraft/onCommit"
  },
  {
    "id": "ui.spec.togglegroup",
    "title": "ToggleButton / ToggleGroup",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.togglegroup",
    "exports": [
      "Toggle",
      "ToggleGroup"
    ],
    "implementationRefs": [
      "packages/ui/web/src/actions.tsx",
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#togglegroup",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Editor/Filter Owner管选择；UI管pressed",
    "anatomy": "GroupLabel/ToggleButtons/PressedState；每button表持久选择而非命令pending。",
    "statePolicy": "press切valueSet→owner确认；单选不保持两个pressed；mixed编辑选区可显示indeterminate但不是新值。",
    "invalidCombinations": "点击当submit、pressed只靠色、radio约束与多值冲突、选区变化仍保留旧格式。",
    "lifecycleAndCleanup": "编辑选区变化更新pressed投影；组件不自己持另一个格式Store。",
    "accessibility": "toolbar箭头或普通Tab按layout；Space切换；reader aria-pressed；触摸可见选中标记。",
    "variantAxes": [
      "selection=single/multiple；默认 multiple，格式可组合。",
      "empty=allowed/required；默认 allowed。",
      "scope=editor/filter/tool-mode；必选以解释状态。"
    ],
    "geometryAndMotion": "沿Button quiet轮廓，pressed有持久边界；fast颜色、无弹簧。",
    "extremeData": "选区混合格式、全禁用、模式失效、RTL与长label。",
    "publicContractFields": "values/items/selectionMode/emptyPolicy/selectionProjection/onToggle"
  },
  {
    "id": "ui.spec.sortablelist",
    "title": "ReorderableList",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.sortablelist",
    "exports": [
      "ReorderableList"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx",
      "packages/ui/web/src/reorderable.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#sortablelist",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Order/Domain Owner管顺序与冲突；UI管重排交互",
    "anatomy": "Items/DragHandles/DropIndicator/MoveUpDown/SaveStatus；item stableID不变。",
    "statePolicy": "idle→dragging/reordering→draft order→saving→confirmed/failed；失败回确认顺序或保留待保存并说明。",
    "invalidCombinations": "数组index作key、只有鼠标可拖、过滤子集覆盖全顺序、跨授权组搬移。",
    "lifecycleAndCleanup": "释放capture/drag listeners；拖动期间数据更新由owner reconcile；unmount不丢顺序草稿。",
    "accessibility": "具名上移/下移和键盘抓取/放下；Escape取消；触摸handle有滚动阈值；reader播报位置“2/5”。",
    "variantAxes": [
      "ordering=local-draft/persisted；默认 local-draft。",
      "activation=handle/long-press；默认handle，long-press用于无行内输入的移动列表，400ms静止后抓取，提前移动8px让出滚动。",
      "constraints=free/group-bound；默认 group-bound有声明。",
      "appearance=list/content；默认list，content将完整行的几何与反馈交给共享展示组合。"
    ],
    "geometryAndMotion": "拖动跟手0ms，落位normal；保留行高度placeholder；抓取行显示2px松绿虚线内轮廓；content模式不叠加行内距、行间距或hover底板，由完整共享行组合控制，键盘handle与上移下移仍可达。",
    "extremeData": "零/一项、上千项、固定项、过滤排序、跨组限制和保存冲突。",
    "publicContractFields": "Web: items/itemKey/itemLabel/renderItem/renderActions/onOrderChange/label/density(comfortable|compact)/appearance(list|content)/activation(handle|long-press)/disabledReason/labels；long-press只提交本列表内落点，越界或取消恢复，动作槽位与data-reorder-ignore不触发拖动；handle保留键盘预览及具名上移/下移。提交完整稳定ID排列，owner再次校验当前分组。原多平台提案: items/orderIds/constraints/onDraftReorder/onCommitOrder/onCancel"
  },
  {
    "id": "ui.spec.upload",
    "title": "FilePicker / FileDropzone",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.upload",
    "exports": [
      "FilePicker",
      "FileDropzone"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#upload",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Platform File port管选择；Resource Owner管权限与上传；UI管投放",
    "anatomy": "FilePickerTrigger/Dropzone/AcceptedPolicy/SelectedFiles/Validation；上传执行由Attachment Owner。",
    "statePolicy": "choose→local validation→accepted/rejected→resource transfer；单文件拒绝不抹成功选项；取消picker不报失败。",
    "invalidCombinations": "accept当安全审计、选择即声称上传完成、文件名作ID、拒绝一项清全部。",
    "lifecycleAndCleanup": "drop/paste listeners按scope释放；objectURL与临时handle由resource finalizer；页面退出保留owner上传。",
    "accessibility": "按钮Enter打开系统picker；dropzone有点击等价入口；触摸picker；reader逐项接受/拒绝与限制。",
    "variantAxes": [
      "source=picker/drop/paste；默认 picker，其他为等价入口。",
      "selection=single/multiple；默认 multiple。",
      "validation=type/size/count；明确实际限制，accept不是安全校验。"
    ],
    "geometryAndMotion": "虚线边界只说明投放任务；drag-over有文字；不得把整个页面变dropzone；fast高亮。",
    "extremeData": "目录、零字节、重复文件、大文件、MIME不一致、权限和取消。",
    "publicContractFields": "selectionPort/acceptPolicy/maxBytes/maxCount/selectedViews/onAccept/onReject"
  },
  {
    "id": "ui.spec.editorslashmenu",
    "title": "SlashCommandMenu",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.editorslashmenu",
    "exports": [
      "SlashCommandMenu"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#editorslashmenu",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Editor Owner管transaction；Command Owner管真实执行",
    "anatomy": "QueryToken/Anchor/Listbox/CommandDescription；仅匹配editor认可的slash上下文。",
    "statePolicy": "slash context→query→候选→选择→editor transaction；命令失败保留文档，不能先删slash再丢命令。",
    "invalidCombinations": "代码中每slash开菜单、普通文本吞掉、命令绕审批、旧bookmark写错位置。",
    "lifecycleAndCleanup": "selection bookmark按doc revision重验证；query取消；unmount清anchor listener。",
    "accessibility": "input保留焦点，Arrow/Enter选、Escape回原文本；IME不选；触摸候选；reader读插入或执行。",
    "variantAxes": [
      "operation=insert/command；默认 insert。",
      "scope=block/inline；默认 block，由editor供上下文。",
      "filter=local/async；默认 local。"
    ],
    "geometryAndMotion": "anchor跟光标，collision修正；normal浮层；候选description不挤行轨。",
    "extremeData": "代码块内slash、选区、slash中段、长文滚动、候选变化和权限禁用。",
    "publicContractFields": "editorContext/query/options/operation/selectionBookmark/onChoose"
  },
  {
    "id": "ui.spec.emojipicker",
    "title": "EmojiPicker",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.emojipicker",
    "exports": [
      "EmojiPicker"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#emojipicker",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Editor/Reaction Owner管语义；Asset Owner管合法emoji",
    "anatomy": "Search/CategoryNav/Grid/Recent/SkinTone/ChosenSummary。",
    "statePolicy": "open→search/browse→choose→insert或reaction intent；后者pending真实；无结果与资源失败分开。",
    "invalidCombinations": "插入即发送、未批准custom、字符长度当emoji数量、仅hover名称。",
    "lifecycleAndCleanup": "recent本地按账号scope；资源handle释放；选中不自动发送消息。",
    "accessibility": "grid箭头/Home/End，输入Tab可达；Escape回trigger；触摸搜索和格子；reader短名称而非只字形。",
    "variantAxes": [
      "purpose=insert/reaction；默认 insert；reaction受业务集合限制。",
      "source=unicode/approved-custom；默认 unicode。",
      "skinTone=default/selected；默认 default，持久偏好本地。",
      "presentation=list/palette；默认 list；palette用44px格子，短名称可访问，recent由actor-scope owner提供。"
    ],
    "geometryAndMotion": "网格固定命中区，glyph可文本后备；无hover放大；recent与category不跳。",
    "extremeData": "ZWJ组合、肤色、旗帜、平台缺字、搜索多语言、禁用custom和巨大emoji集。",
    "publicContractFields": "purpose/allowedEmojiIds/query/recentIds/skinTone/onChoose/resourcePort"
  },
  {
    "id": "ui.spec.mentionpicker",
    "title": "MentionPicker",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.mentionpicker",
    "exports": [
      "MentionPicker"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#mentionpicker",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Directory/Auth Owner管候选；Editor Owner管引用；Messaging管受众",
    "anatomy": "MentionToken/Query/Listbox/IdentityMeta/Scope；结果必须是授权entity reference。",
    "statePolicy": "@context→query→resolve candidates→choose→editor reference；无权限/不存在与查询失败分开。",
    "invalidCombinations": "字符串当actorID、默认跨站搜索、透露无权候选、过期bookmark插错位置。",
    "lifecycleAndCleanup": "query/anchor清理；reference由editor保存稳定ID；发送时业务再验证受众权限。",
    "accessibility": "input保持焦点，Arrow/Enter选择，Escape留原文本；IME保护；触摸同名可辨；reader身份来源和类型。",
    "variantAxes": [
      "entity=person/agent/file；context明确允许集合。",
      "lookup=local/remote；默认 local，remote有queryId。",
      "insertion=structured-reference；固定，不仅展示字符串。"
    ],
    "geometryAndMotion": "候选IdentityBlock轨道；mention样式不等于信任标记；菜单normal。",
    "extremeData": "同名、跨站、已删对象、无权限文件、长路径、旧选区和离线。",
    "publicContractFields": "allowedEntityKinds/scope/queryPort/entityId/bookmark/onInsertReference"
  },
  {
    "id": "ui.spec.richtexteditor",
    "title": "RichTextEditor",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.richtexteditor",
    "exports": [
      "RichTextEditor"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#richtexteditor",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Editor/Draft Owner管文档；Domain Owner管发布与权限",
    "anatomy": "DocumentSurface/Toolbar/Selection/BlockControls/Attachments/Validation/SaveStatus。",
    "statePolicy": "transaction→dirty→validate→save→confirmed/conflict/failed；undo历史属于editor，保存版本与本地undo分离。",
    "invalidCombinations": "innerHTML当稳定文档、每键自动远端覆盖、格式按钮独立状态、失败清正文。",
    "lifecycleAndCleanup": "doc owner保存draft/版本；释放editor observers和assets；卸载不丢未保存文档。",
    "accessibility": "IME/selection完整；格式快捷键与toolbar一致；Tab可离开；触摸选区不被浮层抢；reader标题/列表语义。",
    "variantAxes": [
      "document=note/post/template；必选对应schema。",
      "mode=edit/read-only；默认 edit。",
      "save=explicit/autosave；默认 explicit；autosave需冲突恢复政策。",
      "content=structured-document；固定，不用HTML字符串做真源。"
    ],
    "geometryAndMotion": "正文排版Text角色；工具栏不随选区跳动；输入0ms；粘贴清洗不全篇fade。",
    "extremeData": "大文档、粘贴HTML、代码/表格、emoji、离线恢复、不同设备并发。",
    "publicContractFields": "documentId/schema/documentView/selection/saveView/transactionPort/pastePolicy"
  },
  {
    "id": "ui.spec.treeselect",
    "title": "TreeSelect / Cascader",
    "category": "input",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/input.md#ui.spec.treeselect",
    "exports": [
      "TreeSelect"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-fields.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#treeselect",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Hierarchy/Policy Owner管树与可选范围；UI管路径选择",
    "anatomy": "FieldFrame/PathSummary/TreePopup/Search/SelectedValues；Cascader为分层导航投影。",
    "statePolicy": "open→expand/query→choose allowedID→draft；父节点half-check是汇总，不自动提交整子树权限。",
    "invalidCombinations": "label当路径ID、父check越权选所有、未加载等于无子、无限递归环。",
    "lifecycleAndCleanup": "加载取消与stable nodeID；ancestor授权变化复验；关闭不抹选中。",
    "accessibility": "tree箭头/Home/End；cascader逐层进入/返回；Escape回field；触摸sheet；reader完整路径与已选。",
    "variantAxes": [
      "selection=single/multiple；默认 single。",
      "target=leaf/any-node；默认 leaf；父节点是否合法明确。",
      "presentation=tree/cascader；默认 tree，逐层少选可cascader。"
    ],
    "geometryAndMotion": "统一FieldFrame；多级面板有有界宽度，窄屏单面逐层；normal进出。",
    "extremeData": "lazy children、重名路径、循环坏数据、失效已选、超深和部分权限。",
    "publicContractFields": "nodeIds/treePort/targetPolicy/selectionMode/pathResolver/presentation/onChoose"
  },
  {
    "id": "ui.spec.a",
    "title": "Link",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.a",
    "exports": [
      "Link"
    ],
    "implementationRefs": [
      "packages/ui/web/src/actions.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#a",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Route/Resource Owner供目标授权；UI Owner管Link",
    "anatomy": "Label/optionalExternalGlyph；Link拥有导航语义，目标交Route/Host port。",
    "statePolicy": "activate→navigation handoff→目标页面或handoff失败；地址可复制；失效目标保留上下文和返回。",
    "invalidCombinations": "href=\"#\"、链接偷偷删除、没有href仍role=link、外部handoff成功等于远端任务完成。",
    "lifecycleAndCleanup": "返回位置由Route Owner保留；卸载不终止外部任务；不用组件缓存授权URL。",
    "accessibility": "Enter导航，支持新标签与复制地址；route转移焦点至标题；触摸明确label；reader外部去向。",
    "variantAxes": [
      "target=internal/external/section；默认 internal。",
      "availability=resolved/unavailable；默认 resolved必须有真实目标。",
      "emphasis=body/quiet；默认 body，不冒充主要命令。"
    ],
    "geometryAndMotion": "正文underline policy与Text共用；external glyph装饰；focus即时，导航不等待动画。",
    "extremeData": "超长URL、无目标、外部协议拒绝、目标已删除、RTL混合数字。",
    "publicContractFields": "destinationId/resolvedHref/label/targetKind/navigationPort/unavailableReason"
  },
  {
    "id": "ui.spec.agentavatar",
    "title": "AgentAvatar",
    "category": "identity",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.agentavatar",
    "exports": [
      "AgentAvatar"
    ],
    "implementationRefs": [
      "packages/ui/web/src/identity.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#agentavatar",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Agent Owner管身份与任务；Resource Owner管图片；UI管投影",
    "anatomy": "AvatarBase/AgentName/optionalRunMarker；运行marker不是身份可信度。",
    "statePolicy": "resource loading→ready/failed fallback；任务状态由Agent projection更新，与图片加载分开。",
    "invalidCombinations": "加载动画冒充任务running、头像badge暗示授权、随机fallback每次变、组件直接取密钥。",
    "lifecycleAndCleanup": "resolver handle由resource owner释放；fallback稳定不随机；换Agent清旧任务marker。",
    "accessibility": "静态头像不Tab；可打开详情用独立Link；触摸动作明确；reader名字与真实任务状态，图片不重复朗读。",
    "variantAxes": [
      "size=list/header/detail；默认 list。",
      "identity=image/generated-fallback；默认 fallback依据stableID。",
      "context=identity/task-status；默认 identity，不自动显示busy。"
    ],
    "geometryAndMotion": "圆角方形沿Avatar；marker不占脸中央；不转头像表达思考，pending文字独立。",
    "extremeData": "同名Agent、长名、缺图、名称变更、多个任务不同状态。",
    "publicContractFields": "agentId/displayName/avatarView/sizeRole/taskView/optionalDetailDestination"
  },
  {
    "id": "ui.spec.avatar",
    "title": "Avatar / AvatarGroup",
    "category": "identity",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.avatar",
    "exports": [
      "Avatar",
      "AvatarEdit",
      "AvatarGroup"
    ],
    "implementationRefs": [
      "packages/ui/web/src/data.tsx",
      "packages/ui/web/src/identity.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#avatar",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Identity/Presence Owner供事实；Resource Owner管来源；UI管外观",
    "anatomy": "Image/Fallback/optionalPresence；AvatarGroup有成员槽、总数和完整名单入口；AvatarEdit组合头像与原上传动作，公共组件负责显隐。",
    "statePolicy": "loading→image/fallback；presence online/offline/unknown来自业务，不凭图片成功判断在线。",
    "invalidCombinations": "圆形真人头像、avatar内发下载请求和解析native路径、online推断、0成员显示“+0”。",
    "lifecycleAndCleanup": "受限display handle交resolver管理；卸载释放；不在Avatar建立remote cache。",
    "accessibility": "被动头像不抢焦点；动作放Link/Button；group入口读完整数量；触摸不靠hover查看名字。",
    "variantAxes": [
      "shape=square-rounded；固定当前产品身份。",
      "size=inline/list/header/profile；默认 list按角色token。",
      "group=none/overlap/grid；默认 none；overlap必须有总数。"
    ],
    "geometryAndMotion": "默认圆角由size policy钳制；公共radius接收角色值；导航/目录36px、radius6；AvatarEdit静息隐藏，hover/focus/active显示，busy保留进度；动作绝对定位，inset6/corner-4，不挤动布局；group separation ring为结构，不是信任；图到达无尺寸跳变。",
    "extremeData": "无名、同名、超长、0成员、超过显示上限、资源过期与恶意图片。",
    "publicContractFields": "entityId/name/resourceView/sizeRole/size/radius/presenceView/groupMembers/maxVisible"
  },
  {
    "id": "ui.spec.groupavatar",
    "title": "GroupAvatar",
    "category": "identity",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.groupavatar",
    "exports": [
      "GroupAvatar"
    ],
    "implementationRefs": [
      "packages/ui/web/src/identity.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#groupavatar",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Group/Privacy Owner管身份与成员；UI管组合",
    "anatomy": "CompositeMembers/GroupName/optionalCustomImage；群entity不是临时成员数组。",
    "statePolicy": "成员变化更新合成图；custom失败降为合成或群名后备；权限不允许时不透露成员。",
    "invalidCombinations": "把每个tile当私聊入口、泄露不可见成员、成员数组index当群ID。",
    "lifecycleAndCleanup": "合成依据stable群ID与获准成员；成员asset handles释放；换群不继承旧成员图。",
    "accessibility": "静态不Tab；打开群用独立导航；reader群名，不逐个重复朗读合成头像；触摸名单有入口。",
    "variantAxes": [
      "image=custom/composite；默认 composite。",
      "members=representative/hidden；默认 representative按隐私。",
      "size=list/header；默认 list。"
    ],
    "geometryAndMotion": "2–4成员2×2、5–9成员3×3；公共radius按角色取值，目录36px/radius6；外轮廓圆角方形；不把群头像画成四个独立可点区。",
    "extremeData": "0/1/2/1000成员、退群、隐藏成员、custom失效。",
    "publicContractFields": "groupId/name/customAvatarView/visibleMemberViews/privacyPolicy/sizeRole/size/radius"
  },
  {
    "id": "ui.spec.filetypeicon",
    "title": "FileTypeGlyph",
    "category": "identity",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.filetypeicon",
    "exports": [
      "FileTypeGlyph"
    ],
    "implementationRefs": [
      "packages/ui/web/src/identity.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#filetypeicon",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Resource Owner管类型事实；Asset Owner管唯一映射",
    "anatomy": "Glyph/TypeLabel；MIME/extension映射一份自有资产，不选多套供应商风格。",
    "statePolicy": "unknown→resolved kind；unsupported/unsafe是独立资源状态，不用文件glyph担保安全。",
    "invalidCombinations": "文件图标保证可预览/安全、同格式两套glyph、扩展名图即真实检测结论。",
    "lifecycleAndCleanup": "无下载/解析责任；映射与资产hash由Asset registry；版本切换不能遗留第二映射。",
    "accessibility": "装饰aria-hidden；独立类型图读类型名；静态不Tab；触摸类型说明与文件行合并。",
    "variantAxes": [
      "kind=document/image/audio/video/archive/code/unknown；默认 unknown。",
      "source=resolved-mime/extension-hint；默认 resolved-mime，hint不证明内容。",
      "use=decorative/standalone-label；默认 decorative。"
    ],
    "geometryAndMotion": "统一viewBox/stroke/optical尺寸；文件glyph不RTL镜像；不按扩展名随机染色。",
    "extremeData": "无扩展、双扩展、大小写、伪MIME、未知格式与极长文件名。",
    "publicContractFields": "resolvedKind/mimeHint/extensionHint/sizeRole/accessibilityLabel"
  },
  {
    "id": "ui.spec.fluentemoji",
    "title": "EmojiArtwork",
    "category": "identity",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.fluentemoji",
    "exports": [
      "EmojiArtwork"
    ],
    "implementationRefs": [
      "packages/ui/web/src/identity.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#fluentemoji",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Asset Owner管版权和映射；Domain Owner管语义",
    "anatomy": "EmojiArtwork/TextFallback/Attribution；来源资产与Unicode语义分开。",
    "statePolicy": "loading→artwork/fallback；失败保留同一Unicode/name，不换另一表情。",
    "invalidCombinations": "未授权商标资产、gif自动播放、fallback换情绪、decorative图读成动作。",
    "lifecycleAndCleanup": "asset handle释放；最近使用不由Artwork记录；许可与digest按资产条目。",
    "accessibility": "semantic提供短名称，decorative隐藏；静态不焦点；触摸不能把装饰图当按钮。",
    "variantAxes": [
      "render=artwork/text；默认 text，合法资源才artwork。",
      "purpose=semantic/decorative；默认 semantic。",
      "motion=static；默认且首版固定，动图需单独许可。"
    ],
    "geometryAndMotion": "按emoji artwork资产包独立光学规范，不能强套line icon描边；尺寸按envelope；静态。",
    "extremeData": "肤色、ZWJ、无对应资产、主题对比、供应商许可撤回。",
    "publicContractFields": "emojiId/unicode/assetRef/purpose/sizeRole/fallbackLabel"
  },
  {
    "id": "ui.spec.icon",
    "title": "Icon / IconAssets",
    "category": "identity",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/identity.md#ui.spec.icon",
    "exports": [
      "Icon",
      "BrandMark"
    ],
    "implementationRefs": [
      "packages/ui/web/src/icon.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#icon",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Asset/Motion Owner管路径曲线；UI Owner管语义",
    "anatomy": "Glyph/optionalSemanticLabel；BrandMark单独资产角色。",
    "statePolicy": "已解析asset→渲染；缺ID按registered fallback或报告缺口；不能悄悄用别的动作图。",
    "invalidCombinations": "Icon onClick作按钮、未登记path、品牌自动镜像、所有glyph统一旋转表示loading。",
    "lifecycleAndCleanup": "无业务请求；asset digest变化重验所有相关specimen；不页面局部覆盖stroke。",
    "accessibility": "Icon自身非按钮；decorative隐藏；status有名称；触摸动作由外层具名control。",
    "variantAxes": [
      "purpose=decorative/status；默认 decorative，独立状态需label。",
      "size=16/18/20/24角色映射；默认20提案。",
      "direction=mirror/fixed；由asset登记，默认 fixed。"
    ],
    "geometryAndMotion": "24 viewBox、1.8 stroke为提案；optical特例登记；品牌不变形；静态默认，动效引用motion角色。",
    "extremeData": "极小尺寸、深浅背景、RTL箭头、缺资产、fill/stroke特例。",
    "publicContractFields": "iconId/sizeRole/purpose/label；禁止接受第三方React constructor"
  },
  {
    "id": "ui.spec.alert",
    "title": "InlineAlert",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.alert",
    "exports": [
      "Alert"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#alert",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Failure/Domain Owner管原因与恢复；UI管局部反馈",
    "anatomy": "SeverityIcon/Title/Body/RecoveryAction/optionalDismiss；错误对象可追溯。",
    "statePolicy": "visible→recovering→resolved或failed；dismiss仅隐藏可忽略提示，不标故障已解决。",
    "invalidCombinations": "错误只toast、dismiss=已修复、无权限只写失败、阻断信息自动消失。",
    "lifecycleAndCleanup": "同scope合并重复消息；清理dismiss timer；真实故障持久状态由owner。",
    "accessibility": "重要新失败适度announce；恢复按钮键盘/触摸可达；不抢input焦点；reader有错误和下一步。",
    "variantAxes": [
      "severity=info/success/warning/error；默认 info取真实事实。",
      "presentation=card/inline；默认 card（描边着色卡片，用于阻断）；inline 是无描边的 2px inset 状态轨，用于流内状态，不画第二个框。",
      "scope=field-group/page/system；默认 field-group。",
      "dismiss=persistent/allowed；默认 persistent，关键阻断不得消失。"
    ],
    "geometryAndMotion": "图/文/动作同轨，颜色与文字双表达；normal局部进出；长内容自动增高；inline 用小半径与状态轨而非外框。",
    "extremeData": "多错误、重复错误、长诊断、离线与授权不足；technical details仅展开需要部分。",
    "publicContractFields": "messageId/severity/scope/title/body/recoveryActions/dismissPolicy"
  },
  {
    "id": "ui.spec.badge",
    "title": "Badge",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.badge",
    "exports": [
      "Badge"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#badge",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Unread/Presence Owner管事实；UI管标记",
    "anatomy": "CountOrDot/HostAssociation/AccessibleSummary。",
    "statePolicy": "count更新投影；loading/unknown不写0；attention消失依真实read/resolve政策。",
    "invalidCombinations": "unknown当0、显示99+且读屏也99、dot冒充在线确认、marker自己点击删除未读。",
    "lifecycleAndCleanup": "订阅归消息/通知owner；Badge不计算未读；组件无持久计数缓存。",
    "accessibility": "非独立control；reader读真实数量与对象；触摸有具名父入口；更新节流不每条打断。",
    "variantAxes": [
      "kind=count/attention/presence；默认 count；presence需解释。",
      "zero=hidden/shown；默认 hidden未读0不占位。",
      "cap=declared-display-cap；默认99+提案，保留真实总数。"
    ],
    "geometryAndMotion": "count容器允许数字宽度稳定；presence marker独立label；badge圆形属于marker不复制到Button。",
    "extremeData": "负数、超大、0与unknown、RTL数值、多个重叠marker。",
    "publicContractFields": "kind/count/attention/presence/displayCap/associationLabel"
  },
  {
    "id": "ui.spec.empty",
    "title": "EmptyState",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.empty",
    "exports": [
      "Empty"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#empty",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Query/Privacy Owner管原因；UI管空态",
    "anatomy": "ReasonTitle/Explanation/RelevantAction/optionalIllustration；空的原因先于装饰。",
    "statePolicy": "loaded-empty才出现；loading→Skeleton，failed→Recovery；action等待和结果归对应owner。",
    "invalidCombinations": "断网当空、所有空都创建、权限空暴露隐藏对象、loading先闪“没有数据”。",
    "lifecycleAndCleanup": "不在mount自动创建对象；data scope变化更新reason；不持久错误状态。",
    "accessibility": "标题有语义；行动键盘/触摸可达；不自动聚焦；reader空原因与下一步。",
    "variantAxes": [
      "reason=first-use/filter-empty/permission/cleared；必选。",
      "scope=inline/panel/page；默认 panel。",
      "action=create/clear-filter/request-access/none；按reason唯一选型。"
    ],
    "geometryAndMotion": "留白随scope；图仅合法资产且不压正文；不循环摇动装饰。",
    "extremeData": "零结果但仍有筛选、所有内容无权限、极窄高度、长原因、多种空同时。",
    "publicContractFields": "reason/scope/title/explanation/actionDescriptor/illustrationRef"
  },
  {
    "id": "ui.spec.guidecard",
    "title": "GuideStep",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.guidecard",
    "exports": [
      "GuideStep"
    ],
    "implementationRefs": [
      "packages/ui/web/src/identity.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#guidecard",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Journey Owner管进度；UI管教学呈现",
    "anatomy": "TaskTitle/OneStepInstruction/PrimaryNext/SkipOrDismiss/ProgressContext。",
    "statePolicy": "offered→started→waiting→completed/needs-action；dismiss只是引导偏好；事实完成由journey owner。",
    "invalidCombinations": "点击开始即completed、不能再次打开、强制教学挡已会用户、孤立引导无目标。",
    "lifecycleAndCleanup": "偏好按账号持久；guide不管理业务session；进度恢复消费owner。",
    "accessibility": "步骤和按钮可键盘/触摸；不自动抢当前操作焦点；reader当前任务与可跳过政策。",
    "variantAxes": [
      "entry=first-use/contextual/resume；默认 contextual。",
      "dismiss=allowed/required-step；默认 allowed；required不能伪可跳过。",
      "progress=local-guidance/business；默认 local不冒充业务完成。"
    ],
    "geometryAndMotion": "Card reading/action轨道，内容不超过任务所需；normal出现，无自动轮播。",
    "extremeData": "已完成任务、断线中途、重复显示、长说明、用户关闭后再开。",
    "publicContractFields": "guideId/entry/taskState/instruction/nextAction/dismissPolicy/reopenDestination"
  },
  {
    "id": "ui.spec.progress",
    "title": "Progress",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.progress",
    "exports": [
      "Progress"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#progress",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Task/Resource Owner管度量；UI管进度投影",
    "anatomy": "Label/Value/Track/Phase/optionalCancel；数值与取消分别归owner。",
    "statePolicy": "pending随loaded/total变化→completed/failed/cancel-requested；total变化重算并说明；不能用视觉计时补进度。",
    "invalidCombinations": "按时间假增长、100%=已写盘、unknown显示0%、取消请求立即completed。",
    "lifecycleAndCleanup": "数据订阅owner；presentation animation清理；unmount不终止transfer。",
    "accessibility": "progressbar min/max/value或aria-valuetext；更新节流；触摸取消独立按钮；不可量化读正在准备。",
    "variantAxes": [
      "measurement=determinate/indeterminate；默认 indeterminate。",
      "shape=linear/circular；默认 linear，circular适用紧凑状态。",
      "unit=bytes/items/phase；必须供真实单位。"
    ],
    "geometryAndMotion": "known值normal插值，文字保持实际；unknown reduced静态文本；0/100视觉不冒业务终态。",
    "extremeData": "0total、total未知/变化、loaded>total异常、多阶段、停滞。",
    "publicContractFields": "taskId/measurement/loaded/total/unit/phase/terminalState/cancelAction"
  },
  {
    "id": "ui.spec.result",
    "title": "ResultState",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.result",
    "exports": [
      "Result"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#result",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Task/Policy Owner管终态；UI管整面结果",
    "anatomy": "OutcomeTitle/Explanation/AffectedSummary/NextAction/optionalDetails。",
    "statePolicy": "真实terminal或整面block才显示；retry进入新recovering；partial逐项说明，不自动归success。",
    "invalidCombinations": "请求发出当成功、整页错误无返回、partial只绿勾、点击继续再执行同命令。",
    "lifecycleAndCleanup": "result由task owner持久；重复mount不重发命令；return恢复来源。",
    "accessibility": "任务切面焦点至标题；动作键盘/触摸；reader真实结果和未完成部分；不强制抢背景页。",
    "variantAxes": [
      "outcome=success/partial/blocked/failed；必选。",
      "scope=task/page；默认 task。",
      "continuation=next/retry/return；按可执行事实选择。"
    ],
    "geometryAndMotion": "简洁结果面与PageHeader轨道；success不放庆祝循环；normal进出。",
    "extremeData": "长对象列表、部分成功、远端陈旧结果、无恢复路径。",
    "publicContractFields": "outcome/taskId/confirmedSummary/remainingItems/nextActions/detailsRef"
  },
  {
    "id": "ui.spec.skeleton",
    "title": "Skeleton",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.skeleton",
    "exports": [
      "Skeleton"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#skeleton",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Query Owner管pending；UI管占位结构",
    "anatomy": "ShapeSlots/LoadingLabel；结构来自预期内容不是伪造数据。",
    "statePolicy": "真正pending→Skeleton→content/empty/error；失败停止占位；已有数据刷新保留内容。",
    "invalidCombinations": "失败无限占位、伪标题可点击、已有内容刷新全清、假人像当头像。",
    "lifecycleAndCleanup": "animation停在unmount/failed；pending owner有预算；Skeleton不自行fetch。",
    "accessibility": "占位不进Tab，reader隐藏shape并一次宣布加载；触摸不放伪可点按钮。",
    "variantAxes": [
      "scope=row/card/panel；默认 row。",
      "layout=known/unknown；默认 known，unknown改BusyIndicator。",
      "motion=shimmer/static；默认遵循MotionPolicy。"
    ],
    "geometryAndMotion": "尺寸与实际结构对齐减跳动；reduced无shimmer；不能替头像放真实人像占位。",
    "extremeData": "慢请求、超时、0结果、长内容、200%文本改变行高。",
    "publicContractFields": "layoutDescriptor/loadingLabel/loadingState/motionPolicy"
  },
  {
    "id": "ui.spec.spin",
    "title": "BusyIndicator",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.spin",
    "exports": [
      "Spin"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#spin",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Execution Owner管预算和状态；UI管busy呈现",
    "anatomy": "BusyGlyph/BusyLabel/optionalElapsedOrNext；不量化等待。",
    "statePolicy": "真实pending→completed/failed；取消是独立intent；长等待按owner预算转可行动状态。",
    "invalidCombinations": "spinner当百分比、永久busy无下一步、动效停=任务停、隐藏全部可取消操作。",
    "lifecycleAndCleanup": "清理animation；计时读owner起始不是本地伪超时；不建自己的retry循环。",
    "accessibility": "aria-busy区域和具名文字；不每帧播报；取消按钮键盘触摸；reduced以静态glyph+label。",
    "variantAxes": [
      "scope=action/region；默认 action。",
      "presentation=glyph+label/label；默认 glyph+label。",
      "wait=short/needs-next-step；默认 short，超预算提供恢复。"
    ],
    "geometryAndMotion": "glyph尺寸与action不变；linear转动仅normal motion；控件宽度固定。",
    "extremeData": "瞬间成功、超慢、断线、后台任务与多个busy区域。",
    "publicContractFields": "pendingView/label/scope/motionPolicy/nextActions"
  },
  {
    "id": "ui.spec.tag",
    "title": "StatusTag / FilterChip",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.tag",
    "exports": [
      "Tag"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#tag",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Status/Filter Owner管值；UI管角色与动作",
    "anatomy": "StaticLabel/optionalIcon，FilterChip另有Selected/Remove/Toggle。",
    "statePolicy": "status随投影；filter选中改查询draft；remove执行合法移除，pending与已删除分开。",
    "invalidCombinations": "status看着可点无handler、静态tag aria-pressed、remove清全筛选、未知显示success。",
    "lifecycleAndCleanup": "查询/值集归owner；组件不推断danger；无timer持久状态。",
    "accessibility": "静态不Tab；filter pressed或checkbox语义；remove具名；触摸删除区不重叠；reader状态文字。",
    "variantAxes": [
      "purpose=status/filter/removable-value；必选。",
      "tone=neutral/info/warning/danger/success；默认 neutral依据事实。",
      "interaction=none/toggle/remove；按purpose，禁止万能onClick。"
    ],
    "geometryAndMotion": "圆角token，selected不只色；remove与label同轨；fast状态变化。",
    "extremeData": "超长标签、百个chips、0条件、未知status、不可删除项。",
    "publicContractFields": "purpose/valueId/label/tone/selected/removalView/onToggle/onRemove"
  },
  {
    "id": "ui.spec.toast",
    "title": "Toast / ToastHost",
    "category": "feedback",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/feedback.md#ui.spec.toast",
    "exports": [
      "ToastHost",
      "createToastChannel",
      "FeedbackHost"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#toast",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner管Host/队列；Domain Owner管反馈事实和undo",
    "anatomy": "Message/Severity/optionalUndo/Dismiss；ToastHost同window有序队列。",
    "statePolicy": "enqueue→visible→dismissed；dismiss不改业务事实；undo→pending→confirmed/failed，过期移除动作。",
    "invalidCombinations": "重要失败仅短暂toast、秒数是假undo、不同window共用错host、关闭即业务取消。",
    "lifecycleAndCleanup": "host队列/timer清理；业务结果留在原任务，不只toast；切账号清跨身份队列。",
    "accessibility": "polite为默认，紧急错误按importance；hover/focus停自动消失；触摸可关闭；不抢焦点。",
    "variantAxes": [
      "importance=transient/persistent；默认 transient；需决策转Alert/Permission。",
      "action=none/undo；默认 none，undo需真实期限。",
      "dedupe=message-scope；默认同对象同意图合并。"
    ],
    "geometryAndMotion": "同一锚定host，normal进出；timer独立于motion；多条有界而非叠满。",
    "extremeData": "长文、重复结果、屏幕键盘、后台窗口、undo超时和toast多语言。",
    "publicContractFields": "messageId/scope/message/importance/dedupeKey/undoDescriptor/expiry"
  },
  {
    "id": "ui.spec.descriptions",
    "title": "KeyValueList",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.descriptions",
    "exports": [
      "Descriptions",
      "Description"
    ],
    "implementationRefs": [
      "packages/ui/web/src/data.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#descriptions",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Entity Owner供属性；UI管可读映射",
    "anatomy": "GroupTitle/KeyValueRows/optionalValueActions；每key与value有语义关联。",
    "statePolicy": "loading→known/unknown/failed；属性刷新保留asOf；复制独立结果不替换属性真值。",
    "invalidCombinations": "0显示—、空=不存在、密码明文属性、每行独立不齐轨道。",
    "lifecycleAndCleanup": "数据订阅归entity owner；不把敏感值写入description缓存；切identity更新整组。",
    "accessibility": "dl或等价key-value语义；静态不Tab；copy/link独立焦点；触摸完整值入口；reader键后值。",
    "variantAxes": [
      "layout=single/multi-column；默认 single，宽屏才multi。",
      "value=plain/copyable/secret；默认 plain，secret用SecretValue。",
      "missing=unknown/not-applicable；显式不用空字符串代替。"
    ],
    "geometryAndMotion": "所有行共享label/value/action轨道，窄屏堆叠；长value换行；不为每属性画卡。",
    "extremeData": "长路径、无值与0、秘密、超多字段、RTL键和值混排。",
    "publicContractFields": "title/rows/keyId/valueView/valueKind/asOf/valueActions"
  },
  {
    "id": "ui.spec.hotkey",
    "title": "ShortcutHint",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.hotkey",
    "exports": [
      "ShortcutHint"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#hotkey",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Command Registry/Platform Owner管绑定；UI管提示",
    "anatomy": "KeyTokens/PlatformLabel；只显示，不能在组件注册命令。",
    "statePolicy": "显示当前实际binding；未绑定不显示虚构默认；热键变化同步文字。",
    "invalidCombinations": "文案Cmd但真实Ctrl、hint创建第二快捷键、只屏幕图符无spoken label。",
    "lifecycleAndCleanup": "registry subscription清理；无document keydown；不保存自己的binding副本。",
    "accessibility": "被动不Tab；reader读键名“Command加K”；触摸可以阅读但不假装能用硬键盘。",
    "variantAxes": [
      "platform=mac/windows/linux；由host注入。",
      "format=compact/spoken；默认 compact，reader spoken。",
      "binding=registered/unavailable；默认 registered需registry值。"
    ],
    "geometryAndMotion": "keycap排版统一，glyph与文字基线；RTL保持组合键顺序；静态。",
    "extremeData": "多段组合、无键盘、布局差异、长键名、绑定冲突。",
    "publicContractFields": "commandId/bindingView/platform/displayMode"
  },
  {
    "id": "ui.spec.list",
    "title": "List / ListItem",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.list",
    "exports": [
      "List",
      "ListItem",
      "ListItemMeta"
    ],
    "implementationRefs": [
      "packages/ui/web/src/data.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#list",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Collection/Selection Owner管集合；UI管行模板",
    "anatomy": "ListRoot/ItemPrimary/Meta/Leading/TrailingActions；每行共用轨道。",
    "statePolicy": "query loading/content/empty/failed；行action pending独立；selected与active route分开。",
    "invalidCombinations": "div行全click又含button、index key、所有列表一律aria-listbox、每行独立宽度。",
    "lifecycleAndCleanup": "query owner管集合；row stableID；事件按行身份绑定；虚拟化不代替业务生命周期。",
    "accessibility": "阅读列表语义；导航用Link；选择用checkbox/radio；不盲加listbox；触摸动作区不和行导航双触发；reader对象元数据。",
    "variantAxes": [
      "purpose=read/navigate/select；必选，决定item语义。",
      "density=compact/standard；默认 standard。",
      "scale=ordinary/virtual；默认 ordinary，超边界用VirtualList。"
    ],
    "geometryAndMotion": "头像/title/meta/action同轨；长主文可截断有完整入口；行高按密度而非各页硬编码。",
    "extremeData": "0/1/海量、长名、动态删除、重复ID、无权限item。",
    "publicContractFields": "items/itemId/purpose/density/selectionView/rowSlots/actions"
  },
  {
    "id": "ui.spec.settingslist",
    "title": "ListSection / ListRow",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.settingslist",
    "exports": [
      "ListSection",
      "ListRow"
    ],
    "implementationRefs": [
      "packages/ui/web/src/list.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/settings/sections/GeneralSections.tsx (privacy/notifications/appearance)",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Settings/Preference Owner 管分组、行身份与右侧 control 的值；UI Owner 管扁平形状语法，页面不得为行画盒或重涂 control。",
    "anatomy": "Section 拥有 quiet heading（12px secondary，icon 可选且仅表语义）+ body + 可选 footer；footer 在同一 well 内拥有上下内边距和动作轨道。Row 是左 meaning（label/description/可选语义 icon）右 control（Switch/ghost Select/Segmented/Button）两区；行自身零 chrome。",
    "statePolicy": "Row 不持有值；control 投影 owner 状态。标题与描述静态表达设置本身，不随开关值换成两个命令。",
    "invalidCombinations": "应用层给行/control 写 .pt-* 覆盖、每行一个描边或填充卡片、用装饰性 icon、把右侧 control 拉通成行内第二个盒子、inset well 内嵌多层 well。",
    "lifecycleAndCleanup": "纯展示组合；control 的 pending/timer 归各原语 owner；条件行（如子偏好）由数据决定挂载，不保留隐藏状态。",
    "accessibility": "section 以标题作 aria-label；行 label 与 control 通过同区相邻关联，control 自身带 aria-label；语义 icon aria-hidden；发丝线分组不依赖颜色单独传达结构（有 heading 层级）。",
    "variantAxes": [
      "grouping=flat/inset；默认 flat，行之间一条满宽发丝线（首行无）；inset 是唯一认可的分组 well，一个相关块落一个 well。",
      "rowControl=switch/ghost-select/segmented/button/link；由组合的原语决定，ListRow 不重绘它。",
      "iconAlign=center/start；默认 center；实体头像使用 start，与名称和说明文字块顶部对齐。",
      "headingIcon=absent/semantic；默认 absent；仅 trust/danger 等语义可显式提供，禁止装饰。"
    ],
    "geometryAndMotion": "heading 12px secondary；行 min-height 40、label 14、description 12.5 muted；满宽 1px hairline 分隔，行无背景无边框；inset well 用 subtle 面 + md 半径，发丝线收在 well 内；footer 复用行纵向内边距，子项限制在可用轨道宽度内并自然换行。",
    "extremeData": "超长本地化 label/description、无 control 的只读行、宽域 200% 文本、条件显隐行、长选项 ghost Select。",
    "publicContractFields": "ListSection: title/description/icon/inset/toolbar/actions/footer；ListRow: label/description/icon/iconAlign(center|start)/control/layout(row|stacked)/wrap(auto|never)。iconAlign=start 让头像与完整文字块顶部对齐，尾部 control 沿原有轨道。inset 内容栏的横向内边距、行间距、footer 上下内边距与分隔色通过 --pt-list-body-x/row-x/row-y/divider 统一配置；--pt-list-footer-border 显式开启 footer 分隔线，默认 0；480px 以下按实际内容换行，短开关仍在右侧。"
  },
  {
    "id": "ui.spec.markdown",
    "title": "Markdown / RichText",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.markdown",
    "exports": [
      "Markdown"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#markdown",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Message/Document Owner管源内容；UI/Policy Owner管安全解析",
    "anatomy": "DocumentBlocks/InlineText/Code/Links/Citations/ResourceSlots；解析结果与流式原文分开。SearchResultCards 对应引用结果的 Title/Origin/Excerpt/Attribution/AccessStatus；Typography 归 Text 合同。",
    "statePolicy": "完整解析或增量流→可读blocks；未闭合代码有稳定预览；失败可看原文；链接/资源失败局部恢复。引用结果 loading/ready/empty/failed 独立于正文；同来源用 stable citationID 去重；出处失效保留已知标题/摘录并说明不可打开。",
    "invalidCombinations": "执行raw HTML脚本、插件随意越权、引用链接编造、stream每次重建选区、标题样式冒heading。",
    "lifecycleAndCleanup": "解析worker取消/释放；资源handle释放；消息identity变更清旧增量；UI不改源消息。",
    "accessibility": "保留选区、原生文本阅读；标题/list/table语义；链接keyboard可用；触摸长按选择；reader流式不逐token刷。",
    "variantAxes": [
      "mode=complete/streaming；默认 complete。",
      "trust=sanitized-content；固定，插件也受policy。",
      "capability=basic/registered-rich-plugins；默认 basic。",
      "source=message/document；owner供真实引用和资源。",
      "citationPresentation=inline-reference/result-list；默认 inline-reference；多来源结果用result-list，不与正文段落混同。"
    ],
    "geometryAndMotion": "Text/CodeBlock统一排版；不每token fade；code横滚；资源保留ratio避免跳。",
    "extremeData": "巨大文档、未闭合语法、HTML/XSS、长URL、重复引用、未知插件和RTL代码。引用结果的无日期、无署名、未知来源不伪造；授权来源仅显示可公开摘要，长摘录有完整阅读路径。",
    "publicContractFields": "sourceText/documentId/streamRevision/pluginCapabilities/sanitizationPolicy/resourcePort/citationViews；citation包含id/title/origin/excerpt/attribution/dateView/destination/accessState"
  },
  {
    "id": "ui.spec.statistic",
    "title": "Metric",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.statistic",
    "exports": [
      "Statistic"
    ],
    "implementationRefs": [
      "packages/ui/web/src/feedback.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#statistic",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Metric/Usage Owner管事实；UI管格式与阅读",
    "anatomy": "Value/Unit/Period/Comparison/AsOf/Status；Metric不是裸数字。",
    "statePolicy": "loading→known/unknown/failed；stale保留asOf；变化不是业务success。",
    "invalidCombinations": "unknown当0、无基期涨跌箭头、币种缺失、累计/本月混同、组件推算费用。",
    "lifecycleAndCleanup": "数据刷新归Metric owner；格式化按locale；无自有计费计算。",
    "accessibility": "被动不Tab；读出数值单位和期间；细节Link可达；触摸tooltip非唯一解释。",
    "variantAxes": [
      "value=known/unknown/stale；默认 unknown。",
      "comparison=none/absolute/relative；默认 none，基期必供。",
      "format=count/currency/ratio；必选精度单位。"
    ],
    "geometryAndMotion": "数字tabular排版，单位次级可读；不跑数动画掩盖asOf。",
    "extremeData": "0、负数、NaN、极大值、百分比除零、多币种和缺基期。",
    "publicContractFields": "metricId/valueState/unit/period/asOf/precision/comparisonBase"
  },
  {
    "id": "ui.spec.table",
    "title": "DataTable",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.table",
    "exports": [
      "DataTable"
    ],
    "implementationRefs": [
      "packages/ui/web/src/data.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#table",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Data/Query Owner管排序与分页；UI管二维呈现",
    "anatomy": "TableHeader/Rows/Cells/Sort/Filter/Selection/Expand/Pagination；DataGrid需另声明编辑键盘合同。",
    "statePolicy": "querying→rows/empty/failed；sort/filter变query；selection范围冻结于批量提交；展开加载有局部failed。",
    "invalidCombinations": "仅当前页排序却称全量、选当前页当全库、index key、所有cell无意义Tab。",
    "lifecycleAndCleanup": "Query/Selection owner持有；observer清理；row stableID；虚拟回收不清选中。",
    "accessibility": "表头/单元格语义；read-table按互动控件Tab不全cell；grid才roving；touch窄屏详情替代；reader排序和数量。",
    "variantAxes": [
      "purpose=read-table/interactive-grid；默认 read-table。",
      "data=client/server；默认 server，sort语义与来源一致。",
      "selection=none/single/multiple；默认 none。",
      "scale=ordinary/virtual；默认 ordinary；数值 column.width 是最小阅读宽度，responsive=scroll 时横向滚动，不压成逐字表头。",
      "Web presentation=standalone/embedded，默认 standalone；embedded 复用宿主 surface。",
      "Web responsive=scroll/collapse，默认 scroll；480px 容器下 compactHidden 与 compactSummary 配对。"
    ],
    "geometryAndMotion": "共享column tracks、sticky边界统一；长单元格有展开；resize跟手；不以卡片替代精确比较。",
    "extremeData": "0行、上万行、缺字段、长路径、冻结列、服务器排序、分页全选与权限混合。",
    "publicContractFields": "rowIds/columns/cellViews/query/sort/filter/selection/expansion/paging/presentation/responsive/compactHidden/compactSummary"
  },
  {
    "id": "ui.spec.text",
    "title": "Text",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.text",
    "exports": [
      "Text",
      "Paragraph",
      "Heading",
      "HighlightText"
    ],
    "implementationRefs": [
      "packages/ui/web/src/data.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#text",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Typography Owner管角色；Domain Owner供文案事实",
    "anatomy": "SemanticElement/Role/Content/Overflow/optionalFullValue；视觉role不取代heading层级。",
    "statePolicy": "值变更保持阅读；截断有完整可读路径；缺值由业务显式给文案，不统一“—”。",
    "invalidCombinations": "fontSize当heading、clip关键错误、metadata低对比、Text onclick假按钮。",
    "lifecycleAndCleanup": "无请求或timer；复制/selectable政策保留；不在Text解析业务对象。",
    "accessibility": "静态不Tab；heading层级连续；全文展开是具名按钮/Popover；触摸不能只hover全值。",
    "variantAxes": [
      "role=pageTitle/sectionTitle/body/meta/caption/code；默认 body。",
      "overflow=wrap/ellipsis/clip-approved；默认 wrap。",
      "semantics=heading/paragraph/inline；按内容明确。"
    ],
    "geometryAndMotion": "唯一type scale、line-height、weight；中文英文200%不硬截高；纯文不动效。",
    "extremeData": "长URL、数字、双向文本、emoji、换行、200%文字和超长标题。",
    "publicContractFields": "role/semanticLevel/content/overflow/fullValueAccess/selectable/locale"
  },
  {
    "id": "ui.spec.calendarview",
    "title": "CalendarView",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.calendarview",
    "exports": [
      "CalendarView"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#calendarview",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Calendar/DateTime Owner管事件与时区；UI管日历呈现",
    "anatomy": "Toolbar/PeriodTitle/DayHeaders/TimeGrid/EventItems/OverflowMore/Zone。",
    "statePolicy": "period navigation→query→events/empty/failed；创建独立Form；拖改日程仅已声明能力。",
    "invalidCombinations": "跨zone偏日、重叠事件不可达、拖动未经保存即事实、无权限仍可创建。",
    "lifecycleAndCleanup": "query取消；当前时间clock订阅释放；Calendar不管理预约冲突。",
    "accessibility": "日期grid箭头定位、事件具名进入详情；today按钮可键盘；触摸不用drag唯一创建；reader完整时间/zone。",
    "variantAxes": [
      "view=month/week/day；默认 month。",
      "interaction=read/create；默认 read，create显式权限。",
      "zone=owner-provided；必选，all-day与instant分开。"
    ],
    "geometryAndMotion": "稳定日/时轨道；overlap不遮全名，更多入口；period切换normal；不把全天强塞0点。",
    "extremeData": "DST、跨日、全天、多重重叠、上百事件、不同zone、窄屏。",
    "publicContractFields": "period/view/zone/eventViews/queryStatus/onNavigate/onOpenEvent/createAction"
  },
  {
    "id": "ui.spec.virtuallist",
    "title": "VirtualList",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.virtuallist",
    "exports": [
      "VirtualList"
    ],
    "implementationRefs": [
      "packages/ui/web/src/data.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#virtuallist",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Collection/Page Owner管数据与锚；UI Virtualization管窗口",
    "anatomy": "Viewport/MeasuredRows/Spacers/Anchor/AccessiblePosition；只有渲染窗口，不改数据真源。",
    "statePolicy": "数据插入/高度变化→anchor恢复；用户离底部不自动吸底；分页loading独立；focus row不能静默回收。",
    "invalidCombinations": "index anchor、所有插入强制底部、回收焦点无恢复、把未render当不存在。",
    "lifecycleAndCleanup": "Resize/Intersection observers清理；draft与业务订阅归owner；虚拟回收不结束任务。",
    "accessibility": "键盘定位先确保row渲染；reader列表总数/位置按实际已知；触摸滚动稳定；有检索/跳转替代逐条遍历。",
    "variantAxes": [
      "height=fixed/measured；默认 measured，消息可变高。",
      "anchor=entity+offset/end-follow；默认 entity+offset。",
      "follow=at-end-only/manual；默认 at-end-only。"
    ],
    "geometryAndMotion": "估高从row角色，实测修正不抖；resize跟手0ms；不可shimmer整个滚动区。",
    "extremeData": "数万消息、图片迟到、多行扩大、prepend、删除anchor、跳转未加载ID。",
    "publicContractFields": "itemIds/estimateHeight/measurementPort/anchorView/followPolicy/loadRange/onAnchorChange"
  },
  {
    "id": "ui.spec.secretvalue",
    "title": "SecretValue",
    "category": "content",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/content.md#ui.spec.secretvalue",
    "exports": [
      "SecretValue"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#secretvalue",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Credential/Security Owner管访问与期限；UI管显露投影",
    "anatomy": "MaskedSummary/Reveal/Copy/Expiry/Warning；秘密不塞入默认DOM或fixture。",
    "statePolicy": "masked→authorizing→revealed→masked/expired；copy确认才copied；授权失败保留遮挡。",
    "invalidCombinations": "password放title/data-attr、mock真凭据、await前复制成功、timer仅本地清text而handle仍可读。",
    "lifecycleAndCleanup": "显露timer按deadline；identity切换/锁屏/卸载释放handle并遮挡；不日志/telemetry缓存。",
    "accessibility": "具名显露/隐藏/复制键盘触摸；reader默认不朗读秘密；显露按明确用户请求；不自动放明文title。",
    "variantAxes": [
      "visibility=masked/revealed；默认 masked。",
      "operation=reveal/copy；各有授权port，不必先显示才copy。",
      "expiry=owner-deadline；必供或明确无显露能力。"
    ],
    "geometryAndMotion": "遮挡不暴露真实字符长度policy；等宽值有完整选择路径但不能滚动泄漏；显露无炫技动效。",
    "extremeData": "多行恢复词、过期、失焦、截屏政策、clipboard拒绝、切账号。",
    "publicContractFields": "secretId/maskedSummary/revealPort/copyPort/revealDeadline/visibilityPolicy"
  },
  {
    "id": "ui.spec.block",
    "title": "Surface",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.block",
    "exports": [
      "Block"
    ],
    "implementationRefs": [
      "packages/ui/web/src/layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#block",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Layout Owner管Surface；children业务归各owner",
    "anatomy": "SurfaceRoot/Content/optionalActions；容器边界不制造业务对象。",
    "statePolicy": "容器自身没有pending/success；child owner投影；recovery surface关联真实失败对象。",
    "invalidCombinations": "每个段落卡化、reading容器假button、容器替子控件加第二focus/error。",
    "lifecycleAndCleanup": "不在Surface创建Store或订阅；卸载只清presentation资源。",
    "accessibility": "被动container不Tab；语义section有标题；动作各自焦点；触摸不整个面都click。",
    "variantAxes": [
      "role=reading/action/recovery；默认 reading。",
      "elevation=flat/raised；默认 flat；overlay才raised。",
      "padding=none/standard；默认 standard按scope。"
    ],
    "geometryAndMotion": "统一surface/border/radius token；不层层nested shadow；背景变化fast。",
    "extremeData": "长内容、嵌套容器、暗色、高对比和边界不足。",
    "publicContractFields": "surfaceRole/elevation/paddingRole/semanticLabel/children"
  },
  {
    "id": "ui.spec.divider",
    "title": "Divider",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.divider",
    "exports": [
      "Divider"
    ],
    "implementationRefs": [
      "packages/ui/web/src/layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#divider",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Layout Owner；无业务命令",
    "anatomy": "SeparatorLine/optionalGroupLabel；纯布局和正文主题变化分开。",
    "statePolicy": "被动无action状态；组变化重新排列；不要对separator伪造loading。",
    "invalidCombinations": "空组separator、装饰线focusable、hr代所有padding、separator带隐藏命令。",
    "lifecycleAndCleanup": "无listener/timer；消失不代表数据删除。",
    "accessibility": "decorative隐藏；thematic用hr语义；menu separator遵循menu；不进Tab或触摸操作。",
    "variantAxes": [
      "axis=horizontal/vertical；默认 horizontal。",
      "semantics=decorative/thematic/menu-group；默认 decorative。",
      "label=none/visible；默认 none。"
    ],
    "geometryAndMotion": "line来自border token、对比可辨；vertical有父高度；静态不动画。",
    "extremeData": "空前后组、密集separator、200%label、RTL。",
    "publicContractFields": "axis/semanticRole/label/spacingRole"
  },
  {
    "id": "ui.spec.draggablepanel",
    "title": "ResizablePanel",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.draggablepanel",
    "exports": [
      "ResizablePanel",
      "WorkbenchLayout"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx",
      "packages/ui/web/src/workbench-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#draggablepanel",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Page/Presentation Owner管layout及alive；UI管resize",
    "anatomy": "PanelContent/ResizeHandle/Collapse/Restore；ResizablePanel不是可拖浮窗。",
    "statePolicy": "resize draft→commit size；collapse记录上次尺寸；restore有效尺寸；保存偏好失败不影响当前可用视图。",
    "invalidCombinations": "无键盘resize、拖超bounds、折叠丢draft、whole content作为handle。",
    "lifecycleAndCleanup": "pointercapture/observer释放；panel content生命周期由PageHost，collapse不默认kill runtime。",
    "accessibility": "separator箭头调整、Home/End至界、明确折叠恢复；触摸handle且不抢scroll；reader当前尺寸与bounds。",
    "variantAxes": [
      "axis=horizontal/vertical；默认 horizontal。",
      "state=expanded/collapsed；默认 expanded。",
      "resizeEdge=start/end；默认 end；start 从左/上边界向较小坐标扩展。",
      "bounds=owner-min/max；必供，偏好恢复须clamp。"
    ],
    "geometryAndMotion": "drag0ms；handle命中外扩不遮内容；双击恢复defaultSize；窗口变小重新clamp但保留偏好。WorkbenchLayout保持阅读/工具卡片相同上下边界、8px外边距与间距；按共享几何的阅读与工具下限预算分栏，空间不足时完整覆盖阅读卡片。",
    "extremeData": "父容器0宽、极窄、双侧panel、200%内容、偏好超过新bounds。",
    "publicContractFields": "axis/resizeEdge/size/minimum/maximum/defaultSize/onSizeChange/resizeHandleProps；WorkbenchLayout(children/panel/preferredWidth)，geometry由共享布局提供"
  },
  {
    "id": "ui.spec.flex",
    "title": "Stack / Inline",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.flex",
    "exports": [
      "Flex",
      "Center"
    ],
    "implementationRefs": [
      "packages/ui/web/src/layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#flex",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Layout Owner；children各有语义owner",
    "anatomy": "Stack/Inline的Children/Gaps/Alignment/Wrap；一维公共API，来源Flex与Stack归一。",
    "statePolicy": "布局自身无命令状态；child变化按flow；不把视觉重排当业务排序。",
    "invalidCombinations": "order反转阅读序、Space另建spacing真源、随意negative gap、布局container可点击。",
    "lifecycleAndCleanup": "无业务Store；纯layout不订阅window除非对应adapter需要，observer释放。",
    "accessibility": "DOM阅读与visual顺序一致；被动不Tab；触摸命中由children；reader无多余group。",
    "variantAxes": [
      "direction=stack/inline；默认 stack。",
      "wrap=no-wrap/wrap；默认 no-wrap，窄行动组可wrap。",
      "alignment=start/center/end/stretch；默认 stretch于stack、start于inline。",
      "gap=semantic spacing；默认 standard，不任意像素。"
    ],
    "geometryAndMotion": "共同主轴/交叉轴；min-width:0语义等价支持长内容；gap不边距拼接；resize0ms。",
    "extremeData": "0children、长label、wrap多行、RTL、纵向200%、嵌套。",
    "publicContractFields": "direction/gapRole/align/justify/wrap/children"
  },
  {
    "id": "ui.spec.grid",
    "title": "Grid",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.grid",
    "exports": [
      "Grid"
    ],
    "implementationRefs": [
      "packages/ui/web/src/layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#grid",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Layout Owner；数据集合owner独立",
    "anatomy": "GridTracks/Cells/ResponsiveRules；二维轨道独立于child任意宽度。",
    "statePolicy": "容器变化→重新分配轨道；cell数据loading独立；不重排identity。",
    "invalidCombinations": "视觉dense重排打乱阅读、固定高度截字、普通grid全cell可焦点。",
    "lifecycleAndCleanup": "observer按adapter释放；stable itemIDs；layout不持选择状态。",
    "accessibility": "普通layout不加role=grid；仅交互二维导航另有合同；DOM顺序一致；触摸tile不重叠。",
    "variantAxes": [
      "columns=fixed-count/min-cell；默认 min-cell。",
      "alignment=shared-tracks；默认，对齐重复rows。",
      "responsive=declared-breakpoints；显式，禁止每页面随机值。"
    ],
    "geometryAndMotion": "minmax轨道和spacing token；不能按内容高短造成动作轨断裂；resize无easing。",
    "extremeData": "0cells、极宽/窄、长标签、不同比例图、200%文本和RTL。",
    "publicContractFields": "columnPolicy/minCellRole/gapRole/breakpointPolicy/alignment"
  },
  {
    "id": "ui.spec.header",
    "title": "PageHeader",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.header",
    "exports": [
      "PageHeader"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#header",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Page Owner供上下文动作；UI管主题阅读路径",
    "anatomy": "PageTitle/Context/PrimaryAction/SecondaryActions/optionalBreadcrumb。",
    "statePolicy": "title/context由Page状态更新；action pending自身反馈；header不是页面就绪状态机。",
    "invalidCombinations": "多个无关primary、Settings藏module header、长title压动作、header写业务fetch。",
    "lifecycleAndCleanup": "快捷键归Command Registry；header卸载不清page runtime；不缓存旧对象title。",
    "accessibility": "route焦点到主标题；标题不假button；actions可键盘触摸；reader上下文和明确动作。",
    "variantAxes": [
      "scope=page/panel；默认 page。",
      "action=none/one-primary；默认 none，主要承诺最多一个区域。",
      "overflow=wrap/menu；默认 menu低频动作。"
    ],
    "geometryAndMotion": "title与actions共享轨，subtitle可换行；header icon36等已有角色；不巨型装饰banner。",
    "extremeData": "长title、极窄、无动作、多context、global与module settings区别。",
    "publicContractFields": "title/context/scope/breadcrumb/primaryAction/secondaryActions"
  },
  {
    "id": "ui.spec.layout",
    "title": "PageLayout",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.layout",
    "exports": [
      "Layout",
      "Header"
    ],
    "implementationRefs": [
      "packages/ui/web/src/layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#layout",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Presentation/PageHost Owner管区域与生命周期；UI管排版",
    "anatomy": "Header/Main/Sidebar/Toc/Footer槽；PageLayout遵循平台PageHost政策。",
    "statePolicy": "route/resize→区域可见调整；page runtime boot由Kernel；layout不推导登录/业务ready。",
    "invalidCombinations": "每页造Shell、多个不明main、全页固定高度挡键盘、Layout承接业务boot。",
    "lifecycleAndCleanup": "PageHost负责alive/draft；layout observer释放；不能把sidebar collapse当销毁服务。",
    "accessibility": "landmarks和skip-to-main；焦点与route转移按平台；触摸键盘safe-area；隐藏区域inert。",
    "variantAxes": [
      "surface=page/split/detail；默认 page。",
      "sidebar=none/persistent/adaptive；默认 none。",
      "scroll=main/section；默认 main唯一主要scroll。"
    ],
    "geometryAndMotion": "轨道与minmax约束；共享header高度；resize0ms，区域开合motion role。",
    "extremeData": "超窄、软键盘、safe area、200%字、多滚动容器和嵌套Page。",
    "publicContractFields": "surface/regionSlots/sidebarPolicy/scrollPolicy/platformInsets"
  },
  {
    "id": "ui.spec.maskshadow",
    "title": "OverflowHint",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.maskshadow",
    "exports": [
      "OverflowHint"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#maskshadow",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Scroll Owner管提示；ScrollArea供metrics",
    "anatomy": "OverflowHint与ScrollArea关联的Start/EndIndicators；MaskShadow、ScrollShadow共享合同。",
    "statePolicy": "无overflow无hint；到start隐藏start，toend隐藏end；动态内容重新测量。",
    "invalidCombinations": "始终两侧阴影、遮按钮、遮全文却不能滚、两套不同mask真源。",
    "lifecycleAndCleanup": "scroll/Resize observers释放；仅展示不拥有scroll offset或数据。",
    "accessibility": "hint装饰不Tab；被遮内容可滚动键盘/触摸；reader不重复“阴影”，必要时提供scroll区域label。",
    "variantAxes": [
      "axis=horizontal/vertical；默认 vertical。",
      "signal=fade/edge-marker；默认 fade，主题可用edge-marker。",
      "visibility=actual-overflow；固定基于真实scroll位置。"
    ],
    "geometryAndMotion": "统一fade width角色，不遮关键actions/contrast；滚动跟随无easing。",
    "extremeData": "内容正好等宽、RTL scroll坐标、缩放、scrollbar宽度和高对比。",
    "publicContractFields": "axis/scrollMetrics/edgeVisibility/fadeRole"
  },
  {
    "id": "ui.spec.progressiveblur",
    "title": "SurfaceFade",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.progressiveblur",
    "exports": [
      "SurfaceFade"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#progressiveblur",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI/Presentation Owner管效果适用性；无业务owner",
    "anatomy": "SurfaceFade装饰层/ProtectedContentArea；不是内容或焦点拥有者。",
    "statePolicy": "实际空间连续性需求才启用；reduced/高对比降为静态边界；无业务pending状态。",
    "invalidCombinations": "无批准全局启用、模糊敏感值当安全、遮焦点、用blur表达loading。",
    "lifecycleAndCleanup": "清理compositor资源；离屏关闭效果；不持续requestAnimationFrame。",
    "accessibility": "装饰aria-hidden；文字不被遮关键部分；键盘触摸穿透；不假装禁用状态。",
    "variantAxes": [
      "use=approved-envelope/off；默认 off。",
      "effect=fade/blur；默认 fade，blur需明确价值。",
      "interaction=pass-through；固定不截pointer。"
    ],
    "geometryAndMotion": "blur/fade只在资产policy登记角色；性能预算与退化明确；不全屏毛玻璃叠层。",
    "extremeData": "长文字、低性能device、高对比、overscroll和多层blur。",
    "publicContractFields": "envelopeId/effectPolicy/scrollMetrics/protectedContentInsets"
  },
  {
    "id": "ui.spec.scrollarea",
    "title": "ScrollArea",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.scrollarea",
    "exports": [
      "ScrollArea"
    ],
    "implementationRefs": [
      "packages/ui/web/src/layout.tsx",
      "packages/ui/web/src/scrollarea.css"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/ElementSamples.tsx#ScrollArea",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Page/Scroll Owner管锚；UI管viewport",
    "anatomy": "Viewport/Content/Scrollbar/optionalEdgeHints；main与嵌套scroll明确。",
    "statePolicy": "user scroll更新offset；data resize按anchoring政策；loading/error属于children。",
    "invalidCombinations": "无限嵌套scroll、scroll锁不释放、滚动每帧set全局Store、横overflow裁掉不可达。",
    "lifecycleAndCleanup": "scroll/resize listener释放；activity模式在卸载或切换模式时释放600ms空闲计时器；持久offset由Page owner；滚动不重启业务任务。",
    "accessibility": "溢出时可键盘操作且有region label；touch惯性与nested手势；不trap Tab；reader不重复wrapper。",
    "variantAxes": [
      "axis=vertical/horizontal/both；默认 vertical。",
      "ownership=page/local；默认 local。",
      "scrollbarVisibility=native/activity；默认 native，activity仅在操作时显示。",
      "gutterAlignment=end/symmetric；默认end，symmetric在activity模式两侧预留相同滚动槽，WebKit使用auto。",
      "anchoring=browser/explicit-entity；默认 browser，消息由VirtualList明确。"
    ],
    "geometryAndMotion": "activity模式用overflow:auto，无溢出不显示；仅真实滚动显示10px透明轨道内4px中性thumb，空闲600ms隐藏绘制，悬停或聚焦不唤出，内容和命中轨道不跳动；手势0ms；padding避免最后一行被footer遮。",
    "extremeData": "无溢出、横code长行、RTL、粘底、缩放和键盘出现。",
    "publicContractFields": "axis/label/anchorPolicy/scrollPositionPort/edgeHints/scrollbarVisibility/gutterAlignment"
  },
  {
    "id": "ui.spec.card",
    "title": "Card",
    "category": "layout",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/layout.md#ui.spec.card",
    "exports": [
      "Card"
    ],
    "implementationRefs": [
      "packages/ui/web/src/layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/ElementSamples.tsx#Card",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Entity/Task Owner管卡内容与动作；UI管阅读单元",
    "anatomy": "Subject/Title/Meta/Body/Actions/optionalRecovery；一个可独立理解对象。",
    "statePolicy": "对象loading/ready/failed按view；card navigation不代表完成；内部action单独pending。",
    "invalidCombinations": "整卡onClick与子button双触发、只有标题无价值、每卡自定尺寸、loading清对象。",
    "lifecycleAndCleanup": "业务subscription归owner；asset handles释放；card回收不结束task。",
    "accessibility": "语义article/section；主导航为具名Link，禁止把整个含控件card变button；触摸各区；reader标题meta。",
    "variantAxes": [
      "role=reading/action/recovery；默认 reading。",
      "activation=none/navigate；默认 none，动作区另有按钮。",
      "emphasis=flat/selected；默认 flat，选中不等于hover。",
      "appearance=contained/plain；默认 contained；plain 内容共享父级表面，无描边、填充、圆角、阴影与额外内缩。"
    ],
    "geometryAndMotion": "统一标题/body/action轨道；高度由内容；不默认多层shadow或圆角巨卡。",
    "extremeData": "长摘要、多动作、缺图、失败对象、批量card与200%字。",
    "publicContractFields": "entityId/role/title/meta/content/navigation/actionViews/recoveryView"
  },
  {
    "id": "ui.spec.accordion",
    "title": "Accordion",
    "category": "disclosure",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/disclosure.md#ui.spec.accordion",
    "exports": [
      "Accordion"
    ],
    "implementationRefs": [
      "packages/ui/web/src/navigation.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#accordion",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner管展开；Page/Domain Owner管panel内容与alive",
    "anatomy": "Root/Item/Header/Trigger/Panel；标题与trigger关系明确，header辅助动作独立。",
    "statePolicy": "collapsed→expanded；lazy panel另有loading/error/retry；收起不表示业务任务停止；非法展开ID忽略并可诊断。",
    "invalidCombinations": "header整体button里嵌button、collapsed可Tab、collapse清dirty、multi却只保一个值。",
    "lifecycleAndCleanup": "展开值按stableID；收起时焦点若在panel移回trigger；observer/动画清理；draft归owner。",
    "accessibility": "Enter/Space展开；可选header箭头/Home/End定位；隐藏内容inert；触摸header目标；reader heading与expanded。",
    "variantAxes": [
      "expansion=single/multiple；默认 single，独立帮助段可multiple。",
      "initial=important-open/all-closed；默认 important-open。",
      "mount=preserve/conditional；默认 preserve仅按PageHost允许隐藏。"
    ],
    "geometryAndMotion": "所有 header 复用 Collapsible：起边 14px chevron、shared small gap、左对齐可换行 title；标题所有指针状态透明，以文字、箭头和键盘焦点反馈；panel 同起边并保留 shared top inset；reduced 即时；不固定高度裁内容。",
    "extremeData": "0项、超长标题、嵌套、panel有表单、lazy失败与200%字。",
    "publicContractFields": "items(id/title/content/keepMounted)/expanded/defaultExpanded/onExpandedChange；Web 当前支持独立多开"
  },
  {
    "id": "ui.spec.collapsible",
    "title": "Disclosure",
    "category": "disclosure",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/disclosure.md#ui.spec.collapsible",
    "exports": [
      "Collapsible"
    ],
    "implementationRefs": [
      "packages/ui/web/src/navigation.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#collapsible",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Owner管Disclosure；内容owner管状态",
    "anatomy": "DisclosureTrigger/SinglePanel/optionalSummary；只一个补充区域。",
    "statePolicy": "closed↔open；内部loading独立；收起不吞失败与正在审批状态。",
    "invalidCombinations": "关键错误默认藏、hover才展开、收起取消任务、无label chevron。",
    "lifecycleAndCleanup": "展开偏好可由Page持有；component清observer；不unmount仍running业务。",
    "accessibility": "Enter/Space；aria-expanded/controls；panel隐藏退出Tab；触摸trigger；关闭时子焦点回trigger。",
    "variantAxes": [
      "purpose=details/advanced-controls；默认 details。",
      "initial=open/closed；默认 closed，关键任务不得隐藏。",
      "content=passive/interactive；默认 passive，interactive有焦点与draft政策。",
      "motion=默认即时 / height；density=默认标准 / compact。",
      "appearance=默认标准 / inline；inline 沿正文起边，指示图标挂在起边外侧。",
      "onTitleActivate=未提供/打开主题；提供时标题与展开箭头是相邻按钮，箭头名称引用标题，不嵌套按钮。"
    ],
    "geometryAndMotion": "起边 14px 自有 chevron、shared small gap、左对齐可换行 title；默认、compact、inline与独立标题操作在悬停/按下/展开时透明，左右内距相等，文字/箭头/键盘焦点反馈；height 用共享 normal/out 转场，开合可中途反向，可变内容保持自然高度；reduced 即时；不整条 message 缩放。",
    "extremeData": "空panel、长日志、嵌套、未保存输入和流式增高。",
    "publicContractFields": "title/open/defaultOpen/onOpenChange/keepMounted（默认 true）/triggerProps/motion/density/appearance/onTitleActivate；aria-expanded/controls、箭头可读名称与关闭焦点由组件拥有"
  },
  {
    "id": "ui.spec.anchor",
    "title": "SectionNav",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.anchor",
    "exports": [
      "SectionNav"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#anchor",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Document/Route Owner管章节identity；UI管定位",
    "anatomy": "SectionNav/SectionLinks/ActiveSection；与正文真实heading IDs关联。",
    "statePolicy": "scroll→activeSection；activate定位真实标题；不存在不伪更新成功锚点。",
    "invalidCombinations": "目录指不存在ID、active只靠颜色、点击平滑却永不焦点、全局window与局部scroll混用。",
    "lifecycleAndCleanup": "Intersection/scroll observers释放；history与深链由Route owner；不在导航复制正文。",
    "accessibility": "Link Enter、新标签可深链；route定位后焦点标题；触摸有可读项；reader当前章节。",
    "variantAxes": [
      "sync=scroll/location；默认 scroll。",
      "navigation=instant/smooth；默认遵循MotionPolicy。",
      "layout=rail/inline；默认 rail，窄屏inline。"
    ],
    "geometryAndMotion": "目录与content轨道统一；scroll-margin适配sticky header；reduced不用smooth。",
    "extremeData": "长heading、重复ID、动态章节、嵌套scroll、URL不存在。",
    "publicContractFields": "sections/activeId/scrollContainer/headingResolver/navigationPolicy"
  },
  {
    "id": "ui.spec.breadcrumb",
    "title": "Breadcrumb",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.breadcrumb",
    "exports": [
      "Breadcrumb"
    ],
    "implementationRefs": [
      "packages/ui/web/src/navigation.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#breadcrumb",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Hierarchy/Route Owner管路径；UI管breadcrumb",
    "anatomy": "AncestorLinks/CurrentLabel/OverflowAncestors；层级真实不是浏览历史。",
    "statePolicy": "层级更新→路径；activate祖先route；失效祖先显示状态或重查，不能编造父目录。",
    "invalidCombinations": "current href=\"#\"、路径label当ID、祖先无权限仍泄名、separator可焦点。",
    "lifecycleAndCleanup": "route owner管路径与返回；overflow anchor释放；不把最近打开页当祖先。",
    "accessibility": "nav label+有序层级；祖先Link可键盘，overflow Menu；触摸能看完整路径；current aria-current。",
    "variantAxes": [
      "collapse=none/middle-menu；默认 middle-menu仅不足空间。",
      "current=non-link/link-if-task；默认 non-link。",
      "source=hierarchy；固定来源owner。"
    ],
    "geometryAndMotion": "separator装饰，长current可换行/完整读；不缩字；RTL方向policy。",
    "extremeData": "超深层级、同名、移位/删除祖先、长路径和窄屏。",
    "publicContractFields": "ancestorDestinations/currentNode/collapsePolicy/navigationPort"
  },
  {
    "id": "ui.spec.burger",
    "title": "NavigationToggle",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.burger",
    "exports": [
      "NavigationToggle"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#burger",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Shell/Presentation Owner管nav政策；UI管toggle",
    "anatomy": "NavigationToggleTrigger/Glyph/AccessibleLabel；只切导航可见性。",
    "statePolicy": "closed→open→closed；overlay和persistent rail不同焦点政策；不是route切换。",
    "invalidCombinations": "仅三个横线无label、toggle同时去首页、关闭hidden nav仍可Tab。",
    "lifecycleAndCleanup": "Shell持状态；跨断点不会双render两套可聚焦nav；卸载释放所属overlay。",
    "accessibility": "Enter/Space，expanded/controls；keyboard overlay进入nav，Escape返回；触摸可见；reader显示/隐藏导航。",
    "variantAxes": [
      "mode=expand-rail/open-overlay；按viewport policy选择。",
      "visibility=open/closed；默认由Shell提供。",
      "label=show/hide-navigation；随动作但对象固定。"
    ],
    "geometryAndMotion": "header36角色轮廓，glyph为navigation.toggle；motion不延迟可用；reduced静态。",
    "extremeData": "极窄、键盘打开、当前nav焦点、窗口跨断点。",
    "publicContractFields": "navigationId/mode/open/onToggle/platformPolicy"
  },
  {
    "id": "ui.spec.draggablesidenav",
    "title": "ResizableNavigationRail",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.draggablesidenav",
    "exports": [
      "ResizableNavigationRail"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#draggablesidenav",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Shell/Layout Owner管rail与偏好；UI复用resize",
    "anatomy": "NavigationRail/ResizeHandle/CollapseRestore；扩展ResizablePanel而不重写导航。",
    "statePolicy": "resize→preference save；collapse保留active route与上次宽度；保存失败当前仍可用。",
    "invalidCombinations": "折叠删route状态、rail拖动抢所有点击、另造resize实现与双偏好真源。",
    "lifecycleAndCleanup": "PageHost持alive；Resize与preferences port复用；无另一个nav Store。",
    "accessibility": "handle键盘箭头与折叠按钮；nav本身Link语义；touch不整rail拖；reader宽度与目的。",
    "variantAxes": [
      "layout=expanded/collapsed；默认 expanded。",
      "resize=allowed/fixed-platform；默认 allowed Desktop，Mobile按平台。",
      "bounds=rail-policy；显式min/max。"
    ],
    "geometryAndMotion": "导航label/action共同轨道；0ms跟手；collapse normal；icon模式仍提供名称。",
    "extremeData": "长会话名、200%字、0宽父容器、屏幕resize与RTL侧栏。",
    "publicContractFields": "navigationModel/sizeView/bounds/collapsed/resizePort"
  },
  {
    "id": "ui.spec.pagination",
    "title": "Pagination",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.pagination",
    "exports": [
      "Pagination"
    ],
    "implementationRefs": [
      "packages/ui/web/src/data.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#pagination",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Query/Route Owner管分页；UI管入口",
    "anatomy": "Previous/Pages/Next/PageSize/ResultCount；页号与cursor模式不混。",
    "statePolicy": "activate page→querying→new page/failed；pending保留旧page标状态；筛选变化reset政策由Query owner。",
    "invalidCombinations": "未知总数造页号、next禁用只灰不解释、失败current跳新页但数据旧。",
    "lifecycleAndCleanup": "query取消旧页；page URL可深链由Route；selected数据政策由owner。",
    "accessibility": "具名上一页/下一页，current page；keyboard不全组陷阱；touch命中；reader第几页与真实数量。",
    "variantAxes": [
      "data=page-number/cursor；默认 page-number；cursor无未知总页号。",
      "size=fixed/selectable；默认 fixed。",
      "range=known/unknown-total；默认 unknown-total。"
    ],
    "geometryAndMotion": "页按钮按compact角色，ellipsis非按钮除非有明确跳转任务；不让总页变更整条抖。",
    "extremeData": "0结果、1页、巨大页数、末页删除、总数未知和长locale。",
    "publicContractFields": "page/cursor/pageSize/totalState/onNavigate/onPageSizeChange/queryState"
  },
  {
    "id": "ui.spec.sidenav",
    "title": "NavigationRail",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.sidenav",
    "exports": [
      "SideNav"
    ],
    "implementationRefs": [
      "packages/ui/web/src/navigation.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#sidenav",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Shell/Route Owner管导航语义；UI管投影",
    "anatomy": "NavGroups/Links/ActiveMarker/Notification/GlobalSettings；nav不是Tabs。",
    "statePolicy": "route active投影；未读由业务；点击导航恢复页面上下文；登录blocked由Shell解释。",
    "invalidCombinations": "全局Settings藏Agent里、点nav销毁全部runtime、active与selected对象混同、icon无名。",
    "lifecycleAndCleanup": "PageHost持页面alive；nav无业务初始化；commands registry不重复；换账号清旧scope。",
    "accessibility": "nav landmark+Link aria-current；键盘有名称；touch bottom遵同语义；notification不取代label。",
    "variantAxes": [
      "level=global/workspace；必选全局Settings归global。",
      "presentation=rail/list/bottom；按平台。",
      "collapse=expanded/icon；默认 expanded，icon必须label。"
    ],
    "geometryAndMotion": "统一轨道与active marker；header/main入口层级清晰；normal仅指示切换。",
    "extremeData": "长名称、多workspaces、未读巨大、插件入口消失和窄screen。",
    "publicContractFields": "navModel/activeDestination/presentation/globalEntries/notificationViews"
  },
  {
    "id": "ui.spec.steps",
    "title": "StepProgress",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.steps",
    "exports": [
      "Steps"
    ],
    "implementationRefs": [
      "packages/ui/web/src/navigation.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#steps",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Journey Owner管步骤前置；UI管进度表达",
    "anatomy": "StepList/StepLabel/Current/Completed/Blocked/optionalNavigation。",
    "statePolicy": "not-started→current→completed或blocked；下一步依真实前置；回退不自动回滚已完成业务。",
    "invalidCombinations": "点击下一步=完成、未验证跳安全步骤、branch画成固定线却不说明、status-only小点可点。",
    "lifecycleAndCleanup": "Journey Owner持progress；Step组件不检查协议；timer不判断完成。",
    "accessibility": "status-only不焦点；可导航步有button/link且说明可达；reader当前/总/阻断；touch不是小圆点唯一入口。",
    "variantAxes": [
      "process=linear/branched；默认 linear，branched需owner给合法下一步。",
      "interaction=status-only/navigable；默认 status-only。",
      "progress=owner-confirmed；固定。"
    ],
    "geometryAndMotion": "step marker与文本同轨；narrow可竖排；completed标记不靠绿；动效normal只表示位置。",
    "extremeData": "跳步骤、异步等待、分支重选、长label、恢复会话和失败。",
    "publicContractFields": "stepGraph/currentStep/completedIds/blockedReasons/navigationActions"
  },
  {
    "id": "ui.spec.tabs",
    "title": "Tabs",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.tabs",
    "exports": [
      "Tabs"
    ],
    "implementationRefs": [
      "packages/ui/web/src/navigation.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#tabs",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Page/Route Owner管panel和alive；UI管tab交互",
    "anatomy": "TabHeader(TabList/Triggers/ActiveIndicator + optional extra actions)/TabPanels；同上下文平级内容。extra 不进入 tablist 的方向键与选中状态。",
    "statePolicy": "focus tab与selected分开manual；activate→panel loading/ready/error；切tab不等于完成panel任务。",
    "invalidCombinations": "Tabs当全局Shell、隐藏panel可Tab、箭头触发昂贵请求无manual、切换清draft。",
    "lifecycleAndCleanup": "PageHost管alive；panel保留draft/scroll；组件不得每次切换重boot runtime。",
    "accessibility": "单Tab入tablist，箭头/Home/End；manual Enter；aria-controls/selected；隐藏panel inert；touch label；reader标题。",
    "variantAxes": [
      "activation=automatic/manual；默认 automatic仅轻本地panel。",
      "mount=preserve/conditional；PageHost政策决定，默认preserve有边界。",
      "route=local/deep-link；默认 local。"
    ],
    "geometryAndMotion": "统一tab轨道，normal indicator；过多可滚/overflow；200%不缩字；reduced即时。",
    "extremeData": "disabled tab、panel dirty、重请求、深链接失效、tab移除。",
    "publicContractFields": "items/value/defaultValue/onValueChange/panelClassName/extra；extra 与 tablist 同轨，窄视口可自然换行，保留完整操作。"
  },
  {
    "id": "ui.spec.tree",
    "title": "Tree",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.tree",
    "exports": [
      "Tree"
    ],
    "implementationRefs": [
      "packages/ui/web/src/navigation.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#tree",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Hierarchy/Selection Owner管树与权限；UI管导航",
    "anatomy": "TreeRoot/TreeItems/Expand/Label/optionalCheck/LoadStatus；导航与check分开。",
    "statePolicy": "expand→loading children→expanded/failed；selected与expanded分开；unknown children不等于leaf。",
    "invalidCombinations": "展开=选中、未加载=leaf、cascade越权、循环无限递归、label当ID。",
    "lifecycleAndCleanup": "load requests取消；稳定nodeID；fold子焦点移父；check集合归Selection owner。",
    "accessibility": "Arrow上下可见节点，左右展开/收，Home/End；typeahead；readerlevel/expanded/selected；touch独立expand/选择。",
    "variantAxes": [
      "purpose=navigate/select；默认 navigate。",
      "load=eager/lazy；默认 eager。",
      "check=none/cascade/independent；默认 none，cascade有范围政策。"
    ],
    "geometryAndMotion": "缩进与indicator统一，深层不压字到无宽；水平scroll或路径详情；展开normal。",
    "extremeData": "循环数据、超深、上万节点、partial权限、lazy空与失败。",
    "publicContractFields": "nodes(id/label/children/disabled/icon/trailing)/expanded/defaultExpanded/onExpandedChange/selectedId/onSelect/label；行固定箭头槽与左对齐标签轨，嵌套组拥有缩进与连接线"
  },
  {
    "id": "ui.spec.commandpalette",
    "title": "CommandPalette",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.commandpalette",
    "exports": [
      "CommandPalette",
      "CommandPicker"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#commandpalette",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Command/Directory Owner管可执行集合；UI管统一查找",
    "anatomy": "Dialog/Search/GroupedResults/CommandOrObjectMeta/ShortcutHint/EmptyRecovery。",
    "statePolicy": "open→query→results/empty/failed→choose；危险命令进入确认，palette选择不代表批准。",
    "invalidCombinations": "palette绕权限、快捷键重复注册、对外品牌命令canonical化、第一项默认危险执行。",
    "lifecycleAndCleanup": "registry真实命令集合；query取消；选命令后焦点交任务；恢复trigger可能已卸载用安全fallback。",
    "accessibility": "注册快捷键打开，keyboard焦点搜索；Arrow/Enter选择、Escape返回来源；touch入口可见；reader对象/命令类型。",
    "variantAxes": [
      "result=command/object；每项必选，分别执行/导航。",
      "scope=global/workspace；默认 global有明确可见scope。",
      "query=local/remote-mixed；默认 local，remote部分标等待。"
    ],
    "geometryAndMotion": "复用Dialog和Autocomplete轨道；结果分组非满屏卡；normal进出，输入0ms。",
    "extremeData": "重复命令名、无权限、远端迟到、无硬键盘、空query近期项。",
    "publicContractFields": "scope/commandRegistry/objectQueryPort/resultViews/onExecute/onNavigate"
  },
  {
    "id": "ui.spec.contextmenu",
    "title": "ContextMenu",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.contextmenu",
    "exports": [
      "ContextMenu"
    ],
    "implementationRefs": [
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#contextmenu",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Domain Owner供commands；UI Overlay Owner管context",
    "anatomy": "ObjectAnchor/MenuItems/Groups/Submenus；复用Menu命令合同。",
    "statePolicy": "open冻结target identity→choose→命令；target失效关闭；不可用项有原因，不能查权限后闪可用。",
    "invalidCombinations": "右击即执行、index目标、长按唯一入口、菜单打开后target换对象。",
    "lifecycleAndCleanup": "document listeners仅所属scope；close释放；不页面全局抓所有contextmenu。",
    "accessibility": "Shift+F10/menu-key，箭头菜单，Escape回对象；touch长按有visible more替代；reader目标与动作。",
    "variantAxes": [
      "entry=pointer-context/keyboard/long-press；默认提供全部适用入口。",
      "scope=object；固定当前targetID。",
      "placement=point/element/sheet；按输入平台。"
    ],
    "geometryAndMotion": "Menu轨道与normal，point anchor collision；touch改Sheet按平台，不用hover submenu。",
    "extremeData": "虚拟行回收、object被删、右击在文字选区、嵌套菜单与窗口边。",
    "publicContractFields": "targetId/commands/entryMode/anchorView/menuScope"
  },
  {
    "id": "ui.spec.dropdownmenu",
    "title": "Menu",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.dropdownmenu",
    "exports": [
      "Menu"
    ],
    "implementationRefs": [
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#dropdownmenu",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Menu Owner管交互；Domain Owner供命令和选择",
    "anatomy": "Root/Trigger/Popup/Item/Label/Shortcut/Separator/Checkbox/Radio/Submenu；Item角色互斥。",
    "statePolicy": "closed→open→focus item→activate；command pending在任务投影，menu关闭不冒完成；check/radio更新值。",
    "invalidCombinations": "menu内任意表单、submenu hover唯一、开菜单发默认命令、focus掉body。",
    "lifecycleAndCleanup": "单scope stack与portal；anchor消失关闭；listeners释放；commands一源。",
    "accessibility": "Arrow/Home/End/typeahead；submenu左右；Escape逐级回trigger；touch不靠hover；menu item disabled有原因。",
    "variantAxes": [
      "item=command/check/radio/submenu；每项必选。",
      "scope=window-local；固定host绑定。",
      "close=after-command/keep-for-choice；默认 after-command，multi可keep。"
    ],
    "geometryAndMotion": "icon/label/shortcut/trailing共享轨；danger组separator；normal开合，collision无弹簧。",
    "extremeData": "长label、全禁用、几十项、submenu越屏、RTL和嵌入host。",
    "publicContractFields": "menuId/items/itemKind/anchor/portalScope/closePolicy/onCommand/onChoice"
  },
  {
    "id": "ui.spec.popover",
    "title": "Popover",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.popover",
    "exports": [
      "Popover"
    ],
    "implementationRefs": [
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#popover",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Overlay Owner管anchor/focus；Task Owner管dirty",
    "anatomy": "Root/Trigger/Anchor/Popup/Title/Content/Close；PopoverGroup共享singleton scope。",
    "statePolicy": "closed→opening→open→closing；presentation不等于business pending；dirty关闭向owner请求。",
    "invalidCombinations": "pointer开强制focus、非modaltrap、点击外部丢草稿、global portal跨native window。",
    "lifecycleAndCleanup": "portal scope与window绑定；scroll/resize监听清理；关闭不终止已提交业务。",
    "accessibility": "pointer开不抢焦点，keyboard开进入；Escape关闭回trigger；鼠标浮层外的输入保留自身Escape处理，浮层同时关闭；非modal不trap；touch短任务可Sheet；reader标题。",
    "variantAxes": [
      "purpose=info/short-task；默认 info，长输入用Dialog/Drawer。",
      "modality=nonmodal；默认固定，modal任务用Dialog。",
      "dismiss=outside/explicit/dirty-aware；默认 outside，dirty-aware保草稿。"
    ],
    "geometryAndMotion": "触发anchor与positionAnchor分离；gap默认4px，Mobile附件距＋按钮上边8px；glass只透明容器；稳定anchor collision，normal入出<=4px提案；right-bottom/left-bottom对齐定位表面底边；positionAnchor尺寸、滚动与入场动画由renderer跟随，窄窗口约束可见边界；单scope只一个同组popover；不重复叠影。",
    "extremeData": "anchor移动/卸载、文本放大、窗口边、多层popover、input dirty。",
    "publicContractFields": "popoverId/groupId/anchor/open/purpose/dismissPolicy/focusPolicy/onRequestClose；Web appearance=raised/glass, positionAnchor, gap；positionAnchor只负责定位，trigger保留关闭与焦点语义"
  },
  {
    "id": "ui.spec.tooltip",
    "title": "Tooltip",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.tooltip",
    "exports": [
      "Tooltip"
    ],
    "implementationRefs": [
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#tooltip",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Overlay Owner；文案与binding各owner供",
    "anatomy": "TriggerAssociation/PlainHint/Shortcut；无交互content。TooltipGroup 对同scope的多个trigger共享delay政策和有界当前hint。",
    "statePolicy": "idle→delayed visible→hidden；Escape可关闭；trigger移除即隐藏；不是错误恢复唯一路径。",
    "invalidCombinations": "Tooltip含按钮/表单、disabled原因唯一藏里面、icon无label仅tooltip、全值触摸不可读。",
    "lifecycleAndCleanup": "delay timer/portal清理；每scope有界；visible不发业务请求；group内快速换trigger取消旧delay，不让旧hint迟到覆盖新对象。",
    "accessibility": "aria-describedby不重复label；无focus trap；reader按关联读说明；touch不依赖长按tooltip。",
    "variantAxes": [
      "purpose=name/shortcut/full-value；默认 name。",
      "entry=hover+focus；固定双入口，touch关键说明在正文。",
      "timing=policy；统一delay，不各页计时。"
    ],
    "geometryAndMotion": "plain文本边界和normal淡入；不箭头摇摆；reduced静态。",
    "extremeData": "长说明、截断全值、disabled不可焦点trigger、多个密集trigger。",
    "publicContractFields": "hintId/content/triggerRef/purpose/timingPolicy"
  },
  {
    "id": "ui.spec.modal",
    "title": "Dialog / ConfirmDialog",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.modal",
    "exports": [
      "Dialog"
    ],
    "implementationRefs": [
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#modal",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Overlay Owner管modal；Domain/Draft Owner管后果和提交",
    "anatomy": "DialogRoot/Title/Description/Body/Footer/Close；ConfirmDialog说明对象、范围、后果。公共工具表面统一18px面板、16px内容、12px标题/10px底部内距；无装饰分隔线；36px/8px控件、次操作中性底色、提交主按钮；颜色随UIProvider令牌。",
    "statePolicy": "closed→open→editing/asking→submitting→confirmed/failed；请求关闭先判断dirty/pending；失败保留上下文。",
    "invalidCombinations": "Enter默认批准权限、无title、遮罩丢dirty、关闭先清实体、scroll锁残留。",
    "lifecycleAndCleanup": "window stack/scroll锁成对释放；close不等于cancel business；draft归Task owner。",
    "accessibility": "modal trap focus且其他scope inert；Escape遵dismiss；关闭恢复来源或安全fallback；touchback同政策；reader标题描述。",
    "variantAxes": [
      "kind=task/confirm；必选，危险confirm不是通用boolean。",
      "dismiss=allowed/dirty-aware/explicit-only；默认 dirty-aware。",
      "initialFocus=safe/task-input；默认 safe，审批不落批准。"
    ],
    "geometryAndMotion": "明确标题/body/footer轨道；内容有界滚动，键盘不遮动作；normal/slow空间动效。",
    "extremeData": "超长文、嵌套confirm、来源卸载、软键盘、200%字与后台提交。",
    "publicContractFields": "dialogId/kind/title/description/dismissPolicy/initialFocus/taskView/onRequestClose/returnFocus (web lazy task destination; null restores source)"
  },
  {
    "id": "ui.spec.drawer",
    "title": "Drawer",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.drawer",
    "exports": [
      "Drawer"
    ],
    "implementationRefs": [
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#drawer",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Page/Task Owner管对象和draft；Overlay Owner管drawer",
    "anatomy": "Title/Body/TaskFooter/Close；侧边任务与底层上下文关联。",
    "statePolicy": "closed→open→loading/ready/editing/failed；底层选择变更须对drawer object identity裁定，不随便覆盖dirty。",
    "invalidCombinations": "阅读drawer无故trap、底层对象换导致丢dirty、mobile硬挤side、关闭=删除。",
    "lifecycleAndCleanup": "resource/query清理；dirty/task由owner；side drawer不新开隐形page runtime。",
    "accessibility": "modal才trap；keyboard开进入标题/input，nonmodal可返回底层；Escape按dirty；touchback；reader对象标题。",
    "variantAxes": [
      "modality=nonmodal/modal；默认 nonmodal仅阅读详情；需专注输入可modal。",
      "placement=side/platform-sheet；按平台，默认 Desktop side。",
      "dismiss=allowed/dirty-aware；默认 dirty-aware。"
    ],
    "geometryAndMotion": "侧边width bounds与main保底；Mobile用Sheet平台政策；normal/slow位移，reduced即时。",
    "extremeData": "长详情、窄screen、底层对象删除、来源焦点消失和未保存。",
    "publicContractFields": "objectId/modality/platformPlacement/dismissPolicy/contentView/taskActions"
  },
  {
    "id": "ui.spec.floatingsheet",
    "title": "Sheet",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.floatingsheet",
    "exports": [
      "Sheet",
      "BottomSheet"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx",
      "packages/ui/web/src/overlays.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#floatingsheet",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Overlay/Platform Owner管sheet；Task Owner管任务",
    "anatomy": "SheetRoot/Title/Content/Handle/Close/TaskFooter。",
    "statePolicy": "closed→open→height-change→closed；gesture请求关闭仍判断dirty；拖到中间height不是业务完成。",
    "invalidCombinations": "下滑丢draft、drag唯一关闭入口、内容scroll抢关闭、未释放遮罩。",
    "lifecycleAndCleanup": "pointercapture/scroll锁释放；task继续归owner；高度偏好scope明确。",
    "accessibility": "modal focus trap；touchdrag有明确关闭按钮替代；back按dirty；reader标题/展开高度不逐像素announce。",
    "variantAxes": [
      "height=content/partial/full；默认 content有max。",
      "modality=modal/nonmodal；默认 modal选择任务。",
      "dismiss=gesture/explicit/dirty-aware；默认 dirty-aware。"
    ],
    "geometryAndMotion": "safe-area/insets与键盘；Web body伸缩滚动，footer独立固定且不收缩；拖0ms，release normal；reduced保直接交互无装饰位移。",
    "extremeData": "短/超长、软键盘、手势与内部scroll冲突、屏幕旋转和200%字。",
    "publicContractFields": "sheetId/heightPolicy/modality/dismissPolicy/insets/taskView/onRequestClose/footer (web fixed task actions outside body)/returnFocus (web deliberate task destination; null restores source)"
  },
  {
    "id": "ui.spec.floatingpanel",
    "title": "FloatingPanel",
    "category": "overlay",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/overlay.md#ui.spec.floatingpanel",
    "exports": [
      "FloatingPanel"
    ],
    "implementationRefs": [
      "packages/ui/web/src/advanced-layout.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#floatingpanel",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Window/Presentation Owner管位置；Task Owner管后台",
    "anatomy": "WindowTitle/DragHandle/Content/Pin/Restore/Close；非模态工具窗。",
    "statePolicy": "open→move/pin/minimize/close；视图关闭不终止后台任务；需要stop单独command。",
    "invalidCombinations": "close=停止Agent、漂屏外无法恢复、整个内容可拖、重复相同panel无singleton。",
    "lifecycleAndCleanup": "位置偏好归window scope；observer/capture释放；后台订阅由task owner持有。",
    "accessibility": "title handle有键盘移动或恢复位置；不trap；touchdrag保点击控件；reader窗口标题与固定状态。",
    "variantAxes": [
      "position=free/pinned；默认 free有viewport bounds。",
      "size=fixed/resizable；默认 fixed，resize复用Panel。",
      "task=monitor/control；默认 monitor，控制需要具名actions。"
    ],
    "geometryAndMotion": "window内bounded位置，拖0ms；恢复normal；不画OS伪装控制无handler。",
    "extremeData": "窗口缩小、屏外旧位置、多panel、内容重、触摸与scroll。",
    "publicContractFields": "panelId/title/position/bounds/pinned/restoreAction/taskView"
  },
  {
    "id": "ui.spec.carousel",
    "title": "Carousel",
    "category": "media",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/media.md#ui.spec.carousel",
    "exports": [
      "Carousel"
    ],
    "implementationRefs": [
      "packages/ui/web/src/media.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#carousel",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Resource/Selection Owner管媒体；UI管轮播",
    "anatomy": "Slides/Previous/Next/Position/optionalPlay/Pause/Indicators。",
    "statePolicy": "manual choose→loading→ready/failed；auto需用户显式启动，focus/hover/隐身暂停；failed可跳下一张。",
    "invalidCombinations": "默认自播、只有小dots可选、index错配资源、失败永远转loading。",
    "lifecycleAndCleanup": "auto timer/media handle释放；hidden停auto；index变化按slideID。",
    "accessibility": "具名prev/next与位置；keyboard按控制不抢全页箭头；touchswipe有按钮替代；reader当前第几张。",
    "variantAxes": [
      "playback=manual/explicit-auto；默认 manual。",
      "loop=off/on；默认 off，on需位置说明。",
      "content=media-only；默认，非营销自动旋转。"
    ],
    "geometryAndMotion": "统一ratio或bounded height；normal换张，reduced直接；不自动把读者拉走。",
    "extremeData": "0/1/上千张、不同ratio、失败slide、RTL与大字。",
    "publicContractFields": "slideIds/currentId/playbackPolicy/loop/mediaViews/onChoose"
  },
  {
    "id": "ui.spec.image",
    "title": "Image / ImageViewer",
    "category": "media",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/media.md#ui.spec.image",
    "exports": [
      "Image",
      "ImageViewer"
    ],
    "implementationRefs": [
      "packages/ui/web/src/media.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#image",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Resource Owner管解析/权限；UI管图与viewer",
    "anatomy": "ResolvedImage/Alt/Fallback/optionalViewer；ImageViewer有Zoom/Navigation/Save/Close。",
    "statePolicy": "loading→ready/failed/expired；viewer open独立；zoom不改源资源；失效显示重试/保存合法替代。",
    "invalidCombinations": "src当永久ID、未知图片假占位、未授权保存、viewer关闭资源任务丢失。",
    "lifecycleAndCleanup": "resolver/objectURL/decoder handles释放；preview按resourceID；不在Image独立下载cache。",
    "accessibility": "image alt按内容purpose；装饰alt空；viewer键盘zoom/关闭/前后，touchpinch有按钮替代；焦点返回来源。",
    "variantAxes": [
      "use=inline/thumbnail/viewer；默认 inline。",
      "fit=contain/cover；默认 contain，cover需实际裁切可理解。",
      "group=single/preview-group；默认 single。"
    ],
    "geometryAndMotion": "ratio保布局；zoom直接跟手；viewer开合normal；不对每张图随机radius。",
    "extremeData": "巨大尺寸、EXIF方向、动画图、透明、下载不全、缺alt和超长描述。",
    "publicContractFields": "resourceId/resourceView/alt/purpose/fit/ratio/viewerCapabilities/groupIds"
  },
  {
    "id": "ui.spec.htmlpreview",
    "title": "HtmlPreview",
    "category": "media",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/media.md#ui.spec.htmlpreview",
    "exports": [
      "HtmlPreview"
    ],
    "implementationRefs": [
      "packages/ui/web/src/media.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#htmlpreview",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Security/Resource Owner管sandbox政策；UI管预览",
    "anatomy": "SandboxSurface/SourceLabel/LoadStatus/BlockedNotice/OpenExternal/RawSource。",
    "statePolicy": "resolve→sandbox load→ready/blocked/failed；错误可看源或合法外部打开；ready仅预览成功不验证内容。",
    "invalidCombinations": "默认执行scripts、同origin带credential、内容自开宿主文件、ready说可信。",
    "lifecycleAndCleanup": "sandbox/worker资源释放；no host credentials；external交平台port，不能用preview泄漏令牌。",
    "accessibility": "iframe/renderer有标题，keyboard能进出；不focus trap；touch滚动有界；reader有源与限制。",
    "variantAxes": [
      "network=blocked/allowlist；默认 blocked。",
      "resources=inline/embedded；embedded 仅允许 data: 依赖，仍禁止外部网络和脚本。",
      "scripts=blocked/approved-sandbox；默认 blocked。",
      "handoff=preview/external-open；默认 preview不执行宿主能力。"
    ],
    "geometryAndMotion": "预览边界清晰，尺寸bounded；loading不盖全部控制；不动效掩盖重载。",
    "extremeData": "恶意脚本、链接导航、弹窗、跨域fetch、大HTML与崩溃。",
    "publicContractFields": "resourceId/sourceView/sandboxPolicy/networkAllowlist/openExternalPort"
  },
  {
    "id": "ui.spec.qrcode",
    "title": "QrCode",
    "category": "media",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/media.md#ui.spec.qrcode",
    "exports": [
      "QrCode"
    ],
    "implementationRefs": [
      "packages/ui/web/src/media.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#qrcode",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "DeviceLink/Auth Owner管session；UI管机器符号",
    "anatomy": "QrSymbol/QuietZone/Purpose/Expiry/Refresh/Status；payload来自业务session。",
    "statePolicy": "loading→ready→scanned/waiting-approval/expired/confirmed；扫描不等于登录；刷新轮换session由owner。",
    "invalidCombinations": "扫码=授权、二维码圆角美化不可扫、旧码刷新只换图未换session、payload进日志。",
    "lifecycleAndCleanup": "expiry clock由session owner；组件不自己生成安全payload；unmount释放显示handle不伪撤销。",
    "accessibility": "不可扫码用户有合法替代或平台说明；refresh可键盘触摸；reader目的与到期不读秘密payload。",
    "variantAxes": [
      "purpose=device-link/login/share；必选。",
      "payload=ready/loading/expired；默认 loading。",
      "display=screen/export-approved；默认 screen，认证码不默认export。"
    ],
    "geometryAndMotion": "严格quiet zone/contrast，尺寸按真实扫描打样；无圆角/gradient破坏modules；状态不盖码。",
    "extremeData": "高DPI、低亮度、长payload、小屏、到期扫码与截图旧码。",
    "publicContractFields": "sessionId/purpose/payloadView/expiry/status/refreshAction/alternativePath"
  },
  {
    "id": "ui.spec.call-control",
    "title": "CallControl",
    "category": "media",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/media.md#ui.spec.call-control",
    "exports": ["CallControl"],
    "implementationRefs": ["packages/ui/web/src/media.tsx", "packages/ui/web/src/styles.css"],
    "specimenRef": "packages/prototypes/shared/ui-system/ElementSamples.tsx#CallControl",
    "platformSupport": [
      { "renderer": "web", "status": "implemented" },
      { "renderer": "lynx", "status": "unsupported", "reason": "No native Lynx media control adapter" }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Call runtime owns media state; shared UI owns target, caption and focus",
    "anatomy": "IconButton/Caption/ExecutionSlot/UnavailableReason",
    "statePolicy": "Selection reflects confirmed media state; pending and unavailable use action contracts",
    "invalidCombinations": "Local private button chrome, inaccessible captions, optimistic media success",
    "lifecycleAndCleanup": "No media ownership; unmount retains no tracks or timers",
    "accessibility": "One named 64px target; selected aria-pressed; keyboard focus; caption is decorative",
    "variantAxes": ["selected=true/false", "tone=neutral/danger", "execution=idle/pending"],
    "geometryAndMotion": "64px circle, 10px caption gap; no layout movement on state change",
    "extremeData": "Long bilingual captions, pending cleanup, denied permission, coarse pointer",
    "publicContractFields": "actionId/label/iconId/selected/availability/execution/onActivate"
  },
  {
    "id": "ui.spec.video",
    "title": "VideoPlayer",
    "category": "media",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/media.md#ui.spec.video",
    "exports": [
      "VideoPlayer"
    ],
    "implementationRefs": [
      "packages/ui/web/src/media.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#video",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Media/Resource Owner管播放与访问；UI管control",
    "anatomy": "MediaSurface/PlayPause/Timeline/Time/Volume/Captions/Fullscreen/Status。",
    "statePolicy": "idle→loading→playing/paused/buffering/failed/ended；seek需确认可播；格式不支持给保存替代。",
    "invalidCombinations": "autoplay带声、假时长、播放器关闭不释放、触摸无替代控件、seek未成功先跳确认值。",
    "lifecycleAndCleanup": "media/decoder/listeners释放；visibility是否pause按policy；后台播放由Media owner。",
    "accessibility": "keyboardplay/seek/volume/fullscreen具名；touch大目标；字幕可操作；reader时间和值，非每帧宣布。",
    "variantAxes": [
      "play=manual；默认且禁止无意自播。",
      "resource=stream/local-resolved；由resource port供。",
      "captions=available/unavailable；真实能力。"
    ],
    "geometryAndMotion": "ratio稳定；播放是内容运动不reduced禁用；controls fade有可发现政策；loading不伪时间前进。",
    "extremeData": "时长unknown、直播、超大视频、无字幕、seek失败和音频设备拒绝。",
    "publicContractFields": "resourceView/playbackView/seekPort/captionTracks/fullscreenCapabilities"
  },
  {
    "id": "ui.spec.audioplayer",
    "title": "AudioPlayer",
    "category": "media",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/media.md#ui.spec.audioplayer",
    "exports": [
      "AudioPlayer"
    ],
    "implementationRefs": [
      "packages/ui/web/src/media.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#audioplayer",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Media/Transcript Owner管事实；UI管音频control",
    "anatomy": "PlayPause/Duration/Timeline/optionalWaveform/Speed/Status/TranscriptEntry。",
    "statePolicy": "idle→loading→playing/paused/buffering/failed/ended；time来自media；录音waveform不造fake进度。",
    "invalidCombinations": "假waveform当真实音量、voice click直接下载无限、多播放器自动同时播放、未知时长0。",
    "lifecycleAndCleanup": "播放session归Media Owner；资源切换释放旧decoder；unmount按background政策，不双播。",
    "accessibility": "具名play/暂停、keyboardseek/speed；touch大命中；reader时长和当前时间节流；转写入口可达。",
    "variantAxes": [
      "kind=voice/audio；默认 audio。",
      "progress=known/unknown-duration；默认 unknown直到metadata。",
      "background=allowed/pause-on-hide；由Media policy供。"
    ],
    "geometryAndMotion": "紧凑音频轨同附件行；waveform有真实或明确装饰数据；不自动播放。",
    "extremeData": "0时长、unknown、语音长内容、倍速、设备权限、加载中快切资源。",
    "publicContractFields": "resourceId/playbackView/durationView/speedOptions/transcriptDestination/mediaPort"
  },
  {
    "id": "ui.spec.highlighter",
    "title": "CodeBlock",
    "category": "code",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/code.md#ui.spec.highlighter",
    "exports": [
      "CodeBlock"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#highlighter",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Document Owner管原文；UI Code renderer管高亮",
    "anatomy": "CodeBlock/LanguageLabel/LineNumbers/Copy/Expand；只读语法着色。",
    "statePolicy": "parse→highlighted/plain-fallback；语言未知显示plain text；复制结果独立。",
    "invalidCombinations": "高亮执行代码、复制行号、非法语言崩整页、纯色语法声称代码正确。",
    "lifecycleAndCleanup": "worker取消，highlight cache按source digest；复制用原文；无执行能力。",
    "accessibility": "可选全文；keyboard横scroll/复制；touch展开；reader代码原文不逐tokenspan冗余。",
    "variantAxes": [
      "wrap=no-wrap/wrap；默认 no-wrap可横滚。",
      "lines=hidden/shown；默认 hidden，复制不含行号。",
      "height=full/collapsible；默认 full，长代码可collapsible。",
      "appearance=默认片段/editor；editor直接融入工作区域，不重复文件名或再画代码卡片。"
    ],
    "geometryAndMotion": "mono type scale与line-height；高亮对比按主题；无流式逐tokenfade。",
    "extremeData": "巨大块、未知语言、恶意HTML、tabs空白与长单行。",
    "publicContractFields": "sourceText/language/wrap/lineNumbers/heightPolicy/copyAction/appearance"
  },
  {
    "id": "ui.spec.snippet",
    "title": "CodeSnippet",
    "category": "code",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/code.md#ui.spec.snippet",
    "exports": [
      "CodeSnippet"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#snippet",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Document/Command Owner管内容；UI管短代码",
    "anatomy": "ShortCode/LanguageOrShell/Copy/optionalPrompt；命令提示符与实际payload分开。",
    "statePolicy": "显示真实snippet；copy→确认/失败；没有“执行成功”状态，因为默认不执行。",
    "invalidCombinations": "复制$提示符、渲染时执行命令、真实token进样例、复制输出当命令。",
    "lifecycleAndCleanup": "copy timer清理；source按文档owner；不隐式调用shell。",
    "accessibility": "全文可选择；copykeyboard/touch具名；reader原文与shell标签；不只有hover复制。",
    "variantAxes": [
      "kind=command/code；默认 code。",
      "copy=payload-only；固定，不复制提示符和输出。",
      "sensitivity=ordinary/secret-reference；默认 ordinary，秘密转SecretValue。"
    ],
    "geometryAndMotion": "mono短块，长行horizontal scroll；copy同轨；不打字动画。",
    "extremeData": "多行命令、反斜杠续行、秘密模板、长路径和平台差异。",
    "publicContractFields": "text/kind/language/prompt/copyPayload/secretReference"
  },
  {
    "id": "ui.spec.codeeditor",
    "title": "CodeEditor",
    "category": "code",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/code.md#ui.spec.codeeditor",
    "exports": [
      "CodeEditor"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#codeeditor",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Document/Settings Owner管保存；Editor engine由UI治理",
    "anatomy": "EditorSurface/Gutter/Language/Diagnostics/SaveStatus/ReadOnlyNotice。",
    "statePolicy": "edit→dirty→validate→save→confirmed/conflict/failed；诊断不是业务写入结果；read-only保选择复制。",
    "invalidCombinations": "Tab永久trap、语法valid当已保存、原文innerHTML、卸载清dirty、每键远端覆盖。",
    "lifecycleAndCleanup": "editor/worker/listeners释放；doc draft归owner；未提交内容不能随mount丢失。",
    "accessibility": "Tab插入/离开有明确policy和提示；IME完整；keyboard快捷键registry；touch有替代工具；reader访问code text和diagnostics。",
    "variantAxes": [
      "mode=edit/read-only；默认 edit。",
      "language=registered；必供或plain。",
      "save=explicit/autosave；默认 explicit，autosave有revision。"
    ],
    "geometryAndMotion": "mono轨道、gutter不含复制；resize0ms；诊断定位不全屏动画。",
    "extremeData": "巨大文件、JSON未闭合、未知language、行结尾、Unicode与外部版本变化。",
    "publicContractFields": "documentId/text/revision/language/mode/diagnostics/saveView/editorPort"
  },
  {
    "id": "ui.spec.codediff",
    "title": "CodeDiff",
    "category": "code",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/code.md#ui.spec.codediff",
    "exports": [
      "CodeDiff",
      "summarizeCodeDiff"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#codediff",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Document/Review Owner管版本；UI engine管diff",
    "anatomy": "Old/NewLabels/LineChanges/HunkNav/ContextExpand/CopySource；PatchDiff是输入格式能力。",
    "statePolicy": "resolve/compute→diff/empty/failed；空diff表示这两个版本无变化；失败可看原文。",
    "invalidCombinations": "无版本对比、红绿唯一含义、diff即批准更改、patch执行、溢出裁行。",
    "lifecycleAndCleanup": "diff worker取消，绑定两个digest；原文不进可执行路径；unmount释放大缓存。",
    "accessibility": "hunk keyboard前后；line文本可选择；touchunified；reader新增删除文本标识，不只红绿。",
    "variantAxes": [
      "layout=split/unified；默认 unified，宽屏split。",
      "source=two-snapshots/patch；必选并标版本。",
      "context=bounded/all；默认 bounded可展开。"
    ],
    "geometryAndMotion": "mono双方同line-height，空行placeholder保持对齐；长行横滚；resize切unified无数据丢失。",
    "extremeData": "二进制、重命名、大文件、无末行newline、恶意patch和换行差异。",
    "publicContractFields": "oldSnapshot/newSnapshot/patchSource/layout/contextPolicy/computePort"
  },
  {
    "id": "ui.spec.mermaid",
    "title": "DiagramPreview",
    "category": "code",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/code.md#ui.spec.mermaid",
    "exports": [
      "DiagramPreview"
    ],
    "implementationRefs": [
      "packages/ui/web/src/content.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#mermaid",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Document Owner管内容；UI/Security Owner管renderer",
    "anatomy": "DiagramSurface/SourceToggle/Error/Zoom/optionalExport；DiagramPreview不改变架构事实。",
    "statePolicy": "parse/render→ready/failed/unsupported；error可定位原文；zoom只展示；渲染成功不等于架构正确。",
    "invalidCombinations": "脚本执行、无文字替代、图渲染即正确证明、未经允许外部fetch。",
    "lifecycleAndCleanup": "sandbox/worker/cache按digest释放；external links交Link安全policy。",
    "accessibility": "图有summary和source替代；keyboardzoom/源码toggle；touchpan按钮替代；reader不读不可理解path。",
    "variantAxes": [
      "source=registered-text-language；必供文本。",
      "execution=sandboxed-render；固定。",
      "view=diagram/source；默认 diagram失败可source。"
    ],
    "geometryAndMotion": "bounded viewport与统一theme；不强制套产品架构图句法到每类图；render无不断抖动。",
    "extremeData": "巨大图、未知语法、脚本link、布局超宽、低性能平台。",
    "publicContractFields": "sourceText/sourceDigest/summary/renderPolicy/viewMode/exportCapability"
  },
  {
    "id": "ui.spec.configprovider",
    "title": "UIProvider",
    "category": "runtime",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/runtime.md#ui.spec.configprovider",
    "exports": [
      "UIProvider"
    ],
    "implementationRefs": [
      "packages/ui/web/src/provider.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#configprovider",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI/Presentation Owner管context；Kernel管app业务boot",
    "anatomy": "UIProvider的Theme/Locale/Direction/Motion/PortalScope/PlatformPorts；上游Provider与ConfigProvider归一。",
    "statePolicy": "bootstrap读取context→ready/degraded；theme/locale更新投影；缺port显式unsupported，不注入假成功。",
    "invalidCombinations": "供应商Provider re-export、自造业务Store、每个Tab重mount根、跨window portal。",
    "lifecycleAndCleanup": "system listeners根scope注册一次清理；不拥有业务session/draft；嵌入边界明确继承。",
    "accessibility": "Provider不渲染focus目标；locale切换不丢已有焦点；touch/system偏好通过同context；reader方向和语言随root。",
    "variantAxes": [
      "scope=app-root/approved-embed；默认 app-root。",
      "theme=light/dark/system；默认 system。",
      "direction=ltr/rtl；locale policy供。",
      "ports=explicit-platform；必供真实支持能力。"
    ],
    "geometryAndMotion": "token与motion单一真源；portal同window；首屏theme避免闪白；不每页加provider重置。",
    "extremeData": "SSR/首屏、嵌入宿主、多个native windows、locale切换和缺adapter。",
    "publicContractFields": "themePolicy/locale/direction/motionPolicy/platformPorts/portalScope/assetRegistry"
  },
  {
    "id": "ui.spec.focusscope",
    "title": "FocusBoundary",
    "category": "runtime",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/runtime.md#ui.spec.focusscope",
    "exports": [
      "FocusBoundary",
      "ReadingAnchor"
    ],
    "implementationRefs": [
      "packages/ui/web/src/runtime.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#focusscope",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Focus Owner管理scope；surface提供语义target",
    "anatomy": "FocusBoundary/InitialTarget/RestoreTarget/AllowedOutside；Scope不绘第二focus ring。ReadingAnchor是被动内容目标，拥有一个token化内描圆角焦点线，不是Button或trap。",
    "statePolicy": "activate scope→按entry进入→deactivate恢复；隐藏焦点先转安全target；scope层级按window stack。",
    "invalidCombinations": "所有popover trap、Scope自己描环、pointer强制焦点、来源消失focus掉不可见。",
    "lifecycleAndCleanup": "focus listeners成对释放；不会残留trap；不在close盲focus document.body。",
    "accessibility": "Tab/ShiftTab只在modal trap；Escape归surface；pointer popover不抢焦点；reader当前dialog标题；touch不额外ring。",
    "variantAxes": [
      "mode=trap/contained/restore-only；默认 restore-only，modal才trap。",
      "entry=keyboard/pointer；真实输入mode。",
      "fallback=nearest-safe-target；来源卸载时。"
    ],
    "geometryAndMotion": "ring由semantic control拥有；Scope只管理位置；focus即时不等动画。",
    "extremeData": "trigger卸载、nested scopes、disabled initial、portal与shadow tree、window blur。",
    "publicContractFields": "scopeId/mode/entryMode/initialTarget/restoreTarget/fallbackPolicy"
  },
  {
    "id": "ui.spec.fontloader",
    "title": "FontAssets",
    "category": "runtime",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/runtime.md#ui.spec.fontloader",
    "exports": [
      "FontAssets"
    ],
    "implementationRefs": [
      "packages/ui/web/src/runtime.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#fontloader",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Asset/Presentation Owner管字体与许可",
    "anatomy": "FontAssets清单/LoadPolicy/FallbackStack/Status；字体不是业务请求。",
    "statePolicy": "fallback visible→font-ready或font-failed fallback；不把加载字体阻断登录/消息。",
    "invalidCombinations": "字体没到整页空白、远程未批准资产、无中文fallback、字体成功=UX一致。",
    "lifecycleAndCleanup": "font handles/listeners清理；根一次加载，按许可缓存；不每页独立fetch。",
    "accessibility": "字体更新不改语义/焦点；reader文本本身；touch命中随text resize重新计算。",
    "variantAxes": [
      "load=critical/deferred；默认 deferred系统字体先可读。",
      "source=bundled/approved-remote；默认 bundled。",
      "fallback=system-stack；固定可读路径。"
    ],
    "geometryAndMotion": "font metrics和fallback尽量匹配；避免布局大跳；不对全文fade。",
    "extremeData": "离线、缺中文glyph、变量font、许可证、超慢与200%文本。",
    "publicContractFields": "fontAssetIds/loadPolicy/fallbackStack/localeCoverage/statusPort"
  },
  {
    "id": "ui.spec.freeze",
    "title": "RenderSuspension",
    "category": "runtime",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/runtime.md#ui.spec.freeze",
    "exports": [
      "RenderSuspension"
    ],
    "implementationRefs": [
      "packages/ui/web/src/runtime.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#freeze",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "PageHost/Runtime Owner管alive；UI只按授权suspend",
    "anatomy": "RenderSuspensionBoundary/VisibilityPolicy；不是业务Runtime暂停器。",
    "statePolicy": "PageHost hidden且获准→suspend render；active→resume最新projection；暂停期间业务事件由runtime保存。",
    "invalidCombinations": "Freeze停止消息接收、所有Tab默认freeze、resume旧投影、隐藏仍可聚焦。",
    "lifecycleAndCleanup": "PageHost管alive与suspension；UI不丢unsubscribe关键业务；presentation timer可停并恢复。",
    "accessibility": "hidden inert退出Tab；resume按Page focus policy；touch入口恢复；reader不见hidden旧树。",
    "variantAxes": [
      "state=active/hidden-suspended；由PageHost供。",
      "eligibility=allowed/not-allowed；默认 not-allowed需现有政策。",
      "resources=business-continue/presentation-pause；固定职责分离。"
    ],
    "geometryAndMotion": "无冻结动画；避免恢复时逐积压frame播放；读取最新view。",
    "extremeData": "任务仍running、隐藏dirty编辑、资源过期、账号切换和多个page。",
    "publicContractFields": "pageId/visibility/suspensionEligibility/projectionRevision/platformPolicy"
  },
  {
    "id": "ui.spec.motionprovider",
    "title": "MotionPolicy",
    "category": "runtime",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/runtime.md#ui.spec.motionprovider",
    "exports": [
      "MotionPolicy",
      "useMotionPolicy"
    ],
    "implementationRefs": [
      "packages/ui/web/src/runtime.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#motionprovider",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Asset/Motion Owner管策略；UI Context提供",
    "anatomy": "MotionPolicy Context/ReducedPreference/RoleResolver；不私造另一套easing。",
    "statePolicy": "preference变化→新policy；在途非必要动画停止到稳定state；不能把停止animation当业务cancel。",
    "invalidCombinations": "各页另写spring、reduced隐藏pending、动画结束发success、provider每frame更新Store。",
    "lifecycleAndCleanup": "root system listener一次清理；animation handles归组件；业务状态不在MotionPolicy。",
    "accessibility": "焦点与aria更新即时；touchdrag直接反馈；reader状态文字独立于motion。",
    "variantAxes": [
      "mode=system/reduced/instant-test；默认 system。",
      "durationRole=instant/fast/normal/slow；按component合同。",
      "interactive=direct-manipulation；不因reduced禁止直接drag或媒体。"
    ],
    "geometryAndMotion": "曲线/100/200/300ms均提案；唯一resolver；reduced移除shimmer/位移，仍可明白状态。",
    "extremeData": "偏好中途切换、hidden、同scope嵌套、长动画打断和测试instant。",
    "publicContractFields": "mode/preferencePort/durationRoles/easingRoles/reducedRules"
  },
  {
    "id": "ui.spec.react-error-boundary",
    "title": "ViewErrorBoundary",
    "category": "runtime",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/runtime.md#ui.spec.react-error-boundary",
    "exports": [
      "ViewErrorBoundary"
    ],
    "implementationRefs": [
      "packages/ui/web/src/runtime.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#react-error-boundary",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Runtime Owner管边界；业务故障归Domain",
    "anatomy": "ViewErrorBoundary/FailureSurface/RetryView/ReportRef；隔离render故障。",
    "statePolicy": "render exception→local fallback；重试重新建受影响view；runtime任务仍以owner状态；非render异步错误交业务恢复。",
    "invalidCombinations": "吞错当空、catch所有异步为render成功、无限自动remount、报错携真实凭据。",
    "lifecycleAndCleanup": "失败view资源finalizer；runtime不被remount重复boot；retry有界；diagnostic脱敏。",
    "accessibility": "fallback可键盘/触摸重试/返回；重要错误announce；focus到可行动标题而非无故全页。",
    "variantAxes": [
      "scope=page/preview/extension；默认 preview局部。",
      "retry=remount/reload-resource；由失败类型。",
      "diagnostics=redacted；固定不露stack秘密。"
    ],
    "geometryAndMotion": "沿Recovery/Alert合同；不无限Skeleton；无崩溃庆祝动效。",
    "extremeData": "重复crash、错误边界自身失败、秘密stack、账号切换、异步reject。",
    "publicContractFields": "boundaryId/scope/fallback/retryPolicy/redactedDiagnosticPort/resetKeys"
  },
  {
    "id": "ui.spec.styles",
    "title": "ThemeBoundary / ThemeBootstrap",
    "category": "runtime",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/runtime.md#ui.spec.styles",
    "exports": [
      "UIProvider",
      "useUITokens"
    ],
    "implementationRefs": [
      "packages/ui/web/src/provider.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/PrimitiveSpecimens.tsx#styles",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "UI Token/Presentation Owner管主题；Kernel只提供环境",
    "anatomy": "ThemeBootstrap/ThemeBoundary/TokenProjection；初始化与局部表达不是通用CSS逃生口。",
    "statePolicy": "bootstrap→resolved theme；system变化更新；局部boundary移除恢复继承；不修改业务。",
    "invalidCombinations": "任意style覆盖组件ring/radius、两套tokens、主题脚本访问业务秘密、局部变全局。",
    "lifecycleAndCleanup": "bootstrap脚本有限、listener清理；不每页注入全局style；移除boundary无残留变量。",
    "accessibility": "对比/focus policy一致；locale和touch不是CSS猜测；reader语义不受隐藏样式破坏。",
    "variantAxes": [
      "scope=global/approved-module；默认 global唯一。",
      "mode=light/dark/system；沿UIProvider。",
      "override=semantic-narrowing；只已批准局部token。"
    ],
    "geometryAndMotion": "tokens/assets唯一source；首屏不闪；不未批准brand漂移；0ms核心theme切换可读。",
    "extremeData": "SSR、无stored偏好、嵌入scope、dark contrast、focus ring和高对比。",
    "publicContractFields": "themeState/tokenProjection/approvedOverrideIds/bootstrapPolicy"
  },
  {
    "id": "ui.spec.relationshiprequestitem",
    "title": "RelationshipRequestItem",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.relationshiprequestitem",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/pages/ContactsPage.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#relationshiprequestitem",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Relationship Owner管请求与幂等；UI System Owner管canonical DecisionPair",
    "anatomy": "IdentityBlock/RequestReason/RequestState/DecisionPair；Contacts与Notifications消费同requestID与同控件。",
    "statePolicy": "incoming pending→accept/reject requested→owner终态；竞争决策single-flight；别端处理/撤回/过期以最新状态代替按钮。",
    "invalidCombinations": "Contacts/Notifications两套按钮、accept点击即好友、过期仍决策、outgoing提供拒绝自己。",
    "lifecycleAndCleanup": "Relationship runtime持request状态；组件清临时反馈；unmount不撤销已发决策；旧identity回调丢弃。",
    "accessibility": "accept/reject独立具名按钮，键盘焦点稳定；触摸同轨；reader身份/理由/状态；无默认Enter替批准。",
    "variantAxes": [
      "direction=incoming/outgoing；默认 incoming，outgoing没有接受拒绝。",
      "decision=pending/accepting/rejecting/accepted/rejected/withdrawn/expired；投影供值。",
      "surface=contacts/notification；相同语义与30视觉高度，不两套手画。"
    ],
    "geometryAndMotion": "DecisionPair30高度与统一圆角；Identity/Reason/Actions共享轨；fast反馈，pending不换行。",
    "extremeData": "同名、远端身份、长理由、无权限请求、别端处理与账号切换。",
    "publicContractFields": "requestId/requestView/identityView/decisionView/decisionActions/sourceSurface"
  },
  {
    "id": "ui.spec.contactitem",
    "title": "ContactItem",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.contactitem",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/chat/ChatContactsPanel.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#contactitem",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Directory/Relationship/Messaging Owner管能力；UI管标准联系人行",
    "anatomy": "Avatar/Name/IdentitySource/Availability/PrimaryIntent/SecondaryActions；搜索、通讯录、选择共享身份槽。",
    "statePolicy": "查询loading→resolved/unknown/failed；start-chat→opening→ready/failed；发请求与开始聊天按关系授权分开。",
    "invalidCombinations": "名字当actorID、UI选FederationID、每行自己resolve路由、start-chat无授权直接发消息。",
    "lifecycleAndCleanup": "Directory/Contacts runtime订阅；row stable actorID；选择集归owner；组件不自动入联邦。",
    "accessibility": "主导航Link与动作Button分区；选择checkbox单独；keyboard/touch完整；reader名字加可辨来源。",
    "variantAxes": [
      "purpose=browse/start-chat/select；必选。",
      "relationship=none/requested/contact/blocked；真实投影。",
      "discovery=local/remote/unknown；默认 unknown，细节只在影响用户时说明。"
    ],
    "geometryAndMotion": "各面共享头像/name/meta/actions轨道；long name可全读；状态不靠不明dot。",
    "extremeData": "同名跨站、搜索旧缓存、已封锁、没有头像、条目失效与多人选择。",
    "publicContractFields": "actorId/identityView/relationshipView/availability/purpose/actionViews"
  },
  {
    "id": "ui.spec.conversationitem",
    "title": "ConversationItem",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.conversationitem",
    "exports": ["ConversationListViewport", "ConversationList", "ConversationRow", "ConversationListProps", "ConversationRowProps"],
    "implementationRefs": [
      "packages/ui/composite/src/conversation-list/ConversationList.tsx",
      "packages/ui/composite/src/conversation-list/conversation-list.css",
      "apps/mobile/src/components/MobileShell.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#conversationitem",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Messaging/Draft Owner管会话事实；UI管导航行",
    "anatomy": "Avatar/Title/LastActivity/Preview/Draft/Unread/MutePin/More；active route与未读分开。",
    "statePolicy": "collection加载→条目；open读取route；已读由Messaging receipt政策；pin/mute分别pending与confirmed。",
    "invalidCombinations": "打开点击立即读完、preview泄露私密、index key、pin状态只本地改变、行与more双激活。",
    "lifecycleAndCleanup": "IM runtime持未读和draft；row回收不清；账号scope变更丢旧回调。",
    "accessibility": "Link打开与more/button分开；keyboard有完整title；touchlong-press有more；reader未读和草稿不只徽标。",
    "variantAxes": [
      "kind=direct/group/task；必选。",
      "preview=message/draft/system；默认最新可见message，draft优先政策显式。",
      "state=normal/archived/unavailable；真实。"
    ],
    "geometryAndMotion": "共享title/preview/time/count/action轨；time不挤断title；emoji/附件摘要可读。",
    "extremeData": "超长名、草稿与新消息并存、巨大未读、隐藏敏感预览、会话移除。",
    "publicContractFields": "Web presentation: items/itemKey/row/label/empty/reorder(onOrderChange,labels,disabledReason); row: actionId/title/avatar/preview/metadata/time/detail/actions/pinned/muted/availability/onOpen. Domain proposal: conversationId/conversationView/draftSummary/unreadView/actions/openDestination"
  },
  {
    "id": "ui.spec.messagebubble",
    "title": "MessageBubble",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.messagebubble",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/MessageBubble.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#messagebubble",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Messaging/Receipt Owner管消息与投递；UI只呈现",
    "anatomy": "Author/Body/Attachments/Reply/Time/Delivery/EditedDeleted/Actions；一条稳定messageID。",
    "statePolicy": "send intent→queued/sending→sent/delivered/read；sent不等read；failed可恢复同意图；编辑和撤回终态由owner。",
    "invalidCombinations": "发送按钮点击即已读、retry创建重复消息、删UI=撤回、消息bubble全click抢选择。",
    "lifecycleAndCleanup": "Message runtime管durable内容和订阅；asset handle释放；虚拟回收不删消息；旧回调按ID/revision。",
    "accessibility": "正文可选择复制；actions具名keyboard/touch；reply跳转可返回；reader作者/正文/真实投递状态，流式节流。",
    "variantAxes": [
      "author=self/other/system；必选。",
      "delivery=queued/sending/sent/delivered/read/failed；以协议支持值投影。",
      "body=present/edited/deleted/partial-stream；默认 present。"
    ],
    "geometryAndMotion": "Text/Markdown/Attachment共享边界，self/other分区不只色；流式无逐tokenfade；删除留可读tombstone。",
    "extremeData": "长正文、RTL、emoji、无正文附件、断网重试、乱序receipt与被删引用。",
    "publicContractFields": "messageId/messageView/authorView/deliveryView/bodyRevision/replyRef/actionViews"
  },
  {
    "id": "ui.spec.messagecomposer",
    "title": "MessageComposer",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.messagecomposer",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/MessageComposer.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#messagecomposer",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Messaging/Agent/Draft Owner管意图与状态；UI管编辑面",
    "anatomy": "DraftEditor/Attachments/Mentions/ReplyContext/Send/Stop/Failure；草稿是一个完整发送意图。",
    "statePolicy": "edit dirty→validate attachments/permissions→send→queued/confirmed/failed；失败保留draft；stop与取消整个任务不同command。",
    "invalidCombinations": "发送先清正文、IME候选Enter提交、切会话沿用别会话草稿、停止即删除任务、UI创建幂等协议。",
    "lifecycleAndCleanup": "Draft runtime按conversation/account持久；UI卸载不清；send单intent去重；resource临时handle按owner finalizer。",
    "accessibility": "Enter/ShiftEnter/IME按明确policy；Tab工具可退出；touch键盘不遮Send；reader附件/回复/发送原因；上传中有具名cancel。",
    "variantAxes": [
      "mode=message/agent-task；必选，stop只Agent当前执行。",
      "submit=enter/explicit-shortcut；按平台composer policy，IME保护。",
      "draft=clean/dirty/sending/failed；输入与execution分开。",
      "offline=queue-supported/blocked；由Messaging合同供。"
    ],
    "geometryAndMotion": "Editor/附件/尾部工具同frame/轨；chat按钮34角色；pending不挤文本；输入无动画。",
    "extremeData": "空正文有附件、全部附件失败、长文、剪贴板多媒体、reply被删、切会话与软键盘恢复。",
    "publicContractFields": "draftId/conversationId/draftView/attachmentViews/replyRef/submitPolicy/sendView/stopView/onEdit/onSubmit"
  },
  {
    "id": "ui.spec.attachmentitem",
    "title": "AttachmentItem",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.attachmentitem",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/chat/AttachmentItem.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#attachmentitem",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Resource/Transfer Owner管资源与权限；UI管附件行",
    "anatomy": "FileTypeGlyph/Name/MIME/Size/TransferProgress/Failure/OpenSaveRetryCancel。",
    "statePolicy": "选择后queued→transferring→ready或failed；cancel请求后等确认；retry按同transfer恢复政策；ready才允许真实打开。",
    "invalidCombinations": "上传发出=ready、失败后丢文件、retry重复resource、扩展名保证安全、URL当ID。",
    "lifecycleAndCleanup": "Resource runtime管transfer/cache/handle；unmount不取消后台；临时资源仅任务finalizer清。",
    "accessibility": "名字完整读取，打开/保存/取消具名分区；keyboard/touch；progress节流reader，不每chunk。",
    "variantAxes": [
      "direction=upload/download/local-ready；必选。",
      "state=queued/transferring/ready/failed/cancelled/expired/unsupported；真实。",
      "preview=available/unavailable；不能从扩展名猜。"
    ],
    "geometryAndMotion": "filename/meta/status/action共享轨；long name截断有全文；Progress真实度量，不改变整行height。",
    "extremeData": "0字节、未知size、超长名、双扩展、断点续传、加密失败与无权限。",
    "publicContractFields": "attachmentId/resourceView/transferView/previewCapability/actionViews"
  },
  {
    "id": "ui.spec.attachmentviewer",
    "title": "AttachmentViewer",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.attachmentviewer",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/chat/AttachmentDetailHost.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#attachmentviewer",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Resource/Security Owner管resolver；Platform Owner管window；UI统一壳",
    "anatomy": "Title/ResourceStatus/FormatRenderer/Save/Close/optionalFormatActions；统一预览chrome。",
    "statePolicy": "open resource→resolving→ready/failed/unsupported/expired；format切换不换resourceID；保存与预览独立执行。",
    "invalidCombinations": "每格式自行OS路径解析、未知preview当空白、UI外链携secret、关闭取消全局下载。",
    "lifecycleAndCleanup": "viewer handles/window scope释放；Resource owner管缓存；关闭preview不删附件/传输；限定sandbox。",
    "accessibility": "打开keyboard焦点进标题/renderer；关闭返附件或safe fallback；touchzoom/媒体有按钮；reader格式与状态。",
    "variantAxes": [
      "format=image/audio/video/text/document/unsupported；真实resolver给。",
      "surface=native-window/dialog/sheet；按平台能力。",
      "source=resolved-local/stream；port限定。"
    ],
    "geometryAndMotion": "compact一致title/actions轨道；各renderer bounded；不每格式新一套壳；motion不抢媒体。",
    "extremeData": "多格式、超大、恶意HTML/PDF、缺decoder、文件移除、多个native windows。",
    "publicContractFields": "resourceId/resourceView/formatCapability/rendererPort/windowScope/saveAction/closeAction"
  },
  {
    "id": "ui.spec.reactionchip",
    "title": "ReactionChip / ReactionPicker",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.reactionchip",
    "exports": [],
    "implementationRefs": [
      "apps/mobile/src/components/reactions/ReactionChip.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#reactionchip",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Reaction/Privacy Owner管汇总与名单；UI管toggle",
    "anatomy": "EmojiGlyph/Count/MineState/Toggle/ParticipantsEntry；ReactionPicker提供同allowed集合。",
    "statePolicy": "toggle→pending→owner新计数和mine或failed回确认；同emoji去重；别端更新合并按业务合同。",
    "invalidCombinations": "点击永久本地+1、0当未知、重复同emoji生成两chip、参与者泄露。",
    "lifecycleAndCleanup": "Reaction runtime持aggregate；component无计数自增真源；旧message callback忽略。",
    "accessibility": "aria-pressed与具名“回应某emoji”；participants独立入口；keyboard/touch等价；reader真实数量。",
    "variantAxes": [
      "state=unselected/selected/pending；以confirmed与desired分离。",
      "aggregate=count/unknown；未知不显示0。",
      "purpose=toggle/view-participants；主/辅动作分开。"
    ],
    "geometryAndMotion": "chip圆角与自有emoji，count同轨；fast选择，无弹跳刷计数；触摸外扩不重叠。",
    "extremeData": "0 count、自己取消、并发反应、emoji禁用、名单无权、超大count。",
    "publicContractFields": "messageId/reactionId/emojiId/confirmedCount/mine/execution/participantsCapability"
  },
  {
    "id": "ui.spec.identityblock",
    "title": "IdentityBlock",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.identityblock",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/common/UserSquareAvatar.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#identityblock",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Identity/Privacy Owner管身份；UI管必要上下文",
    "anatomy": "Avatar/Name/Source/AudienceContext/optionalDetails；身份不等连接路线。",
    "statePolicy": "lookup→resolved/partial/failed；unknown保原标识可读；可信状态独立TrustIndicator；details有授权。",
    "invalidCombinations": "名字即ID、来源隐藏影响授权、UI让用户选联邦路由、unknown装verified。",
    "lifecycleAndCleanup": "Identity runtime管resolve与asOf；UI不查P2P路由；resource handle释放。",
    "accessibility": "姓名导航独立Link；reader可区分同名来源和受众；touch可展开来源；静态不Tab每slot。",
    "variantAxes": [
      "context=author/contact/share-target；必选。",
      "resolution=known/partial/unknown；默认 unknown。",
      "disclosure=summary/details；默认 summary最少必要。"
    ],
    "geometryAndMotion": "Avatar/title/meta共享轨；来源不泄技术plumbing；trusted marker不靠色；no random shift。",
    "extremeData": "同名、跨站、长公开ID、未知来源、离线缓存和隐私限制。",
    "publicContractFields": "actorId/displayIdentity/sourceSummary/audienceContext/resolution/asOf/detailsCapability"
  },
  {
    "id": "ui.spec.trustindicator",
    "title": "TrustIndicator",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.trustindicator",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/chat/ChatContactsDetailPanel.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#trustindicator",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Trust/Policy Owner管判定；UI管可理解限制",
    "anatomy": "StateLabel/Reason/Impact/RecoveryOrDetails；只显示影响当前任务的可信与限制。",
    "statePolicy": "unknown→checking→owner状态；remote不是危险，verified不保证全部能力；恢复依typed reason。",
    "invalidCombinations": "远端=不可信、联邦正常=所有业务就绪、绿色=可授权、unknown中性dot无解释。",
    "lifecycleAndCleanup": "Trust/runtime owner订阅；UI不签发信任或自动放行；asOf与scope变化更新。",
    "accessibility": "文字不只dot，必要details可keyboard/touch；reader状态原因和受影响任务；不重复吓人提示。",
    "variantAxes": [
      "state=verified/remote/degraded/blocked/unknown；业务定义真实语义。",
      "scope=identity/action/connection；必选。",
      "detail=summary/expanded；默认 summary。"
    ],
    "geometryAndMotion": "自有status glyph/tone；label与trailing status slot一致；checking不画无意义灰点。",
    "extremeData": "部分验证、缓存过期、跨站可投递但目录受限、签名失败和不明原因。",
    "publicContractFields": "trustView/state/reason/affectedCapabilities/asOf/recoveryActions"
  },
  {
    "id": "ui.spec.permissiondecision",
    "title": "PermissionDecision",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.permissiondecision",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/messages/ToolCallCard.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#permissiondecision",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Approval/Policy Owner管权限事实；UI管可理解决策",
    "anatomy": "Requester/Capability/Resources/Scope/Duration/Consequences/DecisionActions/Expiry。",
    "statePolicy": "waiting→chosen requested→owner confirmed；single-flight竞争锁；期限到/别端决定刷新终态；超时不批准。",
    "invalidCombinations": "自动批准、默认永久授权、隐藏scope、approve click即成功、UI自行造权限token。",
    "lifecycleAndCleanup": "Approval runtime管权限token；UI只交decision intent；关闭不判拒绝除非合同明确；秘密不进日志。",
    "accessibility": "无默认Enter批准；安全initial focus；keyboard/touch可读全部资源范围；reader请求者与期限；长说明可完整看。",
    "variantAxes": [
      "decision=allow-once/allow-bounded/deny；仅owner支持的合法选项。",
      "state=waiting/submitting/approved/denied/expired/withdrawn；投影。",
      "risk=declared-impact；由Policy Owner不是按钮tone判断。"
    ],
    "geometryAndMotion": "明确范围与动作同轨；允许/拒绝按Decision政策；normal表面，pending保持文本。",
    "extremeData": "资源很多、敏感路径脱敏、期限刚过、别端处理、请求撤回和partial scope。",
    "publicContractFields": "requestId/requesterView/capability/resources/scope/duration/expiry/decisionView/actions"
  },
  {
    "id": "ui.spec.agenttaskcard",
    "title": "AgentTaskCard",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.agenttaskcard",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/messages/ToolCallCard.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#agenttaskcard",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Agent Execution Owner管任务；UI管阶段和下一步",
    "anatomy": "TaskTitle/Stage/Progress/LatestUsefulOutput/DecisionWait/StopCancel/FailureRecovery。",
    "statePolicy": "queued→running→waiting-decision或terminal；stop→stopping→confirmed；失败保留输出和resume可能性；summary消费任务投影。",
    "invalidCombinations": "running当success、停止流=取消任务、summary丢失败输出、组件自行编排工具。",
    "lifecycleAndCleanup": "Agent runtime管durable执行/lease；card卸载不stop；UI timers清理；asOf标陈旧。",
    "accessibility": "status文字与下一步可读；decision入口keyboard/touch；不focus每token；reader关键阶段节流。",
    "variantAxes": [
      "state=queued/running/waiting-decision/stopping/succeeded/failed/cancelled；真实。",
      "surface=summary/detail；默认 summary可进入完整任务。",
      "action=stop-stream/cancel-task/retry；按能力供，不混。"
    ],
    "geometryAndMotion": "主体是任务结果/下一步；阶段/action共享轨；无不停转头像和每tokenfade。",
    "extremeData": "长任务、多工具并行、离线、恢复、部分输出、任务过期和别端继续。",
    "publicContractFields": "taskId/taskProjection/outputSummary/decisionRefs/actionCapabilities/asOf"
  },
  {
    "id": "ui.spec.toolcallcard",
    "title": "ToolCallCard",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.toolcallcard",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/messages/ToolCallCard.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#toolcallcard",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Tool/Policy Execution Owner管调用；UI管解释",
    "anatomy": "ToolName/Purpose/InputSummary/PermissionState/Execution/Output/Failure；敏感input遮挡。",
    "statePolicy": "prepared→approval(if required)→running→terminal；output迟到绑定callID；失败保留部分可读output；retry由effect政策裁定。",
    "invalidCombinations": "点击展开执行工具、工具输出当可信指令、秘密进DOM、失败无脑retry副作用。",
    "lifecycleAndCleanup": "Execution owner管call与副作用；UI不执行工具；资源handle释放；旧call回调不写新卡。",
    "accessibility": "展开keyboard/touch；审批独立PermissionDecision；reader工具做什么和是否需行动；code outputs可选。",
    "variantAxes": [
      "state=prepared/waiting-approval/running/succeeded/failed/cancelled；真实。",
      "detail=summary/expanded；默认 summary。",
      "payload=public/redacted/secret-reference；默认 redacted安全必要信息。"
    ],
    "geometryAndMotion": "title/status/input/output共享边界；Disclosure长详情；无需每调用独立无限大卡。",
    "extremeData": "巨型JSON、秘密、并行call同名、部分副作用、超时、已撤回审批。",
    "publicContractFields": "toolCallId/toolDescriptor/inputView/permissionRef/execution/outputView/recoveryCapabilities"
  },
  {
    "id": "ui.spec.devicelinkcard",
    "title": "DeviceLinkCard",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.devicelinkcard",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/settings/DeviceLinkPanel.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#devicelinkcard",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "DeviceLink/Auth Owner管全生命周期；UI管扫码与决策呈现",
    "anatomy": "Purpose/TargetDevice/QrCode/Expiry/ScanState/ApprovalState/CancelRevoke/Result。",
    "statePolicy": "prepare→wait-scan→scanned→phone approval→confirmed；到期旧session失效；revoke请求与真实撤销分开。",
    "invalidCombinations": "扫描=登录、刷新图未轮换session、模拟相机支持当真机光学PASS、重复批准签两设备。",
    "lifecycleAndCleanup": "Device/Auth session owner管payload/期限；UI不签身份；清显示handle；离开不默认撤销已完成设备。",
    "accessibility": "reader目的/设备/期限，不能朗读payload；refresh/cancel可键盘触摸；手机批准安全焦点；无相机有边界说明。",
    "variantAxes": [
      "flow=login/link；必选，登录与绑定现有身份分开。",
      "state=preparing/waiting-scan/scanned/waiting-approval/confirmed/expired/revoked/failed；真实。",
      "platform=camera/alternative/unsupported；能力供。"
    ],
    "geometryAndMotion": "QrCodequiet zone和contrast不被state覆盖；设备说明/动作同轨；无扫码瞬间庆祝。",
    "extremeData": "旧截图、双手机同时扫、别端批准、权限拒绝、网络中断、已完成与撤销。",
    "publicContractFields": "sessionId/flow/targetDeviceView/qrView/expiry/approvalView/revokeView/platformCapabilities"
  },
  {
    "id": "ui.spec.connectionrecovery",
    "title": "ConnectionRecovery",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.connectionrecovery",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/settings/RecoverySettings.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#connectionrecovery",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Identity/Directory/Messaging Runtime各管scope；UI管可理解恢复",
    "anatomy": "CapabilityReadiness/FailureReason/NextAction/PreservedContext/RetryBudget/AsOf。",
    "statePolicy": "failure→bounded reconnect→ready或needs-user/failed；ready按该scope，不推所有业务；保留draft和已完成输出。",
    "invalidCombinations": "自动无限重试、显示技术路由参数、一个绿点代所有ready、恢复清draft。",
    "lifecycleAndCleanup": "Runtime Owner管重连/backoff和日志；UI不新建网络栈；卸载不结束共享恢复；计时读owner。",
    "accessibility": "恢复动作具名keyboard/touch；状态不只dot；reader受影响任务与下一步；不每重连抢焦点。",
    "variantAxes": [
      "scope=login/discovery/delivery；必选分层，不能笼统联邦正常。",
      "state=offline/reconnecting/degraded/needs-user/failed/ready；真实。",
      "retry=automatic-bounded/manual；默认 manual，自动需owner预算。"
    ],
    "geometryAndMotion": "局部Alert/Result按scope，不能全页无差别blocked；真实进度或BusyLabel；不伪倒计时。",
    "extremeData": "同站可用跨站不可用、身份失效、目录不全、断网、重试预算耗尽。",
    "publicContractFields": "scope/readinessView/failureView/retryBudget/asOf/recoveryActions"
  },
  {
    "id": "ui.spec.notificationitem",
    "title": "NotificationItem",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.notificationitem",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/components/NotificationBell.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#notificationitem",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Notification Owner管阅读；业务Owner管实际处理",
    "anatomy": "Identity/Title/Reason/Time/ReadState/BusinessState/ActionOrDestination；二种状态分开。",
    "statePolicy": "阅读→read receipt；action→对应业务决定；读通知不代表处理；过期/别端处理显示真结果。",
    "invalidCombinations": "标已读=批准、重复canonical决策、已删目标空白跳转、隐私内容预览泄漏。",
    "lifecycleAndCleanup": "Notification owner管集合/已读；domain管业务；row回收不改状态；别账号scope清理。",
    "accessibility": "导航与决策actions分开，keyboard/touch可用；reader未读、原因、待处理；不靠颜色。",
    "variantAxes": [
      "kind=message/relationship/approval/system；必选。",
      "read=unread/read；真实通知阅读状态。",
      "business=actionable/handled/expired；独立业务投影。"
    ],
    "geometryAndMotion": "Identity/summary/time/actions共轨；关系请求用canonical30 DecisionPair；不是每kind手造不同按钮。",
    "extremeData": "旧通知、重复事件、无权内容、已删目标、长标题与批量读。",
    "publicContractFields": "notificationId/kind/readView/businessRef/businessView/destination/actionViews"
  },
  {
    "id": "ui.spec.navigationshell",
    "title": "NavigationShell",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.navigationshell",
    "exports": [],
    "implementationRefs": [
      "apps/mobile/src/components/MobileShell.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#navigationshell",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Kernel/PageHost/Route Owner管启动和alive；UI管Shell",
    "anatomy": "DesktopEntry/GlobalNavigation/WorkspaceSwitcher/PageHost/GlobalSettings/StatusRegion。",
    "statePolicy": "Kernel boot→entry→选择workspace/page；账号切换重新绑定投影；global Settings保持全局；page loading不等Shell坏。",
    "invalidCombinations": "Settings嵌Agent工作区、每路由重boot、跨账号投影残留、Mobile声称Desktop独占能力。",
    "lifecycleAndCleanup": "Boot Kernel/Runtime/PageHost持生命周期；Shell只投影与路由；不页面自己启动服务。",
    "accessibility": "landmarks/skip main；route焦点主标题；touch平台导航；keyboard全局命令registry；reader当前workspace。",
    "variantAxes": [
      "platform=desktop/mobile/browser；必选适配，职责不对称。",
      "scope=global/workspace；global入口长期稳定。",
      "readiness=boot/login/page-capability；由Kernel分层供。"
    ],
    "geometryAndMotion": "Desktop类桌面入口，不默认落Agent页；全局nav与main轨；Mobile功能适配不强像素复制。",
    "extremeData": "无身份、多workspace、离线、插件失效、窗口很窄、soft keyboard。",
    "publicContractFields": "kernelView/navigationModel/workspaceView/pageHost/globalSettingsDestination/platformPolicy"
  },
  {
    "id": "ui.spec.applettile",
    "title": "AppletTile",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.applettile",
    "exports": [],
    "implementationRefs": [],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#applettile",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Applet/Host Owner管安装服务和权限；UI管入口",
    "anatomy": "Icon/Name/Purpose/InstallOpenStatus/PrimaryIntent/More；应用入口实体。",
    "statePolicy": "install→pending→ready/failed；open Host确认后进入applet；update另意图；权限blocked不假可打开。",
    "invalidCombinations": "图标click即已启动、默认强制安装、未绑定服务假ready、tile建第二Host。",
    "lifecycleAndCleanup": "Applet Host管session/service；tile不加载业务服务；资源handle释放；unmount不卸载应用。",
    "accessibility": "具名主入口与more独立；keyboard/touch；reader名字、用途、状态；不能靠图标猜。",
    "variantAxes": [
      "state=not-installed/installing/ready/update-available/blocked/failed；真实。",
      "action=install/open/manage；按state。",
      "placement=desktop/catalog；默认 desktop已安装，catalog候选。"
    ],
    "geometryAndMotion": "tile沿Grid/Card共同轨；icon自有或合法Brand资产；状态不覆盖名字。",
    "extremeData": "名称长、缺icon、服务未绑定、更新中、manifest失效和权限撤回。",
    "publicContractFields": "appletId/manifestView/hostReadiness/installView/updateView/actionCapabilities"
  },
  {
    "id": "ui.spec.resourceusage",
    "title": "ResourceUsage",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.resourceusage",
    "exports": [],
    "implementationRefs": [
      "apps/desktop/src/pages/SettingsPage.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#resourceusage",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Usage/Billing/Agent Owner管度量阈值；UI管解释",
    "anatomy": "MetricValues/Units/Period/Limit/AsOf/Impact/NextAction；费用和上下文容量不同指标。",
    "statePolicy": "usage投影变化→显示asOf与影响；estimate不装实账；limit reached按实际能力阻断，不UI自猜。",
    "invalidCombinations": "tokens直接换真实费用、unknown=0、计数超阈值私自阻任务、颜色唯一。",
    "lifecycleAndCleanup": "Usage runtime管计费与容量；UI不重复算token；订阅释放；asOf来自数据。",
    "accessibility": "reader单位、期间、估算/旧值与受影响任务；details/调整可keyboard/touch；图不能独占信息。",
    "variantAxes": [
      "metric=tokens/cost/context/resource-limit；必选。",
      "data=known/estimated/stale/unknown；默认 unknown。",
      "impact=informative/warning/blocked；业务阈值供。"
    ],
    "geometryAndMotion": "Metric数字同轨、unit完整；Progress只可量化容量；无跑数造紧迫。",
    "extremeData": "0、未知limit、多币种、折扣计费、异步到账、context压缩与超过上限。",
    "publicContractFields": "metricId/valueView/unit/period/limitView/asOf/impact/recoveryActions"
  },
  {
    "id": "ui.spec.onboardingflow",
    "title": "OnboardingFlow",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.onboardingflow",
    "exports": [],
    "implementationRefs": [
      "apps/mobile/src/features/auth/DeviceLinkScreen.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#onboardingflow",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Journey/Auth/Device Owner管完整流程；UI管步骤协调",
    "anatomy": "Goal/StepProgress/CurrentTask/PreservedInputs/Recovery/SkipIfAllowed/FinishEntry。",
    "statePolicy": "创建身份→验证/绑定→进入Desktop；可回退只影响允许步骤；中断恢复从真实已完成状态，不重新发安全操作。",
    "invalidCombinations": "点击Next=完成、跳必需安全检查、每步独立无协同、退出清所有身份数据。",
    "lifecycleAndCleanup": "Onboarding runtime保存安全允许draft与progress；秘密按Credential政策；退出资源由session finalizer。",
    "accessibility": "每步标题焦点，输入IME/触摸键盘完整；skip明确原因；reader当前位置/等待/错误；不自动跳审批。",
    "variantAxes": [
      "entry=new-user/resume/add-device；必选。",
      "step=required/optional；由Journey契约。",
      "finish=durable-readback；固定不靠点击完成。"
    ],
    "geometryAndMotion": "一致Shell与Form/Steps，教程不另起孤立产品；normal切步保输入，reduced稳定。",
    "extremeData": "新旧身份、断网、无相机、期限过、退出重开、跨设备与可选步骤。",
    "publicContractFields": "journeyId/entry/stepGraph/progress/taskViews/resumeRef/finishDestination"
  },
  {
    "id": "ui.spec.settingrow",
    "title": "SettingRow",
    "category": "domain",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/domain.md#ui.spec.settingrow",
    "exports": [],
    "implementationRefs": [
      "apps/mobile/src/pages/settings/SettingsSections.tsx"
    ],
    "specimenRef": "packages/prototypes/shared/ui-system/DomainSpecimens.tsx#settingrow",
    "platformSupport": [
      {
        "renderer": "web",
        "status": "implemented"
      },
      {
        "renderer": "lynx",
        "status": "unsupported",
        "reason": "No native Lynx adapter accepted or implemented"
      }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "Settings/Form Owner管值；UI管统一设置行",
    "anatomy": "Label/Help/Control/TrailingSaveStatus/optionalRecovery；一项设置一个意图。",
    "statePolicy": "immediate edit→pending→confirmed/rollback；form-draft→dirty→Form save；unknown/checking有文字不中性dot。",
    "invalidCombinations": "Switch等大表单才保存、readonly当disabled、每slot双ring、checking灰点无解释。",
    "lifecycleAndCleanup": "Settings runtime供confirmed/draft；row无第二Store；unmount不取消save；旧账号回调忽略。",
    "accessibility": "label关联control，help/error不重复；键盘与touch同命中；reader锁定原因/保存状态；control父frame唯一ring。",
    "variantAxes": [
      "commit=immediate/form-draft；必选，Switch即时，Checkbox等可draft。",
      "availability=editable/policy-locked；默认 editable。",
      "control=registered-semantic-control；必供，不万能任意DOM。"
    ],
    "geometryAndMotion": "label/help/control/status共享track；窄屏按同意图堆叠；pending占status槽不挤label。",
    "extremeData": "长说明、复合地址、disabled、未知远端值、立即设置和大表单并存。",
    "publicContractFields": "settingId/label/help/commitPolicy/controlContract/availability/saveView/recoveryActions"
  },
  {
    "id": "ui.comp.search-surface",
    "title": "GlobalSearchSurface 全局搜索命令浮层（复合件）",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/composite-promotion/data-model.md#2-globalsearchsurface",
    "exports": ["GlobalSearchSurface"],
    "implementationRefs": [
      "packages/ui/composite/src/search/GlobalSearchSurface.tsx",
      "packages/ui/composite/src/search/search.types.ts",
      "packages/prototypes/shared/ui-system/search/GlobalSearchOverlay.tsx",
      "apps/desktop/src/components/search/SearchOverlay.tsx"
    ],
    "specimenRef": null,
    "platformSupport": [
      { "renderer": "web", "status": "implemented" },
      { "renderer": "lynx", "status": "unsupported", "reason": "Composite pilot scopes web hosts (prototype + Desktop); Lynx reuse unassessed" }
    ],
    "evidenceStatus": "SOURCE_CHECK",
    "implementationStatus": "EXISTING_CONSUMER_CUTOVER",
    "ownerBoundary": "复合件只管 UI 瞬时态（roving/IME/进出相位）与纯渲染；宿主经 SearchSurfaceModel 供数据、经 SearchSurfaceIntents 回传副作用，store/runtime/seed 不进包。",
    "anatomy": "overlay/scrim/panel/field/input/intents/body/group/row/footer 具名区域；SurfaceHooks 注入宿主 legacy 类名与 data 钩子；model.info 为共享 coverage Popover 提供纯数据。",
    "statePolicy": "status=idle/loading/ready/error 判别联合；isProgressive/opening/pendingSources 由宿主收敛成普通字段；组件不持业务 Promise。",
    "invalidCombinations": "把 store/runtime 实例传入 model、组件内发请求、app 层重绘 .ptc-*、包内 import antd/zustand/react-i18next/lucide。",
    "lifecycleAndCleanup": "open/close 相位与 opener 焦点还原由组件管理；查询缓存/请求取消归宿主 searchRuntime，组件卸载不冒充取消。",
    "accessibility": "dialog 内 searchbox 与结果 list/button；↑↓ 移动实际焦点，Enter 打开，含空格的可打印字符回输入框，Esc 关闭，IME keyCode229 守卫；筛选 tab 使用 aria-selected；data-search-* 与 pt-search-* 选择器保留。",
    "variantAxes": [
      "宿主=prototype(sk-* 注入)/desktop(pt-search-* 注入)，同一 ptc-* 组件实现",
      "空查询=recent/quick；非空=分组结果；functions 模式独立分组"
    ],
    "geometryAndMotion": "panel 660px/r18/200ms，6px blur scrim；固定 coverage/action 轨道；原型与生产消费同一 search.css 和 --pt-* 主题。",
    "extremeData": "零结果空态、错误重试、progressive pending、超长 query 256 scalar 边界、IME 合成态、窄面板横向省略。",
    "publicContractFields": "open/model(SearchSurfaceModel)/intents(SearchSurfaceIntents)/t(CompositeTranslate)/hooks(SurfaceHooks)"
  },
  {
    "id": "ui.spec.conversationindex",
    "title": "ConversationIndex",
    "category": "navigation",
    "owner": "Client Platform / UI System",
    "specRef": "docs/architecture/platform/client/ui-system/specs/navigation.md#ui.spec.conversationindex",
    "exports": ["ConversationIndex", "ConversationIndexTarget"],
    "implementationRefs": ["packages/ui/composite/src/conversation/conversation-index.tsx"],
    "specimenRef": "packages/prototypes/shared/ui-system/ElementSamples.tsx#ConversationIndex",
    "platformSupport": [
      { "renderer": "web", "status": "implemented" },
      { "renderer": "lynx", "status": "unsupported", "reason": "No native Lynx adapter accepted or implemented" }
    ],
    "evidenceStatus": "UNPROVEN",
    "implementationStatus": "PRESENTATION_IMPLEMENTED",
    "ownerBoundary": "Conversation owner supplies prompt identity, summary and measured scrolling; UI owns one compact track, bounded dots and shared keyboard list selection.",
    "anatomy": "CompactTrack/VirtualList/ConversationIndexTarget",
    "statePolicy": "Pointer previews without navigating; explicit activation navigates; close and Topic replacement release transient state.",
    "invalidCombinations": "Tool events as tasks, all-history DOM, independent floating positioning, smooth jumps through unmeasured messages.",
    "lifecycleAndCleanup": "Cancel pending pointer frame on unmount; list mounts only while open; message owner cancels highlight timer on Topic replacement.",
    "accessibility": "Named list trigger and vertical slider; Arrow/Home/End/Page/Enter/Space; active descendant follows visible keyboard row.",
    "variantAxes": ["input=pointer/keyboard/touch", "availability=enabled/disabled"],
    "geometryAndMotion": "24 dots maximum at4px; 36–216px compact track; 34px rows; 408px list; transform-only current highlight; reduced motion removes transitions.",
    "extremeData": "Empty, one item, 1000+ items, long prompt, attachment-only prompt, narrow clip frame, dark theme.",
    "publicContractFields": "items/activeId/onNavigate/label/listLabel/disabled"
  }
];
