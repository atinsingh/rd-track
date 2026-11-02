import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The `@/…` path of tsconfig.json, for components rendered in tests (OK-162).
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'node',
    setupFiles: ['src/test-setup.ts'],
  },
});
