# Agent 插件包能力模型与全包可见性设计

> **Status**: Draft（待评审，评审通过后再实现）
> **Version**: v0.1
> **Created**: 2026-12-12
> **Owner**: Architecture Team
> **Module**: `packages/prototypes/desktop/features/plugin-market/`、`packages/prototypes/shared/ui-system/agent/`、`model/domain/agent/`、`model/domain/runtime_plugin/`
> **Related**: [plugin-product-landscape.md](./plugin-product-landscape.md)（插件产品全景与插件化边界，本文是其中 Agent 包能力的专项设计）、[decisions.md](./decisions.md) D-22/D-23、[applet-git-source.md](./applet-git-source.md)、[data-model.md](./data-model.md)、[../../domains/agent/design.md](../../domains/agent/design.md)
> **Reference**: 本地参考实现 `gdpa-agent-box`（同级参考仓库，下文路径均相对该仓库根）

---

## 0. 一页结论（先读这段）

**要做什么。** 把商店里的 Agent 插件从「一张能力摘要卡 + 安装确认」升级为「一个可以打开、可以逐项核对的完整插件包」。用户点开任意 Agent 插件，能看到这个包里到底有哪些 Skill、MCP Server、Hook、斜杠命令、知识/工作区、权限，以及 README 和文件树，而不是只有几句营销描述。

**为什么现在不够。** 现状的 Agent 数据是一套扁平的 `composition.components[]{kind,title,detail,meta}` 摘要（`skill | mcp | knowledge | workspace` 四类一句话），它描述「这个插件大概由什么组成」，但不是「包里实际有什么」。参考实现 AgentBox 的插件是一个带清单（manifest）和六类载荷的完整包，并有结构化 `sections` 计数、`plugin_view` 等内建查看/校验工具。Peers 的 proto 契约层（`skill.proto`、`capability.proto`、`runtime_plugin.proto`）其实已经覆盖了这些概念，缺的是**市场侧的包实体模型与全包展示面**。

**怎样算做完（P0）。**

1. 原型引入对齐真实包结构的 `AgentPackage` 模型（清单 + 六类载荷 + 文件树 + README 正文），现有内置 Agent 示例补齐为「有真实内容」的包，而不是空壳字段。
2. Agent 详情从 Popover 升级为分 Tab 的包详情：概览 / 技能 / MCP / 钩子与命令 / 知识与工作区 / 权限与安装 / 文件。
3. 每个能力都能点开看到条目明细（如 SKILL.md 正文、MCP 的 command/args/env/url），文件树可浏览到具体文件与文本内容。
4. Playwright 对「打开包 → 逐 Tab 核对 → 文件内容可见」给出精确源码锚点与截图证据；`tsc` / import-guard 不新增违规。

**本期不做。** 不实现 Hook 的真实拦截/强制、不做 MCP 真实拨号、不做 Host/Station 的包扫描与投影、不接真实市场源。这些是 P1/P2，且必须走 proto-first 与 Host 能力网关，不能在原型里造假运行时。

---

## 1. 问题与现状

### 1.1 用户可感知的缺口

- Agent 插件「只有安装和一点预览」：卡片与安装确认里能看到组成标签和一句话说明，安装后跳到 Agent 装配页，但商店侧无法在安装前核对包内容。
- 「插件包里有什么看不全」：没有 README 正文、没有文件/目录结构、看不到每个 Skill 的 `SKILL.md`、看不到 MCP 的真实连接配置、完全没有 Hook 与斜杠命令这两类能力。
- 摘要字段是为卡片排版服务的（`title/detail/meta`），无法无损承载包内多条目、嵌套参数和正文，继续往这个模型上堆字段会变成第二个松散 DTO。

### 1.2 现状代码事实

