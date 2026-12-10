# Element 双端截图来源与调用链映射

> 日期：2026-12-08
>
> - 范围：识别用户提供的 Element 营销合成图，并用本机已拉取的源码、App Store 元数据和 Element 官方页面核对视觉区域与项目归属。
> - 方法：只读源码与公开资料；未构建、运行或修改任何 Element 客户端。
> - 取证根目录：`$HOME/.local/state/peers-touch/acceptance/fh-20261208-element-map/`。

## 核心结论

这张图不是某一个 Element 程序的普通截图，而是一张**跨产品、跨平台的营销合成图**：

1. **左侧大面积桌面界面属于 Element Web 产品线的界面谱系**：React + TypeScript + `matrix-js-sdk`，同一 monorepo 中的 `apps/desktop` 用 Electron 包装该 Web 应用。图中的最左空间栏、`All Chats` 标题、`Unreads / People / Rooms` 筛选胶囊、搜索框、房间列表和房间时间线，都能在当前 `element-web` `develop` 源码中找到对应组件与英文文案。
2. **右侧 iPhone 界面属于 Element X iOS 谱系的工作场所商业发行版 Element Pro for work**：App Store 元数据显示其 Bundle ID 为 `io.element.enterprise`，销售方为 Vector Creations Limited，且明确声明“based on … `element-hq/element-x-ios` but contains additional proprietary features”。开源 `element-x-ios` 的 Bundle ID 是 `io.element.elementx`，两者不是同一个安装包。
3. **图中 ESS Pro / Element Pro 文案对应两个不同层级的商业产品**：ESS Pro 是 Matrix 服务端套件，负责 IAM、角色/组访问控制、目录集成、审计和记录留存；Element Pro 是包含额外企业能力与白标/品牌能力的客户端发行版。截图把服务端能力、Web/Desktop 界面和 iOS 界面组合在同一个“数字主权”叙事中。
4. **不能把该图认定为某个精确版本的官方截图**。图中房间名、成员名、消息、PDF、语音和通话状态是营销内容；右侧浅色主题与已下载的当前 App Store 截图（深色营销图、不同对话内容）不一致。本次只确认项目谱系和调用链，不宣称匹配到具体发布构建或官方素材文件。

## 截图可观察事实

原始粘贴图片已保存为：

- 原始路径标识：`$HOME/.trae-cn-server/data/User/workspaceStorage/46d39c1aca0f3e8782c6721517067e38/paste-files/f2413406-e884-4253-8061-7ff63cd288ae_image.png`
- 证据副本：`$HOME/.local/state/peers-touch/acceptance/fh-20261208-element-map/attached-element-composite-20261208.png`
- SHA-256：`46583e2a855ba43d14b568c6b8a7aaff4f4d6291a7947487dd57be84db4f34fa`
- 尺寸/格式：`1668 × 1149`，8-bit RGBA PNG。

左侧桌面区域包含：

- 顶部搜索框：`Search` 与 `⌘K`。
- 房间标题：`Digital sovereignty`、绿色地球图标、`99` 名参与者。
- 房间列表标题：`All Chats`。
- 筛选胶囊：`Unreads`、`People`、`Rooms` 与折叠箭头。
- 房间项：Bob、Compliance、Eve、选中的 Digital sovereignty、Engineering、Dan、Office、Water cooler、Support、Announcements、Workshops、Kelsey、Zaid。
- 时间线内容：Matrix 去中心化/互操作讨论、`ESS Pro for enterprise needs: IAM, role/group access control, record keeping etc...`、`Element Pro lets us brand our own app...`、语音消息、引用回复、`Element-Pro.pdf (14MB)`、视频通话开始与 `Join call`。
- 底部输入框视觉逐字为 `Send message...`（三个句点；未见冠词 `a`）。
- 最左侧窄栏：顶部用户头像、Home、多个空间/模块图标、加号、线程/聊天图标和设置齿轮。

右侧 iPhone 样机包含同一房间和同一组消息的手机重排：

