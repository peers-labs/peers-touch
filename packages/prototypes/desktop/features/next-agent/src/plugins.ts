import type { Extension, PluginConfig, PluginManifest, PluginPermission, PluginTool } from './capabilities';

export const pluginPermissions: PluginPermission[] = ['read', 'write', 'shell', 'network'];
export const exampleManifest: PluginManifest = {
  name: 'budget-helper', version: '1.0.0', permissions: ['read'],
  tools: [{ kind: 'tool', name: 'budget_check', description: '核对示例预算与明细', schema: '{"budget":300,"costs":[120,80]}', handler: 'budget', permission: 'read' },
    { kind: 'tool', name: 'sum_costs', description: '求和并返回明细', schema: '{"values":[120,80]}', handler: 'sum', permission: 'read' }],
};
export function pluginConfig(e: Extension): PluginConfig {
  return e.plugin ?? { sourceKind: 'package', source: '@example/budget-helper', version: '1.0.0',
    manifest: JSON.stringify(exampleManifest, null, 2), granted: [], status: 'installed', catalog: [], fixture: 'ready' };
}
export function parseManifest(text: string): PluginManifest | undefined {
  try {
    const m = JSON.parse(text);
    if (!m || typeof m.name !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(m.name)
      || typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)
      || !Array.isArray(m.permissions) || !m.permissions.every((p: unknown) => pluginPermissions.includes(p as PluginPermission))
      || !Array.isArray(m.tools) || !m.tools.length || m.tools.length > 20) return;
    const names = new Set<string>();
    for (const item of m.tools) {
      if (item.kind !== 'tool' || typeof item.name !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(item.name) || names.has(item.name)
        || typeof item.description !== 'string' || typeof item.schema !== 'string' || !['sum', 'budget'].includes(item.handler)
        || !m.permissions.includes(item.permission)) return;
      const args = JSON.parse(item.schema);
      if (!args || Array.isArray(args) || typeof args !== 'object') return;
      names.add(item.name);
    }
    return m as PluginManifest;
  } catch { return; }
}
export function pluginProblem(c: PluginConfig): string | undefined {
  if (c.sourceKind === 'local' && (!c.source.startsWith('/') || c.source.split('/').includes('..'))) return '本地来源需为绝对目录，不包含 ..。';
  if (c.sourceKind === 'package' && !/^(@[a-z0-9_-]+\/)?[a-z0-9_.-]+$/i.test(c.source)) return '填写包名；版本在版本锁定中单独指定。';
  if (c.sourceKind === 'git') {
    try { const u = new URL(c.source); if (u.protocol !== 'https:') return 'Git 来源使用完整 HTTPS 仓库地址。'; }
    catch { return 'Git 来源使用完整 HTTPS 仓库地址。'; }
    if (!/^[a-f0-9]{40}$/i.test(c.version)) return 'Git 版本锁定需为 40 位 commit，避免分支变化导致加载内容改变。';
  } else if (!/^\d+\.\d+\.\d+$/.test(c.version)) return '锁定具体版本，如 1.0.0；不使用 latest 或范围。';
  const manifest = parseManifest(c.manifest);
  if (!manifest) return 'Manifest 需包含名称、版本、权限与工具。原型工具 handler 支持 sum / budget；schema 是 JSON 对象文本，工具名称需唯一。';
  if (c.sourceKind !== 'git' && manifest.version !== c.version) return 'Manifest 版本与锁定版本不一致。';
  if (c.granted.some(p => !manifest.permissions.includes(p))) return '已授予权限超出 Manifest 声明，需重新核对。';
  return undefined;
}
export function activatePlugin(c: PluginConfig): PluginConfig {
  const fingerprint = `${c.sourceKind}:${c.source}@${c.version}:${c.manifest}`;
  const problem = pluginProblem(c);
  if (problem || c.fixture === 'activation-error') return { ...c, fingerprint, status: 'failed', catalog: [],
    problem: problem ?? '插件初始化失败（模拟）。贡献项已清理；修复来源或版本后显式重载，不会自动反复安装。' };
  return { ...c, fingerprint, status: 'active', catalog: structuredClone(parseManifest(c.manifest)!.tools), problem: undefined };
}
export function pluginConnectionProblem(e: Extension): string | undefined {
  const c = pluginConfig(e);
  return !e.enabled ? '插件已停用。' : c.status !== 'active' ? c.problem ?? '插件已保存，尚未激活。到 Settings → AI → Plugins 激活。' : undefined;
}
export function pluginResult(c: PluginConfig, item: PluginTool, text: string): { result?: string; error?: string } {
  if (!c.granted.includes(item.permission)) return { error: `插件工具需要 ${item.permission} 权限。请先核对并授予 Manifest 声明的权限；未执行。` };
  if (c.fixture === 'tool-error') return { error: 'Plugin tool_error（模拟）。插件保持激活，参数和失败记录保留。' };
  try {
    const args = JSON.parse(text);
    const values = item.handler === 'sum' ? args.values : args.costs;
    if (!Array.isArray(values) || !values.length || !values.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0))
      return { error: `${item.handler === 'sum' ? 'values' : 'costs'} 需为非空非负有限数字数组。` };
    const sum = values.reduce((a, b) => a + b, 0);
    if (item.handler === 'sum') return { result: JSON.stringify({ values, sum, pluginVersion: parseManifest(c.manifest)?.version, simulation: true }, null, 2) };
    if (typeof args.budget !== 'number' || !Number.isFinite(args.budget) || args.budget < 0) return { error: 'budget 需为非负有限数字。' };
    return { result: `预算：${args.budget} 元\n费用：${sum} 元\n结余：${args.budget - sum} 元\n${sum <= args.budget ? '预算内' : '超过预算'}\n版本：${c.version}（Plugin 工具模拟）` };
  } catch { return { error: '参数需为有效 JSON 对象，原参数保留。' }; }
}
