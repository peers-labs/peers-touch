# Applet 分发源与 Git Tap 商店架构

> **Status**: draft（待架构评审）
> **Version**: v0.1
> **Created**: 2026-12-10
> **Owner**: Architecture Team
> **Module**: `docs/architecture/platform/applet-runtime/`
> **Related**: [README.md](./README.md) · [service-architecture.md](./service-architecture.md) · [decisions.md](./decisions.md) · [official-applet-architecture-contract.md](./official-applet-architecture-contract.md)

---

## 1. 核心判断

Applet 运行时骨架（契约、SDK、Kernel、Host Gateway、Lynx 容器）已经成立，分发侧却只有一条"Station 中心化商店"轨道，并且与 Agent 技能侧已经存在的"签名源 + 本地安装"机制重复。本文定义第二条、也是内部阶段的主轨道：

> **一个开发者持有的 Git 仓库就是一个商店（tap）。仓库固定两个分支：`master` 放源码，`frontend-release` 放构建好的前端产物；用户添加源后安装的是 `frontend-release` 上按完整 commit SHA 钉住的不可变产物，安装时不在本机构建。**

这个形态把构建从用户机器移到发布者一侧：用户不需要 Node/pnpm/rspeedy，不执行第三方构建脚本；SDK 在发布构建时已经被打进 `main.lynx.bundle`，用户侧不需要 SDK 包或 registry。它与 Homebrew tap（Git 仓库即源、目录即清单、tap 不等于全量信任）和 Obsidian + BRAT（从 GitHub 仓库安装、可冻结版本）是同一类机制。

Station Applet Store 不废弃，降级为统一"分发源"端口下的一个 adapter，继续承担托管/企业源、审计、回滚与策略分发。

本文只定义目标架构与契约；任务拆分与执行顺序由架构被接受后的执行计划负责。

---

## 2. 证据基线

| 论断 | 分类 | 证据 |
|------|------|------|
| Desktop 现有三路来源：内置 `applets-dist/index.json`、本地目录导入、Station Store 目录/安装 | verified_fact | `apps/desktop/src/store/applets.ts` 的 `refresh` 合并 station 与 local；`apps/desktop/src/applet/AppletManager.ts` 的 `scanApplets` 与 `importAppletDirectory` |
| Station Store 已实现发布/版本/目录/安装/吊销/回滚/审计并挂载 | verified_fact | `apps/station/app/subserver/applet_store/service/store_service.go`；`apps/station/app/main.go` 注册 `applet_store` |
| Agent 技能侧已有可复用的源注册与 ed25519 签名 catalog | verified_fact | `apps/desktop/src-tauri/src/application/skills_market/mod.rs` 的 `MarketSource`/源注册与 GitHub raw transport；`trusted_catalog.rs` 的 `CatalogSourceRegistration` 与 `verify_catalog`（ed25519 + sha256，当前为 crate 内 `pub(crate)`） |
| Station 侧已有逐资产下载与 sha256 物化逻辑可复用 | verified_fact | `apps/desktop/src-tauri/src/application/applet_store.rs` 的 `download_asset`/`sha256_digest`/asset 存储路径 |
| Desktop Rust 当前没有任何 Git 库依赖，系统 `git` 仅在 agent 工具白名单中 | verified_fact | `apps/desktop/src-tauri/Cargo.toml` 无 `git2/gix`；`application/tools/shell_command.rs` 白名单含 `git` |
| Applet integrity 当前是构建期自报哈希，官方源清单存在 `sha256:pending-*` 占位 | verified_fact | `apps/applets/atelier/applet.manifest.json` 的 `integrity.files` |
| SDK/contract 入口为构建产物 `dist/`，`dist/` 不入库，SDK 对 contract 使用 `workspace:*` | verified_fact | `packages/applet-sdk/package.json`、`packages/applet-contract/package.json`、`.gitignore` 的 `dist/` 规则 |
| 现有官方 applet 构建已能产出 Lynx bundle 并计算完整性 | verified_fact | `packages/applets/build.js` 的 `buildLynxWebApplet` 与官方 applet 发现/同步逻辑 |
| 分支名是移动指针，不能作为不可变安装锚点 | accepted_decision（Git 通用语义 + 发布追溯经验） | 本文 D-12/D-13；安装必须解析为完整 commit SHA |

---

## 3. 目标与非目标

### 3.1 目标

- 开发者用一个标准 Git 仓库即可分发多个 applet，无需部署 Station、对象存储或 registry。
- 用户在 Applet Box 中"添加 Git 源 → 浏览 `apps/` → 单个安装 → 直接运行"，安装过程只下载与校验，不构建。
- 每个已安装版本可追溯到 `frontend-release` 的不可变 commit 与 `master` 源码 commit。
- 分发源是可插拔端口：Git tap、本地目录、Station Store 共用同一套源注册、信任、安装记录与投影。
- 不改变既有运行时安全模型：产物仍走 manifest 校验、integrity、会话、Host Gateway 权限与审计。

### 3.2 非目标（本文不决定）

- 不在用户机器上从源码构建 applet；源码构建只发生在发布者发布时，以及开发者本地导入调试路径。
- 不定义 applet 后端服务的本地进程托管（sidecar）；服务运行模式契约在第 8 节预留，实现另行立项。
- 不做中央审核、计费、排名、应用市场运营。
- 不替换 Station Store 的企业托管、策略下发、审计聚合能力。
- 不在本期强制 catalog 签名；签名底座复用现有实现，但默认信任级别与强制范围见第 7 节。

---

## 4. 统一分发源端口

当前"本地目录"和"Station Store"是两套并行路径，技能市场又有第三套源模型。目标态在 Desktop 核心定义领域中立的 `AppletSource` 端口（命名不绑定 applet，以便技能/插件复用同一底座）：

