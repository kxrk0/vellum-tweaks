import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * The Browser tab comes back the way it was left.
 *
 * Per-chat sources lived in a module-level map, so a restart forgot them:
 * the chat reopened onto whichever manual URL was saved last, and the page the
 * agent had written for it — still on disk in its sandbox — was gone from the
 * tab (user report 2026-09-24: "kapandığındaki şekliyle kalmıyor").
 *
 * A restart is a fresh module over the same localStorage.
 */

async function freshStore() {
  vi.resetModules();
  return (await import('./preview')).usePreview;
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('after a restart', () => {
  it('a chat reopens onto the page the agent wrote for it', async () => {
    let store = await freshStore();
    store.getState().bindChat('chat-a');
    store.getState().addFileSource('file:///s/a/index.html', 'index.html');

    store = await freshStore();
    store.getState().bindChat('chat-a');
    expect(store.getState().sources.map((s) => s.url)).toContain('file:///s/a/index.html');
    expect(store.getState().activeId).toBe('file:///s/a/index.html');
    expect(store.getState().unseen).toBe(false);
  });

  it('keeps the tab the user had chosen, a manual URL included', async () => {
    let store = await freshStore();
    store.getState().bindChat('chat-a');
    store.getState().addFileSource('file:///s/a/index.html', 'index.html');
    store.getState().addManual('https://example.com/');
    store.getState().setActive('file:///s/a/index.html');

    store = await freshStore();
    store.getState().bindChat('chat-a');
    expect(store.getState().activeId).toBe('file:///s/a/index.html');

    store.getState().setActive('https://example.com/');
    store = await freshStore();
    store.getState().bindChat('chat-a');
    expect(store.getState().activeId).toBe('https://example.com/');
  });

  it('does not bring back a dev server, which did not survive the restart', async () => {
    let store = await freshStore();
    store.getState().bindChat('chat-a');
    store.getState().setDevServers(['http://localhost:5173']);

    store = await freshStore();
    store.getState().bindChat('chat-a');
    expect(store.getState().sources.map((s) => s.url)).not.toContain('http://localhost:5173');
  });

  it('keeps one chat\'s page out of another', async () => {
    let store = await freshStore();
    store.getState().bindChat('chat-a');
    store.getState().addFileSource('file:///s/a/index.html', 'index.html');
    store.getState().bindChat('chat-b');

    store = await freshStore();
    store.getState().bindChat('chat-b');
    expect(store.getState().sources.map((s) => s.url)).not.toContain('file:///s/a/index.html');
  });
});