- 状态栏时间 `9:41`、信号/Wi‑Fi/电池。
- 房间标题 `Digital sovereignty` 与绿色 `Join` 按钮。
- 语音消息、引用回复、ESS Pro 与 Element Pro 文案、`Element-Pro.pdf`、通话参与者和 `+5`。
- 底部带锁图标的 `Message...` 输入框（视觉为 `Message` 加三个句点）、加号和麦克风。

## 置信度映射

| 图中区域或信息 | 源码/资料对应 | 结论等级 | 依据 |
| --- | --- | --- | --- |
| 左侧三栏布局：空间栏 + 房间列表 + 房间时间线 | `element-web` 的 `LoggedInView` 组合 `SpacePanel`、`LeftPanel`、`RoomView` | 源码确认 | `LoggedInView.tsx` 导入并渲染三个区域 |
| `All Chats` 标题 | Element Web 英文资源 `common|all_chats = 'All Chats'`；标题由 `RoomListHeaderViewModel.getHeaderTitle` 解析 | 源码确认文案与接线 | 取证 JSON `element-web-en_EN.json`；`RoomListHeaderViewModel.ts` L309-L313 |
| `Unreads / People / Rooms` 胶囊和折叠箭头 | `RoomListPrimaryFilters.tsx` 的 filter ID 到 i18n key 映射，使用 Compound `ChatFilter` 和 `ChevronDownIcon` | 源码确认 | 组件 L21-L38、L79-L115 |
| 最左图标栏、顶部头像、底部线程与设置 | `SpacePanel.tsx` 渲染 `UserMenu`、空间列表、`ThreadsActivityCentre`、`QuickSettingsButton` | 源码确认 | `SpacePanel.tsx` L366-L473 |
| 左侧运行时是浏览器还是 Electron | `apps/desktop` 是 Electron 包装，主窗口加载 `vector://vector/webapp/` | 源码确认存在两种运行形态；图中无法判定 | `apps/desktop/src/electron-main.ts` L276-L313；README L70-L76 |
| 右侧手机 UI 的技术谱系 | Element X iOS SwiftUI + Matrix Rust SDK；Element Pro 是其商业发行版 | 高置信源码+官方元数据 | App Store 元数据、`element-x-ios` README、`project.yml`、Swift 调用链 |
| 右侧就是 App Store 当前 Element Pro 截图 | 已下载 5 张当前 App Store 截图；第 4 张为深色 `Marketing` 对话，内容和主题不同 | 不成立/未证明 | `element-pro-ios-1..5-1290.jpg` |
| 输入框文案与当前开源源码逐字一致 | 当前 Element Web 加密占位为 `Send a message…`；Element X 通用占位为 `Message…`，与图中 ASCII 三点、左侧缺少 `a` 的写法不完全一致 | 产品线/布局一致；精确版本绑定不成立 | Web 取证 JSON L634-L635；Element X `en.lproj/Localizable.strings` L569-L571；直接读图 |
| 合成图是 Element 官方发布素材 | 未找到匹配图片或完整营销句的官方页面 | 未证明 | 精确句子搜索无结果；只找到产品能力页和博客 |
| “Element Pro 可品牌化/白标” | Element 官方 Pro 页面与 2025-10-16 博客明确说明品牌色、白标应用和 NATO NI2CE 案例 | 官方资料确认产品能力；图中句子仍是营销改写 | `https://element.io/en/pro-app`；Element Pro 博客 |
| ESS Pro 的 IAM、组/角色控制、记录留存 | ESS Pro 官方页面明确列出 AD/LDAP/SCIM、RBAC、in-room auditing、record keeping | 官方资料确认 | `https://element.io/server-suite/pro` |

## 左侧：Element Web / Element Desktop 源码链

### 1. Monorepo 与运行形态

本机参考仓库：

- 路径：`$HOME/some-projects/element-web`
- Remote：`https://github.com/element-hq/element-web.git`
- 分支：`develop`
- HEAD：`ecdd24f98039a8a78db28a847c3a56b6722c1441`

仓库 README 明确说明 Element 是使用 Matrix JS SDK 构建的 Matrix Web 与 Desktop 客户端，并说明该仓库是同时承载 Element Web 和相关项目的 monorepo：

