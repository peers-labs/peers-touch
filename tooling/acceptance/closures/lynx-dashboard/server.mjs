#!/usr/bin/env node
// Minimal loopback static server for the peers.dashboard Lynx-Web acceptance
// harness. It serves only local harness assets, the installed @lynx-js/web-core
// 0.21.x production runtime, and the applet main.web.bundle. No new dependency:
// node:http + node:fs only. The server binds 127.0.0.1 and never proxies or
// alters Station traffic; the browser host bridge calls the Station directly
// (four sends permissive CORS for the loopback origin).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// <root>/tooling/acceptance/closures/lynx-dashboard -> four levels up.
export const repoRoot = path.resolve(here, '../../../../');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.bundle': 'application/octet-stream',
};

function resolveLynxStaticDir() {
  // The Desktop app declares @lynx-js/web-core and vite resolves the same
  // client.prod.js entry; mirror that resolution so the harness uses the
  // worktree-installed 0.21.1 rather than a global copy.
  const desktopRequire = createRequire(path.join(repoRoot, 'apps/desktop/package.json'));
  const clientEntry = desktopRequire.resolve('@lynx-js/web-core/client.prod.js');
  // .../dist/client_prod/static/js/client.js -> .../dist/client_prod/static
  return path.resolve(path.dirname(clientEntry), '..');
}

function resolveBundle(explicit) {
  const candidates = [
    explicit || process.env.PT_DASHBOARD_BUNDLE || '',
    path.resolve(repoRoot, '../peers-plugins/applets/peers.dashboard/main.web.bundle'),
    path.join(repoRoot, 'apps/desktop/applets-dist/peers.dashboard/main.web.bundle'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function readTokenFile(file) {
  if (!file) return '';
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

export function harnessConfigFromEnv(env = process.env) {
  const delegatedToken = (env.PT_DELEGATED_TOKEN || readTokenFile(env.PT_DELEGATED_TOKEN_FILE)).trim();
  const actorToken = (env.PT_ACTOR_TOKEN || readTokenFile(env.PT_ACTOR_TOKEN_FILE)).trim();
  return {
    stationBaseUrl: (env.PT_STATION_URL || 'http://10.37.245.247:18080').replace(/\/+$/, ''),
    appletId: 'peers.dashboard',
    bundleUrl: '/bundle/main.web.bundle',
    // The host bridge injects the delegated bearer. The actor JWT is only a
    // diagnostic fallback and is never used to claim admin scope.
    delegatedToken: delegatedToken || null,
    actorToken: actorToken || null,
    dataMode: delegatedToken ? 'delegated' : 'blocked-grant',
  };
}

function sendJSON(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

async function serveFile(res, filePath, { headOnly = false } = {}) {
  const info = await stat(filePath);
  if (!info.isFile()) {
    sendJSON(res, 404, { error: 'not a file', path: filePath });
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'content-length': info.size,
    'cache-control': 'no-store',
  });
  if (headOnly) {
    res.end();
    return;
  }
  res.end(await readFile(filePath));
}

export function createHarnessServer(options = {}) {
  const config = options.config ?? harnessConfigFromEnv(options.env ?? process.env);
  const lynxStaticDir = options.lynxStaticDir ?? resolveLynxStaticDir();
  const bundlePath = options.bundlePath ?? resolveBundle(options.bundleExplicit);

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);

      if (req.method === 'GET' && pathname === '/healthz') {
        sendJSON(res, 200, { ok: true, dataMode: config.dataMode, bundlePresent: Boolean(bundlePath) });
        return;
      }

      if (req.method === 'GET' && pathname === '/harness-config.json') {
        // Loopback-only server; the token stays in the host bridge memory and
        // is never written to the report.
        sendJSON(res, 200, config);
        return;
      }

      if (req.method === 'GET' && (pathname === '/' || pathname === '/host.html')) {
        await serveFile(res, path.join(here, 'host.html'));
        return;
      }

      if (req.method === 'GET' && pathname === '/host.mjs') {
        await serveFile(res, path.join(here, 'host.mjs'));
        return;
      }

      // The production client bakes the absolute public path `/static/` for
      // its async chunks and WASM, so the canonical mount is `/static/*`
      // pointing at web-core's dist/client_prod/static directory. The
      // `/lynx-runtime/*` alias is kept for readable harness URLs.
      if (req.method === 'GET' && (pathname.startsWith('/static/') || pathname.startsWith('/lynx-runtime/'))) {
        const prefix = pathname.startsWith('/static/') ? '/static/' : '/lynx-runtime/';
        const relative = pathname.slice(prefix.length);
        const target = path.resolve(lynxStaticDir, relative);
        if (!target.startsWith(path.resolve(lynxStaticDir) + path.sep)) {
          sendJSON(res, 403, { error: 'forbidden' });
          return;
        }
        await serveFile(res, target);
        return;
      }

      if (req.method === 'GET' && pathname === '/bundle/main.web.bundle') {
        if (!bundlePath) {
          sendJSON(res, 404, {
            error: 'dashboard bundle not found',
            candidates: [
              process.env.PT_DASHBOARD_BUNDLE || '',
              path.resolve(repoRoot, '../peers-plugins/applets/peers.dashboard/main.web.bundle'),
            ].filter(Boolean),
          });
          return;
        }
        await serveFile(res, bundlePath);
        return;
      }

      sendJSON(res, 404, { error: `no route for ${pathname}` });
    } catch (error) {
      sendJSON(res, 500, { error: String(error?.message ?? error) });
    }
  });

  return {
    server,
    config,
    lynxStaticDir,
    bundlePath,
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          const address = server.address();
          resolve({
            baseUrl: `http://${host}:${address.port}`,
            port: address.port,
          });
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

// Standalone manual mode: `node server.mjs` serves the harness on
// PT_HARNESS_PORT (default 4399) until Ctrl-C.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const harness = createHarnessServer();
  const port = Number(process.env.PT_HARNESS_PORT || 4399);
  harness.listen(port).then(({ baseUrl }) => {
    console.log(`lynx-dashboard harness: ${baseUrl}`);
    console.log(`station: ${harness.config.stationBaseUrl} (${harness.config.dataMode})`);
    console.log(`bundle: ${harness.bundlePath ?? 'NOT FOUND'}`);
    console.log(`lynx runtime: ${harness.lynxStaticDir}`);
  }).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