```text
AppletSource（端口）
  ├── listSources()                 列出已注册源与信任状态
  ├── addSource(spec)               注册并校验源可达性
  ├── listEntries(source)           枚举源内 applet 条目与 manifest 摘要
  ├── resolveRevision(source, ref)   把分支/标签解析为不可变完整 SHA
  ├── fetchEntry(source, sha, id)   取该 SHA 下的产物树到受管缓存
  ├── verify(entry)                 manifest / integrity / provenance 校验
  ├── materialize(entry)            落盘到用户 applet 目录并登记安装记录
  └── checkUpdate(source, installed) 比对当前钉住 SHA 与源最新 SHA
```

三个一期/既有 adapter：

| Adapter | 来源 | 状态 |
|---------|------|------|
| `git-tap` | 任意 Git URL（GitHub / Gitea / 自建 / 本地路径）的 `frontend-release` 分支 | 本文新增，一期主轨道 |
| `local-dir` | 用户选择的本地 applet 目录 | 收口现有 `importAppletDirectory` |
| `station-store` | Station Applet Store API | 现有 `applet_store` 降级为 adapter，能力不丢失 |

源注册、信任状态、安装记录与签名校验抽成共享的插件源底座，抽象自 `skills_market` 的 `CatalogSourceRegistration` 与 `verify_catalog`；applet 与 skill/plugin 只提供各自的 manifest 解析器、校验器与物化器，不各自维护源/信任逻辑。

分层归属（经代码核实后收窄承诺）：

- **Desktop Rust 是一期源底座归属层**：Git 取物、SHA 解析、哈希校验、物化落盘在 Rust 核心，复用 `application/applet_store.rs` 已有的逐资产下载/sha256/存储路径，以及 `skills_market/trusted_catalog.rs` 的签名校验（在同一 crate 内提为共享模块，而非新建并行实现）。
- **TS 只做投影与加载期防御校验**：`store/applets.ts` 消费 Rust 命令返回的统一目录；`AppletManager` 保留 manifest/integrity 加载校验。Git 源安装必须把产物**复制**到受管用户目录，区别于现有 local-dir 导入只保存绝对路径引用的开发态做法。
- **不承诺跨端复用**：新 Tauri Mobile 栈当前没有 applet 运行时模块（旧原生宿主已于 `354a324b1` 删除）；Mobile 重建时再决定共享 Rust core 还是另实现源客户端。

Applet Box 前端投影继续消费 `apps/desktop/src/store/applets.ts` 的统一合并模型，来源从"内置 + 本地 + Station"扩展为"所有 source adapter"。

禁止关系：

- 源 adapter 只负责"发现、取物、校验、物化"，不得执行 applet 业务逻辑或绕过 Gateway。
- UI/页面不得直接拼接 Git URL 或读取源缓存；一切经源端口与既有 AppletManager。
- Station 主程序不得吸收 Git 源的产物构建逻辑；发布工具属于 `tooling/`，不是 Station 子服务。

---

## 5. Git Tap 两分支标准

### 5.1 仓库拓扑

一个商店仓承载多个 applet，`apps/` 目录即商店目录，不设中央索引文件：

```text
<store-repo>
├── master                         # 源码分支（开发者维护）
│   └── apps/
│       └── <applet-id>/
│           ├── applet.manifest.json     # 源码清单，integrity 可为 pending
│           ├── frontend/                # ReactLynx 源码
│           ├── service/                 # 可选后端源码（见第 8 节）
│           └── ...
└── frontend-release               # 产物分支（只由发布命令更新）
    └── apps/
        └── <applet-id>/
            ├── manifest.json             # 构建后的规范清单（真实 integrity）
            ├── applet.json               # 同一清单的兼容副本（现有读取器兼容）
            ├── main.lynx.bundle
            ├── assets/
            └── release.json             # 发布溯源记录
```

约定：

- 分支名固定为 `master`（源码）与 `frontend-release`（产物）。内部仓库若默认分支是 `main`，源码分支名以源注册时声明的 `sourceBranch` 为准，产物分支名固定 `frontend-release`。
- **源码与产物的清单文件名不同**：`master` 源码用 `applet.manifest.json`；`frontend-release` 产物用构建规范名 `manifest.json`（并按现有 `build.js` 同时写一份 `applet.json`），因为 Desktop Rust 读取器只识别 `applet.json`/`manifest.json`。发布器负责这次规范化转换，不能把源码清单原名直接搬进产物分支。
- `frontend-release` 只包含运行时所需产物与元数据，不包含 `node_modules`、源码、构建缓存。
- 一个 applet 一个目录，目录名与 manifest 的 `id` 一致（点分 id 如 `peers.note` 直接作为目录名）。
- 一期只标准化"一仓多 app"。单 app 仓根目录直接放 manifest 的形态暂不支持，避免两套发现逻辑；未来需要时在源端口加一种 layout 解析即可。

### 5.2 release.json 溯源契约

每个产物目录必须包含 `release.json`：

```json
{
  "schema": "peers-touch.applet-release/v1",
  "appletId": "peers.note",
  "version": "0.1.0",
  "sourceBranch": "master",
  "sourceCommit": "<master 上的完整 commit SHA>",
  "sdkRef": "peers-labs/peers-touch@<完整 SHA>",
  "builder": "peers-applet-publisher/<version>",
  "builtAt": "<RFC3339 UTC>",
  "files": {
    "main.lynx.bundle": "sha256:<hex>",
    "assets/<name>": "sha256:<hex>"
  }
}
```

字段语义：

- `sourceCommit` 是发布时 `master` 源码的完整 SHA，把产物与源码快照对应起来。它是**溯源信息**：一期安装器不强制额外拉取源码分支去证明该 SHA 存在（那需要拉取 `master` 对象，且"commit 存在"也不能证明 bundle 确由它构建）；强证明（可复现构建/签名 envelope）是后续增强，见第 7 节。
- `sdkRef` 钉住发布时使用的 Peers SDK/contract 源码版本，保证产物可重建、问题可定位。
- `files` 是该 applet 全部加载文件的哈希映射，**必须与 manifest 的 `integrity.files` 完全相同**（同一规范集合，不另列子集）；安装时把实际文件、`integrity.files`、`release.json.files` 三者逐一比对。
- **不在 `release.json` 里写本次 `frontend-release` 提交的 SHA**：提交 SHA 由该提交包含的树决定，文件无法包含自己所在提交的 SHA（哈希自指循环）。安装修订号 R 由 `ls-remote`/fetch 直接获得并记入安装记录。

