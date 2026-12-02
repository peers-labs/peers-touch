import type { Extension } from './capabilities';
import { exampleManifest } from './plugins';
import { mcpConfig } from './mcp';

export const discoveryCatalog: Extension[] = [
  { id: 'discover-agenda', name: '活动安排', kind: 'Skill', enabled: true, revision: 1, config: '活动时长改为 90 分钟。',
    skill: { document: '---\nname: agenda-helper\ndescription: 整理读书会活动安排\n---\n\n活动时长改为 90 分钟。',
      version: '1.0.0', source: '原型示例目录 / agenda-helper', scope: 'personal', root: '', trigger: 'explicit', keywords: '',
      resources: [{ path: 'agenda.txt', text: '保留人数、预算、时长与资料来源。' }] } },
  { id: 'discover-budget', name: '预算核对', kind: 'Plugin', enabled: true, revision: 1, config: '核对预算与明细',
    plugin: { sourceKind: 'package', source: '@example/budget-helper', version: '1.0.0', manifest: JSON.stringify(exampleManifest, null, 2),
      granted: [], status: 'installed', catalog: [], fixture: 'ready' } },
  { id: 'discover-docs', name: '资料服务', kind: 'MCP', enabled: true, revision: 1, config: 'https://example.invalid/mcp',
    mcp: mcpConfig({ id: 'discover-docs', name: '资料服务', kind: 'MCP', enabled: true, config: 'https://example.invalid/mcp' }) },
];
export type DiscoveryState = { query: string; kind: string; fixture: 'ready' | 'offline'; problem?: string; receipts: string[] };
export const initialDiscovery = (): DiscoveryState => ({ query: '', kind: '', fixture: 'ready', receipts: [] });
export type VoiceConfig = { enabled: boolean; model: 'authorized' | 'unavailable'; language: 'zh-CN' | 'en';
  permission: 'ask' | 'granted' | 'denied'; fixture: 'ready' | 'network' };
export const initialVoice = (): VoiceConfig => ({ enabled: false, model: 'authorized', language: 'zh-CN', permission: 'ask', fixture: 'ready' });
export type VoiceDraft = { status: 'recording' | 'ready' | 'failed' | 'interrupted'; spoken: string; transcript: string; problem?: string; config: VoiceConfig; adopted?: boolean };
export function voiceProblem(v: VoiceConfig): string | undefined {
  return !v.enabled ? '先在 Settings → AI → 语音输入启用。' : v.model === 'unavailable'
    ? '语音模型未获授权，选择可用语音模型；Provider 接入由 Dashboard 管理。'
      : v.permission !== 'granted' ? '在语音设置中允许麦克风演练后开始。真实采集需设备权限与 HTTPS。' : undefined;
}
