# 插件产品全景与插件化边界设计

> **Status**: Draft（待评审）
> **Version**: v0.1
> **Created**: 2026-12-12
> **Owner**: Architecture Team × Product
> **Module**: `docs/architecture/platform/applet-runtime/`、`domains/agent/`、`model/domain/`、Desktop Rust / Station / 原型商店
> **Related**: [plugin-open-protocol.md](./plugin-open-protocol.md)（开放协议细节与历史插件统筹/废弃）、[applet-git-source.md](./applet-git-source.md) §13–15（D-11~D-22 既有 taxonomy）、[decisions.md](./decisions.md) D-22/D-23、[agent-plugin-package-capabilities.md](./agent-plugin-package-capabilities.md)（Agent 包能力模型）、[../../domains/agent/agent-workspace-oss-architecture.md](../../domains/agent/agent-workspace-oss-architecture.md)、[../../domains/agent/workspace-execution/README.md](../../domains/agent/workspace-execution/README.md)
> **Reference**: 本地参考仓库 `gdpa-agent-box`、`opencode`（路径相对各自仓库根）

---

## 0. 一页结论

**要回答的问题。** Peers 的插件到底有哪几类、每类做到什么程度、哪些该插件化、哪些必须留在内核；尤其把 **workspace（工作区）** 从「agent 包里的一个配置项」提升为一条独立的产品轴，覆盖普通目录、Git 仓库、沙盒/云工作区，以及研发用 Git Repo + `AGENTS.md` 的高阶用法。

**核心判断。**

1. **Peers 插件分布在四条平面**：消费者商店（Applet 应用 + Agent 插件）、Agent 能力组件（Skill/MCP/Knowledge/Hook/Workspace 预设）、Station 监管适配器（Provider + Channel 渠道插件）、以及非插件的内核/框架/配置平面（内置工具、frame plugin、x-config/主题）。各产品线的形态、成熟度与归属见 §4.4 与 §6。
2. **插件不是一种东西，是两条正交的轴**：
   - **能力供给轴**——Agent 能做什么：Skill、MCP、Knowledge、Hook/Command、Applet UI、Provider。
   - **执行环境轴**——Agent 在哪里、带着什么上下文开工：Workspace（受管目录 / 本地目录 / Git 仓库 / Station 沙盒 / 云工作区）+ 其中的指令文件（`AGENTS.md` 等）。
   - **Agent = 人设/模型配置 + 绑定的能力包 + 绑定的工作区**。三者可独立组合、独立分发。
3. **插件化的是「可复用的供给与模板」，不是「用户的数据与仓库」**：Skill/MCP/知识/Agent 包/Applet/Provider/Channel 是可分发插件；**Workspace 模板/预设**（脚手架 + `AGENTS.md` 起点 + 默认能力绑定）可插件化，而用户真实的目录、Git 仓库、代码与产物是用户数据，不是插件。
4. **商店入口保持 D-22 的两个 Tab（应用 / Agent 插件）**；Skill、MCP、知识包、Workspace 预设都可以作为「单组件的 Agent 包」独立发布/安装，也可以作为完整 Agent 包的组件——同一包格式、两种粒度，不新增平级商店分类。Provider/Channel 走 Station 管理面，不进这两个 Tab。
5. **`AGENTS.md` 是工作区轴的高阶核心**：它是仓库自带的 Agent 行为契约（Peers 自己仓库就在用 46KB 的 `AGENTS.md`，AgentBox 也有根 + 子目录分层 `AGENTS.md`）。Peers 要能发现、展示、分层加载并按信任边界处理它，而不是只把 workspace 当一个路径字符串。
6. **内核不插件化**：身份/关系/消息、信任与权限强制执行、运行时内核、内置工具静态目录、模型执行平面的监管，不做成可安装插件；Provider/Channel 是 Station 监管的特殊适配器平面，不进普通商店。

设计落地以 §6 的类型 × 平台 × 成熟度矩阵、§4 的插件化边界、§5 的 Workspace 与 `AGENTS.md` 模型为准；具体实现与排期在评审通过后的执行计划中展开。

---

## 1. 背景与待决策问题

D-22 确定了商店顶层只有 `applet | agent` 两类，D-23 确定了 Agent 包在启动器中的展示、Pin 与铺满；[agent-plugin-package-capabilities.md](./agent-plugin-package-capabilities.md) 定义了 Agent 包的完整载荷与可见性。在此基础上，插件产品还需要回答三个问题：

