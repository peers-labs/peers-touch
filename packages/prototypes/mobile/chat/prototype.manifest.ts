import type { PrototypeManifest } from '../../portal/src/registry/types';

const manifest = {
  id: 'mobile-chat',
  title: 'Mobile Product',
  site: 'mobile',
  host: 'mobile',
  kind: 'shell',
  status: 'drafting',
  module: 'mobile-product',
  path: 'packages/prototypes/mobile/chat/',
  docs: 'docs/architecture/platform/client/mobile/prototype/README.md',
  description: 'Mobile messages / moments / Agent / me. Chat composer follows the current Mobile control order and input-panel states; Agent includes directory, conversations, decisions, materials, profiles and artifacts. Native parity and Agent wiring remain unproven.',
  order: 10,
  previewExport: 'MobilePrototype',
  entry: () => import('./src/MobilePrototype'),
} satisfies PrototypeManifest;

export default manifest;
