import type { PrototypeManifest } from '../../../portal/src/registry/types';

// Feature prototype: the plugin market is an independent Vite process (port
// 3410) injected into the desktop shell via iframe + postMessage. It is not a
// standalone Portal card; the shell owns the visible entry.
const manifest = {
  id: 'plugin-market',
  title: '插件市场（注入原型）',
  site: 'desktop',
  host: 'desktop',
  kind: 'feature',
  status: 'drafting',
  module: 'plugin-market',
  path: 'packages/prototypes/desktop/features/plugin-market/',
  description: '插件市场 UI；既可独立运行，也作为进程内模块被 Desktop Shell 注入，验证 装商店→逛市场→装插件 流程。',
  order: 90,
  hidden: true,
  previewExport: 'PluginMarket',
  entry: () => import('./src/Market'),
} satisfies PrototypeManifest;

export default manifest;
