import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { PreviewWatcher } from './PreviewWatcher';
import { useChat, type ToolCallView } from '@/stores/chat';
import { usePreview } from '@/stores/preview';

/**
 * A write the agent makes now is news; a write in a conversation being loaded
 * is history.
 *
 * The watcher primed its "already seen" set once, when it mounted. Every chat
 * loaded after that replayed its old writes as new ones: reopening a sandbox
 * chat after a restart re-registered its `index.html` against whatever root
 * was bound at that moment — none — as `file:///index.html`, made it the
 * active tab, and the panel said ERR_FILE_NOT_FOUND (user report 2026-09-24).
 */

const write = (id: string, path: string): ToolCallView =>
  ({ id, name: 'write_to_file', partialJson: '', status: 'success', finalInput: { path } }) as ToolCallView;

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  usePreview.setState({ sources: [], activeId: null, unseen: false });
  useChat.setState({ toolCalls: {}, turns: [], workspaceRoot: 'C:/Users/me/VellumCode/sessions/abc' });
  (window as unknown as { api: unknown }).api = {
    preview: { devServers: vi.fn(async () => []) },
  };
});

describe('the preview watcher', () => {
  it('opens a page the agent writes during the turn', () => {
    render(<PreviewWatcher />);
    act(() => {
      useChat.setState({ toolCalls: { t1: write('t1', 'index.html') } });
    });
    expect(usePreview.getState().sources.map((s) => s.url)).toEqual([
      'file:///C:/Users/me/VellumCode/sessions/abc/index.html',
    ]);
  });

  it('does not replay the writes of a conversation being loaded', () => {
    render(<PreviewWatcher />);
    act(() => {
      useChat.setState({ workspaceRoot: null });
      useChat.getState().loadTurns([], { old: write('old', 'index.html') });
    });
    expect(usePreview.getState().sources).toEqual([]);
  });

  it('still hears the next live write after a load', () => {
    render(<PreviewWatcher />);
    act(() => {
      useChat.getState().loadTurns([], { old: write('old', 'index.html') });
    });
    act(() => {
      useChat.setState((s) => ({ toolCalls: { ...s.toolCalls, t2: write('t2', 'about.html') } }));
    });
    expect(usePreview.getState().sources.map((s) => s.label)).toEqual(['about.html']);
  });
});
