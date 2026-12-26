import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: /^react$/,
        replacement: fileURLToPath(
          new URL("./node_modules/react/index.js", import.meta.url),
        ),
      },
      {
        find: /^react\/jsx-runtime$/,
        replacement: fileURLToPath(
          new URL("./node_modules/react/jsx-runtime.js", import.meta.url),
        ),
      },
      {
        find: /^react\/jsx-dev-runtime$/,
        replacement: fileURLToPath(
          new URL("./node_modules/react/jsx-dev-runtime.js", import.meta.url),
        ),
      },
      {
        find: /^lucide-react$/,
        replacement: fileURLToPath(
          new URL(
            "./node_modules/lucide-react/dist/esm/lucide-react.js",
            import.meta.url,
          ),
        ),
      },
      {
        find: /^@peers-touch\/ui$/,
        replacement: fileURLToPath(
          new URL("./node_modules/@peers-touch/ui", import.meta.url),
        ),
      },
    ],
  },
  server: { port: 3109, strictPort: false },
});
