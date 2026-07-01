import '@testing-library/jest-dom/vitest';
// Stub window.api for component tests
beforeEach(() => {
  // @ts-expect-error — test-only mock
  globalThis.window = globalThis.window ?? {};
  // @ts-expect-error — test-only mock
  globalThis.window.api = globalThis.window.api ?? {};
  // jsdom doesn't implement matchMedia; framer-motion's useReducedMotion and
  // various media-query hooks need it. Provide a no-match stub.
  if (typeof window.matchMedia !== 'function') {
    // @ts-expect-error — test-only mock
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    });
  }
});
