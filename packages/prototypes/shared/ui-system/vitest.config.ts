import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    include: ['search/**/*.test.{ts,tsx}', 'extensibility/**/*.test.{ts,tsx}'],
  },
});
