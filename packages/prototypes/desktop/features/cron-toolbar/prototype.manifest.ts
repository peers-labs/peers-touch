import type { PrototypeManifest } from '../../../portal/src/registry/types';

export default {
  id: 'cron-toolbar',
  title: 'Cron 工具栏',
  site: 'desktop',
  host: 'desktop',
  kind: 'feature',
  status: 'drafting',
  module: 'agent',
  path: 'packages/prototypes/desktop/features/cron-toolbar/',
  docs: 'docs/client/desktop/cron-toolbar-contract.md',
  description: 'Cron 局部搜索与图标新增的共享工具栏；任务与创建使用本地示例。',
  order: 25,
  previewExport: 'CronToolbarDemo',
  entry: () => import('../../../shared/ui-system/agent/settings/CronToolbarDemo'),
} satisfies PrototypeManifest;
