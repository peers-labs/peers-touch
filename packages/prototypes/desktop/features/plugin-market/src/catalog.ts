import type { AgentComposition, MarketPlugin, PluginNetworkInfo } from './bridge';

// The market implementer's catalogue payload. In production this is returned
// through the Host proxy from the configured source (Git repo `apps/` +
// `agent-plugins/` tree or a catalog endpoint); the UI never fetches it directly.
//
// Federated model: there is deliberately NO global install count / popularity
// signal. Each source owns its catalogue and the Host surfaces the technical
// and trust facts a user needs before installing.
//
// D-22 taxonomy: exactly two top-level categories — `applet` (Lynx UI apps) and
// `agent` (composable AI bundles of skill/mcp/knowledge/workspace).

export interface SourceLogo {
  label: string;
  hue: number;
}

export interface MarketSource {
  id: string;
  name: string;
  url: string;
  kind: 'official' | 'community' | 'custom';
  trusted: boolean;
  /** Brand mark shown in the Host logo slot and About card; changes per source. */
  logo: SourceLogo;
}

export const OFFICIAL_SOURCE: MarketSource = {
  id: 'peers-plugins',
  name: 'peers-plugins',
  url: 'https://github.com/peers-labs/peers-plugins',
  kind: 'official',
  trusted: true,
  logo: { label: '店', hue: 152 },
};

export const COMMUNITY_SOURCE: MarketSource = {
  id: 'peers-community',
  name: 'peers-community',
  url: 'https://github.com/peers-labs/peers-community-plugins',
  kind: 'community',
  trusted: true,
  logo: { label: '社', hue: 208 },
};

export const DEFAULT_SOURCES: MarketSource[] = [OFFICIAL_SOURCE, COMMUNITY_SOURCE];

/** Deterministic brand mark for a user-added custom source. */
export function customSourceLogo(seed: string): SourceLogo {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const label = (seed.replace(/[^a-z0-9]/gi, '').charAt(0) || '源').toUpperCase();
  return { label, hue };
}

const APPLET_REQUIREMENTS = [
  'Peers Desktop 0.4 或更高版本（内置 Applet 运行时）',
  'Windows 10+ / macOS 12+ / Linux（x64、arm64）',
  '约 6 MB 可用磁盘（仅前端产物，安装时不构建）',
];

const APPLET_INSTALL_STEPS = [
  'Host 经 Host Proxy 从所选源拉取 frontend-release 产物',
  '校验 release.json、全文件 SHA-256 与源签名',
  '物化到本机并写入 records.json，注册后即可打开',
];

const APPLET_SECURITY = [
  '网络只经 Host Proxy，插件不接触原始 URL 或密钥',
  '按 manifest 最小授权，安装前逐项告知能力',
  'SHA-256 与源签名校验通过后才会注册',
];

const AGENT_REQUIREMENTS = [
  'Peers Desktop 0.4 或更高版本（内置 Agent 运行时）',
  '技能 / MCP / 知识组件按各自运行时注册，植入时不执行未知脚本',
  'MCP 进程类组件需要本机对应运行时（如 Node），缺失会给出明确提示',
];

const AGENT_INSTALL_STEPS = [
  'Host 经 Host Proxy 从所选源拉取 agent-plugins 产物',
  '校验 plugin.json、release.json、全文件 SHA-256 与源签名',
  '逐组件注册：技能入库、MCP 连接登记、知识入索引并绑定、写入 Agent 配置',
  '写入 records.json；植入后即可在 Agent 中选用，卸载时对称移除',
];

const AGENT_SECURITY = [
  '按组件 manifest 最小授权，MCP / 网络 / 脚本执行逐项确认',
  '知识包只读接入被授权的知识库，不枚举或读取授权目录之外的文件',
  '网络只经 Host Proxy，MCP/服务密钥由 Host 保管，不写入插件包',
];