- Skill、Workspace 这类能力是否可以脱离完整 Agent 包独立安装，它们与 Agent 包是什么关系。
- Workspace 在不同用户场景下形态不同：轻量用户使用普通文件夹；研发把 Git 仓库作为工作区，并通过仓库内的 `AGENTS.md` 定义高阶工作方式；无人值守任务运行在隔离沙盒。现有 `workspace` 组件只表达为「agent-config（人设/模型/工具白名单）」，不能覆盖这些形态。
- 插件类型仍可能扩展（channel、theme、connector 等），需要明确「哪些插件化、哪些内置」的判断准则，控制扩展边界。

本文定义插件产品的整体分类、边界、成熟度与 Workspace 模型；Agent 包字段细节见 [Agent 插件包能力设计](./agent-plugin-package-capabilities.md)。

---

## 2. 现状基础

插件的分发与治理已有统一方向：`applet-git-source.md` §14 确定「统一分发平面、分治执行平面」，定义 applet/skill/agent/mcp/provider 五类执行类型；§15（D-22）把商店口径收敛为 `applet | agent` 两类，skill/mcp/knowledge/workspace 是 Agent 包组件，纯单一组件可作为单组件 Agent 包，provider 归 Station。

各执行面已有不同程度的基础：

- **契约层**：`skill.proto`、`capability.proto`（MCP/Knowledge/审批/就绪度）、`agent.proto`（AgentHook/Command）、`runtime_plugin.proto`（SkillFile/NativeHook）已覆盖能力组件的主要概念。
- **Skill**：Desktop 已有 `skills_market`（ed25519 签名 catalog + GitHub raw + 安装）。
- **MCP**：Desktop 有 MCP 客户端与设置面。
- **Provider**：Station 有 `providerplugin` 生命周期与 `provider-plugin-lifecycle` 设计。
- **Channel**：Station 已有动态渠道插件包格式（外部进程 + stdio JSON-RPC + 能力白名单）与 lark/rpc 实现。
- **Workspace**：Desktop 当前是每 Agent 受管目录（`agent_workspace_home/<agent_id>`，分 agent/task/profile）；OSS 工作区托管设计已定义目录型/Git 型（Git 型裸仓 + 增量 commit，Station 不跑 git）；执行落点已有本机 vs Station OCI 沙盒的 accepted 设计。本地/Git 工作区选择与 `AGENTS.md` 解析注入尚未在端侧实现。
- **指令约定**：Peers 自身仓库根使用 `AGENTS.md` 作为 AI Agent 行为真源；参考实现 AgentBox 采用根 + 子目录分层 `AGENTS.md`。

源码锚点统一列在附录，正文不再重复路径。

---

## 3. 全景模型：两条正交轴 + 三类「物」

### 3.1 一张图

```text
                         Peers 插件产品全景（Draft）

  【能力供给轴 CAPABILITY】 Agent 能做什么 —— 可分发、可组合
  ┌──────────────────────────────────────────────────────────────┐
  │ Applet 应用包(Lynx UI)   Skill 技能   MCP Server   Knowledge 知识 │
  │ Hook/规则  Command 命令   Agent 复合包(上面的任意组合)            │
  └──────────────────────────────────────────────────────────────┘
            ▲ 作为组件被引用 / 独立成单组件 Agent 包发布
            │
  ┌─────────┴───────────────────────────────────────────────────┐
  │                    Agent（人设 + 模型/Provider + 授权）        │
  └─────────┬───────────────────────────────────────────────────┘
            │ 绑定（一个 Agent 可挂多个能力包；绑定一个主工作区）
            ▼
  【执行环境轴 ENVIRONMENT】 在哪里跑、带着什么上下文 —— 模板可插件化，实例是用户数据
  ┌──────────────────────────────────────────────────────────────┐
  │ Workspace 实例（用户数据）                                     │
  │  受管目录 │ 本地文件夹 │ Git 仓库(本地绑定/远端克隆) │ 沙盒 │ 云OSS │
  │  内含：AGENTS.md(根/分层) · 脚手架 · 代码 · 产物 · .git        │
  └──────────────────────────────────────────────────────────────┘
            ▲ 由「Workspace 预设/模板包」初始化（可插件化）
            │
  Workspace Preset 插件：脚手架 + AGENTS.md 起点 + 默认 skill/mcp/知识 + 工具白名单
  例：研发仓库模板 / 研究工作区 / 客服工作区 / On-call 工作区

  【特殊平面，不进普通商店】 Provider（模型/运行时适配器，Station pluginruntime 监管）
  【内核，永不插件化】 身份/关系/消息、信任与权限强制、运行时内核、内置工具契约、配置分发(x-config)
```

