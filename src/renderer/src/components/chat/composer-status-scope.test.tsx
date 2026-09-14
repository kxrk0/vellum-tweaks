import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { ComposerStatusLine } from './ComposerStatusLine';
import { useChat } from '@/stores/chat';
import { useSubagents } from '@/stores/subagents';
import type { SubagentSummary } from '@shared/types';

/**
 * The status line describes THIS conversation. Main's subagent list is every
 * live child in the app, so a chip fed straight from it counted another
 * chat's work — and its click scrolled to a row that is not in this
 * transcript.
 */

function child(over: Partial<SubagentSummary>): SubagentSummary {
  return {
    id: 's1',
    agentType: 'explore',
    prompt: 'survey the repo',
    mode: 'agent',
    model: 'x',
    status: 'running',
    ...over
  } as SubagentSummary;
}

beforeEach(() => {
  cleanup();
  (window as unknown as { api: unknown }).api = {
    mcp: { listServers: async () => [], onStatusUpdate: () => () => {} },
    background: { list: async () => [], onUpdate: () => () => {} },
    diff: { onRequest: () => () => {} }
  };
  useChat.setState({ turns: [], toolCalls: {} } as never);
  useSubagents.setState({ subagents: [], transcripts: {} });
});

describe('the subagent chip is scoped to this chat', () => {
  it('counts a child whose dispatching call is in this transcript', () => {
    useChat.setState({
      toolCalls: { t1: { id: 't1', name: 'new_task', status: 'running' } }
    } as never);
    useSubagents.setState({ subagents: [child({ parentToolId: 't1' })], transcripts: {} });

    render(<ComposerStatusLine />);
    expect(screen.getByLabelText(/subagent/i)).toBeTruthy();
  });

  it('ignores a child dispatched by another conversation', () => {
    useSubagents.setState({ subagents: [child({ parentToolId: 'other-chat-call' })], transcripts: {} });

    render(<ComposerStatusLine />);
    expect(screen.queryByLabelText(/subagent/i)).toBeNull();
  });

  it('keeps a child that names no dispatching call — it is still work in flight', () => {
    useSubagents.setState({ subagents: [child({})], transcripts: {} });

    render(<ComposerStatusLine />);
    expect(screen.getByLabelText(/subagent/i)).toBeTruthy();
  });
});
