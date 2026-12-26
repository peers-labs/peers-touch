# Applet Runtime Architecture — 设计决策

> **Status**: draft
> **Version**: v1.2
> **Created**: 2026-05-19 | **Updated**: 2026-08-08
> **Owner**: Architecture Team
> **Module**: `apps/desktop/src/applet/`, `apps/mobile/`, `packages/applet-sdk/`, `packages/applets/`

---

## 决策索引

| ID | 决策 | 状态 |
|----|------|------|
| D-01 | Applet UI 统一采用 Lynx / ReactLynx | accepted |
| D-02 | Desktop 使用 Lynx for Web `<lynx-view>` | accepted |
| D-03 | Mobile 使用原生 LynxView | accepted |
| D-04 | 删除 iframe runtime 路线 | accepted |
| D-05 | Capability Gateway 由 Host 强制执行 | accepted |
| D-06 | Applet SDK 只暴露跨端能力接口 | accepted |
| D-07 | Manifest / Bridge / Bundle 协议先于功能扩展稳定 | accepted |
| D-08 | 第一阶段避免复杂 Web 图表依赖 | accepted |
| D-09 | Web 是正式 Host，HarmonyOS 仅预留 | accepted |
| D-10 | Applet 证据、fixture 与运行产物分层存放 | accepted |
| D-11 | 分发源插件化并统一 plugin-source 底座，Station Store 降为 adapter | proposed |
| D-12 | Git 商店采用 master 源码 / frontend-release 产物两分支标准 | proposed |
| D-13 | 安装钉住 frontend-release 完整 SHA 并要求 release.json 溯源 | proposed |
| D-14 | 服务运行模式契约预留 station / remote / local，一期仅 station 可用 | proposed |
| D-15 | Git 传输端口化：一期系统 Git CLI，无 Git 的 Windows 前切 git2 | proposed |
| D-16 | 官方插件库 peers-plugins：全类型分桶（applets/skills/agents/mcp/providers/storefront） | accepted（产品方向 2026-12-11） |
| D-17 | 商店 UI 自渲染为第一方 Lynx 包 peers.storefront，经 store.* 特权能力驱动 Host | accepted（产品方向 2026-12-11） |
| D-18 | 整体插件化只统一分发/治理平面，执行平面按 kind 分治 | accepted（对齐结论 2026-12-11） |
| D-19 | 全类型 taxonomy（applet/skill/agent/mcp/provider）一次定全、分期接入；storefront 收编原生市场 | accepted（对齐结论 2026-12-11） |
| D-20 | Store 首次引导纯在线：Host 只内置官方源与引导按钮，不内置 storefront 包 | accepted（产品决策 2026-12-11） |
| D-21 | 插件市场是合规插件而非独立应用：接入规范装载，网络必经 Host Proxy | accepted（架构边界 2026-12-11） |
| D-22 | 商店只分两类：应用(applet) 与 Agent 插件；Agent 插件复合声明 skill/mcp/knowledge/workspace | accepted（产品决策 2026-12-11） |
| D-23 | 一级「应用」入口=已安装应用启动器；市场是「新增」目标；Agent 插件不在应用入口运行 | accepted（产品决策 2026-12-11） |

---

## D-01: Applet UI 统一采用 Lynx / ReactLynx

**Status**: accepted
**Date**: 2026-05-19

### Context

Applet 前端必须同时运行在 Desktop、Android、iOS、Web，并为 HarmonyOS 预留。React DOM 只能保证 Desktop/Web 浏览器环境可运行，不能保证 Mobile 原生 LynxView 可运行。

### Decision

正式 Applet UI 统一使用 ReactLynx 与 Lynx 元素编写。业务代码可继续保持 domain / application / infrastructure / presentation 分层，但 presentation 层必须是 Lynx UI。

### Rationale

- Lynx 是当前已确认的跨端 Applet 容器方向。
- ReactLynx 能保留 React 心智，同时输出 Lynx Runtime 可运行的 bundle。
- 一套源码构建多端 bundle，符合长期跨端复用目标。

### Alternatives Considered

- **React DOM + WebView/iframe**：开发快，但 Mobile 无法原生复用，安全边界差。
- **原生双端分别写 UI**：体验可控，但 Applet 失去“一套前端”价值。
- **Flutter / Dart**：项目已明确废弃 Flutter 路线。

### Consequences

- 现有 React DOM Applet 需要迁移 UI 层。
- 复杂 Web 组件无法直接复用。
- Applet 开发者必须接受 Lynx 的元素、样式、运行时限制。

---

## D-02: Desktop 使用 Lynx for Web `<lynx-view>`

**Status**: accepted
**Date**: 2026-05-19

### Context

Desktop 是 Tauri Webview + Rust Runtime。Desktop 需要承载 Lynx Applet，但不应通过 iframe 模拟小程序容器。

### Decision

Desktop `<lynx-host>` 是 Peers-Touch Host 封装，内部使用 Lynx for Web 的 `<lynx-view>` 加载 Desktop web bundle。

### Rationale

- 与 Mobile 的 Lynx 编程模型一致。
- 不需要在第一阶段把 C++ LynxView 直接嵌入 Tauri 原生窗口。
- 能复用 Tauri Rust 作为 Capability Gateway。

### Alternatives Considered

- **Tauri 直接嵌原生 C++ LynxView**：理论更接近原生，但 macOS/Windows 集成成本高，当前不适合作为第一阶段。
- **Shadow DOM + dynamic import React bundle**：适合可信插件，不满足 Lynx 跨端和强治理目标。
- **iframe**：明确拒绝，安全和架构语义都不符合长期方案。

### Consequences

- 需要验证 Lynx for Web 在 WebView2 / WKWebView 中的兼容性。
- 需要处理 Worker、asset path、custom protocol、CSP 等 Desktop 特有问题。

---

## D-03: Mobile 通过 Tauri Native Plugin 使用 LynxView

**Status**: accepted
**Date**: 2026-05-19
**Updated**: 2026-05-31

### Context