### 3.2 三个必须分开的概念

1. **插件包（package）**：可分发、有版本/来源/完整性的单元。能力轴的各类都是包；Workspace **预设**也是包。
2. **组件（component）**：包内的执行载荷（skill/mcp/knowledge/hook/command/workspace 描述）。D-22 的组件模型保持不变。
3. **工作区实例（workspace instance）**：用户真实的目录/仓库/沙盒与其中数据，**不是插件**；它由某个预设初始化、被某个 Agent 绑定、受权限与隔离边界约束。

这一区分直接回答「workspace 插件是什么」：**插件化的是 workspace 模板与环境约定，不是用户的仓库本身。**

### 3.3 组合关系（不是平级菜单）

- 完整 Agent 包 = 人设/模型引用 + 任意能力组件 + 可选 workspace 预设引用。
- 单 Skill 包 / 单 MCP 包 / 单知识包 / 单 Workspace 预设包 = 只含一个组件槽的 `category:"agent"` 包（沿用 §15.1，不新增 category）。
- Agent 运行时 = Agent 配置 × 已启用能力 × 当前 Workspace。能力包可跨 Agent 复用；Workspace 实例通常绑定到 Agent/任务，但可切换。

---

## 4. 哪些插件化、哪些不插件化（边界准则）

### 4.1 判断准则

一个能力适合插件化，当且仅当满足：**可由第三方或用户增量供给**、**有明确清单与契约**、**能被 Host 校验/授权/物化**、**不破坏内核信任根**。反之留在内核或走专用平面。

### 4.2 插件化清单（纳入统一分发/治理平面）

| 类型 | 插件化形态 | 执行 owner | 商店呈现 | 备注 |
|---|---|---|---|---|
| **Applet** | Lynx UI 包（`applet.manifest.json`） | Applet Runtime + Capability Gateway | 「应用」Tab | D-22 已定型；特权 storefront 是保留 id |
| **Agent 复合包** | `plugin.json(category=agent)` + `agent.json` + 多组件 | Agent 配置/运行时编排 | 「Agent 插件」Tab | Agent 包能力设计文档 |
| **Skill** | `SKILL.md`（+脚本/资源） | Agent 技能加载器 | Agent 包组件 / 单组件包 | 复用 `skills_market` 签名源 |
| **MCP Server** | 标准 stdio/http/sse 描述符（外部进程/服务，非我们的代码包） | MCP 连接管理器 | Agent 包组件 / 单组件包 / 设置页发现 | 我们管连接、授权、健康，不替开发者打包 server |
| **Knowledge Pack** | 知识清单 + 语料/索引 | knowledge-rag / AgentKnowledgeBinding | Agent 包组件 / 单组件包 | 可与 workspace 同源 |
| **Hook / Command** | 事件规则 / 斜杠命令模板 | Agent Hook 运行时 + Host 审批 | Agent 包组件 | P0 仅展示；执行走 `AgentHook*` 契约 |
| **Workspace 预设**（新增） | 脚手架 + `AGENTS.md` 模板 + 默认能力绑定 + 工具白名单 | Workspace provisioner/端侧 | Agent 包的 workspace 组件 / 单组件包 | 见 §5 |
| **Provider** | 原生 model/runtime 适配器（gRPC SDK） | **Station** pluginruntime 监管 | 不进两类商店，设置/管理面 | 沿用 §14.1 Provider 例外 |

### 4.3 明确不插件化（或暂不）