- 市场模型 `MarketPlugin` 仅在 `category: 'agent'` 时携带 `composition?: AgentComposition`，组件为扁平四类摘要：`packages/prototypes/desktop/features/plugin-market/src/bridge.ts`。
- 内置 Agent 数据在 `.../plugin-market/src/catalog.ts`（如 `peers.knowledge-engineering` 等），每条组件只有标题/一句话/技术标签，权限是 `{id,label}` 文案。
- 详情展示在 `.../plugin-market/src/Market.tsx`：卡片组成徽标、信息 Popover（摘要/系统要求/安装步骤/网络/安全）、安装确认中的组成列表。
- Agent「用起来」的一侧反而更完整：`packages/prototypes/shared/ui-system/agent/` 的 AgentFeature / Workbench 已有 skills、MCP、memory、contracts、tasks 等 dock。问题是「商店看包」与「装配启用」之间没有共享同一个包模型。
- 契约层已具备基础：`model/domain/agent/skill.proto`（`SkillManifest/SkillPackage/SkillFile/ReadSkillResource*`）、`capability.proto`（`CapabilityManifest/McpTransport/McpServerStatus/KnowledgeResource*/CapabilityApprovalPolicy/Readiness`）、`agent.proto`（`AgentHookDefinition/Rule/Matcher/Action/Run`、`AgentCommand*`）、`model/domain/runtime_plugin/runtime_plugin.proto`（`SkillPackage/SkillFile/NativeHookRequest/Decision`）。

结论：**主要缺口在原型的包模型与展示层，不在底层契约是否存在。** 设计应让原型包模型成为这些 proto 概念的「前端投影」，而不是另造一套长期 DTO。

---

## 2. 参考实现：AgentBox 的插件包事实

> 以下来自本地参考仓库 `gdpa-agent-box`，路径相对其根。只借鉴「包的信息结构与能力维度」，不搬运其 Go 实现，也不照搬与 Peers 边界不符的强制策略。

### 2.1 一个包 = 清单 + 六类载荷 + 声明式安装

权威结构 `internal/domain/plugin/manifest.go` 的 `PluginPackage`（L19-L66）同时接受 `.codex-plugin/plugin.json`（优先）与 `.claude-plugin/plugin.json`，归一化后包含：

- **身份**：`name`（kebab-case 规范 ID，非展示名）、`version`、`displayName`、`description`、`authors`、`homepage`、`license`、`keywords`；以及 `interface`（短/长描述、category、`capabilities[]`、`defaultPrompt[]`、brandColor、screenshots、developerName）。
- **Skills**：`skills/<name>/SKILL.md`；可在清单显式声明 `skills[]{name,path,description}`，`strict=false` 时扫描目录自动发现（`discoverSkills` L786-L822）。
- **Hooks**：内联 `hooks[]` 或 `hooks/hooks.json`（兼容 Claude settings.json 的 map 形状与旧 `hooks.codex.json`）。每组含 `event`、`toolSurface`、`matcher`、`intent(deny|observe)`、`groupTimeout`、`hooks[{type,command,timeout}]`；命令支持 `{pack_root}` 占位。
- **MCP Servers**：内联 `mcpServers` 或根 `.mcp.json`；传输仅 `stdio | http | sse`，分别需要 `command` 或 `url`，安装期校验拒绝「装了也拨不通」的死配置（`validateMCPProjection` L730-L770）。
- **Prompts / 斜杠命令**：`prompts[]` 或自动扫描 `commands/**/*.md`（文件名即命令名，支持嵌套）。
- **Config**：`config` + `configSchema`，支持安装种子与后续配置。
- **Permissions**：`permissions.grants[]` + `notes` 的扁平授权模型。
- **Install**：只允许声明式 `filesystem.copy` / `config.seed` / `mcp.register`；**任意 shell `commands` 在 v1 直接校验失败**（`validateManifest` L665-L667）。
- **Runtime 要求**：`runtime.supports[]`（codex/claude）与 `requires.hookCapabilities[]`。
- **溯源**：`provenance`、`metadata`、安装记录的 `origin / marketplace / git_sync / available_in / fingerprint / preflight_resolutions`。

