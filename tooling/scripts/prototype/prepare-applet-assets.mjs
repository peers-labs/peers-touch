#!/usr/bin/env node
/**
 * Prepare official plugin frontends for the Prototype Portal injection surface.
 *
 * The portal serves the built applet bundle from
 * `packages/prototypes/portal/public/applets/<id>/` and mounts it through
 * `applet-inject.html` with a mock bridge. This script copies the current
 * official build from a sibling `peers-plugins` checkout (or $PEERS_PLUGINS_DIR)
 * and the committed sample fixtures. It never fails `make run-prototype` when
 * the plugin checkout is absent; the portal still starts without applet assets.
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '../../..');
const pluginsRoot = process.env.PEERS_PLUGINS_DIR
  ? resolve(process.env.PEERS_PLUGINS_DIR)
  : resolve(repoRoot, '../peers-plugins');

const APPLETS = [
  {
    id: 'peers.dashboard',
    sourceSubdir: 'applets/peers.dashboard',
    bundle: 'main.web.bundle',
    manifest: 'applet.manifest.json',
    fixtures: join(
      repoRoot,
      'packages/prototypes/desktop/applets/peers-dashboard/fixtures/dashboard-fixtures.json',
    ),
  },
];

const publicRoot = join(repoRoot, 'packages/prototypes/portal/public/applets');
let prepared = 0;
for (const applet of APPLETS) {
  const sourceDir = join(pluginsRoot, applet.sourceSubdir);
  const outDir = join(publicRoot, applet.id);
  const bundleSrc = join(sourceDir, applet.bundle);
  if (!existsSync(bundleSrc)) {
    console.warn(`[applet-assets] skip ${applet.id}: bundle not found at ${bundleSrc}`);
    continue;
  }
  mkdirSync(outDir, { recursive: true });
  copyFileSync(bundleSrc, join(outDir, applet.bundle));
  if (existsSync(join(sourceDir, applet.manifest))) {
    copyFileSync(join(sourceDir, applet.manifest), join(outDir, applet.manifest));
  }
  if (existsSync(applet.fixtures)) {
    copyFileSync(applet.fixtures, join(outDir, 'fixtures.json'));
  } else {
    console.warn(`[applet-assets] no fixtures for ${applet.id}; network mocks will be generic`);
  }
  const bytes = statSync(join(outDir, applet.bundle)).size;
  console.log(`[applet-assets] ${applet.id}: ${applet.bundle} (${bytes} bytes) from ${sourceDir}`);
  prepared += 1;
}

if (prepared === 0) {
  console.warn('[applet-assets] no applet assets prepared (set PEERS_PLUGINS_DIR to a plugins checkout)');
}