const OFFLINE_NETWORK: PluginNetworkInfo = {
  required: false,
  detail: '完全本地运行，不发起网络请求，数据保存在本机。',
};

/**
 * Compact catalogue seed. The shared install/security/requirement baseline is
 * materialized into full `details`; only the genuinely per-plugin facts are
 * declared here (summary, network shape, extra requirements/security).
 */
interface PluginSeed {
  id: string;
  name: string;
  tagline: string;
  version: string;
  author: string;
  official: boolean;
  category: MarketPlugin['category'];
  /** Free-text sub-group, e.g. 效率 / 技能包 / 完整 Agent. */
  group: string;
  mark: { label: string; hue: number };
  permissions: MarketPlugin['permissions'];
  summary: string;
  composition?: AgentComposition;
  network?: PluginNetworkInfo;
  extraRequirements?: string[];
  extraSecurity?: string[];
  installSteps?: string[];
}

function toPlugin(seed: PluginSeed): MarketPlugin {
  const usesNetworkPermission = seed.permissions.some((p) => p.id === 'network');
  const network = seed.network
    ?? (usesNetworkPermission
      ? { required: true, detail: '运行时经 Host Proxy 访问网络，具体目标由 manifest 声明。' }
      : OFFLINE_NETWORK);
  const isAgent = seed.category === 'agent';
  return {
    id: seed.id,
    name: seed.name,
    tagline: seed.tagline,
    version: seed.version,
    author: seed.author,
    official: seed.official,
    category: seed.category,
    group: seed.group,
    mark: seed.mark,
    permissions: seed.permissions,
    composition: seed.composition,
    details: {
      summary: seed.summary,
      requirements: [
        ...(isAgent ? AGENT_REQUIREMENTS : APPLET_REQUIREMENTS),
        ...(seed.extraRequirements ?? []),
      ],
      installSteps: seed.installSteps ?? (isAgent ? AGENT_INSTALL_STEPS : APPLET_INSTALL_STEPS),
      network,
      security: [
        ...(isAgent ? AGENT_SECURITY : APPLET_SECURITY),
        ...(seed.extraSecurity ?? []),
      ],
    },
  };
}