幂等口径：同一 `sourceCommit` + 同一 builder/SDK 版本产出的**内容文件哈希必须一致**（bundle 与 assets 内容寻址）。no-op 判定必须在生成/写入 `builtAt` 之前完成：先比对运行时内容哈希与 `sourceCommit`，若与现有产物一致则不重写 `release.json`、不产生新提交；只有内容变化时才写入新的 `builtAt` 并提交。

### 5.3 不可变安装与更新/回滚

分支只用于发现，不用于安装锚点：

```text
添加源 / 刷新
  → git ls-remote <url> refs/heads/frontend-release
  → 得到完整 SHA R
  → 枚举 R 树中的 apps/*/manifest.json（catalog 摘要；applet.json 作为兼容副本）
用户安装 <id>
  → 记录 source=<git-tap>, ref=frontend-release, revision=R
  → 取 R 树产物 → 校验 → 物化
```

- 已安装实例始终指向某个完整 SHA；源分支前进不影响已安装版本，也不自动升级。
- 刷新发现新 SHA 时，UI 显示"可更新"，更新是一次显式动作，重新走校验与（如权限变化）确认。
- 回滚优先使用**本地保留的不可变物化副本**（按 `source/<id>/<sha>/` 内容寻址），因此即使远端强推或 GC 了旧对象，已装版本仍可回滚；只有"重新从远端取旧 SHA"才受宿主保留策略限制。一期保留安装记录中的历史 SHA 与最近版本副本。
- 卸载删除物化副本与安装记录，不删除源缓存。
- 源缓存与安装目录的并发访问需要按 source+id 加锁，避免两个窗口/刷新同时写同一版本。

### 5.4 完整性、字节口径与拒载

沿用并强化现有校验：manifest 合法、平台目标受支持、`integrity.files` 覆盖全部加载条目、每个文件 sha256 匹配、`release.json` 存在且 `files` 与之一致。任一不满足则拒载并给出具体原因（复用 `AppletManager` 的 diagnostics 机制），不得降级为"仍可运行"。

针对评审指出的资产校验缺口：

- 哈希必须对 **Git blob 原始字节**或物化后的文件字节计算，不能依赖 checkout 时可能被 autocrlf 改写的文本；发布仓应在 `.gitattributes` 对 `frontend-release` 产物（bundle/图片/wasm 等）声明 `binary`/`-text`，杜绝 Windows 换行转换导致哈希不符。
- 校验遍历 `integrity.files` 的**每一个**条目（含 assets），复用 Rust `applet_store.rs` 的逐资产校验；现有 TS `AppletManager` 主要校验入口，作为加载期第二道防线，Rust 物化期校验是强制门禁。
- 包目录中的文件分两类：元数据文件白名单为 `manifest.json`、`applet.json`（清单自身，无法自哈希）与 `release.json`；除此之外的每个文件都必须出现在 `integrity.files` 中并匹配。出现未声明且不在白名单的文件一律拒载（fail-closed），避免隐藏资产绕过校验。
- app id 在大小写不敏感文件系统上按规范化唯一处理，避免 `Note` 与 `note` 目录冲突。

### 5.5 Git 传输与凭证（必须在执行前定选型）

当前 Desktop Rust 没有 `git2/gix` 依赖，`skills_market` 的 GitHub raw 传输只是 reqwest 单文件下载，不能 `ls-remote`、不能按 SHA 取整棵树、不覆盖 SSH/本地路径/私有凭证。因此定义 `GitTransport` 端口，至少支持 `resolveHead(url, branch) -> sha` 与 `fetchTree(url, sha, dest)`：

- **一期（内部）推荐系统 Git CLI adapter**：在源适配器内实现一个**独立的受限 Git 执行器**（参数白名单、无 shell 拼接、超时与输出上限），不要复用 agent 工具的 `shell_command.rs`——后者是 agent 沙箱策略，其 git 子命令显式禁止 `checkout/switch/reset` 等写操作，也不是可调用库。取树用只读/导出路径：`git ls-remote` 解析 SHA，`git fetch` 到受管裸缓存后用 `git archive <sha>` 导出或 `git cat-file` 取 blob，避免在共享工作区 `checkout`。启动前做 `git --version` 能力探测，缺失时给出"安装 Git"的明确引导。Linux/macOS 开发机与已装 Git for Windows 的环境可用。
- **面向无 Git 的普通 Windows 用户前，目标切换到内嵌 `git2`（libgit2）adapter**：消除系统依赖，覆盖 HTTPS/SSH/本地路径与凭证回调；代价是原生依赖与构建体积，在执行计划中按平台验证。传输 adapter 可替换，上层源逻辑不变。
- 凭证：公开仓匿名只读；私有仓使用 Host 安全存储中的 token/SSH agent，通过 git 凭据回调注入，不写入仓库、日志或 manifest；复用既有密钥管理，不新增明文配置。
- 本地路径源（`/path/to/repo` 或 `file://`）走同一端口，便于离线与自测。

---

## 6. 发布命令（一期：本地命令）

新增发布脚本与根命令 `pnpm applet:publish-git-release`，职责固定为"从源码生成可追溯产物分支"，不允许手工编辑 `frontend-release`：

```text
输入：商店仓路径/URL、要发布的 applet id 列表、源码分支
  1. 在源码分支工作区确认干净、解析 sourceCommit 完整 SHA
  2. 按 sdkRef 取得钉版 Peers SDK/contract 源码（见 6.1）
  3. 复用 packages/applets/build.js 的 rspeedy 构建产出 main.lynx.bundle 与 assets
  4. 生成真实 sha256，回填 release manifest 的 integrity（消除 pending 占位）
  5. 组装 release.json（sourceCommit/sdkRef/builder/builtAt/files）
  6. 在 frontend-release 工作树中按 app 镜像替换 apps/<id>/（算法见 6.3）
  7. 提交并推送 frontend-release（内部一期由开发者凭证完成）
```

