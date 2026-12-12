# 统一插件平面 M1 执行计划 v2 — 装商店 → 商店装插件（Desktop 在线闭环）

- **Created**: 2026-12-11 | **Revised**: 2026-12-11（按用户确认的"先安装 store"体验重排）
- **Status**: draft（待 owner 批准开工）
- **Execution worktree**: `peers-applet`（分支 `peers-applet`，基线 central/master 42c3484fa）
- **External repo**: `<some-projects>/peers-plugins`（本地 `main` c08eba5、`frontend-release` 4b7c183；**尚未推送 GitHub**）
- **Architecture**: [`../applet-git-source.md`](../applet-git-source.md) §4–§6、§13–§15；[`../decisions.md`](../decisions.md) D-11～D-22

> **2026-12-11 D-22 分类收敛**：商店顶层只分 `applet`（应用）与 `agent`（复合 Agent 插件）两类；skill/mcp/knowledge/workspace 是 agent 包内可组合组件，不再是平级 Tab。本 M1 的安装内核仍只落地 applet/storefront installer，但 `PluginSource` 端口与 `records.json` 的 `category` 字段按两类设计，agent 组件适配器留 M2+。协议细节见 `applet-git-source.md` §15。

---

## 1. 用户期望的验收旅程（M1 的 FUNCTIONAL_PASS 终点）

```text
打开 Desktop → Applet Box 空态出现「安装插件商店」
  → 点击（Host 用内置官方源 github.com/peers-labs/peers-plugins 在线拉 frontend-release）
  → 安装 peers.storefront（校验/物化/记录，与普通插件同一管线）
  → 自动打开商店界面（applet:peers.storefront）
  → 商店列出官方源插件（至少 peers.hello，含名称/版本/权限/类型）
  → 点击 peers.hello「安装」→ 出现在「我的应用」
  → 打开 hello，点击计数 + storage 往返生效
  → 卸载 hello / 卸载商店均对称生效，重启后状态正确
```

来源决策（D-20）：**纯在线 GitHub**，Host 不内置 storefront 包，只内置官方源 URL + 原生引导按钮 + 安装内核。开发/CI 的确定性测试用本地裸仓（`file://`），真实用户旅程走 GitHub HTTPS。

## 2. 范围

**In**：Git-tap 源内核（多 kind 端口，仅 applet/storefront installer）、在线发布产物、`store.*` 能力与授权、storefront 真实接线、原生 bootstrap 引导、install/list/uninstall 对称、重启持久化、真实在线 Journey。

**Out（M2+）**：签名 catalog/ed25519、权限增量 consent UI、更新/回滚 UI、skill/agent/mcp/provider 适配器、镜像 fallback、Mobile、Atelier 视图修复、推 GitHub 后的正式 release 流程。

## 3. 三条不可违背的实现约束（来自同类项目复盘）

1. **单一事实源**：git 类插件的安装态唯一权威是 Rust `<data>/plugins/records.json` + `installed/<id>/<rev>/`。TS 的 `AppletManager` Map 与 zustand 只是投影；**禁止**把 git 安装写入现有 `pt.applets.importedCatalog` 或 `localDevInstalledAppletIds` 两个 localStorage key，避免双写分叉。
2. **操作对称**：install / list / uninstall 必须同时完整。`AppletManager` 当前只有 `unloadApplet`（关会话）没有 `unregister`，本切片新增；卸载要 关会话 → 删记录/目录 → 从 Map 与 store 投影移除。
3. **最短安装链路可诊断**：git 拉取后必须存在 `manifest.json` + 入口 bundle，否则按"安装失败"显式报错；git 缺失（ENOENT）、网络失败、源不可达、产物缺失分别给可诊断错误与可重试 UI，禁止把"0 条目"当成空商店。

---

## 4. 垂直闭环与依赖

```text
VC1 安装内核（本地源可证）：Rust source/transport/verify/materialize/records + 对称命令 + 单测
        ▲ 同一套内核被 VC2/VC3 复用
VC2 在线产物 + 一键装商店：alias 探针 → 发布 storefront/hello 到 frontend-release → 推送 GitHub
                          → 原生空态引导按钮调 plugin_install(peers.storefront) → 打开商店
VC3 商店端到端：store.* 能力+授权 → storefront 接真实命令列插件/装 hello/卸载 → 真实在线 Journey
```