Mobile 主线已迁移为 Tauri v2 Mobile。Android Kotlin 与 iOS Swift 不再承载主 UI 双端实现，但仍负责 native plugin 系统能力层。Applet 容器方向仍是 Lynx。

### Decision

Android 使用 LynxView 作为 Tauri mobile native plugin 能力承载，iOS 使用 LynxView 作为 Tauri mobile native plugin 能力承载。mobile-web 通过 Tauri command / event / native route 打开和管理 Applet。

### Rationale

- Mobile 对性能和启动速度要求更高，原生 LynxView 比 WebView 更合适。
- Lynx 原生引擎提供更好的移动端渲染管线。
- 与官方 Lynx 集成路径一致。
- 与 Tauri Mobile 主线兼容：UI 范式归 Web，设备和容器能力归 native plugin。

### Alternatives Considered

- **Mobile WebView 承载 Web bundle**：简单但性能与体验上限低。
- **Compose/SwiftUI 重写每个 Applet**：失去 Applet 跨端价值。

### Consequences

- Mobile Host 需要实现 Lynx 初始化、Bundle loader、NativeModule bridge、生命周期管理。
- Applet UI 必须遵守 Lynx 支持的元素和样式能力。

---

## D-04: 删除 iframe runtime 路线

**Status**: accepted
**Date**: 2026-05-19

### Context

历史实现曾出现 `<lynx-host>` 内部创建 iframe，并通过 postMessage 做 RPC。这会造成“名称是 Lynx，实际是 iframe”的架构漂移。

### Decision

正式 Applet Runtime 不允许 iframe 加载 Applet，不允许 `window.parent.postMessage` 作为 Bridge 主链。

### Rationale

- iframe 与 Lynx Runtime 不是同一类容器。
- iframe sandbox 容易出现配置误用和越权面。
- postMessage 协议难以做到和原生 LynxView 一致。
- 继续保留会让 Desktop 与 Mobile 走向双栈分裂。

### Alternatives Considered

- **保留 iframe 作为 fallback**：短期容错更强，但长期会阻碍迁移和治理。
- **只加固 iframe 安全**：能降低风险，但不能解决跨端一致性问题。

### Consequences

- 存量 React DOM Applet 需要重新适配或迁移。
- Desktop 必须先完成 Lynx for Web 容器 POC。

---

## D-05: Capability Gateway 由 Host 强制执行

**Status**: accepted
**Date**: 2026-05-19

### Context

Applet 是可扩展代码，不能默认信任。网络、存储、配置、通知、系统信息都涉及权限和审计。

### Decision

所有敏感能力调用必须进入 Host Capability Gateway，由 Host 做 session 校验、Manifest 权限校验、参数校验、审计和执行。

### Rationale

- 安全边界从“前端约定”升级为“Host 强制”。
- Desktop 可复用 `desktop-rust` 作为本地 BFF / command gateway。
- Mobile 可在 Native bridge 层执行同等策略。

### Alternatives Considered

- **SDK 内部自行判断权限**：容易被绕过。
- **Applet 直接 fetch/直接 localStorage**：不可审计，无法跨端一致。

### Consequences

- Gateway 需要维护能力注册表与权限矩阵。
- 每个端都必须实现一致的错误码和审计语义。

---

## D-06: Applet SDK 只暴露跨端能力接口

**Status**: accepted
**Date**: 2026-05-19

### Context

Applet 开发者需要稳定 API，但不应知道 Desktop、Android、iOS、HarmonyOS、Web 的 Bridge 注入细节。

### Decision

`packages/applet-sdk` 只暴露跨端接口，例如 `storage.get`、`network.request`、`config.get`、`system.getInfo`。底层通过 Lynx NativeModules 或等价桥接调用 Host。

### Rationale

- 保持 Applet 源码跨端一致。
- Host 可以独立演进 Bridge 实现。
- SDK 可做类型收口、错误归一、能力发现。

### Alternatives Considered

- **Applet 直接调用 NativeModules**：破坏封装，导致平台分支扩散。
- **每个平台一个 SDK**：短期可行，长期形成生态割裂。

### Consequences

- SDK 必须严格版本治理。
- Bridge breaking change 必须同步升级 SDK 和 Host。

---

## D-07: Manifest / Bridge / Bundle 协议先于功能扩展稳定

**Status**: accepted
**Date**: 2026-05-19

### Context

Applet 生态一旦扩展，协议漂移会造成 Host、SDK、Applet、构建工具多方不一致。

### Decision

先稳定 Manifest、Bridge、Bundle Target、Capability 方法命名和生命周期状态机，再扩展复杂功能。

### Rationale

- 协议是生态边界，不是某个功能的内部实现。
- 稳定协议能降低 Applet 开发和 Host 升级成本。

### Alternatives Considered

- **边做功能边补协议**：速度快但会产生历史包袱。

### Consequences

- 第一阶段功能范围必须克制。
- 构建校验、运行时校验、CI contract test 要先落地。

---

## D-08: 第一阶段避免复杂 Web 图表依赖

**Status**: accepted
**Date**: 2026-05-19

### Context

首批 applet package 可能需要图形化展示业务指标，但 Lynx 跨端不等于 Web DOM 全能力。

### Decision

第一阶段使用 Lynx 原生布局实现得分条、维度卡片、文本研判，不引入 SVG/Antd/LobeUI/DOM Canvas 作为跨端基础。复杂图表在容器和 Bridge 稳定后专项评估。

### Rationale

- 先验证端到端架构链路，比先追求复杂 UI 更重要。
- 避免将 Web-only 组件带入跨端 Applet 主线。

### Alternatives Considered

- **直接迁移现有 SVG 雷达图**：Desktop 可能可行，但 Mobile 风险高。
- **引入 Web 图表库**：不符合 Lynx 跨端约束。

### Consequences

- 第一版视觉表现会比 Web 图表克制。
- 后续需要针对 Lynx Canvas / 自定义元素评估图表能力。

---

## D-09: Web 是正式 Host，HarmonyOS 仅预留

**Status**: accepted
**Date**: 2026-06-06

### Context

Applet 需要覆盖 Desktop、Mobile 和 Web。历史上 standalone/browser fallback 容易被误用为生产 Web 支持；HarmonyOS 又需要在平台支持列表中提前占位，但当前没有完成运行时验证。

