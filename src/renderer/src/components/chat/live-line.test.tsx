import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { LiveLine, formatElapsed } from './LiveLine';
import { useChat, type ToolCallView, type AssistantTurn } from '@/stores/chat';
import { useSubagents } from '@/stores/subagents';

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
  it('names the wait — for Vellum, not for a model id — when nothing is on screen yet', () => {
    render(<LiveLine />);
    expect(screen.getByRole('status').textContent).toMatch(/Waiting for Vellum/);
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

describe('LiveLine — a dispatch has phases', () => {
  it('says whom it is briefing before the child exists, then reads the report once it is done', () => {
    useChat.setState({
      turns: [assistant({ toolCallIds: ['d'] })],
      toolCalls: { d: call('d', 'new_task', 'running', { subagent_type: 'explore', prompt: 'look around' }) },
    });
    const { unmount } = render(<LiveLine />);
    expect(screen.getByRole('status').textContent).toMatch(/Briefing the explore agent/);
    unmount();
    useSubagents.setState({
      subagents: [{ id: 's1', parentToolId: 'd', agentType: 'explore', prompt: 'x', mode: 'ask', model: 'm', status: 'completed', startedAt: 1, endedAt: 2 } as never],
      transcripts: {},
    });
    render(<LiveLine />);
    expect(screen.getByRole('status').textContent).toMatch(/Reading the explore agent report/);
  });
});

describe('formatElapsed', () => {
  it('reads like the settled fold', () => {
    expect(formatElapsed(12_000)).toBe('12s');
    expect(formatElapsed(65_000)).toBe('1m 05s');
  });
});