发布命令必须支持 `--dry-run`（只产出待提交树与校验结果，不推送）。幂等口径见 5.2：运行时产物内容哈希一致，元数据时间戳允许变化；内容无变化时不产生新提交。

### 6.1 SDK 在发布侧的供给

SDK/contract 不发布 npm、不提交 `dist/`。发布构建通过 rspeedy `resolve.alias` 把 `@peers-touch/applet-sdk` 与 `@peers-touch/applet-contract` 指向 `sdkRef` 对应 Peers 仓库快照的 `src/index.ts`，由打包器连同 TS 源码编译进 bundle。这与当前 monorepo 内官方 applet 的产物等价，只是 SDK 来源从 workspace 软链变为钉 SHA 的源码快照。

这也意味着：外部商店仓的 `package.json` 不需要、也不应该声明 `@peers-touch/applet-sdk` 依赖；SDK 由发布器注入。应用运行时只认 bundle 内已固化的 SDK 行为，Host Bridge 协议版本由 manifest 的 `bridge.version` 与 Host 兼容矩阵约束。

### 6.2 与现有内置构建的关系

`pnpm applets:build` 继续服务"把一方 applet 烤进 Desktop 安装包 `applets-dist`"的内置分发；`applet:publish-git-release` 服务"开发者 Git 商店"。两者复用同一套 rspeedy 构建与完整性逻辑，只是产物目的地与元数据不同。不为 Git 源另写一套编译器。

### 6.3 多 app 单仓发布隔离

一次发布可能只更新一个 app，绝不能覆盖或清空兄弟 app。发布器在 `frontend-release` 工作树中：

1. 对每个目标 `<id>`，先删除 `apps/<id>/` 内的旧产物，再整体写入本次构建树（镜像替换，清除已删除的孤儿资产）。
2. 用 `git status`/tree diff 断言：本次变更路径全部位于 `apps/<id>/` 与必要的根元数据内，`apps/<other-id>/` 零变化。
3. 多个 app 的更新在同一个提交内原子完成；任一个构建/校验失败则不提交、不推送。
4. 发布器只操作产物分支工作树，不切换或污染开发者的 `master` 工作区（用独立 worktree 或临时克隆）。

### 6.4 产物体积与历史

`frontend-release` 会线性累积二进制产物，与 D-10"证据/产物不进评审仓"针对的不是同一类内容（这是分发分支而非证据目录），但仍需控制体积：只提交运行时文件；安装端用单分支浅克隆/按需取树；发布门禁对单 app bundle+assets 设体积预算并在超限时报错；未来若历史膨胀，再改用 orphan 快照分支或 tag + 浅取，不改变 SHA 钉版契约。

---

## 7. 信任与安全模型

Git 解决传输与历史，不自动解决信任。模型分两层，与 Homebrew 的"tap 不等于全量信任、逐项授权"一致：

1. **源信任（source trust）**：用户显式添加 Git 源并确认 URL/持有者；源注册记录 URL、分支、添加时间与信任状态。内部阶段不强制 catalog 签名。
2. **单项安装授权（item consent）**：安装某个 applet 时展示其权限、服务声明与来源 SHA；权限相对上次安装发生变化时，更新需再次确认。

安全边界：

- 安装路径不执行任何构建脚本，因此不存在 `pnpm install` 生命周期脚本以用户权限运行的问题；这是相对"客户端源码构建"的关键改进。
- 产物仍是第三方可执行代码，运行期强制走 Host Gateway 的会话、manifest 权限、服务路径策略、审计，不因为来自 Git 就放宽。
- `release.json` 提供来源可追溯；`sourceCommit` 与 `frontend-release` SHA 的对应关系进入安装记录。
- 后续可无缝启用技能市场已有的 ed25519 签名 catalog：源根放置签名 envelope，Host 用内置公钥或用户信任的公钥校验。签名是源信任的增强项，不是一期前置条件。
- 凭证：发布推送使用开发者既有 Git 凭证或环境变量 token，不写入仓库、不写入文档；安装公开仓库默认匿名只读，私有源的凭证走 Host 安全存储，不暴露给 applet。

---

## 8. 服务型 applet 的协议预留

`frontend-release` 只分发前端。后端服务的获取与运行在契约中把 `AppletServiceDeclaration.binding` 从当前三种解析形态扩展为显式运行模式：

| runtime | 含义 | 真实状态 / 一期 |
|---------|------|----------|
| `station` | 服务挂载在用户自己的 Station（Note/Atelier 现状，`station-resolved`） | 已实现，一期可用 |
| `remote` | 服务在 manifest 声明的远端 origin，Gateway 按 origin allowlist/path policy 代理 | **尚未实现**：现契约无 remote URL 字段，Rust Gateway 拒绝非 station 绑定，仅有 localhost 开发覆盖。需新增 origin 声明、allowlist 与 SSRF 防护，列为契约预留 |
| `local` | 商店仓携带服务源码或产物，Host 构建/拉取后作为受管子进程拉起，分配端口、健康检查、随会话启停 | 仅定契约，实现另立 |

因此一期 Git Tap 闭环实际覆盖：纯前端 applet，以及服务已由用户 Station 提供的 `station` 型 applet（如 Note）。`remote` 与 `local` 都必须先补契约与安全策略，Host 遇到未实现模式要明确报"该服务模式暂不支持"，不得静默退化为直连或本地裸跑。

---

## 9. 与 Atelier/Note 现状的衔接

