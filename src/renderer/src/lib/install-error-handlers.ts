export function installRendererErrorHandlers() {
  window.addEventListener('error', (event) => {
    void window.api?.crash?.record({
      source: 'renderer',
      type: 'uncaught',
      message: event.message,
      stack: event.error?.stack,
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const err = reason instanceof Error ? reason : new Error(String(reason));
    void window.api?.crash?.record({
      source: 'renderer',
      type: 'rejection',
      message: err.message,
      stack: err.stack,
    });
  });
}