const OFFICIAL_SEEDS: PluginSeed[] = [
  {
    id: 'peers.hello',
    name: 'Hello',
    tagline: '最小示例应用，验证插件安装与运行链路。',
    version: '0.1.0',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '示例',
    mark: { label: 'H', hue: 152 },
    permissions: [
      { id: 'storage', label: '本地存储（保存计数）' },
      { id: 'toast', label: '轻量提示' },
    ],
    summary: '官方最小示例，用来验证「安装 → 打开 → 交互 → 持久化」整条运行链路是否通畅。',
  },
  {
    id: 'peers.note',
    name: 'Note 笔记',
    tagline: '轻量笔记与草稿，支持重载后持久保留。',
    version: '0.1.0',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '效率',
    mark: { label: 'N', hue: 200 },
    permissions: [
      { id: 'storage', label: '本地存储（笔记内容）' },
      { id: 'network', label: '网络（自家 Station 同步）' },
    ],
    summary: '轻量 Markdown 笔记与草稿，内容本地持久化、重载不丢失；可选择性同步到你自己的 Station。',
    network: {
      required: false,
      detail: '默认离线；仅在启用 Station 同步时，经 Host Proxy 访问你的 Station。',
    },
  },
  {
    id: 'peers.atelier',
    name: 'Atelier 工作台',
    tagline: '复杂任务的三栏投影工作台与决策流。',
    version: '0.4.0',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '创作',
    mark: { label: 'A', hue: 262 },
    permissions: [
      { id: 'storage', label: '本地存储' },
      { id: 'network', label: '网络（Station 投影）' },
      { id: 'events', label: '事件订阅' },
    ],
    summary: '把复杂任务拆成三栏投影与可追踪的决策流，支持事件订阅，状态与 Station 保持一致。',
    network: { required: true, detail: '需要与 Station 通信以投影任务状态，请求经 Host Proxy。' },
  },
  {
    id: 'peers.web-search',
    name: '网页搜索',
    tagline: '为 Agent 提供免密钥的网页检索能力。',
    version: '0.2.1',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '工具',
    mark: { label: 'W', hue: 24 },
    permissions: [{ id: 'network', label: '网络（搜索请求）' }],
    summary: '为 Agent 提供网页检索能力。查询由 Host 代理转发，搜索服务密钥保存在 Host 侧，插件与界面都不持有。',
    network: { required: true, detail: '每次检索都需要网络，经 Host Proxy 访问搜索服务，插件本身不含密钥。' },
  },
  {
    id: 'peers.files',
    name: '文件柜',
    tagline: '按空间管理附件与导出，支持本地与 Station 双存储。',
    version: '0.3.2',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '效率',
    mark: { label: 'F', hue: 196 },
    permissions: [
      { id: 'storage', label: '本地存储' },
      { id: 'fs', label: '受限目录读写' },
    ],
    summary: '按空间管理附件与导出，支持本地与 Station 双存储；文件访问被限制在你明确授权的目录内。',
    network: { required: false, detail: '以本地文件管理为主；Station 双写时才经代理同步。' },
    extraRequirements: ['首次使用需授权一个工作目录，仅可访问该目录及其子项。'],
    extraSecurity: ['文件读写限定在授权目录，不枚举或访问目录之外的路径。'],
  },
  {
    id: 'peers.calendar',
    name: '日程',
    tagline: '轻量日历与提醒，和聊天里的时间约定联动。',
    version: '0.2.0',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '效率',
    mark: { label: 'C', hue: 350 },
    permissions: [
      { id: 'storage', label: '本地存储' },
      { id: 'notifications', label: '本地通知' },
    ],
    summary: '轻量日历与定时提醒，可读取聊天中的时间约定并联动，提醒通过本地通知送达。',
    extraSecurity: ['只发送本地通知，不读取其他应用或会话内容。'],
  },
  {
    id: 'peers.translate',
    name: '翻译',
    tagline: '划词与整段翻译，走 Host 代理调用、不暴露密钥。',
    version: '0.1.7',
    author: 'Peers Touch',
    official: true,
    category: 'applet',
    group: '工具',
    mark: { label: 'T', hue: 210 },
    permissions: [{ id: 'network', label: '网络（代理翻译服务）' }],
    summary: '划词或整段翻译，统一经 Host Proxy 调用翻译服务，密钥留在 Host，不暴露给插件。',
    network: { required: true, detail: '翻译时经 Host Proxy 调用代理翻译服务。' },
  },
  {
    id: 'community.pomodoro',
    name: '番茄钟',
    tagline: '专注计时与统计，社区示例应用。',
    version: '1.3.0',
    author: 'lin',
    official: false,
    category: 'applet',
    group: '效率',
    mark: { label: 'P', hue: 8 },
    permissions: [{ id: 'storage', label: '本地存储（统计）' }],
    summary: '专注计时与统计的社区示例，所有计时与统计数据只保存在本机。',
  },
  {
    id: 'community.remote-cli',
    name: 'Remote CLI',
    tagline: '在桌面内连接远程命令行工作区。',
    version: '0.1.3',
    author: 'peers-community',
    official: false,
    category: 'applet',
    group: '开发',
    mark: { label: 'R', hue: 190 },
    permissions: [
      { id: 'network', label: '网络（远程连接）' },
      { id: 'process', label: '执行受限命令（需逐次确认）' },
    ],
    summary: '在桌面内连接远程命令行工作区并执行命令。属于高风险能力：每条命令都需你逐次确认，不会静默提权。',
    network: { required: true, detail: '需要连接你指定的远程工作区，连接与凭据由 Host 管理。' },
    extraRequirements: ['需要一台可达的远程主机，以及由 Host 保管的连接凭据。'],
    extraSecurity: ['命令执行属高危能力，默认逐条确认，不提供静默执行或提权。'],
  },

  // ---- Agent plugins (D-22): each is a composite of skill/mcp/knowledge/workspace ----
  {
    id: 'peers.skill-code-review',
    name: '代码审查技能',
    tagline: '只含 Skill：按仓库规范审查 diff 并给出可执行建议。',
    version: '0.3.0',
    author: 'Peers Touch',
    official: true,
    category: 'agent',
    group: '技能包',
    mark: { label: '审', hue: 210 },
    permissions: [{ id: 'skill.load', label: '载入审查技能到 Agent 上下文' }],
    summary: '一个纯 Skill 包：内置代码审查工作流与检查清单，读取当前 diff 后按仓库规范输出问题分级与修改建议；不含独立界面与外部服务。',
    composition: {
      components: [
        { kind: 'skill', id: 'code-review', title: '代码审查工作流', detail: '按仓库规范与风险分级审查 diff，产出可执行修改建议。', meta: 'SKILL.md' },
      ],
    },
  },
  {
    id: 'peers.mcp-github',
    name: 'GitHub MCP',
    tagline: '只含 MCP：连接 GitHub，读 issue / PR / 仓库。',
    version: '0.2.0',
    author: 'Peers Touch',
    official: true,
    category: 'agent',
    group: 'MCP',
    mark: { label: 'G', hue: 222 },
    permissions: [
      { id: 'mcp.connect', label: '注册并连接 GitHub MCP server' },
      { id: 'network', label: '网络（GitHub API，经 Host 代理）' },
    ],
    summary: '一个纯 MCP 包：声明标准 GitHub MCP server，植入后注册进 MCP 连接管理器；凭据由 Host 保管，Agent 可检索 issue、PR 与仓库内容。',
    composition: {
      components: [
        { kind: 'mcp', id: 'github', title: 'GitHub MCP server', detail: 'issue / PR / 仓库读写工具，按标准 MCP 协议暴露给 Agent。', meta: 'stdio · HTTP' },
      ],
    },
    network: { required: true, detail: 'MCP server 访问 GitHub API，凭据与请求由 Host 代理保管。' },
    extraSecurity: ['MCP server 为外部进程/连接，首次植入需逐项确认其工具与网络范围。'],
  },
  {
    id: 'peers.knowledge-engineering',
    name: '工程规范知识包',
    tagline: '只含知识：架构 / 编码 / 评审规范，供 Agent 检索引用。',
    version: '1.0.0',
    author: 'Peers Touch',
    official: true,
    category: 'agent',
    group: '知识包',
    mark: { label: '知', hue: 152 },
    permissions: [{ id: 'knowledge.read', label: '将规范语料索引进知识库并绑定' }],
    summary: '一个纯知识包：把团队架构、编码与评审规范构建为可检索语料，植入后进入 knowledge-rag 并绑定到 Agent，回答时引用具体条款，而非把全文塞进上下文。',
    composition: {
      components: [
        { kind: 'knowledge', id: 'engineering-standards', title: '工程规范语料', detail: '架构 / 编码 / 评审规范，分块与向量索引，支持来源回溯。', meta: '知识清单 · 向量索引' },
      ],
    },
    network: OFFLINE_NETWORK,
  },
  {
    id: 'peers.agent-research',
    name: '研究助手 Agent',
    tagline: '完整 Agent：技能 + MCP + 知识 + 工作区配置。',
    version: '0.5.0',
    author: 'Peers Touch',
    official: true,
    category: 'agent',
    group: '完整 Agent',
    mark: { label: '研', hue: 262 },
    permissions: [
      { id: 'skill.load', label: '载入研究与核验技能' },
      { id: 'mcp.connect', label: '注册搜索 / 浏览器 MCP' },
      { id: 'knowledge.read', label: '绑定行业资料知识库' },
      { id: 'agent.config', label: '写入研究助手工作区配置' },
      { id: 'network', label: '网络（检索与来源核验，经 Host 代理）' },
    ],
    summary: '一个完整 Agent 插件示例：开发者把研究流程技能、搜索/浏览器 MCP、行业资料知识包与研究助手工作区配置打包在一起。植入即完成全部组件注册，Agent 立刻具备检索、核验、引用能力。',
    composition: {
      components: [
        { kind: 'skill', id: 'research-flow', title: '研究与来源核验技能', detail: '拆解问题、多源检索、交叉核验与引用组织的工作流。', meta: 'SKILL.md' },
        { kind: 'mcp', id: 'web-search', title: '搜索 MCP', detail: '免密钥网页检索，密钥由 Host 代理持有。', meta: 'stdio' },
        { kind: 'mcp', id: 'browser', title: '浏览器 MCP', detail: '打开并读取指定页面，用于来源核验。', meta: 'http' },
        { kind: 'knowledge', id: 'industry-library', title: '行业资料库', detail: '行业报告与内部资料，索引后按主题检索。', meta: '向量索引' },
        { kind: 'workspace', id: 'research-workspace', title: '研究助手工作区', detail: '人设、模型引用、工具白名单与输出布局。', meta: 'agent.json' },
      ],
    },
    network: { required: true, detail: '检索与页面核验需要网络，统一经 Host Proxy，密钥不下发。' },
  },
  {
    id: 'peers.agent-support',
    name: '知识客服 Agent',
    tagline: '知识 + 工作区：基于产品知识库回答并转人工。',
    version: '0.2.4',
    author: 'Peers Touch',
    official: true,
    category: 'agent',
    group: '完整 Agent',
    mark: { label: '服', hue: 196 },
    permissions: [
      { id: 'knowledge.read', label: '绑定产品帮助知识库' },
      { id: 'agent.config', label: '写入客服 Agent 工作区配置' },
    ],
    summary: '由知识包与工作区配置组成的轻量 Agent：基于产品帮助库作答、给出引用，命中不确定问题时按配置转人工；不含 MCP 与可执行脚本。',
    composition: {
      components: [
        { kind: 'knowledge', id: 'product-help', title: '产品帮助知识库', detail: '功能说明、FAQ 与排障文档，带版本与来源。', meta: '知识清单' },
        { kind: 'workspace', id: 'support-workspace', title: '客服工作区', detail: '回答口径、转人工阈值与工具白名单。', meta: 'agent.json' },
      ],
    },
    network: OFFLINE_NETWORK,
  },
];

