import { describe, it, expect, beforeEach } from 'vitest';
import { usePreview } from './preview';

/**
 * What the agent produced belongs to the chat that produced it. A
 * `file:///…/sessions/<id>/index.html` is one session's sandbox, and it used
 * to stay on screen in the next chat — a new conversation opening onto the
 * previous one's app (user screenshot 2026-09-14).
 */

beforeEach(() => {
  window.localStorage.clear();
  usePreview.setState({ sources: [], activeId: null, unseen: false });
  // Start bound to nothing, the way a fresh window is.
  usePreview.getState().bindChat(null);
  usePreview.setState({ sources: [], activeId: null, unseen: false });
});

describe('preview follows the conversation', () => {
  it('a new chat does not inherit the last chat\'s page', () => {
    usePreview.getState().bindChat('chat-a');
    usePreview.getState().addFileSource('file:///s/a/index.html', 'index.html');
    expect(usePreview.getState().activeId).toBe('file:///s/a/index.html');

    usePreview.getState().bindChat(null);
    expect(usePreview.getState().sources).toEqual([]);
    expect(usePreview.getState().activeId).toBeNull();
  });

  it('going back to a chat finds its page where it was left', () => {
    usePreview.getState().bindChat('chat-a');
    usePreview.getState().addFileSource('file:///s/a/index.html', 'index.html');
    usePreview.getState().bindChat('chat-b');
    expect(usePreview.getState().sources).toEqual([]);

    usePreview.getState().bindChat('chat-a');
    expect(usePreview.getState().sources.map((s) => s.url)).toEqual(['file:///s/a/index.html']);
    expect(usePreview.getState().activeId).toBe('file:///s/a/index.html');
  });

  it('a manual URL is the user\'s own and is in every chat', () => {
    usePreview.getState().bindChat('chat-a');
    usePreview.getState().addManual('https://example.com/');
    usePreview.getState().addFileSource('file:///s/a/index.html', 'index.html');

    usePreview.getState().bindChat('chat-b');
    expect(usePreview.getState().sources.map((s) => s.url)).toEqual(['https://example.com/']);
  });

  it('adopts what a chat produced before it had an id', () => {
    // A chat has no id until its first message lands; the agent can already
    // have written a file by then.
    usePreview.getState().bindChat(null);
    usePreview.getState().addFileSource('file:///s/new/index.html', 'index.html');
    usePreview.getState().bindChat('chat-new');
    expect(usePreview.getState().sources.map((s) => s.url)).toEqual(['file:///s/new/index.html']);

    usePreview.getState().bindChat('chat-other');
    usePreview.getState().bindChat('chat-new');
    expect(usePreview.getState().sources.map((s) => s.url)).toEqual(['file:///s/new/index.html']);
  });

  it('a restored page is not news — no unseen dot on the tab', () => {
    usePreview.getState().bindChat('chat-a');
    usePreview.getState().addFileSource('file:///s/a/index.html', 'index.html');
    usePreview.getState().bindChat('chat-b');
    usePreview.getState().bindChat('chat-a');
    expect(usePreview.getState().unseen).toBe(false);
  });
});