- `README.md` L11-L14：Element 是 Matrix web & desktop client，使用 Matrix JS SDK。
- `README.md` L61-L68：仓库为 monorepo，Element Web 位于 `apps/web`。
- `README.md` L70-L76：Element 可作为 Electron 包装的桌面应用运行。
- `README.md` L102-L114：许可证为 AGPL-3.0、GPL-3.0 或 Element Commercial 三选一。

当前清单中的版本与关键依赖：

- `apps/web/package.json` L2-L4：包名 `element-web`，版本 `1.12.32`。
- `apps/web/package.json` L82：`matrix-js-sdk` 指向 `github:matrix-org/matrix-js-sdk#develop`。
- `apps/desktop/package.json` L2-L6：包名 `element-desktop`，`productName: Element`，入口 `lib/electron-main.js`，版本 `1.12.32`。
- `apps/desktop/package.json` L81：开发依赖 `electron: 45.6.1`。

Electron 主进程创建 `BrowserWindow` 后加载内置 Web App 协议：

- `apps/desktop/src/electron-main.ts` L274-L313：创建主窗口；无 deeplink 时执行 `global.mainWindow.loadURL("vector://vector/webapp/")`。

因此，截图左侧在技术上既可能是浏览器中的 Element Web，也可能是 Element Desktop/Electron；静态图片没有窗口边框、系统标题栏或进程标识，不能进一步区分。

### 2. 三栏布局的实际组合

`apps/web/src/components/structures/LoggedInView.tsx` 是登录后的页面组合层：

- L37：导入 `LeftPanel`。
- L44：导入 `SpacePanel`。
- L49：导入 `RoomView`。
- L627-L631：`PageTypes.RoomView` 时渲染 `<RoomView />`。
- L678-L689：构造 `leftPanel`，其中渲染 `<LeftPanel />`。
- L698-L712：宽屏布局中依次渲染 `<SpacePanel />`、可调整宽度的 `<LeftResizablePanelView>` 和包裹 `roomView` 的 `<Panel>`。
- L718-L722：另一布局分支同样按 `<SpacePanel />`、`{leftPanel}`、`{roomView}` 排列。

这与截图从左到右的“窄空间栏 → 房间列表 → 聊天时间线”完全对应。

顶层 `MatrixChat.tsx` 负责登录态、同步和页面路由：

- L24-L29：从 `matrix-js-sdk/src/matrix` 导入类型。
- L28：导入 `CryptoEvent`、`KeyBackupInfo`。
- L67-L68：导入并渲染 `LoggedInView`。
- L1081-L1083：打开房间时设置 `page_type: PageType.RoomView`。
- L2263-L2270：ready 且存在 page type 时渲染 `<LoggedInView />`。

### 3. 最左空间栏

`apps/web/src/components/views/spaces/SpacePanel.tsx`：

- L366-L370：`SpacePanel` 默认 `isPanelCollapsed = true`，即默认窄图标栏。
- L403-L440：渲染 `<nav className="mx_SpacePanel ...">`，顶部是 `<UserMenu vm={userMenuVm} className="mx_UserMenu" />`。
- L417-L438：导航栏 aria-label 为 `common|spaces`。
- L456-L468：`Droppable` 中渲染 meta spaces、邀请、真实 spaces、模块空间和创建按钮。
- L358-L360：按 `UIComponent.CreateSpaces` 渲染 `CreateSpaceButton`。
- L470：渲染 `ThreadsActivityCentre`。
- L472：渲染 `QuickSettingsButton`。

截图最左栏的头像、多个彩色空间头像、加号、底部聊天/线程图标和齿轮，与该组件的结构和默认窄栏形态一致。截图中的具体空间头像和顺序是账号数据或营销素材，不是源码内置数据。

### 4. 房间列表、标题和筛选

`apps/web/src/components/structures/LeftPanel.tsx`：

- L13：订阅 `UPDATE_SELECTED_SPACE`。
- L38-L44：挂载/卸载时注册和注销 space store 更新。
- L56-L61：渲染 `mx_LeftPanel_roomListContainer`，内部为 `<RoomListPanel activeSpace={this.state.activeSpace} />`。

`apps/web/src/components/views/rooms/RoomListPanel/RoomListPanel.tsx`：

