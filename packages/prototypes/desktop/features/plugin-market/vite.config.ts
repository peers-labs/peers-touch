import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The plugin market is an independently running prototype that the Desktop
// shell injects via iframe + postMessage. Fixed port so the host can discover it.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3410,
    strictPort: true,
    // Bind all interfaces so the prototype is reachable from a remote browser.
    host: true,
  },
});