### Decision

Web 必须作为正式 Host 设计，具备 session、Gateway、permission、audit、network proxy。Standalone 只保留为开发调试模式。HarmonyOS 在 contract 中预留 `harmony` platform，但未完成 Lynx adapter、native bridge、Gateway 前必须明确拒载。

### Rationale

- Web 生产环境同样需要权限与审计，不能退化为 browser raw fetch/localStorage。
- HarmonyOS 如果提前 fallback 到 WebView，会破坏 Lynx-first 和 Gateway-first 原则。
- 在 manifest 层预留平台能降低后续 contract breaking change。

### Alternatives Considered

- **把 standalone 当 Web**：开发快，但没有生产安全边界。
- **暂不定义 HarmonyOS**：短期简单，但后续扩平台会影响 contract。
- **HarmonyOS fallback 到 WebView**：看似能跑，但会制造第二套 runtime。

### Consequences

- Web Host 需要独立服务侧或 BFF 能力。
- HarmonyOS 首批只做 contract 和拒载语义，不承诺运行。
- SDK adapter 需要区分 `WebHostBridgeAdapter` 与 `StandaloneBridgeAdapter`。

---

## D-10: Applet 证据、fixture 与运行产物分层存放

**Status**: accepted
**Date**: 2026-08-08

### Context

历史目录 `applet-readiness-evidence/` 同时存放评审证据、测试源码、原始日志、生成 bundle、SQLite 数据库和浏览器 harness。该混合目录把可评审声明、确定性输入和可再生产物合并成一个真源，并将机器绝对路径与大体积生成文件提交到 Git。

### Decision

Applet readiness 材料按生命周期拆分为三个互斥根目录：

- `tooling/acceptance/evidence/applets/`：只提交经过审阅和脱敏的 JSON/Markdown 证据。
- `tooling/fixtures/applets/`：只提交用于构建和 gate 的确定性源码 fixture。
- `.artifacts/applet-readiness/`：存放原始日志、生成 bundle、SQLite 数据库、截图和运行时 harness；整个 `.artifacts/` 不进入 Git。

脚本必须显式区分这三个根目录。Release audit 从 reviewed evidence 与 raw artifacts 分别读取输入，并把自身原始输出写入 artifact 根。旧根目录被一次性删除，不提供 alias、symlink 或兼容读取路径。

### Rationale

- 评审者可以只审查稳定、脱敏、可比较的声明。
- Fixture 保持源码属性，构建产物由 gate 在隔离 artifact 目录中重建。
- 原始运行材料不污染版本库，也不会泄露本机路径。
- Fail-closed audit 仍可要求原始证据存在，但不会把原始证据误当作长期真源。

### Alternatives Considered

- **保留旧根并增加子目录约定**：仍允许不同生命周期材料重新混放。
- **把所有 evidence 都忽略**：失去可审查、可追踪的 release attestation。
- **提交生成 bundle 以提高可复现性**：bundle 可由锁定依赖和 fixture 重建，提交二进制会制造漂移和仓库膨胀。
- **保留兼容 symlink**：会形成双路径真源，阻碍旧引用清零。

### Consequences

- 所有 Applet gate、audit、contract、fixture 和文档引用必须原子迁移。
- 运行 gate 前需要准备 `.artifacts/applet-readiness/`，缺失原始证据时 release audit 必须失败。
- CI 或开发者需要保留 artifact 时，应通过外部制品系统上传，而不是提交到 Git。
- Tree-wide gate 必须拒绝旧根的 live 引用、reviewed evidence 中的机器路径，以及 fixture 中的生成产物。

---

## D-11: 分发源插件化并统一 plugin-source 底座

**Status**: proposed
**Date**: 2026-12-10

### Context

Applet 分发当前有内置 `applets-dist`、本地目录导入、Station Applet Store 三条路径；Agent 技能侧的 `skills_market` 又独立实现了源注册（`CatalogSourceRegistration`/`MarketSource`）、GitHub raw transport 与 ed25519 签名 catalog。新增 Git 商店若再建一套源/信任逻辑，会形成第三套市场模型。

### Decision

在 Desktop 核心定义领域中立的 `AppletSource` 端口（list/add/resolve/fetch/verify/materialize/checkUpdate），把源注册、信任状态、签名校验与安装记录抽为共享 plugin-source 底座，抽象自 `skills_market` 的 `CatalogSourceRegistration` 与 `verify_catalog`。一期 adapter 为 `git-tap`、`local-dir`、`station-store`；Station Applet Store 不废弃，降级为 station source adapter。applet 与 skill/plugin 只提供各自的 manifest 解析、校验与物化器。

### Rationale

- "Git 仓库即商店"不需要 Station、数据库或 registry，符合内部阶段与去中心化取向。
- 源/信任/安装记录是跨包类型的通用机制，应单一真源；包格式差异由各类型 adapter 承担。
- 现有 Station Store 的审计、回滚、策略能力通过 adapter 保留，不浪费已实现代码。

### Alternatives Considered

- 给 applet_store 单独加 Git adapter：见效快，但保留两套重复的源/签名/安装逻辑。
- 继续以 Station Store 为唯一中心：要求每个分发者部署 Station，与轻量 Git 商店目标冲突。

### Consequences

- Desktop Rust/TS 需要一次源抽象收敛；现有 Store API 与 UI 投影保持兼容。
- 共享底座命名不得绑定 applet 业务术语。
- 详见 [applet-git-source.md](./applet-git-source.md)。

---

## D-12: Git 商店采用 master / frontend-release 两分支标准

**Status**: proposed
**Date**: 2026-12-10

### Context

内部使用阶段希望分发者只维护一个标准 Git 仓库：`master` 放源码，`frontend-release` 放构建好的前端产物；用户把该仓库作为商店添加，安装产物分支。候选方式还包括用户本机源码构建、npm/GitHub Packages、GitHub Releases 附件。

### Decision