知识包是另一条线：`internal/domain/knowledgepack/templates/plugin/` 用同一套 plugin 壳（`.codex-plugin/plugin.json` + `skills/` + `hooks/` + `.mcp.json`）包裹 `index.md / wiki / raw` 知识源，绑定到 Knowledge Test / Oncall / Agent。

### 2.2 能力是可计数、可校验、可查看的

- `internal/domain/plugin/installer.go` 的 `Sections{skill_count,hook_count,mcp_count,prompt_count,permissions,install}` 把包「装了什么」结构化为计数（`summarise` L936-L953）；`InstalledPackage` 记录来源、指纹、preflight 策略与 sections。
- Hook 的「事件 × 工具面 × 能否强制 deny」构成能力矩阵（`internal/domain/plugin/capability.go`），工具面分 `native/bridge/mcp/prompt/lifecycle/advisory`，强制策略分 S1 原生委托 > S2 bridge 拦截 > S3 shim 重定向 > S4 仅审计；无法强制的 deny 在 preflight 标记为 HookInert，不静默空转。
- 内建插件工具体系（`internal/tool/builtin/plugin_common.go` L128-L170）：`plugin_scan / plugin_package_query / plugin_view / plugin_toggle / plugin_install / plugin_uninstall / plugin_lint / plugin_doctor / plugin_config / plugin_sync / plugin_hook_dry_run / plugin_hook_replay / plugin_discover_global / plugin_import_global`。其中 `plugin_view`（`plugin_view.go`）返回 `Manager.Get(id, agent)` 的完整包视图。
- 前端 `web/src/components/HubPlugin.tsx` 的详情按 Tab 组织：`hubInfo / skillPackages / mcpServers / agentsMd / soulMd / systemPrompt / contracts / memories`，MCP 表展示 name/command/url/args/env/headers 与告警。注意：AgentBox 自己的前端也主要是**结构化分区**而非通用文件树；「看文件」在其 Agent 侧通过 `skill_view` 等带溯源的读取工具完成。

### 2.3 对 Peers 的启发（取舍）

值得借鉴：统一包模型、sections 计数、每条载荷的明细字段、安装前校验/ lint、结构化分区详情、来源与指纹。

不照搬：Hook 的 S1–S4 强制策略与跨 CLI 配置投影是 AgentBox 绑定 Claude/Codex 本地运行时的重机制；Peers 的 Hook 执行走自己的 `AgentHook*` proto 与 Host 审批，P0/P1 只展示与映射，不引入这套策略分类。

---

## 3. 设计目标与非目标

### 3.1 目标

1. **包事实单一真源**：商店详情、安装确认、Agent 装配共用同一个 `AgentPackage` 视图模型；卡片摘要只是它的投影。
2. **装前可核对**：用户在安装/植入前能看到全部载荷条目与正文，尤其是 Skill 正文、MCP 连接字段、Hook 规则、命令、权限。
3. **与既有契约对齐**：前端包模型字段能一一映射到 `skill.proto / capability.proto / agent.proto / runtime_plugin.proto`，为 P1 接真实 Host 留缝，不发明平行长期契约。
4. **原型可验证**：P0 在纯前端用内置包数据即可完整演示，不依赖 Rust/Go；数据结构按「将来由 Host 包扫描返回」设计，`MarketBridge` 增加只读包读取端口。
5. **视觉沿用北极星语法**：详情是浮层/抽屉里的分区，不新造控件体系；复用 peers-ui `Dialog/Tabs/Segmented/Tag/Tooltip` 与既有 SubBar/信息区块语言。

### 3.2 非目标（本期明确不做）