| 候选 | 结论 | 理由 / 替代 |
|---|---|---|
| 内置工具目录（现 126 个 Host 工具静态契约） | **不插件化** | 是 Host 能力的静态真源，不授权、不安装；外部能力走 MCP/Skill 引用（§14.1） |
| 身份、账号、社交关系、消息/会话内核 | **不插件化** | 信任根与跨端业务真相，Station 拥有 |
| 权限强制、审批、沙箱/隔离执行 | **不插件化** | 必须 Host 强制执行，不能交给包自律 |
| 运行时内核 / 会话投影 / 状态机 | **不插件化** | 内核封闭；扩展只走声明式契约 |
| 主题/皮肤、i18n、品牌 | **本期不作为能力插件** | 属 UI 资产与 `x-config` 配置分发；如未来要做，另立 theme 包类型与评审，不并入 Agent 包 |
| 渠道连接器（飞书/IM 等） | **已是 Station Channel 插件包体系**（外部进程 + stdio JSON-RPC + 能力白名单）；是否进消费者商店是开放问题 | `apps/station/app/subserver/channel/pluginpkg`、`pluginlark`、`pluginrpc` | 见 §4.4 产品线 C；本期先在 Station/自托管面治理，不进两类商店 Tab |
| 用户的真实 workspace / Git 仓库 / 代码 / 产物 | **不是插件** | 是用户数据；插件只提供初始化模板与操作能力 |
| 任意 shell 安装脚本 | **禁止** | 沿用 AgentBox 与 §15：安装只允许声明式 copy/seed/register，拒绝任意 commands |
| 自定义 HTTP Tool 插件 | **不复活** | 已有否决记录；外部工具一律走 MCP（§14.1） |

### 4.4 各插件产品线画像

Peers 的插件分布在 **四条平面**，每条的产物、运行时 owner、信任模型、分发入口都不同；统一的是「源/信任/目录」治理，不是运行时。

**平面 A：消费者商店平面（Desktop/Mobile 商店 UI，D-22 两个 Tab）**

| 产品线 | 是什么 / 谁用 | 产物与运行时 | 现状 | 要支持到的程度 |
|---|---|---|---|---|
| **A1 Applet 应用** | 可交互的轻应用（Note、Atelier 等），所有用户；第三方开发者生产 | Lynx 跨端 bundle + `applet.manifest.json`/`service.manifest.json`，跑 Applet Runtime + Capability Gateway；Host 强制权限 | 官方包契约与 Note 验证设计完整；`apps/applets/{note,atelier}`、`packages/applet-{sdk,contract,kernel}`；Station `applet_store`、Git Tap 源；原型商店可装/打开 | 先 L1 官方 applet 真实可跑，再 L2 第三方包经 Gateway 调能力，L3 多源/签名/审核/跨端 |
| **A2 Agent 插件** | AI 能力复合包，进阶用户/开发者 | `plugin.json(category=agent)` + skills/mcp/knowledge/hook/workspace 组件 | 原型两类目+Pin/拖拽/铺满已合入；proto 契约齐；包内容可见性待做（见 Agent 包能力设计） | P0 包全可见 → P1 装配打通 → P2 真实物化 |

**平面 B：Agent 能力组件平面（可独立成包，也可内嵌 A2）**

| 产品线 | 形态 | 现状 | 目标深度 |
|---|---|---|---|
| **B1 Skill** | `SKILL.md` 指令/工作流（可带脚本资源），载入 Agent 上下文 | Desktop 有 `skills_market`（ed25519 catalog + GitHub raw + 安装）、`application/skills`；proto `skill.proto` 完整（manifest/version/resource/scan） | L2 统一源纳入商店、正文/资源可见、按 Agent 启用；L3 版本/签名/审计 |
| **B2 MCP Server** | 标准 stdio/http/sse 外部服务；是**连接**不是 Peers 代码包 | Desktop `application/mcp` + 设置；proto `capability.proto` 的 `McpTransport/McpServerStatus` | L1 发现+连接配置+密钥托管；L2 拨号/健康/工具暴露；L3 registry/远程 |
| **B3 Knowledge Pack** | 知识清单 + 可索引语料，绑定 knowledge-rag | proto `KnowledgeResource*`；原型 knowledge 组件；OSS/索引设计 | L1 清单/来源可见；L2 索引检索与绑定真实化 |
| **B4 Hook / Command** | 事件规则 / 斜杠命令模板 | proto `AgentHook*`、`AgentCommand*` 完整；原型仅数据 | P0 展示规则；P1 选择+审批；P2 Host 真实触发/强制 |
| **B5 Workspace 预设** | 环境模板（脚手架 + `AGENTS.md` 起点 + 默认绑定） | 仅 catalog 一句话组件；无独立模型 | 见 §5；P0 原型预设包，P1 初始化真实目录/Git |

**平面 C：Station 监管的运行时适配器平面（不进消费者商店 Tab）**