依赖：S0 探针是 S1 的前置；VC1（S2–S4）与 S0/S1 可并行；S6 bootstrap 依赖 VC1+S1；S5/S7 依赖 VC1 与 storefront 产物。无旧路径删除，纯增量，回滚 = revert 提交。

## 5. 任务切片

### S0 — SDK 源码别名构建探针（最高风险，先做，约半天）
- 在 peers-plugins 对 `storefront` 与 `peers.hello` 手工跑一次 rspeedy，`resolve.alias` 把 `@peers-touch/applet-sdk`、`@peers-touch/applet-contract` 指到本机 peers-applet 的 `packages/*/src/index.ts`，确认产出 `main.lynx.bundle` 且能被现有 AppletManager 加载。
- 备选：若 TS 源码 alias 因 `workspace:*`/类型/运行时导入失败，改为发布器把 SDK 构建产物或打包副本注入。探针结论决定 S1 实现方式。
- 验证：生成 bundle；用现有本地目录导入路径在 Desktop 打开 hello 成功。

### S1 — 发布器与在线产物（开发者侧）
- 新增 `tooling/scripts/applet-publish-git-release.mjs` + `applet:publish-git-release`：`--repo`、`--target`、`--sdk-src`、`--dry-run`；独立临时 worktree 操作 `frontend-release`；构建→规范 `manifest.json/applet.json`（真实 integrity，含 entries.lynx）+ `release.json`（sourceCommit/sdkRef/builder/builtAt/files）；镜像替换目标目录、断言兄弟零变化、内容无变化 no-op。
- 用它发布 `peers.hello` 与 `peers.storefront`，提交 peers-plugins `frontend-release`；校验产物过 `applet-contract` 规则（已知权限方法、bridge 协议、load/targets 一致）。
- **推送授权门**：把 peers-plugins `main` 与 `frontend-release` 推到 `github.com/peers-labs/peers-plugins`（外部写，执行前需用户明确授权）。

### S2 — Rust 安装内核 `application/plugin_sources/`
- `mod.rs`：多 kind 端口与 `SourceRecord/InstalledRecord/PluginSourceStore`（原子写 `<data>/plugins/records.json`，用 `storage::app_file_path`+`write_string_atomic`）；M1 仅 applet/storefront installer。
- `git_cli.rs`：`CliGitTransport`，argv 数组无 shell、白名单、超时/输出上限、`git --version` 探测；`ls-remote` 解析完整 SHA；fetch 到裸缓存 + `git archive/cat-file` 导出（不用被禁的 checkout）；支持 https 与 `file://`。
- `verify.rs`：manifest/release 解析、id 一致、`files`↔`integrity.files` 同集、逐文件 sha256 三方比对、元数据白名单（manifest/applet.json/release.json）、未声明文件拒载、id 大小写规范化。
- `materialize.rs`：复制到 `installed/<id>/<rev>/`，返回 directory+manifest；install/list/uninstall 对称；卸载删该 id 记录与目录（源缓存保留）；进程内按 source+id 锁。
- 单测（唯一临时目录，避免新增依赖）：裸仓 resolve/fetch、六类篡改拒载、幂等安装、卸载后记录/目录清除、重启记录可重读。

### S3 — Tauri 命令、注册、asset scope
- `interface/tauri_commands/` 增加 `plugin_source_add/list`、`plugin_entries_list`、`plugin_install`、`plugin_uninstall`、`plugin_installed_list`，仿 `applets_store_*` 的 `AppResult/ErrorCode`；注册进 `main.rs` `generate_handler!`（已核实 command_dispatch 无命令名白名单，长耗时走后台派发）。
- 启动与安装后 `asset_protocol_scope().allow_directory(<data>/plugins, true)`（仿 main.rs L579/L593）。
- 验证：`cargo fmt/clippy --all-targets` 无新增警告。

