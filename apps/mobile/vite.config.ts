import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  readSurfaceLedger, verifySurfaceAuthority,
} from '../../tooling/scripts/review/ui-surface-authority.mjs';

const repoRoot = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
const surfaceGuardEnabled = process.env.PT_SKIP_SURFACE_GUARD !== '1';
const verifyAgentSurface = () => JSON.stringify(verifySurfaceAuthority(repoRoot, { surfaceIds: ['mobile-agent'] }));

const devServerPort = Number(process.env.VITE_DEV_SERVER_PORT ?? 5173);
const embeddedBuildIdentity = process.env.PT_MOBILE_BUILD_IDENTITY_JSON ?? null;
const buildIdentityAssetName = 'build-identity.json';

if (embeddedBuildIdentity !== null) {
  const parsedIdentity = JSON.parse(embeddedBuildIdentity) as unknown;
  if (JSON.stringify(parsedIdentity) !== embeddedBuildIdentity) {
    throw new Error('mobile.buildIdentity.nonCanonical');
  }
}

export default defineConfig({
  define: {
    __PEERS_MOBILE_BUILD_IDENTITY__: JSON.stringify(embeddedBuildIdentity),
  },
  plugins: [
    {
      name: 'peers-mobile-agent-surface-admission',
      enforce: 'pre',
      buildStart() { if (surfaceGuardEnabled) verifyAgentSurface(); },
      handleHotUpdate() { if (surfaceGuardEnabled) verifyAgentSurface(); },
      generateBundle(_options, bundle) {
        if (surfaceGuardEnabled) verifyAgentSurface();
        const rendered = new Set(Object.values(bundle).filter(item => item.type === 'chunk')
          .flatMap(chunk => Object.keys(chunk.modules).map(id => id.split('?')[0])));
        const surface = readSurfaceLedger(repoRoot).find(item => item.id === 'mobile-agent')!;
        for (const relative of surface.production.entryChain) {
          if (!rendered.has(`${repoRoot}/${relative}`)) throw new Error(`mobile.agent.surfaceNotBundled:${relative}`);
        }
      },
    },
    {
      name: 'peers-mobile-build-identity',
      apply: 'build',
      generateBundle() {
        if (embeddedBuildIdentity !== null) {
          this.emitFile({
            type: 'asset',
            fileName: buildIdentityAssetName,
            source: embeddedBuildIdentity,
          });
        }
      },
    },
    react(),
  ],
  worker: { format: 'es' },
  server: {
    host: '0.0.0.0',
    port: devServerPort,
    strictPort: true,
  },
});