- L9：从 `@element-hq/web-shared-components` 导入 `RoomListHeaderView`。
- L13：导入 `RoomListSearch`。
- L14：导入本地 `RoomListView`。
- L64-L72：创建 `RoomListHeaderViewModel`，注入 `matrixClient`、`spaceStore` 和 `roomListStore`。
- L85-L87：依次渲染搜索框、`RoomListHeaderView` 和 `RoomListView`。

共享头部 `packages/shared-components/src/room-list/RoomListHeaderView/RoomListHeaderView.tsx`：

- L154-L181：渲染 `<header>` 和 `<H1 size="sm" title={title}>{title}</H1>`。
- L204-L216：根据权限渲染单个开始聊天按钮或 `ComposeMenuView`。

标题来源 `RoomListHeaderViewModel.ts`：

- L130、L137：space store 变化时用 `getHeaderTitle(this.props.spaceStore)` 更新快照。
- L309-L313：存在活动空间房间名时使用空间名；否则调用 `getMetaSpaceName(...)` 回退到 Meta Space 名称。

当前英文资源 `apps/web/src/i18n/strings/en_EN.json`（取证副本 `element-web-en_EN.json`）包含逐字文案：

```json
{
  "common|all_chats": "All Chats",
  "common|people": "People",
  "common|rooms": "Rooms",
  "action|search": "Search",
  "composer|send_button_title": "Send message",
  "composer|placeholder_encrypted": "Send a message…",
  "timeline|m.call|video_call_started": "Video call started in %(roomName)s."
}
```

这里必须区分发送按钮标题与输入框占位符：`composer|send_button_title` 是无省略号的
`Send message`，而当前加密房间输入框占位符是 `Send a message…`。截图左侧显示的是
`Send message...`，既不是上述按钮标题，也与当前占位符不完全逐字相同。右侧 Element X
英文资源中，`rich_text_editor_composer_placeholder = "Message…"`、
`rich_text_editor_composer_encrypted_placeholder = "Encrypted message…"`，同样与图中
带锁但显示 `Message...` 的写法不完全一致。因此这些输入框只能支持“Element 聊天
 composer 谱系和视觉形态”判断，不能把合成图绑定到当前 `develop` 或 App Store
 `26.12.0` 的精确资源。

筛选组件 `packages/shared-components/src/room-list/RoomListPrimaryFilters/RoomListPrimaryFilters.tsx`：

- L21-L38：`unread / people / rooms / favourite / mentions / invites / low_priority` 分别映射到 `room_list|filters|...`。
- L9-L10：使用 Compound 的 `ChatFilter` 和 `ChevronDownIcon`。
- L62-L90：筛选过多时显示折叠箭头。
- L103-L115：渲染筛选胶囊并传入 `selected` 与点击回调。

这直接解释截图中 `Unreads / People / Rooms` 三个胶囊和右侧折叠箭头的来源。

房间列表本体 `apps/web/src/components/views/rooms/RoomListPanel/RoomListView.tsx`：

- L28-L40：创建 `RoomListViewModel`，注入 Matrix client、room view/space/room list stores。
- L43-L48：对真实 `Room` 使用 `DecoratedRoomAvatarView`，对预览数据使用 `RoomAvatar`。
- L63：渲染共享组件 `<SharedRoomListView vm={vm} renderAvatar={renderAvatar} ... />`。

### 5. 对左侧发行版本的判断

当前源码是上游 `element-hq/element-web` `develop`，版本号为 `1.12.32`。Element 官方还提供 Element Pro Web / Desktop，作为 ESS Pro 订阅中的工作场所客户端，并支持品牌色和白标。因此，图中左侧更准确的表述是：

> 视觉与组件链来自 Element Web/Desktop 开源 monorepo；结合图中的 Element Pro/ESS Pro 营销文案，它可能是 Element Pro Web/Desktop 或基于同一界面的营销渲染，但现有证据不能证明它运行的是上游 Element Web、官方 Element Desktop，还是 Element Pro Web/Desktop。

## 右侧：Element Pro for work 与 Element X iOS 调用链

### 1. App Store 元数据确认商业包身份

iTunes Lookup 取证文件：