### S4 — TS 单一投影、重启重建、卸载闭环、i18n
- `desktop_api.ts` 加 `pluginSource*` 包装；`store/applets.ts` 增加 git 源投影，install 成功后 `registerApplet({...manifest, path: convertFileSrc(dir)})`，标记 `source:'git-tap'`。
- `refresh()` 从 `plugin_installed_list` 重建投影（不碰 localStorage 两个 key）。
- 给 `AppletManager` 增加 `unregisterApplet(id)`（从 Map 删除）；卸载流程：`unloadApplet` → `plugin_uninstall` → `unregisterApplet` → store 移除；补 vitest。
- 新增错误文案走 `packages/locales` en/zh-CN；缺失 git/网络/校验失败有具体 key。
- 验证：`pnpm --filter app-desktop check` 与相关 vitest。

### S5 — `store.*` 能力与 storefront 真实接线
- 在 applet-contract 能力白名单与 Rust Gateway 注册 `store.listSources/listEntries/addSource/install/uninstall`；按 session applet id 授权，**仅 `peers.storefront`** 可调写操作（list 可放宽给已授权商店）。
- storefront `src/store.ts` 已用 `sdk.invoke('store.*')`；补齐真实字段映射与加载/错误/空态；正式 UI 后续迁移 lynx-ui/token（M1 骨架可先可用）。
- 验证：契约测试 + Gateway 未授权拒绝单测。

### S6 — 原生 bootstrap 引导（"安装商店"按钮）
- `AppletsPage` 空态 `LauncherEmptyState` 增加「安装插件商店」卡片：调用内置 official 源常量执行 `plugin_install(peers.storefront)`；安装中/失败（含 git 缺失、网络、产物缺失）有明确状态与重试；成功后 `handleOpen('peers.storefront')`。
- 官方源 URL 常量全链路单一来源（Rust 与 TS 共享同一字符串约定，避免默认源拼写分叉）。
- 验证：TS check + 组件/状态测试。

### S7 — 在线真实 Journey + 可复现门禁
- 新增 `tooling/scripts/applet-git-tap-local-gate.mjs`（本地裸仓确定性：发布产物→cargo test→install/uninstall），证据写 `tooling/acceptance/evidence/applets/git-tap/`。
- 真实 `make desktop`（复用 `applet-desktop-product-window-gate` 注入框架，非坐标截图）走第 1 节完整在线旅程；网络受限时用本机代理/本地源完成机制验证，在线段如实标注。
- DEVELOPMENT_ITERATION 模式只跑受影响 Journey；跑不通标 UNPROVEN，不谎报。

## 6. 验收命令

```bash
cd apps/desktop/src-tauri && cargo fmt --check && cargo clippy --all-targets && cargo test plugin_sources
cd apps/desktop && pnpm run check && pnpm run test -- applet
pnpm applet:contract-test && pnpm --filter @peers-touch/applet-kernel test
pnpm applet:git-tap-local-gate
# T7/T? 真实 Journey：make desktop + 注入脚本
```

完成定义：第 1 节旅程 FUNCTIONAL_PASS（或明确 UNPROVEN 项）；install/list/uninstall 对称有测试；无新增 console/print；文案全 i18n；文档/README 同步。

## 7. 风险

| 风险 | 等级 | 对策 |
|------|------|------|
| SDK 源码 alias 构建不通 | 高 | S0 探针先行，备选注入构建副本 |
| GitHub 网络/国内可达性 | 中高 | 系统 git + 明确错误/重试；预留镜像 fallback（D-20 后续）；本地裸仓保证 CI 可测 |
| 首次在线无 git | 中 | 启动探测 + 安装引导文案（含安装方式），不静默失败 |
| 状态双写 | 高 | 第 3 节约束 + 评审/grep 证明未写旧 localStorage key |
| 卸载残留会话/目录 | 中 | S2/S4 对称测试覆盖 |
| asset scope 不放行 plugins | 中 | S3 allow_directory + Journey 实测资源 |

## 8. 授权边界

- 可自主：两仓内源码/脚本/文档改动与本地检查点提交、本地裸仓测试。
- 需明确授权：**推送 peers-plugins 到 GitHub**（S1）、任何 Station 改动、Windows 真机、PR/合并。