- 不做真实包下载、git 同步、签名校验、指纹计算与市场源接入（P2）。
- 不做 Hook 运行时拦截、MCP 拨号、Skill 真实执行（P1/P2 经 Host）。
- 不把 applet（可运行 UI 包）与 agent（能力组合包）合并成一类；维持 D-22 的 `applet | agent` 顶层两类。
- 不在原型实现通用代码编辑器；文件文本以只读、等宽、可复制方式呈现。
- 不做 AgentBox 的 soul.md / memories / contracts 运营态 Tab；这些属于 Agent 装配/工作台域，P1 打通时复用 Workbench 已有 dock。

---

## 4. 目标模型：Peers Agent 插件包

### 4.1 分层

```text
PluginManifest（清单/身份/权限/安装声明）
  ├─ Skill[]      技能条目 + SKILL.md 正文/资源
  ├─ McpServer[]  MCP 连接配置（transport/command/args/env 或 url/headers）
  ├─ Hook[]       事件规则（event/matcher/surface/action/intent）
  ├─ Command[]    斜杠命令 / prompt 模板（commands/*.md）
  ├─ Knowledge[]  知识/工作区条目（对齐 knowledge resource）
  ├─ ConfigSchema 配置项
  └─ PackageFile[] 包内文件树（路径/类型/大小/文本或二进制标记）
```

`AgentPackage` 是「清单 + 载荷 + 文件树 + README」的只读聚合；`sections` 是它的计数摘要，供卡片徽标与详情头部使用，取代现在临时的 `compositionCounts`。

### 4.2 前端视图模型（P0 原型，命名对齐 AgentBox 语义与 Peers proto）

```ts
// 建议落在 plugin-market/src/packageModel.ts，作为 bridge 端口的返回类型。
export type AgentPackageKind = 'agent'; // 与 MarketPlugin.category 对齐

export interface PackageManifest {
  id: string;                 // kebab-case，对应 MarketPlugin.id
  name: string;               // 展示名
  version: string;
  description: string;        // 长描述（README 摘要亦可）
  authors: string[];
  homepage?: string;
  license?: string;
  keywords?: string[];
  sourceFormat?: 'codex-plugin' | 'claude-plugin' | 'peers';
  runtimeSupports: string[];  // 如 desktop / mobile / codex / claude（原型只展示）
  category: 'agent';
  brandColor?: string;
  screenshots?: string[];
}

export interface PackageSkill {
  name: string;
  path: string;               // skills/<name>/SKILL.md
  description?: string;
  body: string;               // SKILL.md 正文（只读渲染）
  resources?: PackageFileRef[];
}

export interface PackageMcpServer {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  env?: Record<string, string>;      // 展示时对密钥类键做掩码
  url?: string;
  headers?: Record<string, string>; // 同上
  warnings?: string[];               // 如缺 command/url 的死配置提示
}

export interface PackageHook {
  event: string;              // SessionStart / PreToolUse ...
  matcher?: string;
  toolSurface?: 'native' | 'bridge' | 'mcp' | 'prompt' | 'lifecycle';
  intent: 'observe' | 'deny';
  commands: { command: string; timeoutSeconds?: number }[];
}

export interface PackageCommand {
  name: string;               // 斜杠命令名
  path: string;
  description?: string;
  body?: string;              // 命令模板正文
}

export interface PackageKnowledgeEntry {
  id: string;
  title: string;
  kind: 'knowledge' | 'workspace';
  detail: string;
  source?: string;
  meta?: string;
}

export interface PackagePermission { id: string; label: string; risk?: 'low' | 'medium' | 'high' }

export interface PackageFileNode {
  path: string;               // 相对包根，如 skills/web-research/SKILL.md
  type: 'file' | 'dir';
  size?: number;
  language?: string;          // md/json/sh/ts ...
  children?: PackageFileNode[];
  binary?: boolean;
}

export interface AgentPackage {
  manifest: PackageManifest;
  readme?: string;            // README.md 正文（markdown 渲染）
  skills: PackageSkill[];
  mcpServers: PackageMcpServer[];
  hooks: PackageHook[];
  commands: PackageCommand[];
  knowledge: PackageKnowledgeEntry[];
  permissions: PackagePermission[];
  configSchema?: Record<string, unknown>;
  files: PackageFileNode[];   // 完整文件树
  sections: { skillCount: number; hookCount: number; mcpCount: number; commandCount: number };
}
```