一个商店仓在 `apps/<applet-id>/` 下承载多个 applet；固定 `master`（源码）与 `frontend-release`（产物）两个分支。用户安装的是 `frontend-release` 中的预构建 `main.lynx.bundle` 与元数据，安装时不在本机执行构建。产物分支只由 `pnpm applet:publish-git-release` 更新。

### Rationale

- 构建移到发布侧：用户无需 Node/pnpm/rspeedy，不执行第三方构建脚本，规避构建期供应链风险与可复现问题。
- SDK 在发布构建时已打包进 bundle，用户侧不需要 SDK 包或 registry，满足"SDK 暂用我们 GitHub 仓目录、不搞复杂"。
- 对 GitHub/Gitea/自建 Git 行为一致，不依赖 Releases 特性；`apps/` 目录即清单，无需中央索引。
- 与 Homebrew tap（formula 源码 + bottle 产物）和 Obsidian/BRAT（源码仓 + 预构建 main.js）机制同构。

### Alternatives Considered

- 用户本机源码构建：工具链与构建脚本信任成本高，已被本决策取代为仅发布侧构建。
- npm/GitHub Packages：需要发版与 registry，内部阶段过重。
- GitHub Releases 附件：绑定 GitHub，跨 Git 宿主不一致。
- 每个 applet 独立仓：一期多一层 catalog 聚合，先支持一仓多 app。

### Consequences

- 必须提供并强制使用发布命令，否则产物分支会与源码脱节。
- 发布命令需用钉版 SDK 源码别名构建并回填真实 integrity，消除 `sha256:pending-*`。
- 后端服务不在 `frontend-release` 范围内，服务运行模式另按 D-14 预留。

---

## D-13: 安装钉住 frontend-release 完整 SHA 并要求 release.json 溯源

**Status**: proposed
**Date**: 2026-12-10

### Context

分支名是移动指针，可被 force-push；直接安装分支头会导致同源源码随时间漂移、无法回滚、无法证明产物对应哪份源码。

### Decision

发现阶段解析 `frontend-release` 的完整 commit SHA，安装与已安装实例钉住该不可变 SHA；更新为显式动作。每个产物目录必须含 `release.json`，记录 `sourceCommit`（master 完整 SHA）、`sdkRef`（Peers 钉版 SHA）、builder 版本、构建时间与产物哈希，并与 manifest integrity、实际文件三方一致。

### Rationale

- 完整 SHA 是不可变发布锚点，支撑可追溯、可回滚与重装一致性。
- `sourceCommit` 把产物与源码快照一一对应，为将来"从源码重建比对"留口。
- 分支名只用于人类可读的发现，不承担版本语义。

### Alternatives Considered

- 直接跟分支头：简单但不可复现、不可回滚。
- 只用 tag：tag 是好锚点，但一期固定两分支模型下，SHA 已足够；后续可在发布时额外打 tag。

### Consequences

- 源缓存与安装记录必须保存 revision；刷新只提示更新，不自动改已装版本。
- 强制校验的是哈希三方一致（实际文件 / `integrity.files` / `release.json.files`）；`sourceCommit` 一期作为溯源记录，不强制拉取源码分支验证存在性（存在性也不能证明产物由其构建），强证明待签名/可复现构建。
- 校验失败（哈希不符、release 缺字段、文件缺失）必须拒载并给出具体原因。
- 不在 `release.json` 内写本次 release 提交 SHA（哈希自指）；revision 由传输层解析获得。

---

## D-14: 服务运行模式契约预留 station / remote / local

**Status**: proposed
**Date**: 2026-12-10

### Context

`frontend-release` 只解决前端。现有 `AppletServiceDeclaration.binding` 仅表达 `host-resolved | station-resolved | dev-override`，无法表达"applet 自带后端、由 Host 本地构建并拉起"。

### Decision

在服务契约中把运行模式显式化为 `station | remote | local`。一期仅 `station`（服务挂在用户自己的 Station）真实可用；`remote`（manifest 声明远端 origin + allowlist + SSRF 防护，当前契约与 Gateway 均不支持）与 `local`（本地构建/拉取服务、受管子进程、端口与健康检查、随会话启停）只冻结契约与拒载语义，实现与安全策略另立项目。

### Rationale

- 分发标准不应限制实现者是否带后端，但 remote origin 策略与进程托管都是独立的高风险工程，不应阻塞前端 Git 商店闭环。
- 契约先定可避免实现者按临时字段设计、后续再迁移。

### Consequences

- Host 遇到未实现的 `remote`/`local` 必须明确报"该服务模式暂不支持"，禁止静默直连或裸跑。
- 一期 Git Tap 闭环覆盖纯前端 applet 与 station 型 applet（如 Note）。

---

## D-15: Git 传输端口化，一期系统 Git CLI，后续切 git2

**Status**: proposed
**Date**: 2026-12-10

### Context

Desktop Rust 当前没有 `git2/gix` 依赖；`skills_market` 的 GitHub raw 传输基于 reqwest 单文件下载，不能 `ls-remote`、不能按 SHA 取整棵树，也不覆盖 SSH、本地路径与私有凭证。Git Tap 必须解决分支 SHA 解析与按修订取树。

### Decision

定义 `GitTransport` 端口（`resolveHead` 与 `fetchTree`），上层源逻辑不绑定具体实现。一期（内部）使用系统 Git CLI adapter，但在源适配器内实现独立的受限执行器（参数白名单、无 shell 拼接、超时/输出上限），不复用 agent 工具的 `shell_command.rs`（其 git 策略禁止 `checkout` 等且属沙箱）；取树走 `ls-remote`/`fetch` 到裸缓存 + `git archive`/`cat-file`。启动前探测 Git 是否可用并给出明确安装引导；在面向不保证安装 Git 的普通 Windows 用户前，切换到内嵌 `git2`（libgit2）adapter。私有凭证经 Host 安全存储与 git 凭据回调注入。

### Rationale

- 内部阶段系统 Git 已在开发机与 Windows Profile 上具备，CLI 最快且覆盖 HTTPS/SSH/本地路径。
- 端口化保证切换 git2 时不改源/校验/物化逻辑；避免现在就引入原生依赖与跨平台构建成本。

