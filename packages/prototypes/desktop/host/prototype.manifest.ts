import type { PrototypeManifest } from '../../portal/src/registry/types';

// The desktop site host is the same North Star DesignDirections surface used
// by Frontend Eles → 桌面原型 (single source of truth). The legacy foreign-stack
// desktop-shell was removed after migrating the market and shared surfaces.
const manifest = {
  id: 'desktop',
  title: 'Desktop',
  site: 'desktop',
  host: 'desktop',
  kind: 'shell',
  // UEA-D19~D22 slice is complete with unit + headless evidence and awaits
  // owner review; the broader shell remains a candidate, not production.
  status: 'pending-review',
  module: 'desktop-host',
  path: 'packages/prototypes/shared/ui-system/',
  docs: 'docs/architecture/platform/client/ui-system/README.md',
  description: 'North Star desktop host: moments / chat / agent / plugin market / settings on peers-ui primitives.',
  order: 10,
  previewExport: 'DesignDirections',
  entry: () => import('../../shared/ui-system/DesignDirections'),
} satisfies PrototypeManifest;

export default manifest;