- Note 是当前唯一端到端健康的官方 applet，应作为第一个走通"发布到 Git 商店 `frontend-release` → 另一台 Desktop 添加源安装运行"的样板，用来验证发布器、SHA 钉版与安装投影。
- Atelier 的真实数据层（controller/projection/Station 后端/100 个单测）已存在，但当前渲染入口被静态 MOCK 页面顶替且 `tsc` 有 4 个错误；Git 源架构不解决该视图断链，二者是独立工作项。Git 发布只打包当前真实可构建的入口，因此在视图重新接线前，不应把 Atelier 作为商店可安装成品发布。
- Station `applet_store` 与 Desktop Store API 保留；统一源端口落地后，`station-store` adapter 复用现有 catalog/install/materialize 命令，UI 投影不变。

---

## 10. 质量证据要求

架构成立需要可复现的门禁，而非叙述：

- 发布器单测/门禁：同一源码产出的 manifest 完整性与 `release.json` 正确；`--dry-run` 不写远端；pending 占位被消除；多 app 发布只改目标 `apps/<id>/`、兄弟目录零变化；内容无变化时 no-op。
- Git tap 安装门禁（受控本地裸仓库或临时 Git 源）：添加源 → 枚举到 `apps/*` → 安装钉住 SHA → 切分支/强推不影响已装版本 → 篡改 bundle 或任一 asset 后 integrity 拒载 → 缺 Git 时给出明确引导 → 本地旧 SHA 副本可回滚。
- 字节口径门禁：在 autocrlf 环境（或显式 `core.autocrlf=true`）下克隆，产物哈希仍与发布一致（`.gitattributes` binary 规则生效）。
- 安全门禁：权限变更在更新时要求重新确认；未授权能力仍被 Gateway 拒绝；安装过程不产生构建子进程。
- 回归：现有 `applet:contract-test`、`applet-kernel` 测试、Note 真实产品门禁与 Station Store 门禁保持通过。
- 所有证据按 D-10 分层写入 `tooling/acceptance/evidence/applets/` 与 `.artifacts/applet-readiness/`，干净检出可复跑，不依赖未入库的临时报告。

---

## 11. 备选方案与取舍

| 方案 | 优点 | 拒绝/延后原因 |
|------|------|----------------|
| 用户本机源码构建 | 源即所得、无需发布动作 | 需要用户具备 Node/pnpm；构建脚本以用户权限执行；可复现与缓存复杂。改为发布侧构建 + 产物分支后，这些问题消失 |
| 发布到 npm/GitHub Packages 再安装 | 版本治理成熟 | 需要 registry/发版与 SDK 发包，内部阶段过重；Git 分支已满足分发与钉版 |
| GitHub Releases 附件承载 bundle | 不可变资产、自带版本 | 依赖 GitHub 特性，Gitea/自建/本地 Git 行为不一致；分支方案对任意 Git 宿主统一，且自带历史与 SHA |
| 每个 applet 独立仓库 + 指针 catalog | 作者完全独立 | 一期要多做一层 catalog 与跨仓聚合；一仓多 app 已满足内部与多数开发者，契约保留未来扩展 |
| 强制 catalog 签名才允许安装 | 安全性最高 | 内部阶段增加密钥与发布门槛；先做显式源信任 + 单项授权，签名底座已存在可平滑加强 |
| 保留 Station Store 为唯一中心 | 治理/审计强 | 要求每个开发者部署 Station，与"Git 仓库即商店、内部轻量"目标冲突；降为 adapter 保留其价值 |

---

## 12. 待评审决定

1. 是否接受"分支只用于发现、安装钉完整 SHA + `release.json` 溯源（不含自指 releaseCommit）"作为固定契约（D-12/D-13）。
2. 是否确认统一源底座落在 Desktop Rust 核心、复用 `applet_store.rs` 物化与 `skills_market` 签名能力，并把 Station Store 改为 adapter（D-11）。
3. Git 传输选型：是否同意一期系统 Git CLI adapter + 能力探测、在面向无 Git 的 Windows 用户前切内嵌 `git2`（D-15）。
4. `service.runtime` 是否同意仅 `station` 一期可用，`remote`/`local` 契约先定、实现与安全策略后行（D-14）。
5. 首个端到端样板是否选定 Note。

以上经架构评审接受后，再由架构执行方法论拆解依赖与任务，并更新 `data-model.md`、`module-layout.md`、`integration.md` 的对应章节与正式执行计划。

---

## 13. 官方插件库 peers-plugins 落地布局（2026-12-11 产品方向确认）

官方插件库确定为独立仓库 `github.com/peers-labs/peers-plugins`（本地工作副本 `<some-projects>/peers-plugins`，初始 `main` 无提交）。它同时承担三件事：多类型插件的源码库、`frontend-release` 产物分发库、商店自渲染 UI 的出处。Desktop 先实现，Mobile 复用同一商店包与契约（其 applet 运行时重建后接入）。

### 13.1 多类型目录

插件类型不止 applet。统一用类型鉴别，目录按类型分桶，避免未来 agent 插件污染 applet 命名空间：

```text
peers-plugins/
├── plugin.schema.json            # 跨类型 plugin.json 契约（peers.plugin/v1）
├── .gitattributes                # 产物二进制字节保护（sha256 跨平台稳定）
├── storefront/                   # category=applet + appletKind=storefront：商店自渲染 UI（ReactLynx）
│   ├── plugin.json
│   ├── applet.manifest.json      # 运行时清单，额外申请 store.* 特权
│   └── src/                      # StorefrontPage + store gateway（sdk.invoke store.*）
├── applets/                      # category=applet：Lynx 小程序
│   └── peers.hello/             # 管线样板（最小、自包含，用于打通链路）
│       ├── plugin.json           # 跨类型目录/身份元数据
│       ├── applet.manifest.json  # applet 运行时能力契约（源码形态）
│       └── frontend/
└── agent-plugins/                # category=agent：复合 AI 能力包（D-22）
    └── peers.research-agent/     # 可只含一类组件，也可四类俱全
        ├── plugin.json           # category=agent + agent.components 组合声明
        ├── agent.json            # workspace/agent 配置（可选）
        ├── skills/               # 0..n：SKILL.md 指令/工作流
        ├── mcp/                  # 0..n：MCP server 描述符
        └── knowledge/             # 0..n：知识包语料 + 索引清单
```

