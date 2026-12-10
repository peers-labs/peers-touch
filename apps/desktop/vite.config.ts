import { defineConfig } from 'vitest/config'
import { searchForWorkspaceRoot } from 'vite'
import react from '@vitejs/plugin-react'
import wasm from 'vite-plugin-wasm'
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { execSync } from 'node:child_process'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { projectedBuildSourceCommit } from './buildSourceIdentity'
import { bootSurfaceHtml } from '../../packages/ui/composite/src/auth/bootSurface'
import { uiSurfaceAuthorityPlugin } from '../../tooling/scripts/review/ui-surface-vite.mjs'

const configDir = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const lynxClientPath = require.resolve('@lynx-js/web-core/client.prod.js')
const lynxStaticSourceDir = path.resolve(path.dirname(lynxClientPath), '..')
const isEvidenceRuntime =
  process.env.PT_DESKTOP_E2E === 'true'
  || process.env.VITE_ACCEPTANCE_HARNESS === '1'
  || Boolean(process.env.VITE_RUNTIME_EVIDENCE_HARNESS)

// Dev proxy target: the Profile Station channel wins, then an external
// injection, then the local fallback. This is build-time proxy plumbing only;
// it never writes registry identity (NCP-D23).
const stationProxyTarget =
  process.env.PEERS_PROFILE_STATION_URL
  || process.env.PEERS_STATION_URL
  || 'http://127.0.0.1:18080'

function getWorktreeInfo() {
  const sourceCommitOverride = projectedBuildSourceCommit(process.env)

  try {
    const toplevel = execSync('git rev-parse --show-toplevel', { cwd: configDir, encoding: 'utf8' }).trim()
    const worktreeName = path.basename(toplevel)
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: configDir, encoding: 'utf8' }).trim()
    const sourceCommit = sourceCommitOverride
      ?? execSync('git rev-parse HEAD', { cwd: configDir, encoding: 'utf8' }).trim()
    return { worktreeName, branch, sourceCommit }
  } catch {
    return { worktreeName: 'unknown', branch: 'unknown', sourceCommit: 'unknown' }
  }
}

function appletDistPlugin() {
  const sourceDir = path.resolve(configDir, 'applets-dist')
  const targetDir = path.resolve(configDir, 'dist/applets-dist')
  const lynxStaticTargetDir = path.resolve(configDir, 'dist/lynx-web-core/static')
  return {
    name: 'peers-touch-applet-dist',
    // Closing a dev or test server must not rewrite a concurrent native build's assets.
    apply: 'build' as const,
    closeBundle() {
      if (!existsSync(path.join(sourceDir, 'index.json'))) {
        throw new Error('apps/desktop/applets-dist/index.json is missing; run pnpm applets:build before Desktop packaging')
      }
      rmSync(targetDir, { recursive: true, force: true })
      cpSync(sourceDir, targetDir, { recursive: true })
      rmSync(lynxStaticTargetDir, { recursive: true, force: true })
      cpSync(lynxStaticSourceDir, lynxStaticTargetDir, { recursive: true })
    },
  }
}

function bootSurfacePlugin() {
  const marker = '<!-- pt-boot-surface -->'
  return {
    name: 'peers-touch-boot-surface',
    transformIndexHtml: {
      order: 'pre' as const,
      handler(html: string) {
        if (html.split(marker).length !== 2) {
          throw new Error('Desktop document must contain one shared boot surface marker')
        }
        const observation = isEvidenceRuntime
          ? `<script>${readFileSync(path.resolve(configDir, '../../tooling/acceptance/gates/desktop/startup_observer.js'), 'utf8')}</script>`
          : ''
        // The first painted loading frame must already contain the original Logo.
        // Carry its bytes in the initial document instead of waiting for a module request.
        const icon = `data:image/png;base64,${readFileSync(path.resolve(configDir, 'src/assets/peers-app-icon.png')).toString('base64')}`
        return html.replace('href="/src/assets/peers-app-icon.png"', `href="${icon}"`)
          .replace(marker, bootSurfaceHtml(icon) + observation)
      },
    },
  }
}

// https://vitejs.dev/config/
const worktreeInfo = getWorktreeInfo()