- `$HOME/.local/state/peers-touch/acceptance/fh-20261208-element-map/element-pro-itunes-us.json`
- 提取描述：`element-pro-itunes-description.txt`
- SHA-256（JSON）：`960188d619c807b31bb085d740caf35ab8d9640234e3030c264e17f16740fc07`

官方 App Store 元数据关键字段：

- Track ID：`6502951615`
- 名称：`Element Pro for work`
- Bundle ID：`io.element.enterprise`
- Seller / Artist：`Vector Creations Limited`
- 当前版本：`26.12.0`
- 当前版本发布时间：`2026-12-07T11:20:22Z`
- 首次发布：`2025-04-03T07:00:00Z`
- 最低 iOS：`18.5`
- 分类：Business
- URL：`https://apps.apple.com/us/app/element-pro-for-work/id6502951615`

描述中的决定性声明：

> This app is based on the free and open-source app maintained at `https://github.com/element-hq/element-x-ios` but contains additional proprietary features.

描述还说明 Element Pro 是面向雇主提供账号的下一代工作场所应用，面向商业使用，并基于免费开源的 Element X。

GitHub Repository Search 对 `element-pro` 限定 `element-hq` 组织返回 `total_count: 0`（取证文件 `github-element-pro-search.json`），与“Element Pro 是私有商业发行/附加层，而不是公开同名仓库”的判断一致；这不是对私有代码存在性的独立证明。

### 2. 开源 Element X iOS 身份

本机参考仓库：

- 路径：`$HOME/some-projects/element-x-ios`
- Remote：`https://github.com/element-hq/element-x-ios.git`
- 分支：`develop`
- HEAD：`332282ed56dc757e0c0c6af1d39e8ee73f38581f`
- 许可证头：`AGPL-3.0-only OR LicenseRef-Element-Commercial`

`README.md` L9-L17 明确：

- Element X iOS 是 Element 提供的下一代 Matrix 客户端。
- 它是相对于 Element Classic 的完全重写，底层使用 Matrix Rust SDK。
- 通过 `matrix-rust-components-swift` FFI Swift Package 导入 Matrix Rust SDK，并与 Element X Android 共享代码。

开源 App 与商业 Pro 包的 Bundle ID 不同：

- `app.yml` L2-L5：`APP_DISPLAY_NAME: Element X`、`PRODUCTION_APP_NAME: Element`、`APP_GROUP_IDENTIFIER: group.io.element`、`BASE_BUNDLE_IDENTIFIER: io.element.elementx`。
- `ElementX/SupportingFiles/target.yml` L102-L105 的后台任务标识使用 `io.element.elementx.background.*`。
- App Store 的 Element Pro 使用 `io.element.enterprise`。

版本时间线接近但不能据此证明截图构建：

- `project.yml` L53-L55：XcodeGen 配置 `APP_NAME: ElementX`、`MARKETING_VERSION: 26.12.1`。
- `project.yml` L75-L80：`MatrixRustSDK` Swift Package 指向 `element-hq/matrix-rust-components-swift`，`exactVersion: 26.12.04`。
- App Store Element Pro 当前版本为 `26.12.0`，发布于 2026-12-07；本机 `element-x-ios` `develop` HEAD 的工程版本为 `26.12.1`，Rust 组件为 `26.12.04`。

### 3. SwiftUI 页面与筛选链

首页：

- `ElementX/Sources/Screens/HomeScreen/View/HomeScreen.swift` L14-L17：`struct HomeScreen: View`，持有 `HomeScreenViewModel.Context`。
- L26-L38：body 渲染 `HomeScreenContent`，设置导航标题、toolbar、背景和埋点。
- L54-L60：无活动空间筛选时标题使用 `L10n.screenRoomlistMainSpaceTitle`。
- 当前英文本地化值在 `ElementX/Resources/Localizations/en.lproj/Localizable.strings` 中对应 `Chats`；生成代码 `ElementX/Sources/Generated/Strings.swift` L3427-L3428 也显示该 key 的注释为 `Chats`。这与合成图右侧直接显示房间名 `Digital sovereignty` 不冲突：进入房间或选择空间后标题会变为房间/空间名；但它说明图中不是简单截取当前开源 Element X 的默认首页标题。