| 产品线 | 形态 / 谁用 | 现状 | 边界与目标 |
|---|---|---|---|
| **C1 Provider 模型/运行时适配器** | 原生可执行 model/runtime 适配器（Claude/Codex/OpenCode 等），gRPC SDK；自托管/高级用户 | `Station/.../agent/service/providerplugin` + `provider-plugin-lifecycle` 文档；Desktop `application/provider`；proto provider | 进程监管/enrollment/健康/凭据归 Station；商店只展示与触发安装，不搬进程管理（§14.1） |
| **C2 Channel 渠道插件** | 消息平台连接器（飞书/Lark、RPC），**外部进程 + stdio JSON-RPC**，按 GOOS/GOARCH 出 entrypoint，能力走安装期 allow-list（`messaging.send/receive/longconn/cards/groups`、`directory.read`、`runtimecard.render`），带 `configSchema`/protocol range/provenance | `Station/app/subserver/channel/pluginpkg/{manifest,install}.go`、`pluginlark`、`pluginrpc`、`provisioning`、`secret`；`apps/station/app/cmd/lark-channel-plugin` | 已是可导入的动态插件包（目录/archive）+ lint；属 Station 运维/集成面。是否做消费者「渠道市场」是产品决策（建议先面向自托管/团队，不进 C 端两类 Tab） |

**平面 D：内核/框架与配置平面（不是用户插件）**

- **D1 后端框架插件**：`Station/frame/core/plugin`（broker/native/router/store 等）与各 subserver 是编译期/部署期扩展，属于平台内核装配，不是可下载插件。
- **D2 Desktop 内置能力模块**：`application/plugins`（`PluginManifest`+tools+trustLevel/riskLevel）是历史 HTTP/static tool manifest 残留与能力投影；自定义 HTTP Tool 路线已否决，外部工具统一走 MCP，不把它当新插件类型复活。
- **D3 配置分发（x-config）**：签名 channel catalog / 指令/灰度下发，是**配置平面**而非插件运行时；主题/皮肤、i18n、功能开关走这里，不做能力插件。
- **D4 内置工具契约**：Host 126 个静态工具定义（`agent-tool-contracts/catalog.json`）是能力真源，不安装、不授权。

四条平面的治理原则一致：统一源、信任与目录，分治运行时。消费者商店只承载 A 平面；B 平面作为 Agent 包组件或单组件包进入同一商店；C 平面由 Station 管理面治理；D 平面不进入插件分发。

---

## 5. Workspace 轴：场景、形态与 `AGENTS.md`

Workspace 回答「Agent 在哪个目录/仓库/沙箱里、以什么规则开工」，是与能力轴正交的产品维度。

### 5.1 五种实例形态与用户场景

| 形态 | 用户场景 | 现状/依据 | 关键能力 |
|---|---|---|---|
| **受管 Agent 目录** | 默认、零配置；每个 Agent 独立工作区与任务/产物目录 | `agent_workspace/mod.rs` 已实现 agent/task/profile 分目录与清理 | 已可用；需与新形态统一入口 |
| **本地文件夹** | 非研发/轻量用户：选一个资料/项目文件夹让 Agent 读写 | 仅有 workspace 路径与授权雏形 | 目录选择、读写授权范围、`AGENTS.md` 发现 |
| **Git 仓库（绑定本地）** | 研发：把已有仓库挂给 Agent，在分支上改代码、跑命令、提 PR | OSS 文档规划 Git 型托管；端侧 git 白名单含 git 但禁写子命令 | 仓库校验、分支/ref、只读/可写、`AGENTS.md` 分层、变更/diff、后续 PR |
| **Git 仓库（远端克隆）** | 研发/跨设备：给 URL（+凭据）克隆到受管缓存/工作区 | `applet-git-source.md` §6 有受限 Git CLI adapter 设计（fetch/archive，不用 shell 工具） | 公开匿名只读、私有走 Host 凭据回调、SHA 钉版、不污染共享工作区 |
| **Station 沙盒 / 云工作区** | 无人值守、跨设备、服务端隔离任务 | `workspace-execution` 已 accepted（OCI sibling 容器 + 卷 + 租约）；OSS 文档规划目录/Git 型同步 | 隔离、配额、网络策略、租约、失败如实回传 |

> 研发与非研发的差异不是「不同插件」，而是**同一 Workspace 轴的不同形态 + 不同预设**：研发默认 Git 仓库 + 丰富 `AGENTS.md` + 编码 Skill/MCP；非研发默认普通文件夹 + 引导式预设。

### 5.2 Workspace 预设插件（可插件化的那一层）

