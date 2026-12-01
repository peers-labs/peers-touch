import type { PrototypeManifest } from '../../../portal/src/registry/types';

export default {
  id: 'next-agent',
  title: '下一版 Agent',
  site: 'desktop',
  host: 'desktop',
  kind: 'feature',
  status: 'drafting',
  module: 'agent',
  path: 'packages/prototypes/desktop/features/next-agent/',
  docs: 'docs/architecture/domains/agent/next-agent/prototype/README.md',
  description: '0.7 候选：逐项对照 OpenCode，贯通个人配置、绑定、会话与工具、成果版本、持续目标及发现/语音/定时的模拟使用；Dashboard 仅 Provider/Model。',
  hidden: true,
  previewExport: 'NextAgentWorkspace',
  entry: () => import('./src/NextAgentWorkspace'),
} satisfies PrototypeManifest;