与旧 `AgentComponent` 的关系：保留 `composition` 作为**卡片层投影**（由 `AgentPackage` 派生：每个载荷映射成一个 chip），不再让卡片数据成为独立真源。这样 D-22 已合入的卡片/拖拽/Pin 不受影响。

### 4.3 密钥与安全呈现

MCP `env/headers` 中疑似密钥（键名含 `KEY/TOKEN/SECRET/PASSWORD`）在原型只显示掩码占位与「安装后由 Host 注入」，不展示真值；这与「No Secrets in Code」和 Host 持有凭证的边界一致。

---

## 5. 全包可见性信息架构

把现在的信息 Popover 升级为**右侧大抽屉或居中大 Dialog**（优先复用现有详情 Popover 的承载与 peers-ui `Dialog/Tabs`，避免新造外壳），宽度建议 `min(880px, 92vw)`，内部固定头 + 可滚动内容，符合「固定容器 + 内部滚动」。

详情头部：标识、名称、作者/版本/来源格式、长描述、能力计数 chips（技能 n · MCP n · 钩子 n · 命令 n）、主操作（植入/安装、已安装态、Pin）。

Tabs 与内容：

1. **概览**：README 渲染（markdown）+ 能力/权限摘要 + 系统要求 + 安装步骤 + 网络与安全说明（复用现有 `PluginDetails`）。
2. **技能 Skills**：列表 → 选中项展示 `SKILL.md` 正文与资源；空态明确「该包不含技能」。
3. **MCP**：表格/卡片列出每个 server 的 transport 与连接字段，密钥掩码，配置告警；空态说明。
4. **钩子与命令**：上半 Hooks（事件/matcher/intent/命令），下半斜杠命令（可看模板正文）。
5. **知识与工作区**：沿用现有 knowledge/workspace 组件数据，补充来源/检索方式。
6. **权限与安装**：权限分级列表 + 声明式安装动作（copy/seed/register）+ 网络/安全；明确「原型为模拟，落地由 Host 校验执行」。
7. **文件**：左侧文件树、右侧只读文本预览；目录可展开，文本按语言高亮或等宽展示，二进制标记不可预览。

交互与状态要求：Tab 切换不跳动、尺寸恒定；长内容内部滚动；文件树与技能选中状态在 Tab 间保持；窄宽（≤720px）退化为纵向堆叠且不横向溢出。视觉沿用北极星中性纸 + 松绿 accent，不引入第二套颜色。

---

## 6. 与现有契约、运行时、Agent 装配的映射

| 包模型字段 | Peers 既有契约 / 装配面 | P1 衔接 |
| --- | --- | --- |
| `skills[].body/resources` | `agent/skill.proto` `SkillManifest/SkillPackage/SkillFile/ReadSkillResource`；Workbench Skills dock | 包 Skill → 可安装/启用的 SkillPackage；`ReadSkillResource` 提供正文 |
| `mcpServers[]` | `capability.proto` `McpTransport/McpServerStatus/CapabilityManifest`；Agent 装配 MCP dock | 连接配置 → CapabilityManifest 绑定与就绪态 |
| `hooks[]` | `agent.proto` `AgentHookDefinition/Rule/Matcher/Action/Run`；`runtime_plugin.proto` `NativeHook*` | 包 Hook 定义 → AgentHook 选择/审批，执行走 Host |
| `commands[]` | `agent.proto` `AgentCommand*` | 斜杠命令 → AgentCommandCapability |
| `knowledge[]` | `capability.proto` `KnowledgeResource*`；Agent 知识 dock | 知识条目 → KnowledgeResource 绑定/检索 |
| `permissions[]` | `capability.proto` `CapabilityApprovalPolicy/Readiness` | 权限 → 审批策略与就绪度，而非纯文案 |
| `files` / `readme` | `runtime_plugin.proto` `SkillFile`、Host 只读文件读取端口 | 由 Host 包扫描返回文件树/正文，原型用本地数据 |

