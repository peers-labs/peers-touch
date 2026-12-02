import type { Task } from './state';
import { prototypeId } from './identity';

// Actor-owned fixture data. No credentials, network connections or real engines.
export type ModelSelection = { providerId: string; modelId: string; variant?: string };
export type ModelRequest = { temperature?: number; topP?: number; maxOutputTokens: number };
export type ModelOption = {
  id: string; providerId: string; providerName: string; name: string; tools: boolean; images: boolean;
  context: number; output: number; temperature: boolean; variants: string[];
  readiness: 'ready' | 'offline' | 'unauthorized'; problem?: string; protocol: string;
};
export const defaultRequest: ModelRequest = { maxOutputTokens: 8192 };
export type ExtensionKind = 'Skill' | 'MCP' | 'Plugin' | 'Hooks';
export type SkillResource = { path: string; text: string };
export type SkillConfig = {
  document: string; source: string; version: string; scope: 'personal' | 'root'; root: string;
  trigger: 'explicit' | 'keywords'; keywords: string; resources: SkillResource[];
};
export type CatalogItem = { kind: 'tool' | 'resource' | 'prompt'; name: string; description: string; schema: string };
export type McpConfig = {
  transport: 'stdio' | 'http' | 'sse'; location: 'station' | 'device'; url: string;
  command: string; argv: string; envRefs: string; auth: 'none' | 'oauth' | 'credential'; credentialRef: string;
  timeoutMs: number; protocol: 'auto' | 'legacy' | 'modern';
  status: 'disconnected' | 'connected' | 'auth-required' | 'error'; authorized: boolean;
  fixture: 'ready' | 'offline' | 'timeout' | 'tool-error'; problem?: string; catalog: CatalogItem[];
};
export type PluginPermission = 'read' | 'write' | 'shell' | 'network';
export type PluginTool = CatalogItem & { kind: 'tool'; handler: 'sum' | 'budget'; permission: PluginPermission };
export type PluginManifest = { name: string; version: string; permissions: PluginPermission[]; tools: PluginTool[] };
export type PluginConfig = {
  sourceKind: 'local' | 'package' | 'git'; source: string; version: string; manifest: string;
  granted: PluginPermission[]; status: 'installed' | 'active' | 'failed'; catalog: PluginTool[];
  fixture: 'ready' | 'activation-error' | 'tool-error'; problem?: string; fingerprint?: string;
};
export type HookEvent = 'input.before' | 'tool.before' | 'tool.after' | 'tool.error' | 'result.before' | 'run.stop' | 'run.error';
export type HookConfig = {
  event: HookEvent; matcher: string; order: number; action: 'remind' | 'rule' | 'command';
  text: string; timeoutMs: number; failure: 'continue' | 'pause' | 'block';
  commandGranted: boolean; fixture: 'ready' | 'error' | 'timeout';
};
export type Extension = {
  id: string; name: string; kind: ExtensionKind; enabled: boolean; config: string; event?: string;
  revision?: number; skill?: SkillConfig; mcp?: McpConfig; plugin?: PluginConfig; hook?: HookConfig; history?: { revision: number; config: string; version?: string }[];
};
export type Knowledge = {
  id: string; name: string; text: string; source: string; revision: number; scope: 'personal' | 'root'; root: string;
  status: 'pending' | 'ready' | 'error'; problem?: string; fixture: 'ready' | 'index-error';
  readStatus?: 'ready' | 'too-large' | 'unsupported';
  history: { revision: number; text: string; source: string }[];
};
export type MemoryEntry = {
  id: string; text: string; status: 'candidate' | 'confirmed' | 'rejected' | 'forgotten'; revision: number;
  scope: 'personal' | 'agent' | 'root'; agentId: string; root: string; keywords: string;
  source: string; sourceTaskId?: string; sourceTurnId?: string; updatedAt: string;
  history: { revision: number; text: string; status: MemoryEntry['status'] }[];
};
export type AgentConfig = {
  id: string; name: string; purpose: string; soul: string; instructions: string; kind: Task['kind'];
  extensionIds: string[]; knowledgeIds: string[]; memoryEnabled: boolean; enabled: boolean; revision: number;
  mode: 'execute' | 'plan'; maxSteps: number;
};
export type AgentSnapshot = {
  id: string; name: string; revision: number; model: string; modelSelection: ModelSelection;
  modelSource: 'account' | 'topic'; soul: string; instructions: string;
  request: ModelRequest; requestSource: 'account' | 'topic';
  mode: AgentConfig['mode']; maxSteps: number;
  extensions: Extension[]; knowledgeIds: string[]; memoryEnabled: boolean;
  memories?: MemoryEntry[];
};
export const models: ModelOption[] = [
  { id: 'general', providerId: 'station-models', providerName: '我的 Station', name: '通用模型', tools: true, images: true,
    context: 128000, output: 16384, temperature: true, variants: ['标准', '深入思考'], readiness: 'ready', protocol: 'Responses' },
  { id: 'fast', providerId: 'station-models', providerName: '我的 Station', name: '快速模型', tools: true, images: false,
    context: 64000, output: 8192, temperature: true, variants: ['标准'], readiness: 'ready', protocol: 'Chat Completions' },
  { id: 'text', providerId: 'station-models', providerName: '我的 Station', name: '纯文本模型', tools: false, images: false,
    context: 32000, output: 4096, temperature: true, variants: ['标准'], readiness: 'ready', protocol: 'Chat Completions' },
  { id: 'general', providerId: 'anthropic-demo', providerName: 'Anthropic 接入示例', name: '推理与视觉模型', tools: true, images: true,
    context: 200000, output: 32768, temperature: false, variants: ['标准', '深入思考'], readiness: 'ready', protocol: 'Messages' },
  { id: 'local', providerId: 'ollama-demo', providerName: '本机模型接入示例', name: '本机代码模型', tools: true, images: false,
    context: 32000, output: 4096, temperature: true, variants: ['标准'], readiness: 'offline', problem: '模型所在设备未连接。请在 Dashboard 检查 Provider，再刷新授权目录。', protocol: 'Chat Completions' },
  { id: 'restricted', providerId: 'restricted-demo', providerName: '受限接入示例', name: '需要授权的模型', tools: true, images: true,
    context: 128000, output: 16384, temperature: false, variants: ['标准'], readiness: 'unauthorized', problem: '当前账户没有这个模型的使用授权。请由 Dashboard 管理者授予访问。', protocol: 'Responses' },
];
export function modelKey(selection: ModelSelection | ModelOption): string {
  return `${selection.providerId}/${'modelId' in selection ? selection.modelId : selection.id}`;
}
export function modelSelection(id: string): ModelSelection {
  const option = models.find(m => modelKey(m) === id) ?? models.find(m => m.id === id);
  return option ? { providerId: option.providerId, modelId: option.id } : { providerId: '', modelId: id };
}
export function findModel(selection: ModelSelection): ModelOption | undefined {
  return models.find(m => m.id === selection.modelId && m.providerId === selection.providerId);
}
export function modelProblemFor(kind: Task['kind'], selection: ModelSelection): string | undefined {
  const model = findModel(selection);
  if (!model) return '本任务模型已不可用，请选择可用模型；草稿仍保留。';
  if (model.readiness !== 'ready') return model.problem;
  if (selection.variant && !model.variants.includes(selection.variant)) return '这个推理方式不再可用，请重新选择；草稿保留。';
  if (kind === 'code' && !model.tools) return '本任务需要工具调用，请在任务模型选择中换成支持工具的模型。';
  return undefined;
}
export function requestProblem(request: ModelRequest, model?: ModelOption): string | undefined {
  if (!Number.isInteger(request.maxOutputTokens) || request.maxOutputTokens < 256 || request.maxOutputTokens > (model?.output ?? 32768))
    return `最大输出需为 256–${model?.output ?? 32768} 之间的整数。`;
  if (request.temperature !== undefined && (!Number.isFinite(request.temperature) || request.temperature < 0 || request.temperature > 2))
    return '随机程度需在 0–2 之间；留空使用模型默认。';
  if (request.topP !== undefined && (!Number.isFinite(request.topP) || request.topP <= 0 || request.topP > 1))
    return '采样范围需大于 0 且不超过 1；留空使用模型默认。';
  return undefined;
}
export const extensionLabels: Record<ExtensionKind, string> = {
  Skill: '指令与资料', MCP: '工具与资源连接', Plugin: '可编程能力', Hooks: '生命周期规则',
};
export function createAgent(kind: Task['kind'] = 'general', id: string = prototypeId()): AgentConfig {
  return { id, name: '', purpose: '', soul: '', instructions: '', kind, extensionIds: [], knowledgeIds: [],
    memoryEnabled: true, enabled: true, revision: 1, mode: 'execute', maxSteps: 12 };
}
export function defaultCapabilities() {
  return {
    agents: ([
      ['daily', '日常助手', '问答与日常事务', 'general'],
      ['writing', '资料整理', '从资料整理可核查的建议', 'writing'],
      ['code', '代码助手', '定位、修改与验证代码问题', 'code'],
    ] as const).map(([id, name, purpose, kind]) => ({ ...createAgent(kind, id), name, purpose })),
    extensions: [
      { id: 'source-skill', name: '来源整理', kind: 'Skill', enabled: true, config: '保留资料来源，区分事实与建议。' },
      { id: 'docs-mcp', name: '资料检索', kind: 'MCP', enabled: true, config: 'https://example.invalid/mcp' },
      { id: 'budget-plugin', name: '费用核算', kind: 'Plugin', enabled: true, config: '费用明细与预算核对' },
      { id: 'result-hook', name: '成果前提醒', kind: 'Hooks', enabled: true, config: '提醒用户核对来源与费用。', event: 'result.before' },
    ] satisfies Extension[],
    knowledge: [{ id: 'club-knowledge', name: '我的读书会约定', text: '人数：8\n预算：300 元\n时长：90 分钟\n每人带一本书，不准备幻灯片。',
      source: '我填写的约定', revision: 1, scope: 'personal', root: '', status: 'ready', fixture: 'ready', history: [] }] satisfies Knowledge[],
  };
}
export function agentProblem(agent: AgentConfig | undefined, extensions: Extension[]): string | undefined {
  if (!agent) return '助手已移除，请选择自己的另一个助手，草稿仍保留。';
  if (!agent.enabled) return '这个助手已停用，可以在 Agent Profile 启用，或另选一个助手。';
  if (!Number.isInteger(agent.maxSteps) || agent.maxSteps < 1 || agent.maxSteps > 100)
    return '步骤预算需为 1–100 之间的整数。';
  const missing = agent.extensionIds.find(id => !extensions.some(e => e.id === id));
  if (missing) return '绑定的能力已移除，请在 Agent Profile 重新核对绑定。';
  return undefined;
}