首页内容与筛选：

- `HomeScreenContent.swift` L13-L15：`HomeScreenContent` 持有 `HomeScreenViewModel.Context`。
- L119-L122：`context.viewState.shouldShowFilters` 为真时渲染 `RoomListFiltersView(state: $context.filtersState)`。
- `View/Filters/RoomListFiltersView.swift` L37-L47：遍历 active/available filters 并创建 `RoomListFilterView`。
- `View/Filters/RoomListFilterModels.swift` L70-L76：`.people` 映射到 people category + joined；`.rooms` 映射到 group category + joined；`.unreads` 映射到 notifications/read receipts 条件 + joined。

房间页：

- `ElementX/Sources/Screens/RoomScreen/View/RoomScreen.swift` L14-L17：`struct RoomScreen: View`，同时观察 `RoomScreenViewModelType.Context` 和 `TimelineViewModelType.Context`，并持有 `ComposerToolbar`。
- L45-L47：初始化参数包含两个 Context 与 `composerToolbar`。

协调器：

- `ElementX/Sources/Screens/RoomScreen/RoomScreenCoordinator.swift` L15-L21：参数包含 `userSession`、`roomProxy: JoinedRoomProxyProtocol`、`timelineController: TimelineControllerProtocol` 等。
- L52-L55：`RoomScreenCoordinator` 持有 `roomViewModel`、`timelineViewModel` 和 `composerViewModel`。
- L65-L105：初始化时创建 `RoomScreenViewModel`、`TimelineViewModel`、Wysiwyg composer 和 `ComposerToolbarViewModel`。

发送消息到 Rust 核心：

- `ElementX/Sources/Services/Timeline/TimelineProxy.swift` 顶部导入 `MatrixRustSDK`，内部包装 Rust `Timeline`。
- L510-L515：`sendMessageEventContent(_:)` 调用 `timeline.send(msg: messageContent)`。
- L490-L495：回复走 `timeline.sendReply(...)`，普通消息走 `timeline.send(...)`。
- 同一文件 L294-L453 还分别把音频、文件、图片、视频、语音等附件操作转发给 Rust timeline API；这与截图中的语音消息和 PDF 附件类型相符。

客户端与房间列表服务：

- `ElementX/Sources/Services/Client/ClientProxy.swift` L13：`import MatrixRustSDK`。
- L17-L18：`class ClientProxy: ClientProxyProtocol`，包装 `private let client: ClientProtocol`。
- L26：持有 `private var roomListService: RoomListService`。
- L195-L206：从配置服务取得 `syncService`、`roomListService` 和 summary provider，并注册房间列表状态观察。
- L1482-L1498：通过 `syncService.roomListService()` 创建房间列表服务，并用 `roomListService.allRooms()` 设置 `RoomSummaryProvider`。

### 4. Matrix Rust SDK 共享核心

本机参考仓库：

- 路径：`$HOME/some-projects/matrix-rust-sdk`
- Remote：`https://github.com/matrix-org/matrix-rust-sdk.git`
- 分支：`main`
- HEAD：`190527d7f31d5b5b75b23f3fc03ef9210a4c50ae`
- 许可证：Apache-2.0。

与 Element X iOS 调用链直接相关的模块包括：

- `crates/matrix-sdk/src/client/mod.rs`：Matrix Client、同步和高层 API。
- `crates/matrix-sdk/src/encryption/mod.rs`：加密、设备验证和安全备份入口。
- `crates/matrix-sdk/src/sliding_sync/mod.rs`：Sliding Sync。
- `crates/matrix-sdk-ui/src/timeline/mod.rs`：Timeline UI 模型与时间线能力。
- `crates/matrix-sdk-crypto/src/lib.rs`：重新导出 `OlmMachine`、`OlmError`、`MegolmError` 和 `vodozemac`。
- `bindings/matrix-sdk-ffi/src/timeline/mod.rs`：供 Swift/Kotlin 等移动端使用的 UniFFI Timeline 绑定。
- `bindings/matrix-sdk-ffi/README.md`：说明 UniFFI 绑定和 iOS feature（包括 bundled SQLite）。