`MarketBridge` 增加只读端口（P0 用内置数据实现，P1 由 Rust gateway / Station 提供）：

```ts
describePackage(id: string): Promise<AgentPackage>;
readPackageFile(id: string, path: string): Promise<{ content: string; binary?: boolean }>;
```

市场 UI 不直接读文件系统或 Git，延续 `bridge.ts` 注释里的「Host owns install / fetch」边界。

---

## 7. 分期与验收

### P0 — 原型全包可见（本次设计评审通过后实施）

- 新增 `packageModel.ts` 类型与由 catalog 派生/补充的 `AgentPackage` 数据；至少 2 个 Agent 包做到「内容真实完整」：一个多 Skill + MCP + Hook + 命令的完整 Agent，一个纯知识包（对齐现有 `peers.knowledge-engineering`）。
- 详情升级为分 Tab 抽屉，实现 §5 全部 Tab 与文件树/正文预览、密钥掩码、空态、窄宽。
- 卡片与安装确认改为从 `AgentPackage.sections` 派生，不改变 D-22/D-23 已合入的卡片/Pin/拖拽行为与视觉。
- 验收：`tsc`（market + ui-system 本特性文件零错误）、`prototype-import-guard` 不新增违规；Playwright 覆盖「打开包→各 Tab→SKILL.md/MCP 字段/Hook/文件正文可见→文件树切换→密钥掩码→窄宽无横向溢出→零 console error」，证据截图入 `.local/reports/`；沿用真实数据，不做 mock API 造假链路（P0 数据是原型内置包夹具，明确标注）。

### P1 — 对齐契约并打通装配

- 定义 proto-first 的 `AgentPluginPackage` 契约（或在 `runtime_plugin`/`capability` 上扩展包清单视图），`model/build.sh` 生成。
- 包详情的「启用/植入」映射到 AgentFeature/Workbench 的 Skill/MCP/知识/契约启用与就绪态；市场与装配共享包 ID 与版本。
- 验收：契约生成干净；从市场植入后在装配 dock 看到同一批条目且状态一致；真实 Journey  FUNCTIONAL_PASS。

### P2 — Host 真实包生命周期

- Host（Rust/Station）实现包扫描、清单校验、sections/fingerprint、lint/preflight、只读文件读取；支持 git/marketplace 源与版本钉版（衔接 `applet-git-source.md`）。
- MCP 拨号、Hook 投影与审批、Skill 安装执行按既有 Agent 运行时落地；能力就绪/失败可见。
- 验收：真实源安装一个第三方格式包（`.codex-plugin`/`.claude-plugin`），校验拒绝非法 manifest/死 MCP；Acceptance 覆盖。

---

## 8. 关键取舍与待评审决策

1. **详情载体**：建议用 peers-ui `Dialog` 大抽屉/弹窗 + Tabs，而非新增独立路由页（原型单壳内更稳，且与现有 Popover/安装 Dialog 一致）。是否认可？
2. **文件树深度**：P0 只展示内置夹具的有限树（建议 ≤3 层、每包 ≤40 文件），正文只读；不做通用目录懒加载（留给 P2 Host 端口）。
3. **Hook 展示深度**：P0 展示规则与命令文本即可，不引入 AgentBox 的 S1–S4 强制策略词汇；是否需要在 P0 就标注「observe/deny」语义？（建议展示 intent 标签但不实现强制）
4. **数据来源**：P0 在内置 catalog 中为 Agent 补真实包内容夹具（含一段真实感的 SKILL.md/README），还是直接把 `gdpa-agent-box` 的模板/示例包转换为夹具？建议后者（转换其 knowledge-pack 模板与官方示例），避免杜撰能力。
5. **是否同步更新套件 oracle**：`north-star.suite.json` 的 `rail-buttons` 仍写死 6，#45 新增 Peer 后应为 7；这是独立的既有红项，建议另开小修，不混入本设计实现。