一个 Workspace Preset 是单组件或复合 Agent 包里的 `workspace` 组件，声明「如何初始化一个工作区」：

```jsonc
{
  "id": "peers.research-repo-workspace",
  "category": "agent",
  "agent": {
    "workspace": {
      "kind": "git-repo",                 // managed | local-dir | git-repo | sandbox
      "scaffold": "workspace/scaffold/",   // 初始化拷贝的文件（含 AGENTS.md 模板）
      "instructionFile": "AGENTS.md",
      "defaultBranch": "main",
      "readOnly": false,
      "skills": ["peers.web-research"],
      "mcpServers": ["github"],
      "toolsProfile": { "allow": ["shell.exec", "file.read", "file.write", "git.*"] }
    }
  }
}
```

预设可以携带一份**推荐的 `AGENTS.md` 起点**（工作约定、常用命令、禁止事项），但初始化后它成为用户工作区里的普通文件，用户可改；插件升级不静默覆盖用户改动（ownership 标记，沿用 §15.3 卸载/更新语义）。

### 5.3 `AGENTS.md`：仓库自带的 Agent 行为契约

`AGENTS.md` 是「仓库如何指导 AI Agent」的开放约定，Codex、Claude Code、OpenCode 等运行时均兼容；Peers 自身仓库根的 `AGENTS.md` 已是团队在用的单一行为真源。产品把它作为工作区的一等事实：

- **发现**：打开/绑定工作区时扫描根 `AGENTS.md`（兼容 `CLAUDE.md` 等别名可作为后续），并在文件树/工作区面板显示「检测到 Agent 规则」。
- **分层加载**：根 `AGENTS.md` 提供全局约定；子目录可放更近的 `AGENTS.md`，按「最近优先」作用于对应路径的任务，形成仓库级与模块级规则叠加。
- **指令优先级**：运行时/安全策略 > Agent 插件与系统人设 > 工作区 `AGENTS.md`（根 → 最近子层）> 当次用户显式指令。用户显式指令优先于仓库约定；安全/零容忍规则不可被仓库文件降低。
- **信任与 consent**：`AGENTS.md` 是**仓库作者内容**，不是 Peers/用户写的可信配置。其中「自动 approve / 自动 merge / 外传数据 / 改安全设置」等高风险指令不得自动生效，须在 UI 中识别并要求用户确认；这与 Peers 的权限强制原则及团队 `AGENTS.md` 的零容忍规则一致。
- **产品可见性**：工作区详情展示 `AGENTS.md` 状态（存在/层级数/来源/是否含风险指令）、可预览正文、可在受信后加入上下文；研发 Git 工作区要能看到它随仓库版本变化（diff/当前 commit）。
- **编辑引导**：为没有 `AGENTS.md` 的工作区提供「生成/编辑 AGENTS.md」入口（可由 Workspace 预设给模板），但生成内容需用户确认写入。

### 5.4 Workspace 与执行落点的关系（避免概念重叠）

- `workspace-execution` 解决「命令/终端在**哪个执行后端**跑」（本机设备 vs Station 沙盒），是执行面拓扑。
- Workspace 解决「**文件/仓库/上下文环境是什么、指令从哪来**」，是环境与数据面。
- 二者正交：一个 Git 型工作区可以在本机执行（研发），也可以物化到 Station 沙盒执行（无人值守）。`ExecutionTarget` 与 `WorkspaceRef` 应组合而非互相取代。

---

## 6. 支持程度模型与全景矩阵

### 6.1 成熟度分级（每类统一口径）

- **L0 可发现/可展示**：商店/详情能看到元数据与内容。
- **L1 可安装/绑定/配置**：能安装、启用、参数配置、绑定到 Agent/工作区。
- **L2 真实执行/投影**：进入真实运行时（技能加载、MCP 拨号、Hook 触发、工作区读写/git、沙盒执行）。
- **L3 治理/生态**：签名源、版本钉版、同步、审计、跨端、市场分发与生命周期诊断（lint/doctor）。

### 6.2 类型 × 当前 × 目标（Desktop 先行，Mobile 复用契约后接入）