因此，右侧手机界面不是 SwiftUI 直接实现 Matrix 协议和加密，而是“SwiftUI 页面/ViewModel → Element X Proxy → Matrix Rust SDK FFI → Rust timeline/crypto/sync”的分层。

### 5. 与当前 App Store 截图的视觉比对

已下载当前 Element Pro for work 的 5 张 iPhone App Store 截图：

- `element-pro-ios-1-1290.jpg`
- `element-pro-ios-2-1290.jpg`
- `element-pro-ios-3-1290.jpg`
- `element-pro-ios-4-1290.jpg`
- `element-pro-ios-5-1290.jpg`

URL 清单见 `element-pro-screenshot-urls.txt`，原始 URL 来自 iTunes 元数据的 `screenshotUrls`。

其中第 4 张采用深色营销背景、`Simply start chatting.` 标题、`9:41` 状态栏和 iPhone 内的 `Marketing` 房间；对话人物为 Blaire、Jacob Ross、Jessie，附件为 `Insights.docx (14MB)`。它与用户提供合成图的手机样机语言相似，但主题、配色、房间名、消息和附件均不同。用户图右侧为浅色界面，并与左侧桌面内容逐句对应，属于定制合成/演示内容。

## ESS Pro 与 Element Pro 的产品边界

### ESS Pro：服务端商业套件

Element 官方 ESS Pro 页面（`https://element.io/server-suite/pro`，2026-12-08 访问）确认：

- ESS Pro 是基于 Synapse Pro 的专业 Matrix 后端。
- 提供 autoscaling、multi-tenancy、advanced identity and role-based access management、安全更新、审计和合规能力。
- 支持所有 Matrix 前端，可运行在开放、受保护或气隙网络。
- 用户管理包括安全入职/离职、按房间授予或拒绝访问、防止误邀请。
- 可通过 Microsoft Active Directory、LDAP 或 SCIM 定义组访问控制。
- Record keeping 面向 E2EE 对话提供内置 in-room auditing，记录由组织自己控制。
- 提供管理控制台、Moderating、Secure Border Gateways、Cross Domain Solutions 和联邦控制。

截图中 Charlie 的句子 `ESS Pro for enterprise needs: IAM, role/group access control, record keeping etc...` 是对上述能力的营销化概括；本次没有在官方页面检索到与该完整句子逐字一致的文案，因此不把它标为官方原文引用。

### Element Pro：客户端商业发行与白标

Element 官方 Pro App 页面（`https://element.io/en/pro-app`，2026-12-08 访问）确认：

- Element Pro 是面向工作场所的新前端客户端，包含在 ESS Pro 订阅中。
- App Store 与 Google Play 链接分别指向 `id6502951615` 和 `io.element.enterprise`。
- 支持跨平台品牌色配置。
- 提供 Mobile Device Management、证书固定、内部分析/rageshake、部署、高级安全扫描、组织级房间管理和基于角色的访问控制。
- 提供白标应用：客户可获得定制 App，而不必自行维护 Element fork，同时继续获得上游 Element Pro 更新和应用商店管理。
- NATO ACT 的 NI2CE Messenger 是基于 Element Pro、由 Element 创建和维护并加入 NATO 品牌与定制的案例。

Element 博客《Element Pro: Element X, built specifically for the workplace》（2025-10-16，`https://element.io/blog/element-pro-element-x-built-specifically-for-the-workplace/`）进一步说明：

- Element Pro 与 ESS Pro 配合交付完整工作场所方案。
- 服务端配置的品牌色可覆盖 Android、iOS、Web 和 Desktop；App 图标和名称仍可为 Element Pro。
- 大型公共部门部署可使用完整白标应用，例如 NATO NI2CE。

因此，截图中 Molly 的 `And Element Pro lets us brand our own app, and gives us more control over the installed app.` 与官方“品牌色 + 白标应用 + 不维护 fork + 企业部署控制”的产品定位一致；但该句本身仍应视为图中营销文案，而不是已核对到的官方逐字引文。

## 对 Peers-Touch 参考设计的含义

本次映射只回答“图中程序属于哪个项目、调用链是什么”，不构成把 Element 代码引入 Peers-Touch 的实施决定。