---

## 附录 A：AgentBox 能力矩阵与源码锚点（参考仓库相对路径）

| 能力维度 | AgentBox 事实 | 锚点 |
| --- | --- | --- |
| 统一清单/双格式 | `PluginPackage`，`.codex-plugin` 优先、回退 `.claude-plugin` | `internal/domain/plugin/manifest.go` L19-L66、L322-L447 |
| Skill 发现 | 显式声明或扫描 `skills/*/SKILL.md` | `internal/domain/plugin/manifest.go` L786-L847 |
| Hooks | 内联/hooks.json/legacy；事件×工具面×intent | `internal/domain/plugin/manifest.go` L140-L236、L924-L999 |
| MCP | stdio/http/sse + 安装期可达性校验 | `internal/domain/plugin/manifest.go` L724-L770、L1001-L1049 |
| 命令/Prompts | `prompts[]` 或 `commands/*.md` 扫描 | `internal/domain/plugin/manifest.go` L267-L272、L1080-L1121 |
| 权限/安装 | grants；仅声明式安装，拒绝 shell commands | `internal/domain/plugin/manifest.go` L274-L300、L657-L674 |
| Sections 计数 | skill/hook/mcp/prompt/permissions/install | `internal/domain/plugin/installer.go` L147-L155、L936-L953 |
| 安装记录/溯源 | origin/marketplace/git_sync/fingerprint/preflight | `internal/domain/plugin/installer.go` L121-L145 |
| Hook 能力矩阵/策略 | ToolSurface、S1-S4、HookInert | `internal/domain/plugin/capability.go` L14-L97 |
| 生命周期工具 | scan/query/view/toggle/install/uninstall/lint/doctor/config/sync/... | `internal/tool/builtin/plugin_common.go` L128-L170、`plugin_view.go` |
| 知识包模板 | plugin 壳 + index/wiki/raw + skills/hooks/mcp | `internal/domain/knowledgepack/templates/plugin/` |
| 前端分区详情 | skillPackages/mcpServers/agentsMd/soulMd/systemPrompt/contracts/memories | `web/src/components/HubPlugin.tsx` L4397-L4788 |

## 附录 B：Peers 现状锚点（仓库相对路径）

| 主题 | 位置 |
| --- | --- |
| 扁平 Agent 摘要模型 | `packages/prototypes/desktop/features/plugin-market/src/bridge.ts` L44-L87 |
| 内置 Agent 数据 | `packages/prototypes/desktop/features/plugin-market/src/catalog.ts` L312 起 |
| 卡片/详情/安装渲染 | `packages/prototypes/desktop/features/plugin-market/src/Market.tsx` L30-L130、L383-L540 |
| 已合入的 Pin/铺满/拖拽 | `.../plugin-market/src/railPins.ts`、`packages/prototypes/shared/ui-system/RailPins.tsx` |
| Skill 契约 | `model/domain/agent/skill.proto` |
| 能力/MCP/知识/审批契约 | `model/domain/agent/capability.proto` |
| Agent/Hook/Command 契约 | `model/domain/agent/agent.proto` |
| 运行时插件/SkillFile/NativeHook | `model/domain/runtime_plugin/runtime_plugin.proto` |
| 既有包分发 taxonomy（applet/skill/agent/mcp/provider） | `docs/architecture/platform/applet-runtime/applet-git-source.md` |
| 商店分类与本批决策 | `docs/architecture/platform/applet-runtime/decisions.md` D-22/D-23 |
