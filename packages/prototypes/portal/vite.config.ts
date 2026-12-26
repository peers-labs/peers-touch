import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function resolveFromPortal(pkg: string): string {
  return require.resolve(pkg);
}

const configDir = dirname(fileURLToPath(import.meta.url));

function findUp(relativePath: string): string | null {
  let dir = configDir;
  while (true) {
    const candidate = join(dir, relativePath);
    if (existsSync(candidate)) return candidate;

    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function resolveWorkspaceDependency(packageKey: string, packageName: string, filePath: string): string {
  const direct = findUp(join('node_modules', packageName, filePath));
  if (direct) return direct;

  const pnpmStore = findUp('node_modules/.pnpm');
  if (!pnpmStore) {
    throw new Error(`Cannot resolve ${packageName}/${filePath}: node_modules/.pnpm not found`);
  }

  const entries = readdirSync(pnpmStore)
    .filter((entry) => entry.startsWith(packageKey))
    .sort()
    .reverse();

  for (const entry of entries) {
    const candidate = join(pnpmStore, entry, 'node_modules', packageName, filePath);
    if (existsSync(candidate)) return candidate;
  }

  throw new Error(`Cannot resolve ${packageName}/${filePath} from ${pnpmStore}`);
}

const reactIndex = resolveWorkspaceDependency('react@', 'react', 'index.js');
const reactJsxRuntime = resolveWorkspaceDependency('react@', 'react', 'jsx-runtime.js');
const reactJsxDevRuntime = resolveWorkspaceDependency('react@', 'react', 'jsx-dev-runtime.js');
const reactDomIndex = resolveWorkspaceDependency('react-dom@', 'react-dom', 'index.js');
const reactDomClient = resolveWorkspaceDependency('react-dom@', 'react-dom', 'client.js');
const lucideReact = resolveWorkspaceDependency('lucide-react@', 'lucide-react', 'dist/esm/lucide-react.js');

// Prototype feature packages live outside the portal root and some carry
// their own node_modules with only a subset of workspace links. Map the
// composite UI package explicitly so every feature import resolves through
// the package source regardless of the importer's ancestor node_modules.
const uiCompositeDir = fileURLToPath(new URL('../../ui/composite', import.meta.url));
const uiCompositeEntry = join(uiCompositeDir, 'src/index.ts');

// The Lynx web runtime fetches its WASM binaries from inside @lynx-js/web-core;
// the dev server must answer those with `application/wasm` or WebAssembly.compile
// fails with an incorrect-MIME rejection. Mirror of the runtime-gate plugin.
const appletWasmPlugin = {
  name: 'prototype-applet-wasm-mime',
  configureServer(server: { middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => void } }) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      // Applet assets served from public/applets: `.bundle` has no built-in
      // MIME mapping and Vite otherwise sends an empty content type, which
      // stops the Lynx runtime from parsing the bundle.
      if (url.pathname.startsWith('/applets/')) {
        const rel = decodeURIComponent(url.pathname.slice('/applets/'.length));
        if (rel.includes('..') || rel.includes('\\')) {
          res.statusCode = 400;
          res.end('invalid applet asset path');
          return;
        }
        const assetPath = join(configDir, 'public', 'applets', rel);
        if (existsSync(assetPath)) {
          const bytes = readFileSync(assetPath);
          const type = rel.endsWith('.json')
            ? 'application/json'
            : rel.endsWith('.js')
              ? 'text/javascript'
              : 'application/octet-stream';
          const response = res as { statusCode: number; setHeader: (k: string, v: string) => void; end: (b: Buffer) => void };
          response.statusCode = 200;
          response.setHeader('Content-Type', type);
          response.setHeader('Content-Length', String(bytes.length));
          response.end(bytes);
          return;
        }
      }
      if (!url.pathname.endsWith('.wasm')) {
        next();
        return;
      }
      let rel = decodeURIComponent(url.pathname);
      const candidates: string[] = [];
      if (rel.startsWith('/@fs/')) {
        candidates.push(rel.slice('/@fs/'.length));
      } else {
        const idx = rel.indexOf('/node_modules/');
        const suffix = idx >= 0 ? rel.slice(idx + 1) : rel.replace(/^\//, '');
        // pnpm keeps the virtual store at the repo root; the portal's own
        // node_modules only holds symlinks. Try both bases.
        candidates.push(join(configDir, suffix));
        candidates.push(join(configDir, '../../..', suffix));
      }
      const wasmPath = candidates.find((candidate) => existsSync(candidate));
      if (!wasmPath) {
        next();
        return;
      }
      try {
        const bytes = readFileSync(wasmPath);
        const response = res as { statusCode: number; setHeader: (k: string, v: string) => void; end: (b: Buffer) => void };
        response.statusCode = 200;
        response.setHeader('Content-Type', 'application/wasm');
        response.setHeader('Content-Length', String(bytes.length));
        response.end(bytes);
      } catch {
        next();
      }
    });
  },
};

export default defineConfig({
  plugins: [react(), appletWasmPlugin],
  resolve: {
    alias: [
      { find: /^react$/, replacement: reactIndex },
      { find: /^react\/jsx-runtime$/, replacement: reactJsxRuntime },
      { find: /^react\/jsx-dev-runtime$/, replacement: reactJsxDevRuntime },
      { find: /^react-dom$/, replacement: reactDomIndex },
      { find: /^react-dom\/client$/, replacement: reactDomClient },
      { find: /^lucide-react$/, replacement: lucideReact },
      { find: /^@peers-touch\/ui$/, replacement: resolveFromPortal('@peers-touch/ui') },
      { find: '@peers-touch/prototype-agent-canvas', replacement: fileURLToPath(new URL('../agent-canvas/src/AgentCanvasPage.tsx', import.meta.url)) },
      // Lynx runtime is a portal devDependency but feature/host files import
      // its /client subpath from outside the portal root; resolve through the
      // portal's links. The package exposes no bare main export.
      { find: /^@lynx-js\/web-core\/client$/, replacement: resolveFromPortal('@lynx-js/web-core/client') },
      { find: /^@peers-touch\/ui-composite$/, replacement: uiCompositeEntry },
      // exports map recovery/contract to a differently named source file.
      { find: /^@peers-touch\/ui-composite\/recovery\/contract$/, replacement: join(uiCompositeDir, 'src/recovery/recovery.types.ts') },
      { find: /^@peers-touch\/ui-composite\/(.+)$/, replacement: join(uiCompositeDir, 'src/$1') },
    ],
  },
  optimizeDeps: {
    // web-core resolves its WASM via `new URL('../../binary/...', import.meta.url)`;
    // pre-bundling rewrites that relative URL into the .vite/deps tree where the
    // binary is not emitted. Serve the package source directly so the asset URL
    // stays inside the real package and the wasm middleware can answer it.
    exclude: ['@lynx-js/web-core', '@lynx-js/web-core/client'],
  },
  worker: {
    // @lynx-js/web-core's worker graph code-splits; the default iife worker
    // format rejects multi-chunk output. ESM workers are served as-is by the
    // prototype dev/preview server.
    format: 'es',
  },
  server: {
    host: process.env.VITE_PROTOTYPE_HOST ?? '127.0.0.1',
    port: Number(process.env.VITE_PROTOTYPE_PORT ?? 3200),
    strictPort: false,
    fs: {
      allow: ['..', '../..', '../../..'],
    },
  },
});