const COMMUNITY_SEEDS: PluginSeed[] = [
  {
    id: 'community.kanban',
    name: '看板',
    tagline: '极简看板，卡片拖拽与本地持久化。',
    version: '0.9.1',
    author: 'makepeers',
    official: false,
    category: 'applet',
    group: '效率',
    mark: { label: 'K', hue: 265 },
    permissions: [{ id: 'storage', label: '本地存储' }],
    summary: '极简看板式任务管理，卡片可拖拽，布局与内容本地持久化；无账号、无服务端。',
  },
  {
    id: 'community.markdown',
    name: 'Markdown 编辑器',
    tagline: '实时预览的 Markdown 写作与导出。',
    version: '1.1.0',
    author: 'wen',
    official: false,
    category: 'applet',
    group: '创作',
    mark: { label: 'M', hue: 145 },
    permissions: [{ id: 'storage', label: '本地存储' }],
    summary: '带实时预览的 Markdown 编辑器，支持写作与导出，文档保存在本地。',
  },
  {
    id: 'community.tabs',
    name: '标签笔记',
    tagline: '双向链接与标签组织的本地知识库。',
    version: '0.4.4',
    author: 'peers-community',
    official: false,
    category: 'applet',
    group: '效率',
    mark: { label: 'B', hue: 32 },
    permissions: [
      { id: 'storage', label: '本地存储' },
      { id: 'network', label: '网络（可选同步）' },
    ],
    summary: '用双向链接与标签组织笔记的本地知识库，可选择同步到自己的 Station。',
    network: { required: false, detail: '默认完全离线；可选的 Station 同步经 Host Proxy。' },
  },
  {
    id: 'community.skill-writing',
    name: '写作润色技能',
    tagline: '只含 Skill：多风格润色、改写与语气校准。',
    version: '0.2.1',
    author: 'lin',
    official: false,
    category: 'agent',
    group: '技能包',
    mark: { label: '写', hue: 38 },
    permissions: [{ id: 'skill.load', label: '载入写作润色技能' }],
    summary: '社区纯技能包：提供多风格润色、缩写扩写与语气校准流程，直接在 Agent 对话中生效。',
    composition: {
      components: [
        { kind: 'skill', id: 'writing-polish', title: '写作润色', detail: '按目标场景调整结构、语气与可读性。', meta: 'SKILL.md' },
      ],
    },
  },
  {
    id: 'community.agent-pkm',
    name: '个人知识管理 Agent',
    tagline: '知识 + 技能 + 工作区：收集、关联与复习。',
    version: '0.6.0',
    author: 'makepeers',
    official: false,
    category: 'agent',
    group: '完整 Agent',
    mark: { label: 'P', hue: 285 },
    permissions: [
      { id: 'skill.load', label: '载入笔记整理技能' },
      { id: 'knowledge.read', label: '绑定个人知识库' },
      { id: 'agent.config', label: '写入 PKM 工作区配置' },
    ],
    summary: '社区复合 Agent：笔记整理技能 + 个人知识包 + 复习工作区配置，帮助收集碎片、建立关联并安排复习。',
    composition: {
      components: [
        { kind: 'skill', id: 'note-organize', title: '笔记整理技能', detail: '提炼要点、补双链、生成标签。', meta: 'SKILL.md' },
        { kind: 'knowledge', id: 'pkm-library', title: '个人知识库', detail: '笔记与资料的本地索引，支持语义检索。', meta: '向量索引' },
        { kind: 'workspace', id: 'pkm-workspace', title: 'PKM 工作区', detail: '复习节奏、关联规则与输出模板。', meta: 'agent.json' },
      ],
    },
    network: OFFLINE_NETWORK,
  },
];