| 类型 | 当前（Peers） | 近期目标 | 远期 | 主要 owner |
|---|---|---|---|---|
| Applet | 原型商店/安装交互 + 官方 applet 契约；真实 Lynx 运行时建设中 | L1 闭环（官方 applet 真实可跑） | L3 多源/审核/跨端 | Applet Runtime |
| Agent 复合包 | 原型两类目+组成摘要+安装确认；proto 契约齐 | **P0** 包内容全可见（Agent 包能力设计）；P1 映射装配 | L2/L3 真实物化与源 | Agent/商店 |
| Skill | 有 `skills_market` 签名源与 Rust 安装；proto Skill 契约 | L2 统一源纳入商店、正文/资源可见 | L3 版本/治理 | Agent 技能 |
| MCP | Desktop 有 MCP 客户端/设置；proto 契约 | L1/L2 商店发现+连接配置+健康 | L3 registry/远程 | MCP 连接 |
| Knowledge Pack | 原型组件 + knowledge-rag 设计/绑定 | L1 知识清单可见、绑定 | L2 索引/检索真实化 | Knowledge |
| Hook/Command | proto 定义完整；原型仅数据 | P0 展示规则；P1 选择/审批 | L2 真实触发与强制 | Agent 运行时/Host |
| **Workspace 预设** | 仅 catalog 里 workspace 一句话组件 | **新增**：预设包模型 + 模板/`AGENTS.md` 起点 + 详情 | L2 初始化/绑定/同步 | Agent Workspace |
| **Workspace 实例（本地/Git/沙盒）** | Rust 仅受管目录；OSS/沙盒为设计 | 本地目录选择+授权+AGENTS.md 发现（L1/L2） | Git 克隆/分支/PR、OSS 同步、沙盒 | Desktop/Station |
| Provider | Station pluginruntime + provider-plugin 生命周期设计 | L2 Station 真实监管 | L3 多源/enrollment | Station |
| Channel 渠道插件 | Station `channel/pluginpkg` 包格式 + lark/rpc 实现已可导入运行 | L2 自托管导入/lint/外部进程 JSON-RPC | L3 渠道目录/团队分发（是否进 C 端商店待定） | Station |
| 内置工具/主题/x-config | 126 工具静态契约；x-config 配置分发；主题走配置 | 不插件化（内核/配置平面） | — | 内核/配置 |

> Mobile：复用同一 `peers.plugin/v1` 与 proto，按 `platforms` 与运行时就绪度开放；Git 工作区/沙盒等重能力在 Mobile 仅做轻量接续（查看/审批/对话），完整编码在 Desktop（与既有多端分工一致）。

---

## 7. 契约与归属映射（proto-first，不新增平行模型）

- 包身份/分发：沿用 `plugin.json`（`peers.plugin/v1`）与 `applet-git-source.md` §13/§15；本文只**新增 `workspace` 组件的环境描述字段**（kind/source/ref/instructionFile/scaffold），不改动 `category` 两类口径。
- Workspace 配置/存储：落地映射到 `model/domain/agent/agent_config.proto` 的 workspace/knowledge 拆解与 `agent-workspace-oss-architecture.md` 的目录/Git 型模型；执行落点映射 `workspace-execution/data-model.md` 的 `ExecutionTarget/WorkspaceSandbox`。
- `AGENTS.md`：建议在 agent/workspace 契约中新增只读的 `InstructionFile{kind: agents_md|claude_md, path, layer(root|nested), content_hash, risk_flags}` 投影（具体 message 在实现阶段按 proto-first 设计，本文不冻结字段）。
- 能力（skill/mcp/hook/knowledge/approval）：全部复用 `skill.proto`、`capability.proto`、`agent.proto`、`runtime_plugin.proto`，前端包模型只是其只读投影（字段映射见 Agent 包能力设计 §6）。
- 主权：Station 拥有跨端业务真相与 provider/沙盒监管；Desktop 拥有端侧工作区/git/UI 编排与授权执行；Model 是契约基底不是运行时 hop。市场 TS/zustand 只投影 Rust/Station 记录。

---

## 8. 分阶段建议（仅切分，细节归执行计划）

- **WS-0 全景对齐与原型（建议紧接着 Agent 包 P0）**：把 workspace 从一句话组件扩成「环境描述 + AGENTS.md 元信息」；在原型里做工作区形态切换（受管/本地/Git/沙盒）与 `AGENTS.md` 分层展示/风险提示；Workspace 预设作为可单装包出现在 Agent 插件 Tab。纯前端、可 Playwright 验证。
- **WS-1 端侧真实本地/Git 工作区**：Desktop 目录选择与授权范围、`AGENTS.md` 发现/分层注入、受限 Git adapter（只读导出/凭据回调），接入 Agent 执行上下文。
- **WS-2 云/沙盒与同步**：对接 OSS 目录/Git 托管与 workspace-execution 沙盒；跨设备续用。
- 与 [agent-plugin-package-capabilities.md](./agent-plugin-package-capabilities.md) 的 P0/P1/P2 合并排期，避免两套节奏。