### Alternatives Considered

- 直接引入 git2：无系统依赖、更适合产品化，但增加 libgit2 原生构建与凭证/SSH 复杂度，内部阶段过重。
- 只用 GitHub/Gitea HTTP API 取 tarball：绑定宿主 API、难覆盖自建与本地路径、私有凭证分散。

### Consequences

- 一期需在缺失 Git 时 fail-closed 并给出可操作提示，不能假装安装成功。
- 执行计划必须包含 Windows（含 Git for Windows 与无 Git 两种情形）验证与 git2 切换的判定门槛。

---

## D-16: 官方插件库 peers-plugins 采用多类型分桶布局

**Status**: accepted（产品方向，2026-12-11）

### Context

用户新建独立仓库 `github.com/peers-labs/peers-plugins` 作为官方插件库，并明确插件不只服务 applet，未来还要容纳 agent 插件包；Desktop 先实现、Mobile 共用。

### Decision

`peers-plugins` 按类型分桶：`applets/<id>/`、`storefront/`、`agent-plugins/`（未来 agent/skill）。每个插件用统一 `plugin.json`（`peers.plugin/v1`，含 `type` 鉴别）做跨类型目录元数据，类型运行时清单（如 `applet.manifest.json`）保留各自契约；发布时规范化为产物分支的 `manifest.json`/`applet.json`。源码分支用仓库默认的 `main`，产物分支固定 `frontend-release`。

### Rationale

- 类型分桶让源枚举、解析器、校验器、物化器按 `type` 分派，agent 插件不会污染 applet 命名空间。
- 两层清单分离"商店目录元数据"与"运行时能力契约"，避免一个大而全的 manifest 同时承担两种语义。
- 不复制 peers-touch 中的 Note 源码，避免双真源；先用自包含 `peers.hello` 打通管线。

### Consequences

- Host 源端口从一开始就按多类型设计，不能写成只认 applet。
- `plugin.schema.json` 是跨类型契约的唯一 schema 真源，演进需版本化。

---

## D-17: 商店 UI 自渲染为 peers.storefront Lynx 包

**Status**: accepted（产品方向，2026-12-11）

### Context

用户要求"插件库加载时有自己的渲染逻辑，desktop、mobile 都可以加载这个插件库（商店）"。若商店目录 UI 由各端原生分别实现，会重新制造 Desktop/Mobile 双套商店体验。

### Decision

商店本体是第一方 Lynx 包 `peers.storefront`（type=`storefront`，保留 id），与普通 applet 共用 Lynx 运行时/Bridge，Desktop 与 Mobile 加载同一 bundle。它不直接访问 Git/文件系统，所有源与安装操作经特权能力 `store.*`（Host Gateway 校验调用方 id 与权限）。Desktop 现有原生 `applets` 页保留为外壳/回退，通过 `applet:peers.storefront` 路由挂载商店；一期把 storefront 内置进 Desktop `applets-dist` 解决首次引导。

### Rationale

- 一份商店渲染跨端复用，符合 Lynx-first 与"一套源码跨端"的既有 D-01。
- 特权操作收口到 Host Gateway，商店包即便有 UI 也不能绕过权限/审计。
- 原生页作为壳与降级路径，降低首切片风险。

### Consequences

- 需在 applet-contract 能力注册表与 Rust Gateway 新增 `store.*` 方法及"仅 peers.storefront"授权。
- storefront 正式 UI 必须迁移到 lynx-ui 与统一设计 token，骨架字面颜色不进入产品。
- Mobile 待 Tauri Mobile applet 运行时重建后复用同一 bundle。

---

## D-18: 整体插件化只统一分发/治理平面，执行平面按 kind 分治

**Status**: accepted（对齐结论，2026-12-11）

### Context

仓内并存六类扩展：applet（Lynx UI 沙箱）、skill（Markdown 提示词）、agent（配置包）、mcp（外部协议连接）、provider（Station 监管的原生子进程）、内置 tool 契约（不可安装的静态定义）；并有 Station applet_store、skills_market 签名 catalog、Marketplace UI 三套源/市场栈。它们的执行与安全模型差异极大。

### Decision

统一的只是插件分发与治理平面：`plugin.json` 身份/版本、PluginSource 端口、目录枚举、SHA/integrity、签名信任、安装记录、权限同意、更新/吊销投影、商店 UI。每类 kind 保留独立的产物契约、校验器、安装器与运行时 owner，按 type 分派 KindInstaller。Provider 进程生命周期归 Station；内置 tool catalog 不进入安装平面；已退役的 Custom HTTP Plugin 不得复活，外部工具走 MCP。

### Rationale

- 强行统一执行运行时会把 UI 沙箱、文本、配置、外部进程、原生二进制塞进同一安装/权限模型，风险与过度设计都不可接受。
- 共性的源/信任/记录/商店收敛能消除三套重复市场栈，且不破坏各域已交付的安全边界。

### Consequences

- `plugin_sources` 必须设计为多 kind 端口，而非 Applet-only；applet 是第一个 adapter。
- skills_market、MCP、agent export/import、Station provider 作为既有 kind adapter 接入，不重写运行时。

---

## D-19: 全类型 taxonomy 一次定全、分期接入，storefront 收编原生市场

**Status**: accepted（对齐结论，2026-12-11）

### Decision

`peers-plugins` 采用 `applets/ skills/ agents/ mcp/ providers/ storefront/` 分桶，`plugin.json.type` 枚举 `applet|storefront|skill|agent|mcp|provider`。模型与契约一次定全，实现按价值分期：先 applet Git tap 垂直闭环（peers.hello），再 skill，再 mcp/agent，最后 provider（Station 侧）。`peers.storefront` 作为唯一跨端商店，按 kind 出 Tab，成熟一个收编一个现有原生入口（DiscoverSettings 的 Agents/Skills/MCP、AppletsPage），过渡期原生页保留为壳与降级。

### Rationale

- 目录与契约先覆盖全类型可避免后续反复迁移；分期接入避免一次性重构多条已交付链路。
- 一个 storefront 跨端复用，符合 D-01 与 Mobile 共用诉求；渐进收编降低回归风险。

