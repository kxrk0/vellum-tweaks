import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Standalone config (intentionally NOT merging vitest.config.ts) — mergeConfig
// unions exclude arrays, so renderer would be excluded by the base config's
// `src/renderer/**`. Define the jsdom test surface explicitly here.
export default defineConfig({
  // Match the app's automatic JSX runtime so .tsx component tests don't need a
  // `import React` shim (the renderer build uses @vitejs/plugin-react).
  esbuild: { jsx: 'automatic', jsxImportSource: 'react' },
  test: {
    environment: 'jsdom',
    // test-setup.ts uses bare `beforeEach` (no import) — needs globals on.
    globals: true,
    setupFiles: ['./src/renderer/src/test-setup.ts'],
    globalSetup: ['./vitest.globalsetup.ts'],
    include: ['src/renderer/**/*.{test,spec}.{ts,tsx}'],
    testTimeout: 15_000,
    hookTimeout: 20_000,
    teardownTimeout: 10_000,
    exclude: ['node_modules', 'dist', 'out', 'e2e'],
  },
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@main': path.resolve(__dirname, 'src/main'),
      '@renderer': path.resolve(__dirname, 'src/renderer/src'),
      '@': path.resolve(__dirname, 'src/renderer/src'),
      // monaco-editor declares only `module`, which the test resolver does not
      // read, so the bare name cannot even be resolved to be mocked. Tests
      // mock it; nothing here loads the real editor.
      'monaco-editor': path.resolve(__dirname, 'node_modules/monaco-editor/esm/vs/editor/editor.main.js'),
    },
  },
});
