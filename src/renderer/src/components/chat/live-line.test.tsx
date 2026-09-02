import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { LiveLine, formatElapsed } from './ComposerStatusLine';
import { useChat, type ToolCallView, type AssistantTurn } from '@/stores/chat';

/**
 * The live line under the composer: elapsed · what the run is doing.
 * Every phrase is derived from the store, so each state is pinned here.
 */

const call = (id: string, name: string, status: ToolCallView['status'], input: Record<string, unknown> = {}): ToolCallView =>
  ({ id, name, partialJson: '', status, finalInput: input }) as ToolCallView;

const assistant = (over: Partial<AssistantTurn> = {}) => ({
  kind: 'assistant' as const,
  turn: {
    id: 'a1', text: '', thinking: '', toolCallIds: [], body: [], streaming: true,
    startedAt: Date.now() - 5000, ...over,
  } as AssistantTurn,
});

beforeEach(() => {
  cleanup();
  useChat.setState({ busy: true, model: 'gpt-oss:120b-cloud', turns: [assistant()], toolCalls: {} });
});

describe('LiveLine', () => {
  it('names the wait for the model when nothing is on screen yet', () => {
    render(<LiveLine />);
    expect(screen.getByRole('status').textContent).toMatch(/Waiting for gpt-oss:120b-cloud/);
    expect(screen.getByRole('status').textContent).toMatch(/5s/);
  });

  it('names the tool in flight', () => {
    useChat.setState({
      turns: [assistant({ toolCallIds: ['c'] })],
      toolCalls: { c: call('c', 'execute_command', 'running', { command: 'npm test' }) },
    });
    render(<LiveLine />);
    expect(screen.getByRole('status').textContent).toMatch(/Running npm test/);
  });

  it('says thinking while the thinking block is open, writing while the reply streams', () => {
    useChat.setState({ turns: [assistant({ body: [{ kind: 'thinking', text: 'hm', startedAt: 1 }] })] });
    const { unmount } = render(<LiveLine />);
    expect(screen.getByRole('status').textContent).toMatch(/Thinking/);
    unmount();
    useChat.setState({ turns: [assistant({ body: [{ kind: 'text', text: 'Here is' }] })] });
    render(<LiveLine />);
    expect(screen.getByRole('status').textContent).toMatch(/Writing/);
  });

  it('is absent when nothing runs', () => {
    useChat.setState({ busy: false, turns: [] });
    render(<LiveLine />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('formatElapsed', () => {
  it('reads like the settled fold', () => {
    expect(formatElapsed(12_000)).toBe('12s');
    expect(formatElapsed(65_000)).toBe('1m 05s');
  });
});