### Consequences

- 商店 Tab 必须按"该 kind 是否已有可用 installer"能力门禁，不展示不可用的假入口。
- 每个 kind 接入都要有独立校验/权限/验收；统一平面不降低任何 kind 的执行安全要求。

---

## D-20: Store 首次引导采用纯在线安装，Host 不内置 storefront 包

**Status**: accepted（产品决策，2026-12-11）

### Context

用户明确期望的安装路径是"先安装 store，加载 store 后展示插件，再选择安装"。早期方案曾把 storefront 内置进 Desktop `applets-dist` 以规避首次引导，但那没有"安装 store"的动作，且让商店变成特殊内置代码，无法独立更新。

### Decision

Host 只内置官方源常量 `https://github.com/peers-labs/peers-plugins.git`（official）与 Applet Box 空态的原生「安装插件商店」引导入口，**不内置 storefront 产物**。用户首次点击后，Host 用统一 `plugin_install` 管线从官方源 `frontend-release` 安装 `peers.storefront`（校验/物化/记录/卸载与普通插件完全一致），再加载 `applet:peers.storefront`。前置是开发者先把 storefront/hello 发布到该分支并推送 GitHub；用户侧只下载产物，不需要 Node/SDK。

### Rationale

- 满足明确的"先装商店"心智；store 自身 dogfood 同一安装/信任/记录管线，可独立更新与卸载。
- 不把商店 UI 烤进安装包，保持"Host 提供能力、插件提供界面"的边界。
- 内部阶段接受首次依赖网络与系统 git；通过显式错误/重试与（后续）镜像 fallback 应对网络问题。

### Consequences

- M1 验收终点从"脚本可装"提升为"用户点引导即可装商店并在商店里装插件"的完整旅程，`store.*` 与 storefront 真实接线提前到第一闭环。
- 首次在线失败（无 git/网络/源不可达/产物缺失）必须 fail-closed 并给出可诊断、可重试的具体原因，不得把"0 条目"误显示为空商店。
- 推送 peers-plugins 到 GitHub 属于外部写操作，执行前需明确授权。

---

## D-21: 插件市场是合规插件，不是独立应用；网络必经 Host Proxy

**Status**: accepted（架构边界，2026-12-11）

### Context

早期原型把市场做成可独立 `dev` 的 Vite 工程，并一度用 iframe 注入，容易被理解为"一个独立 web 应用自行联网"。用户明确：插件市场并不完全独立，它必须满足 Peers 的接口接入规范才能植入前端体系，且其网络也要通过 Peers 的 proxy。

### Decision

`peers.storefront` 与其它插件一样是**受管插件**，不是独立运行时：

1. **接入规范**：必须提供合规清单（`plugin.json` + `applet.manifest.json`）、声明 `permissions/services`、实现 Host 桥/SDK 接口、产出可被装载的 bundle；Host 只装载通过校验的模块。原型中的 `MarketBridge` 端口就是该接入契约的 web 同构。
2. **网络必经 Proxy**：市场前端禁止裸 `fetch`/原始 URL；对源目录、搜索、远端清单等一切网络访问，统一走 `sdk.network.request({ service, path, query })` → Desktop Rust Gateway 代理。Gateway 强制 service 在 manifest 声明、`ensure_service_allows` 路径/方法白名单、sandbox-safe path，并按 binding 解析到 Station 或受管远端（现有实现已在 `application/applets/mod.rs::perform_network_request` 拒绝 raw URL）。
3. **安装/源操作归 Host**：git fetch、SHA 校验、物化、记录、卸载由 Host 的 `store.*`/`plugin_sources` 完成，市场只发意图，不持有 git 凭证、不直接写文件系统。
4. **独立 dev 仅为开发态**：市场工程可单独 `vite dev` 做视觉开发，但该模式用本地 mock bridge/proxy，不代表生产网络身份；植入 Shell 时走同进程模块与 `MarketBridge`，生产走 Lynx bundle + Gateway。

### Rationale

- 与既有 Iron Law「前端不直连后端、所有协同 API 经 Gateway/代理」和 D-05/D-06 一致；统一代理才能做鉴权注入、CORS、审计、allowlist 与离线/多源治理。
- 市场拥有较高权限（可触发安装），更不能绕过 Host 安全边界自行联网或执行安装。

### Consequences

- 原型数据层必须经 `MarketBridge.fetchSourceCatalog()`（host-proxied 端口）取数，UI 不直接 import 远程/静态"网络"；mock 仅模拟代理返回。
- M1 真实实现中，市场的源/目录请求映射为 Gateway 代理的 service（如 `market-source`），需在其 manifest 声明 allowedPaths 与 binding；GitHub/Gitea 等远端由 Gateway 侧代理或服务端适配，不把 token 下发给市场 UI。

---

## D-22: 商店分类收敛为两类——应用(applet) 与复合 Agent 插件

**Status**: accepted（产品决策，owner 2026-12-11）

### Context

D-16/D-19 按执行形态把目录与商店分成 `applet|skill|agent|mcp|provider` 多个平级 kind。owner 复审产品心智后指出：用户不关心一个 AI 能力在底层是 skill、MCP 还是知识包；一个具体插件可以只含 skill，也可以同时含 MCP、知识包与 workspace/agent 配置，组成方式应由开发者决定，协议负责把组合表达清楚。继续把它们做成多个平级 Tab 会把实现分类泄漏给用户，并迫使开发者把一个完整 Agent 拆成多个商店条目。

### Decision

商店与 `plugin.json` 的**产品分类**只保留两个顶层值：

- `category: "applet"` —— 应用：带自有 UI 的 Lynx/ReactLynx 插件（含特权商店 `peers.storefront`，用 `appletKind: "storefront"` 区分，不再单列顶层 category）。
- `category: "agent"` —— Agent 插件：AI 领域能力包，自身无独立 UI 运行时，通过 `agent.components` **可选复合**声明以下组件，至少一项：
  - `skills[]`：Markdown 指令/工作流（SKILL.md 形态，可带脚本），载入 Agent 上下文/技能加载器；
  - `mcpServers[]`：MCP server 描述符（`stdio`/`http`），注册进 MCP 连接管理器；
  - `knowledge[]`：知识包（语料/文档 + 索引清单），接入既有 knowledge-rag 与 `AgentKnowledgeBinding`；
  - `workspace`：agent/workspace 配置（人设、模型引用、工具白名单、布局等），映射既有 agent-config 契约。