export default defineConfig(({ command, mode }) => ({
  // Local development can build and install drafts. Formal packaging verifies
  // current review records before building and checks the bundled UI structure.
  plugins: [
    ...(command === 'build' && mode !== 'development'
      ? [uiSurfaceAuthorityPlugin(path.resolve(configDir, '../..'))]
      : []),
    bootSurfacePlugin(), react(), wasm(), appletDistPlugin(),
  ],
  base: './',
  define: {
    __PT_DEV_WORKTREE__: JSON.stringify(worktreeInfo.worktreeName),
    __PT_DEV_BRANCH__: JSON.stringify(worktreeInfo.branch),
    __PT_SOURCE_COMMIT__: JSON.stringify(worktreeInfo.sourceCommit),
    'import.meta.env.VITE_LYNX_WEB_RUNTIME_BASE': JSON.stringify(
      command === 'serve'
        ? `/@fs/${lynxStaticSourceDir}`
        : './lynx-web-core/static',
    ),
  },
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  server: {
    port: 3210,
    strictPort: true,
    headers: { 'Cache-Control': 'no-store' },
    fs: {
      allow: [searchForWorkspaceRoot(configDir), lynxStaticSourceDir],
    },
    hmr: process.env.VITE_RUNTIME_EVIDENCE_HARNESS ? false : undefined,
    watch: process.env.VITE_RUNTIME_EVIDENCE_HARNESS
      ? { ignored: ['**/*'] }
      : { ignored: ['**/src-tauri/target/**'] },
    proxy: {
      '/api': {
        target: stationProxyTarget,
        changeOrigin: true,
      },
      '/sub-agent': {
        target: stationProxyTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return undefined

          if (
            id.includes('/mermaid/') ||
            id.includes('/@mermaid-js/') ||
            id.includes('/cytoscape/') ||
            id.includes('/dagre-d3-es/')
          ) {
            return 'viz-markdown'
          }

          if (id.includes('/@shikijs/') || id.includes('/shiki/')) {
            return 'syntax-markdown'
          }

          if (
            id.includes('/react-markdown/') ||
            id.includes('/remark-') ||
            id.includes('/rehype-') ||
            id.includes('/hast-util-') ||
            id.includes('/mdast-util-') ||
            id.includes('/micromark')
          ) {
            return 'markdown-core'
          }

          if (id.includes('/antd/') || id.includes('/@ant-design/')) {
            return 'antd'
          }

          return undefined
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
  test: {
    // @lobehub/fluent-emoji ships a directory ESM import in its entry that
    // Node native ESM rejects (ERR_UNSUPPORTED_DIR_IMPORT). LobeUI Empty
    // (and Avatar) pull it in, so inline-transform the package under vitest.
    server: {
      deps: {
        // Matches both specifier `@lobehub/...` and pnpm path `@lobehub+...`.
        inline: [/@lobehub[+/\\]/],
      },
    },
  },
  optimizeDeps: {
    // These workspace libraries otherwise expand into hundreds of individual
    // source requests. The canonical Desktop launcher uses --force, so each
    // launch prebundles the current linked sources rather than an older cache.
    // Linked-library edits require that same forced restart (Vite's contract).
    include: [
      '@peers-touch/ui',
      '@peers-touch/ui-composite',
      '@peers-touch/ui-composite/auth',
      '@peers-touch/ui-composite/chat',
      '@peers-touch/ui-composite/agent',
      '@peers-touch/ui-composite/agent-hooks',
      '@peers-touch/ui-composite/agent-tool-call',
      '@peers-touch/ui-composite/document-reader',
      '@peers-touch/client-storage',
      '@peers-touch/client-social-feed',
      '@peers-touch/client-social-feed/projection',
      '@peers-touch/client-social-feed/reactions',
      '@peers-touch/schema',
      '@peers-touch/applet-contract',
      '@peers-touch/applet-kernel',
      // The excluded reader discovers this import only while Vite serves its
      // source. Include it up front so discovery cannot replace the dependency
      // graph halfway through canonical warm-up.
      '@peers-touch/client-chat-core > pdfjs-dist/legacy/build/pdf.mjs',
    ],
    // Chat readers contain ?url assets and new URL(..., import.meta.url)
    // workers. Keep those on Vite's source/asset pipeline.
    exclude: [
      'tiktoken', '@lynx-js/web-core', '@lynx-js/web-elements',
      '@peers-touch/client-chat-core',
    ],
    esbuildOptions: {
      // Native WebViews load the dependency graph before React can mount.
      // Keep prebundles compact; Vite retains their development source maps.
      minify: true,
      // esbuildOptions replaces Vite's default define map. Preserve its
      // NODE_ENV so compact dev prebundles still export React's jsxDEV.
      define: {
        'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || mode),
        ...(isEvidenceRuntime
          ? { __PT_ACCEPTANCE_SOURCE_COMMIT__: JSON.stringify(worktreeInfo.sourceCommit) }
          : {}),
      },
    },
  },
}))
