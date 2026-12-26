import type { PrototypeManifest } from '../../../portal/src/registry/types';

const manifest: PrototypeManifest = {
  id: 'peers-dashboard-applet-injection',
  title: 'Peers Dashboard 标准插件注入',
  site: 'desktop',
  host: 'desktop',
  kind: 'applet',
  status: 'drafting',
  // Not a gallery card: the visible entry is the desktop shell "应用" rail
  // (DesignDirections → MarketPane), which mounts DashboardAppletRuntime in
  // the canonical AppRunView slot. This manifest only keeps the standalone
  // /applet-inject.html debug route reachable via deep link.
  hidden: true,
  module: 'desktop/applets/peers-dashboard/AppletInjectionFrame.tsx',
  path: 'desktop/applets/peers-dashboard/applet-inject.html',
  description:
    '原型宿主通过标准 peers-touch.applet.bridge 注入官方 peers.dashboard Lynx bundle；正式入口在桌面壳「应用」槽位内（MarketPane/AppRunView），本页仅作无壳深链调试。',
  order: 900,
  previewExport: 'default',
  entry: () => import('./AppletInjectionFrame'),
};

export default manifest;