只有 skill 的包、只有 MCP 的包、只有知识包，都是 `category: "agent"` 且只填对应组件数组的 Agent 插件；完整 Agent 插件可同时含全部四类。**包分类（2）与组件执行类型（skill/mcp/knowledge/workspace）是两个层级**：D-18 的「执行平面按 kind 分治」不变，每个组件仍走各自的校验器、安装器与运行时 owner；Agent 插件安装器是编排者，不是合并执行器。

`provider`（原生 model/runtime 适配器）**不进入这两个商店分类**：其进程监管、enrollment 与健康检查归 Station（D-18 provider 例外），模型凭据/端点仍在设置中管理；Agent 的 `workspace.model` 只能**引用**已配置的 provider/model，不能携带凭据。内置 tool catalog 仍不是可安装插件。

### 协议形状（`peers.plugin/v1`，发布前定稿）

```json
{
  "id": "peers.research-agent",
  "category": "agent",
  "name": "研究助手",
  "version": "0.1.0",
  "agent": {
    "entry": "agent.json",
    "skills": [ { "id": "web-research", "path": "skills/web-research/SKILL.md" } ],
    "mcpServers": [ { "id": "github", "path": "mcp/github.json", "transport": "stdio" } ],
    "knowledge": [ { "id": "peers-arch", "path": "knowledge/peers-arch/", "manifest": "knowledge.json" } ],
    "workspace": { "config": "workspace/agent.json" }
  }
}
```

`category:"applet"` 仍挂 `applet.manifest.json`（能力/权限/服务），契约不变。每个组件描述符自带其类型所需字段与校验；包级 `permissions`/consent 是各组件能力的并集，MCP/网络/进程等高危组件逐项授权。

### Rationale

- 对用户收敛心智：商店只有「应用」和「Agent 插件」两个入口；对开发者保留自由组合，协议一次定清组件槽位。
- 不推翻 D-18：统一分发/治理平面与分治执行平面的边界、信任/记录/审计模型全部保留，只是把「目录分类」与「执行类型」解耦。
- 知识包独立为一等组件，纠正旧文档把「知识包」并入 skill 文本的口径：知识是可索引语料（knowledge-rag / `AgentKnowledgeBinding`），skill 是可执行/指令流程，二者可同包但不等价。

### Alternatives rejected

- 保留 5 个平级 Tab：把底层执行分类泄漏给用户，完整 Agent 被迫拆条，否决。
- 用一个大而全的 Agent 运行时吞并 skill/mcp/knowledge 执行：违反 D-18 分治与既有 `skills_market`/MCP/knowledge 实现，否决。
- 新增第三个「知识」分类：知识包本质是 Agent 能力组件，单列会再次制造拆分，否决。

### Consequences

- 商店 UI 顶层只有两个 Tab；Agent 卡片用组成徽标（技能/MCP/知识/配置 × 数量）表达内容，详情列出每个组件与能力；主动词对 applet 为「安装/打开」，对 agent 为「植入/移除」。
- 源仓布局目标收敛为 `applets/` 与 `agent-plugins/<id>/{skills,mcp,knowledge,workspace}`；D-16 的 `skills/ agents/ mcp/` 顶层桶对**商店分发分类**被本决策修订（其组件目录仍可作为 `agent-plugins/<id>/` 内子目录存在）；`providers/` 维持 Station 侧独立平面。
- 真实安装内核仍以 Rust `records.json` 为唯一事实源，记录到包 id + 各组件注册状态；卸载必须对称移除全部组件注册与本包创建的 agent profile（用户后续编辑保留与否由 ownership 标记决定）。
- M1 仍只实现 applet/storefront installer；Agent 复合包的真实组件适配器（skill/mcp/knowledge/workspace）按 D-19 分期在 M2+ 接入，但 `plugin.json` 契约与商店模型本次按两类定稿，避免后续迁移。
- 原型市场先按本决策完成两类目与复合组成的发现/植入交互；原型的 localStorage 安装态仅为 web 同构 mock，不构成真实注册。

---

## D-23: 一级「插件」入口是已安装启动器（应用 / Agent 两类 tab），市场是「新增」目标

**Status**: accepted（产品决策，owner 2026-12-11；2026-12-12 修订第 3 条）

### Context

D-22 把商店分成「应用 / Agent 插件」两类后，原型一度让一级 rail 入口直接打开市场目录，导致「已安装的应用没有启动入口」，且 applet 与 Agent 插件被并排当作可直接运行的东西。owner 明确：一级「插件」口点击后应打开**已经安装好的插件**；只有点击「新增」才进入市场界面。Agent 插件（skill/mcp/knowledge/workspace）不在应用入口直接运行，它们在 Agent 中被装配与调用。

2026-12-12 owner 复看原型后修正入口表达：已安装的 Agent 插件也必须在这个启动器里可见，不能只靠一条强调横幅提示；header 要用与社交面「动态 / 圈友」一致的 Segmented 在「应用 / Agent」间切换；列表只保留 logo + 标题的桌面应用式图标，类型说明与操作收进点击后的详情。

### Decision

插件入口与安装职能拆成两个模式，共享同一份安装事实源（原型为 `MarketPane` 提升的 `useInstalledPlugins`，生产为 Rust `records.json` 投影）：

