import path from 'node:path';
import fs from 'node:fs';
import {
  readSurfaceLedger, verifySurfaceAuthority,
} from './ui-surface-authority.mjs';
import { reject, surfaceSourceFiles, withCurrentSource } from './ui-surface-source.mjs';
import { verifySurfaceAdapters } from './ui-surface-adapters.mjs';

/** Production-only admission. The Prototype Portal deliberately renders drafts. */
export function uiSurfaceAuthorityPlugin(repoRoot) {
  const root = fs.realpathSync(path.resolve(repoRoot));
  let hostRoot = root;
  let starting;
  const hostSurfaces = () => {
    const surfaces = readSurfaceLedger(root).filter(surface => {
      const entry = path.join(root, surface.production.entryChain[0]);
      return surface.status !== 'superseded'
        && (entry === hostRoot || entry.startsWith(`${hostRoot}${path.sep}`));
    });
    if (surfaces.length === 0) reject('UI_SURFACE_HOST_UNREGISTERED', path.relative(root, hostRoot));
    return surfaces;
  };
  const verify = () => withCurrentSource(root, () => JSON.stringify(verifySurfaceAuthority(root, {
    surfaceIds: hostSurfaces().map(surface => surface.id),
  })));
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
      server.watcher.add(path.join(root, 'docs/architecture/engineering/prototypes/README.md'));
      server.watcher.add(surfaces.flatMap(surface => surface.confirmation?.philosophyReview?.refs ?? [])
        .map(relative => path.join(root, relative)));
      server.middlewares.use((request, response, next) => {
        if (!request.url?.includes('/src/') && !request.url?.includes('/@fs/')
          && !request.url?.includes('/node_modules/.vite/')) return next();
        try { verify(); next(); }
        catch (error) {
          response.statusCode = 409;
          response.end(error.message);
        }
      });
    },
    handleHotUpdate() { verify(); },
    generateBundle(_options, bundle) {
      if (starting !== verify()) reject('UI_SURFACE_SOURCE_CHANGED_DURING_BUILD', 'restart with the confirmed source');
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
    },
  };
}
