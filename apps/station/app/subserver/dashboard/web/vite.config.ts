import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { uiSurfaceAuthorityPlugin } from '../../../../../../tooling/scripts/review/ui-surface-vite.mjs'

export default defineConfig({
  plugins: [uiSurfaceAuthorityPlugin(fileURLToPath(new URL('../../../../../../', import.meta.url))), react()],
  base: '/dashboard/',
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  server: {
    port: 3211,
    strictPort: true,
    proxy: {
      '/dashboard/api': {
        target: 'http://127.0.0.1:18080',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
})