1. **Apps home（一级 rail「插件」，LayoutGrid）**：header 为 compact `Segmented`「应用 / Agent」（标签内带数量），默认「应用」。主体是**单行**桌面启动器图标轨：每个 logo+名称占用同一个自适应固定方形格（桌面 132px、窄宽 104px，不随名字长短变宽）；标题单行，超出格宽时尾部渐变虚化，hover/focus 用 `Tooltip` 显示全名。整轨永不换行，空间不足时横向滚动并在隐藏边缘虚化（复用 `KindScroller` 的 mask 算法）。点击图标直接执行类型主动作、**不弹详情窗**：应用 → 打开运行面；Agent → 跳 Agent 装配。顺序可自由拖动：**长按约 0.4s** 进入排序态（被按格子显示品牌色虚线框并抬起），随后指针跨格即实时重排，顺序按 kind 持久化到 `pt.prototype.launcher.order.v1`，新安装追加、卸载项自动剔除；普通短按仍正常打开，拖动/长按后的 click 被抑制。移除是无边框 ghost ×（hover/键盘聚焦出现，触屏常驻）。**「移除」语义为卸载**（删除安装记录，而非仅从面板隐藏）：点击后弹出统一确认 Dialog，说明需重装才能再用，并提供「保留本地数据（默认，重装可恢复）/ 同时删除数据（清除该插件全部本地数据，不可恢复）」二选一；确认后才真正删除安装记录，选删除时清理该插件命名空间下的数据。启动器 × 与市场卡片卸载共用这一个确认入口。空态按当前 tab 分别引导去市场。右上「+」进入市场。
2. **Market（新增/发现/安装）**：从 Apps home 的「+ / 浏览插件市场」进入，sub-bar 提供返回；保留「应用 / Agent 插件」两个类目与安装/植入动作，不同类型在市场内呈现不同用法与 CTA。
3. **Agent 插件在启动器的 Agent tab 中展示（2026-12-12 修订，取代旧底部路由条 + 详情弹窗方案）**：已安装 agent 包与 applet 一样以 logo + 标题图标出现在「Agent」tab；不再使用「Agent 插件在 Agent 中使用」强调横幅，也不在每次点击时弹窗。类型差异（不可直接运行、需在 Agent 装配）由点击 Agent 图标直接跳转 Agent 承载；组成等详情仍可在市场卡片详情中查看。Agent 内的装配/管理是 M2+ 能力，本决策只固定入口归属。
4. **应用运行面铺满 + Pin 到一级菜单 + 桌面内全屏（2026-12-12 新增）**：打开的插件应用与聊天/动态等普通子功能一样铺满 `.sk-feed`，不再使用居中 760px 卡片与两侧大留白；真实 Lynx bundle 直接填充该舞台。应用 header 右侧提供两个动作：①「桌面内全屏（保留一级菜单）」——隐藏应用自身 SubBar、运行面占满 feed，左侧 `.sk-rail` 一级菜单保留，浮动胶囊退出；②「Pin 到一级菜单栏」——把应用固定到 rail 中部新增的 `.sk-rail-pins` 扩展区。扩展区高度上限为「剩余一级菜单空间」的 35%（按中间 flex 区实测 `clientHeight*0.35`），超出纵向滚动并做上下边缘虚化，无滚动条、无边框；固定关系持久化在 `pt.prototype.rail.pins.v1`（数组顺序即展示顺序），点击固定图标经 `railPins` 打开事件直接唤起 MarketPane 内该应用，hover 可取消固定；扩展坞内顺序可**长按约 0.42s 拖拽重排**（与启动器图标同一套手势：虚线品牌框抬起、被拖格命中穿透、实时重排并持久化、拖拽后的 click 被抑制），短按仍正常打开。老 desktop/shell 与全历史中无值得搬迁的 Pin-to-rail 实现：仅有会话/消息置顶，以及已删除的 `applet-workspace` 草案（2026-12-22 移除，由 plugin-market / desktop-host 取代）里的 `pinnedToSystem`（内存态实例角标，不持久化、不接入统一 rail 与跨面打开事件），故在统一 shell 新实现，且不因此保留旧死代码。

> Agent 插件的「完整包能力模型与全包可见性」（Skill 正文 / MCP 连接字段 / Hooks / 命令 / 文件树 / README、与 `skill.proto`·`capability.proto`·`agent.proto`·`runtime_plugin.proto` 的映射、P0/P1/P2 分期）见 [agent-plugin-package-capabilities.md](./agent-plugin-package-capabilities.md)（Draft，待评审）。

### Rationale

- 符合「插件入口 = 启动已装插件」的用户心智，与 M1 的 App Box 壳 / storefront 商店边界一致。
- 单一安装状态源 + 纯函数 `findPluginById` 分类，避免「管理列表」和「市场列表」各自解释数据源（同类问题复盘）。
- Agent 插件是能力而非可启动 UI，因此不与 applet 混在同一行、也不提供「打开运行」；但「不可运行」不等于「不可见」——用同级 tab 显式列出，点击直接跳 Agent 装配来承载归属与运行模型，避免用一条干扰性横幅或每次弹层替代信息架构。
- 单行 logo+标题图标轨把有限的列表信息量还给图标，空间不足时横向滚动+边缘虚化而非换行；点击直接执行主操作、移除收进 hover 角标，避免每点一个插件都弹层。

### Consequences

- 原型 `MarketPane` 负责 `apps | market` 视图与 `appId` 运行态；`AppsHome` 消费已安装 applet 与 agent，内部只维护 `kindTab`，移除走 hover 角标直接调用 `onUninstall`。
- 市场卡片主 CTA 统一为品牌松绿（不再逐卡跟随 icon 色相），以保持密集网格的层级一致。
- 文案统一称「插件」；启动器 tab 为「应用 / Agent」，市场内「应用 / Agent 插件」是 D-22 的类型筛选。
- 主题不得成孤岛：`MarketPane` 通过 `useHostThemeBridge` 从宿主 `.sk-theme` 子树读取已解析的皮肤 token（品牌动作取 `--sk-accent`，与 rail 选中态同角色），生成具体值桥接给自带 `UIProvider` 及其 body 弹层宿主；切「亲密·暖 / 当前默认 / 松绿·北极星」或暗色时，按钮、边框、纸底同步变化，默认松绿肤下仍为松绿。
- 真实实现中 Apps home 对应 App Box / `AppletsPage` 的已安装投影（含 agent 分类）；市场对应 `peers.storefront` 或其原生壳；Agent 插件管理/装配入口落在 Agent 面。