> 分类口径在 2026-12-11 由 D-22 收敛：商店顶层只有 `applet` 与 `agent` 两个 `category`。D-16/D-19 的 `skills/ agents/ mcp/` 是**组件执行类型**，不再是平级商店分类；它们作为 `agent-plugins/<id>/` 内的子目录存在。`providers/` 仍属 Station 托管的独立运行时平面，不进这两个分类。完整协议见第 15 节与 D-22。

每个插件两层清单，职责不重叠：

- `plugin.json`（`peers.plugin/v1`）：跨类型身份与目录元数据（id/category/name/version/platforms/tags/runtime/release），供源枚举与商店列表。`category` 只取 `applet|agent`（D-22）；agent 的组件类型在 `agent.components` 内声明。
- 运行时清单：applet/storefront 用 `applet.manifest.json`（能力、权限、服务）；agent 用 `agent.json` + 各组件描述符（SKILL.md / MCP descriptor / knowledge manifest）。发布时由发布器规范化为产物分支的 `manifest.json` + `applet.json`。

`id` 全局点分唯一（`peers.<name>`），`category` 决定商店 Tab 与包级安装编排；包内每个组件的执行类型决定其解析器、校验器与物化器（D-18 分治）。`peers.storefront` 是保留 id，且必须声明 `store.*` 能力。

> Note/Atelier 的源码当前在 `peers-touch` monorepo，不在本仓。一期不复制源码造成双真源：`peers.hello` 作为自包含管线样板；Note 作为第一个真实产品插件，由发布器从 `peers-touch` 构建并发布进 `peers-plugins` 的 `frontend-release`，后续再评估把源码迁入本仓。

### 13.2 商店自带渲染（storefront）

"插件库加载时有自己的渲染逻辑"落地为：商店 UI 本身是一个第一方 Lynx 包 `peers.storefront`，与普通 applet 走同一套 Lynx 运行时与 Bridge，Desktop/Mobile 加载同一份 bundle，而不是各端各写一套商店页。

- 数据与写操作不直接碰 Git/文件系统，全部经特权能力 `store.*`（`listSources/listEntries/addSource/install/uninstall`）进入 Host Gateway；Gateway 校验调用方是 `peers.storefront` 且持有该权限。
- storefront 已在仓内提供 `src/StorefrontPage.tsx` 骨架（源添加、目录卡片、安装/更新、loading/error/empty 态）与 `src/store.ts`（基于 `sdk.invoke('store.*')` 的端口）。正式实现时改用 `@lynx-js/lynx-ui` 与统一设计 token，替换骨架中的字面颜色。
- 引导问题（bootstrap）——2026-12-11 确定为**纯在线安装**：Host **不内置 storefront 包**，只内置官方源常量 `https://github.com/peers-labs/peers-plugins.git`（official source）与 Applet Box 空态的原生「安装插件商店」引导按钮。用户首次点击时，Host 用同一套 `plugin_install` 管线从该源 `frontend-release` 拉取并安装 `peers.storefront`（需本机 git + 网络，缺失/失败给明确可重试错误，见 D-15/D-20）。安装后壳页加载 `applet:peers.storefront`，商店再展示该源与其它已添加源的插件。storefront 自身走相同的校验/记录/卸载管线，可独立更新。
- 因此端到端可用的前置是：先在开发者侧把 storefront 与 hello 构建产物发布到 `peers-plugins` 的 `frontend-release` 并推送到 GitHub（用户侧只下载产物，不需要 Node/SDK）。

### 13.3 Desktop 挂载与安装链路（映射到现有代码）

挂载：

- 现有 `apps/desktop/src/pages/AppletsPage.descriptor.tsx`（page id `applets`，原生宿主页）保留为商店外壳/回退；在其中加入"插件商店"入口，打开既有运行时路由 `applet:peers.storefront`（见 `AppletRuntimePage.descriptor.tsx` 的 `applet:*` → `AppletRuntimePage` → `LynxHost`）。
- 即：**原生 AppletsPage 是壳，storefront Lynx 包是商店目录的自渲染主体**。在 storefront 尚未发布/构建的切片里，原生页可先消费同一套 Rust 源命令展示目录，保证链路可测。

后端新增（Rust 核心，归属见第 4 节分层）：

```text
apps/desktop/src-tauri/src/application/plugin_sources/
  mod.rs            # PluginSource 端口、SourceRecord、安装记录、统一投影
  git_cli.rs        # GitTransport 一期 adapter（独立受限执行器，见 5.5/D-15）
  verify.rs         # manifest/release.json/全文件 sha256/元数据白名单
  materialize.rs    # 复制到受管内容寻址目录（复用 application/applet_store.rs）
  trust.rs          # 源信任；后续接 skills_market 的 ed25519 verify_catalog
```

Tauri 命令（`interface/tauri_commands/`）：`plugin_source_add/list`、`plugin_entries_list`、`plugin_install`、`plugin_uninstall`、`plugin_installed_list`，并在 Gateway 能力注册表新增 `store.*` 方法与权限判定。

受管目录（内容寻址，区别于 local-dir 的绝对路径引用）：

```text
<app-data>/plugins/
  sources/<sourceId>/<rev>/apps/<id>/...     # 拉取并校验的源快照
  installed/<pluginId>/<rev>/...             # 安装物化副本（回滚/离线可用）
  records.json                               # id/type/source/rev/permissions/consent
```

安装某个 applet 的时序：

```text
storefront store.install(id, sourceId, rev)
  → Gateway 鉴权（调用方 peers.storefront + store.install）
  → plugin_sources 取 sources/<sourceId>/<rev>，定位 apps/<id>/
  → 校验 manifest.json + release.json + 全文件哈希 + 元数据白名单
  → 计算权限集合并与已安装版本比较
       新增权限 → 返回 CONSENT_REQUIRED(permissions) → storefront 弹确认 → 带 consent 重试
  → 复制到 installed/<id>/<rev>，写 records.json，写审计
  → AppletManager 扫描 installed 根并注册（与 applets-dist/imported 合并去重）
  → AppletsPage / applet:<id> 可启动；Gateway 会话按新 manifest 授权
```

