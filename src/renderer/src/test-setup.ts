import '@testing-library/jest-dom/vitest';
// Stub window.api for component tests
beforeEach(() => {
  // @ts-expect-error — test-only mock
  globalThis.window = globalThis.window ?? {};
  // @ts-expect-error — test-only mock
  globalThis.window.api = globalThis.window.api ?? {};
});