---

## 9. 待评审决策

1. 是否认可「**能力轴 × 环境轴**」二分，以及「Workspace 预设可插件化、Workspace 实例是用户数据」的切分？
2. 商店是否维持两个 Tab，把 Skill/MCP/Workspace 预设统一表达为「单组件 Agent 包」？（建议是）
3. `AGENTS.md` 优先级与「仓库内容高风险指令需 consent」的信任模型是否按 §5.3 落地？是否本期就做风险词识别，还是先只展示+人工确认？
4. Git 工作区 P1 的边界：先支持「绑定本地仓库 + 只读/可写 + AGENTS.md」，远端克隆/分支/PR 放 P2，是否同意？
5. Channel 渠道插件已在 Station 落地为独立包格式：本期是否只在自托管/团队管理面开放、暂不进 C 端两类商店？Theme/x-config 是否明确排除在「能力插件」之外（建议排除，走配置平面）？
6. Workspace 预设是否需要官方首批模板（研发/研究/客服/On-call），由谁维护、是否进 `peers-plugins` 仓？

---

## 附录：关键证据锚点

**Peers（仓库相对路径）**

- 统一分发/类型 taxonomy：`docs/architecture/platform/applet-runtime/applet-git-source.md` §13（L328-L365）、§14（L439-L491）、§15（L495-L563）
- 商店分类决策：`docs/architecture/platform/applet-runtime/decisions.md` D-22/D-23
- Agent 包能力模型：`docs/architecture/platform/applet-runtime/agent-plugin-package-capabilities.md`
- Workspace OSS 托管（目录/Git 型）：`docs/architecture/domains/agent/agent-workspace-oss-architecture.md` §3-§4
- 执行落点（本机/沙盒）：`docs/architecture/domains/agent/workspace-execution/README.md`、`data-model.md`
- 端侧受管工作区现状：`apps/desktop/src-tauri/src/application/agent_workspace/mod.rs`
- Channel 渠道插件包格式：`apps/station/app/subserver/channel/pluginpkg/manifest.go`（Manifest/能力 allow-list/Lint）、`install.go`、`pluginlark/`、`pluginrpc/`、`apps/station/app/cmd/lark-channel-plugin/`
- Provider 插件生命周期：`apps/station/app/subserver/agent/service/providerplugin/`；框架插件装配：`apps/station/frame/core/plugin/`
- Desktop 历史 HTTP tool manifest（不复活）：`apps/desktop/src-tauri/src/application/plugins/{mod,capability,runtime}.rs`
- 工作区工具/授权：`apps/desktop/src-tauri/src/application/tools/workspace_file.rs`、`workspace_path.rs`、`desktop_executor_worker/workspace_grants.rs`、`apps/desktop/src-tauri/src/interface/tauri_commands/agent_workspace.rs`（及 `agent_workspace_fs.rs`）
- 契约：`model/domain/agent/skill.proto`、`capability.proto`、`agent.proto`、`model/domain/runtime_plugin/runtime_plugin.proto`、`model/domain/agent/agent_config.proto`（OSS 文档引用）
- 仓库自身 AGENTS.md 实践：`AGENTS.md`

**参考实现（相对各自仓库根）**

- AgentBox 分层 AGENTS.md：`gdpa-agent-box/AGENTS.md`、`gdpa-agent-box/internal/domain/applet/oncallmaster/AGENTS.md`（含 `store/`、`prompts/` 子层）
- AgentBox workspace 持久化/bundle：`gdpa-agent-box/internal/agentboxcloud/workspace_persistence_repository_sql.go`、`gdpa-agent-box/internal/service/agent_bundle.go`、`gdpa-agent-box/internal/reviewagent/workspace.go`
- AgentBox git/隔离：`gdpa-agent-box/internal/executor/filesystem_isolation*.go`、`gdpa-agent-box/internal/gitops/`、`gdpa-agent-box/internal/codebase/`
- AgentBox 插件能力：见 `agent-plugin-package-capabilities.md` 附录 A
- OpenCode 自身 AGENTS.md 与插件体系：`opencode/AGENTS.md`、`opencode/packages/plugin/`、`opencode/packages/core/src/plugin/`
