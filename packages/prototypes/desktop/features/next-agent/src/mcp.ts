import type { CatalogItem, Extension, McpConfig } from './capabilities';

export function mcpConfig(e: Extension): McpConfig {
  return e.mcp ?? { transport: 'http', location: 'station', url: e.config, command: 'npx',
    argv: '["-y", "@example/mcp-server"]', envRefs: '{"API_KEY":"secret:my-api-key"}',
    auth: 'none', credentialRef: '', timeoutMs: 30000, protocol: 'auto',
    status: 'disconnected', authorized: false, fixture: 'ready', catalog: [] };
}
export function mcpProblem(config: McpConfig): string | undefined {
  if (config.transport !== 'stdio') {
    try { const url = new URL(config.url); if (!['https:', 'http:'].includes(url.protocol)) return 'MCP URL 需为 HTTP 或 HTTPS。'; }
    catch { return 'MCP URL 需为完整的 HTTP 或 HTTPS 地址。'; }
  } else {
    if (!config.command.trim() || /[\n;&|]/.test(config.command)) return '填写单个 stdio 命令；参数使用 JSON argv，不使用 shell 拼接。';
    try { const argv = JSON.parse(config.argv); if (!Array.isArray(argv) || !argv.every(x => typeof x === 'string')) return 'argv 需为字符串数组。'; }
    catch { return 'argv 不是有效 JSON 字符串数组。'; }
  }
  try {
    const refs = JSON.parse(config.envRefs || '{}');
    if (!refs || Array.isArray(refs) || typeof refs !== 'object' || !Object.entries(refs).every(([key, value]) =>
      /^[A-Z_][A-Z0-9_]*$/.test(key) && typeof value === 'string' && /^(secret|env):[a-zA-Z0-9_.-]+$/.test(value)))
      return '环境变量使用 {"API_KEY":"secret:my-key"} 或 env:NAME 引用。';
  } catch { return '环境变量引用需为 JSON 对象。'; }
  if (config.auth === 'credential' && !/^(secret|env):[a-zA-Z0-9_.-]+$/.test(config.credentialRef)) return '凭据只填写 secret:名称 或 env:变量 的引用。';
  if (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 600000) return '超时需为 1000–600000 毫秒的整数。';
  return undefined;
}
export const mcpCatalog: CatalogItem[] = [
  { kind: 'tool', name: 'search_docs', description: '检索示例资料，返回可读出处', schema: '{"query":"读书会"}' },
  { kind: 'tool', name: 'calculate', description: '示例数字求和', schema: '{"values":[100,50]}' },
  { kind: 'resource', name: 'docs://club-guide', description: '示例读书会约定', schema: '{}' },
  { kind: 'prompt', name: 'summarize', description: '生成资料整理提示词，放入草稿后使用', schema: '{"topic":"读书会"}' },
];
export function probeMcp(config: McpConfig): McpConfig {
  const problem = mcpProblem(config);
  if (problem) return { ...config, status: 'error', problem, catalog: [] };
  if (config.fixture === 'offline' || config.fixture === 'timeout') return { ...config, status: 'error', catalog: [],
    problem: config.fixture === 'offline' ? `${config.location === 'device' ? '当前设备' : 'Station'} 无法连接（模拟）。恢复连接后重试。`
      : `连接超过 ${config.timeoutMs} ms（模拟）。核对服务、地址与超时后重连。` };
  if (config.auth === 'oauth' && !config.authorized) return { ...config, status: 'auth-required', problem: '需要完成 MCP OAuth 授权（模拟）。配置与草稿保留。', catalog: [] };
  return { ...config, status: 'connected', problem: undefined, catalog: structuredClone(mcpCatalog) };
}
export function mcpConnectionProblem(e: Extension): string | undefined {
  const config = mcpConfig(e);
  return !e.enabled ? '这个 MCP 已停用。' : config.status !== 'connected'
    ? config.problem ?? '尚未连接。到 Settings → AI → MCP 探测 / 授权后重试。' : undefined;
}
export function mcpResult(config: McpConfig, item: CatalogItem, argumentsText: string): { result?: string; error?: string } {
  let args: Record<string, unknown>;
  try { const value = JSON.parse(argumentsText); if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: '参数需为 JSON 对象，原参数保留。' }; args = value; }
  catch { return { error: '参数 JSON 无法解析，原参数保留。' }; }
  if (config.fixture === 'tool-error') return { error: 'MCP 服务返回 tool_error（模拟）。本次没有成功结果；可修复服务后原参数重试。' };
  if (item.name === 'search_docs') {
    if (typeof args.query !== 'string' || !args.query.trim()) return { error: 'search_docs 需要非空 query 字符串。' };
    return { result: `检索词：${args.query}\n来源：docs://club-guide\n人数：8\n预算：300 元\n时长：90 分钟\n每人带一本书，不准备幻灯片。\n这是 MCP 示例资料回执（模拟）。` };
  }
  if (item.name === 'calculate') {
    if (!Array.isArray(args.values) || !args.values.length || !args.values.every(v => typeof v === 'number' && Number.isFinite(v))) return { error: 'calculate 需要非空有限数字 values 数组。' };
    return { result: JSON.stringify({ values: args.values, sum: args.values.reduce((sum, value) => sum + value, 0), simulation: true }, null, 2) };
  }
  if (item.kind === 'resource') return { result: '来源：docs://club-guide\n人数：8\n预算：300 元\n时长：90 分钟\n场地：社区阅览室\n（MCP 资源读取模拟）' };
  if (typeof args.topic !== 'string' || !args.topic.trim()) return { error: 'summarize 需要非空 topic 字符串。' };
  return { result: `整理${args.topic}的资料，列出事实、建议与来源，并先问清缺少的条件。` };
}