可借鉴的是分层和产品分工，而不是代码拷贝：

- Element Web/Desktop 与 Element X iOS 分别使用 React/TypeScript + `matrix-js-sdk` 和 SwiftUI + Matrix Rust SDK；跨端密码学、时间线和同步能力下沉到 Rust 核心。
- 开源客户端与商业 Pro/白标发行分离；企业身份、审计、目录和访问控制主要落在 ESS Pro/Synapse Pro 服务端。
- Peers-Touch 已有自己的 `model/domain` 协议、Station/Desktop/Mobile 拓扑、Federation ledger、MLS 实现和 Push Gateway 分层；不应因为界面相似而引入 Matrix 协议兼容或复制 AGPL/GPL 代码。
- 许可证边界必须保留：`element-web` 与 `element-x-ios` 源码头为 AGPL-3.0-only/GPL-3.0-only 或 Element Commercial；本机 `matrix-rust-sdk` 为 Apache-2.0。此前项目结论仍是“参考设计，不拷代码”。

## 复现入口

### 本机源码身份

```text
$HOME/some-projects/element-web
  remote: https://github.com/element-hq/element-web.git
  branch: develop
  HEAD:   ecdd24f98039a8a78db28a847c3a56b6722c1441

$HOME/some-projects/element-x-ios
  remote: https://github.com/element-hq/element-x-ios.git
  branch: develop
  HEAD:   332282ed56dc757e0c0c6af1d39e8ee73f38581f

$HOME/some-projects/matrix-rust-sdk
  remote: https://github.com/matrix-org/matrix-rust-sdk.git
  branch: main
  HEAD:   190527d7f31d5b5b75b23f3fc03ef9210a4c50ae
```

### 关键证据文件

```text
$HOME/.local/state/peers-touch/acceptance/fh-20261208-element-map/
├── attached-element-composite-20261208.png
├── SHA256SUMS.txt
├── element-pro-itunes-us.json
├── element-pro-itunes-description.txt
├── element-pro-screenshot-urls.txt
├── element-pro-ios-1-1290.jpg ... element-pro-ios-5-1290.jpg
├── github-element-pro-search.json
├── element-web-en_EN.json
├── element-web-RoomListHeaderViewModel.ts
├── element-x-ios-en-Localizable.strings
└── element-web-extract.log
```

### 官方来源

- Element Pro for work App Store：<https://apps.apple.com/us/app/element-pro-for-work/id6502951615>
- Element Pro 产品页：<https://element.io/en/pro-app>
- Element Pro 发布博客：<https://element.io/blog/element-pro-element-x-built-specifically-for-the-workplace/>
- ESS Pro 产品页：<https://element.io/server-suite/pro>
- Element Web 仓库：<https://github.com/element-hq/element-web>
- Element X iOS 仓库：<https://github.com/element-hq/element-x-ios>
- Matrix Rust SDK 仓库：<https://github.com/matrix-org/matrix-rust-sdk>

## 未证明事项

1. 未找到用户提供合成图的原始网页、设计文件或精确发布版本；不能声称它是 Element 官方某张已发布素材。
2. 不能仅凭图片判断左侧是浏览器 Element Web、官方 Element Desktop，还是 Element Pro Web/Desktop 白标发行。
3. 图中房间、成员、消息、文件名、参与者数和时间均为演示/营销数据；未在任何源码或官方截图中核对到同一组完整内容。
4. Element Pro 的额外专有功能不在干净的 `element-x-ios` 开源克隆中；本次没有反编译或运行 App Store 包。
5. 未构建 Element Web、Element Desktop 或 Element X iOS，也未进行网络、登录、加密或跨端消息验证。
6. 版本接近只能说明截图与 2026-12 前后的 Element Pro/Element X 产品线时间相容，不能把截图绑定到 `26.12.0` 或某个 `develop` commit。
7. 图中输入框文案与当前开源英文资源的占位符不完全逐字一致，可能来自旧版本、Pro/白标定制、设计稿改写或字体/渲染造成的标点差异；本轮不把该差异解释成伪造证据，只据此拒绝精确版本绑定。