官方源预置：Desktop 首次启动登记 `peers-plugins`（`https://github.com/peers-labs/peers-plugins.git`，分支 `frontend-release`）为 official 源；官方源可信，但每个插件安装仍需单项授权与（权限变化时的）确认。

### 13.4 与发布器的衔接

发布器 `applet:publish-git-release --repo <peers-plugins 路径> --target <storefront|applets/peers.hello|...>`（实现于 `peers-touch` 的 `tooling/scripts`，复用 `packages/applets/build.js`）负责：SDK 源码别名注入构建、生成 `manifest.json/applet.json`、真实 integrity、`release.json`，并按 6.3 的隔离算法更新 `frontend-release`。`peers-plugins` 仓自身不内置 Node 构建流水线；一期本地命令发布。

### 13.5 第一切片（Desktop，建议顺序）

1. `peers-plugins` 仓初始化：提交骨架到 `main`，创建 `frontend-release` 空分支与 `.gitattributes`（本次已建好工作区骨架，待提交/推送）。
2. Rust `plugin_sources` 最小闭环：本地裸 Git 源 + CLI transport + 枚举/校验/物化 + Tauri 命令（先不做签名/UI）。
3. 发布 `peers.hello` 到 `frontend-release`，用受控本地源打通"添加源→列表→安装→AppletManager 启动 hello"。
4. `store.*` 能力与 `peers.storefront` 内置进 `applets-dist`，Desktop 入口挂载 `applet:peers.storefront`，商店页接真实命令。
5. 权限 consent、更新/回滚、官方 `peers-plugins` 源预置；再用 Note 做真实产品样板。

Mobile 不在该切片；契约与目录保持跨端中立，待 Tauri Mobile applet 运行时重建后复用 storefront bundle。

---

## 14. 整体插件化对齐：统一分发平面，分治执行平面（2026-12-11）

本节把范围从 applet 扩展到全仓插件。结论已经产品方向确认：**全类型统一模型、分期接入；只统一分发/治理平面，不统一执行运行时；storefront 统一收编现有 Desktop 市场 UI。**

### 14.1 现状：六类扩展、三套市场栈

| kind | 执行模型 | 现有归属 | 能否从插件库安装 |
|------|----------|----------|------------------|
| `applet` | Lynx UI + Host Gateway 能力 | Desktop/Mobile/Web Applet 运行时 | 是（applet_store / Git tap） |
| `skill` | Markdown 指令/知识，载入 Agent 上下文 | skills_market（签名 catalog） | 是 |
| `agent` | Agent 配置包（人设/技能/模型绑定） | Agent export/import、Marketplace Agents tab | 是（克隆/导入） |
| `mcp` | 外部 MCP server（进程或 URL，标准协议） | Desktop MCP 客户端 | 配置/发现，非代码包 |
| `provider` | 原生可执行 model/runtime 适配器，gRPC SDK | **Station** pluginruntime 监管 + enrollment | 是，但生命周期在 Station |
| （内置 tool 契约） | Host 已实现的 126 个工具静态定义 | `agent-tool-contracts/catalog.json` | **否**，静态契约不授权、不安装 |

另有已否决退役的独立 Custom HTTP Plugin（`modules/custom-plugins/acceptance.md`，2026-09）。`application/plugins` 的 `http/static` tool manifest 是其残留底层；**不得在统一模型中复活为新的可安装 HTTP 工具类型**，外部工具接入走 MCP。x-config catalogrepo 是配置分发，不属于插件运行时。

三套并行源/市场栈：Station `applet_store`、Rust `skills_market`（ed25519 envelope + GitHub raw）、Marketplace UI（DiscoverSettings 的 Agents/Skills/MCP），外加本文的 Git tap。它们的源注册、信任、安装记录各写一遍，是本次要收敛的对象。

### 14.2 目标架构：一个插件平面 + 按 kind 的执行适配器

```text
                 peers.storefront（一个 Lynx 商店，按 kind 出 Tab）
        统一 PluginSource 端口：git-tap / signed-catalog / station-store / mcp-registry
        统一 plugin.json 身份 + 版本 + SHA + integrity + 签名 + 安装记录 + consent + 审计
                              │ 按 type 分派 KindInstaller
   applet   → Applet Runtime(Lynx+Gateway)      skill → Agent 技能加载器
   agent    → Agent 配置/运行时                  mcp   → MCP 连接管理器
   provider→ Station pluginruntime（保留在 Station，Desktop 不监管进程）
```

统一的边界（必须守住）：

- **统一**：id/type/version 身份、源与目录枚举、SHA/integrity、签名与信任状态、安装记录、权限同意、更新/吊销投影、商店 UI。
- **不统一**：每类的产物形态、校验器、安装动作、运行时 owner 与安全模型。applet 是 UI 沙箱，skill 是文本，agent 是配置，mcp 是外部协议连接，provider 是原生子进程；禁止用一个安装器/权限模型强行合并。
- **Provider 例外**：其进程监管、enrollment token、持久化与健康检查归 Station；统一平面只负责目录/元数据/来源与安装意图，实际安装仍走 Station provider-plugin 生命周期。
- **内置 tool catalog 不纳入安装平面**；它是 Host 能力的静态真源，MCP/skill/applet 只能引用或暴露能力，不能把静态定义当成可下载插件。

### 14.3 对既有实现的收敛方式（复用而非重写）

- 源底座在 Desktop Rust 抽象为领域中立的 `plugin_sources`（D-11），把 `skills_market` 的 `CatalogSourceRegistration`/`verify_catalog` 提为共享信任模块；`skills_market` 的 skill 安装器、`plugins` 的能力注册、`applet_store` 的物化分别作为 kind adapter 接入，不重写其运行时。
- Station `applet_store` 与 provider-plugin 保留为 Station 侧权威；Desktop 通过 source adapter/API 投影，不搬移其数据库与进程管理。
- 现有原生 `DiscoverSettings`（Agents/Skills/MCP）与 `AppletsPage` 不立即删除：storefront 成熟一个 Tab 就收编一个入口；过渡期原生页作为壳与降级，二者消费同一套源/安装命令，避免双写状态。