// Mock proxied catalogs keyed by source id. A custom source is simulated with a
// small generic set so add/switch is tangible; production reads the real source.
export function catalogForSource(sourceId: string): MarketPlugin[] {
  if (sourceId === COMMUNITY_SOURCE.id) return COMMUNITY_SEEDS.map(toPlugin);
  if (sourceId === OFFICIAL_SOURCE.id) return OFFICIAL_SEEDS.map(toPlugin);
  // Custom source: derive a deterministic entry from its id.
  return [
    toPlugin({
      id: `${sourceId}.panel`,
      name: '源示例面板',
      tagline: '来自自定义源的示例应用，用于验证新增源与代理加载。',
      version: '0.1.0',
      author: sourceId,
      official: false,
      category: 'applet',
      group: '自定义',
      mark: { label: 'C', hue: 160 },
      permissions: [{ id: 'storage', label: '本地存储' }],
      summary: '来自你新增源的示例面板，用来验证自定义源的代理加载、校验与安装闭环。',
    }),
  ];
}

// Resolve an installed id to its catalogue metadata across every registered
// source (official / community / custom). The Apps launcher uses this to
// render installed apps without owning source state.
export function findPluginById(id: string, sources: readonly MarketSource[]): MarketPlugin | undefined {
  for (const source of sources) {
    const hit = catalogForSource(source.id).find((plugin) => plugin.id === id);
    if (hit) return hit;
  }
  return undefined;
}

export const KIND_TABS = [
  { id: 'applet', label: '应用', available: true },
  { id: 'agent', label: 'Agent 插件', available: true },
] as const;

export type KindTabId = (typeof KIND_TABS)[number]['id'];
