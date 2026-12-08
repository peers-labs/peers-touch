import path from 'node:path';
import fs from 'node:fs';
import {
  SURFACE_LEDGER, inspectSurfaceAuthority, readSurfaceLedger, surfaceIdsForHost,
} from './ui-surface-authority.mjs';
import { reject, surfaceSourceFiles, withCurrentSource } from './ui-surface-source.mjs';
import { verifySurfaceAdapters } from './ui-surface-adapters.mjs';

/** Registered hosts check structure and report pending reviews. */
export function uiSurfaceAuthorityPlugin(repoRoot) {
  const root = fs.realpathSync(path.resolve(repoRoot));
  let hostRoot = root;
  let starting;
  let emittedWarnings = new Map();
  const hostSurfaces = () => {
    const ids = surfaceIdsForHost(root, hostRoot);
    return readSurfaceLedger(root).filter(surface => ids.includes(surface.id));
  };
  const verify = () => withCurrentSource(root, () => {
    const inspection = inspectSurfaceAuthority(root, { host: hostRoot });
    const pending = new Map();
    for (const issue of inspection.reviewIssues) {
      const issues = pending.get(issue.id) ?? [];
      issues.push(`${issue.code}: ${issue.message}`);
      pending.set(issue.id, issues);
    }
    const currentWarnings = new Map([...pending].map(([id, issues]) => [id, issues.join('; ')]));
    for (const [id, message] of currentWarnings) {
      if (emittedWarnings.get(id) !== message) {
        console.warn(`[peers-ui-surface-authority] pending review — ${message}. Formal packaging requires current review.`);
      }
    }
    emittedWarnings = currentWarnings;
    return JSON.stringify(inspection.surfaces);
  });
  return {
    name: 'peers-ui-surface-authority',
    enforce: 'pre',
    configResolved(config) {
      hostRoot = fs.realpathSync(path.resolve(config.root));
      if (hostRoot !== root && !hostRoot.startsWith(`${root}${path.sep}`)) {
        reject('UI_SURFACE_PATH_INVALID', 'Vite host is outside its repository');
      }
    },
    buildStart() { starting = verify(); },
    configureServer(server) {
      const surfaces = hostSurfaces();
      server.watcher.add(surfaces.flatMap(surface => surfaceSourceFiles(root, surface))
        .map(relative => path.join(root, relative)));
      server.watcher.add(path.join(root, SURFACE_LEDGER));
      server.watcher.add(surfaces.flatMap(surface => surface.confirmation?.philosophyReview?.refs ?? [])
        .map(relative => path.join(root, relative)));
      server.middlewares.use((request, response, next) => {
        if (!request.url?.includes('/src/') && !request.url?.includes('/@fs/')
          && !request.url?.includes('/node_modules/.vite/')) return next();
        try {
          verify();
          next();
        } catch (error) {
          response.statusCode = 409;
          response.end(error.message);
        }
      });
    },
    handleHotUpdate() { verify(); },
    generateBundle(_options, bundle) {
      const current = verify();
      if (starting !== current) {
        reject('UI_SURFACE_SOURCE_CHANGED_DURING_BUILD', 'restart with the current source');
      }
      withCurrentSource(root, () => {
        const rendered = new Set(Object.values(bundle).filter(item => item.type === 'chunk')
          .flatMap(chunk => Object.entries(chunk.modules)
            .filter(([, value]) => value.renderedLength > 0)
            .map(([id]) => id.split('?')[0].replaceAll('\\', '/'))));
        const surfaces = hostSurfaces();
        const implementations = verifySurfaceAdapters(root, surfaces);
        for (const surface of surfaces) {
          for (const relative of surface.production.entryChain.concat(implementations.get(surface.id))) {
            if (!rendered.has(path.join(root, relative).replaceAll('\\', '/'))) reject('UI_SURFACE_ENTRY_NOT_BUNDLED', relative);
          }
        }
      });
    },
  };
}