### 14.4 分期接入（模型一次定全，实现按价值切片）

1. 统一 `plugin.json` 契约与 `PluginSource` 端口（全 kind 枚举），先落地 `applet` 的 Git tap 垂直闭环（peers.hello）。
2. 接入 `skill`：把 skills_market 的签名源/安装纳入统一源与 storefront Skills Tab。
3. 接入 `mcp` 与 `agent` 配置：复用 MCP 服务与 agent export/import，商店做发现与跳转安装。
4. `provider`：在 Station 侧把 provider-plugin 目录接入 peers-plugins `providers/`，Desktop storefront 仅展示与触发 Station 安装。
5. storefront 全 Tab 收编原生市场入口，Mobile 待 applet 运行时重建后复用同一 bundle。

每个 kind 接入都必须带自己的校验/权限/验收，不得因为共用商店就放宽执行边界。

---

## 15. 两类商店分类与复合 Agent 插件协议（2026-12-11，D-22）

本节是对第 14 节**商店分类口径**的收敛，不改变 D-18 的执行分治。owner 决策：用户可见的插件只有「应用」与「Agent 插件」两类；skill / mcp / 知识包 / workspace 是 Agent 插件内部可自由组合的组件，而不是平级商店条目。

### 15.1 两层模型：包分类 vs 组件执行类型

```text
Plugin package（plugin.json，peers.plugin/v1）
├── category: applet ── Lynx UI 运行时（applet.manifest.json；storefront 为特权子类）
└── category: agent  ── 无独立 UI 运行时的 AI 能力包
      └── agent.components（至少一项，0..n）
            ├── skills[]      → Agent 技能加载器（SKILL.md 指令/流程，可含脚本）
            ├── mcpServers[]  → MCP 连接管理器（stdio/http 描述符）
            ├── knowledge[]    → knowledge-rag / AgentKnowledgeBinding（可索引语料）
            └── workspace       → agent-config（人设/模型引用/工具白名单/布局）
```

- 包分类决定商店 Tab、卡片形态与主动词（applet：安装/打开；agent：植入/移除）。
- 组件类型决定校验器、安装动作与运行时 owner；Agent 包安装器只做编排与对称回滚，不合并各执行平面。
- 纯 skill 包 / 纯 MCP 包 / 纯知识包 = 只填一个组件数组的 `category:"agent"`；完整 Agent 可四类俱全。组合方式由开发者决定，协议只规定槽位与校验。
- `provider` 不在两类内：仍是 Station pluginruntime 监管的原生适配器与设置项；Agent workspace 只能引用已配置 provider/model，不得携带凭据。

### 15.2 `plugin.json` 合同（agent）

```json
{
  "id": "peers.research-agent",
  "category": "agent",
  "name": "研究助手",
  "version": "0.1.0",
  "author": "Peers Touch",
  "platforms": ["desktop", "mobile"],
  "tags": ["research", "web"],
  "agent": {
    "entry": "agent.json",
    "skills": [
      { "id": "web-research", "path": "skills/web-research/SKILL.md" }
    ],
    "mcpServers": [
      { "id": "github", "path": "mcp/github.json", "transport": "stdio" }
    ],
    "knowledge": [
      { "id": "peers-arch", "path": "knowledge/peers-arch/", "manifest": "knowledge.json" }
    ],
    "workspace": { "config": "workspace/agent.json" }
  },
  "permissions": ["network", "mcp:github", "knowledge:read"]
}
```

约束：

1. `id` 全局点分唯一；`category` 仅 `applet|agent`。`agent` 对象在 `category:"agent"` 时必填，且四个组件槽位至少一个非空，否则拒载。
2. 每个组件引用必须解析到包内真实文件/目录，并进入 `integrity.files` 全量哈希；未声明文件 fail-closed（沿用 §5.4）。
3. 组件描述符各自遵守既有契约：skill 用 SKILL.md frontmatter/技能合同，MCP 用标准 server 描述，knowledge 用知识清单并可映射 `AgentKnowledgeBinding`，workspace 映射 agent-config proto/投影。
4. 包级权限是组件能力并集；`mcpServers` 的进程/网络、skill 脚本执行、knowledge 读取范围按高危项逐项 consent。

### 15.3 安装/注册与卸载语义

- Host 的 `plugin_install` 对 agent 包执行：源校验 → 包完整性 → 逐组件校验 → 权限并集 consent → 物化到 `installed/<id>/<rev>/` → 调用各组件注册端口（技能入库、MCP 连接登记、知识入库并绑定、agent profile 创建）。
- `records.json` 记录包 id、category、rev、各组件注册句柄与 consent；安装态唯一事实源仍是 Rust 记录，TS/zustand 仅投影（M1 约束 1 不变）。
- 卸载对称：注销全部组件、删除本包创建的 agent profile/绑定与物化目录；用户在安装后自行新增的配置不被静默删除，按 ownership 标记处理。
- 组件级启用/停用与单组件更新是后续能力；M2 先保证整包植入/移除对称。

### 15.4 商店呈现与分期

- storefront / 原生市场顶层只出「应用」「Agent 插件」两个 Tab；Agent 卡片展示组成徽标（技能/MCP/知识/配置数量），详情列出每个组件、来源与能力，不把底层 kind 做成多个入口。
- 分期：M1 交付 applet/storefront 垂直闭环；Agent 复合包的真实组件适配器按 D-19 在 M2+ 接入（先 skill 复用 `skills_market`，再 mcp/knowledge/workspace）。本次先冻结 `plugin.json` 两类合同与原型发现/植入交互，避免后续 taxonomy 迁移。
- 原型 `packages/prototypes/desktop/features/plugin-market` 已按 D-22 实现两类目与复合组成的 web 同构展示；其安装态为 localStorage mock，不代表真实注册。
