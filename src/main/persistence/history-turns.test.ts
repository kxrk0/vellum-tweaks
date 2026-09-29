import { describe, it, expect } from 'vitest';
import { historyTurnsOf } from './history-turns';
import type { Message } from '../providers/types';

/**
 * The transcript as the renderer draws it — held here because two hosts now
 * read it: the desktop's own chats and a runner's task transcripts.
 */
describe('historyTurnsOf', () => {
  const messages = [
    { role: 'user', content: 'Add a hello module' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Writing it.' },
        { type: 'tool_use', id: 'w1', name: 'write_to_file', input: { path: 'hello.ts' } },
      ],
    },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: [{ type: 'text', text: 'wrote hello.ts' }] }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
  ] as unknown as Message[];

  it('folds the tool iterations into one assistant turn, results and displays in place', () => {
    const turns = historyTurnsOf(messages, [{ scope: 'tool', key: 'w1', payload: { kind: 'diff' } }]);
    expect(turns.map((t) => t.kind)).toEqual(['user', 'assistant']);
    const reply = turns[1]!;
    expect(reply.text).toBe('Writing it.\nDone.');
    expect(reply.toolCalls).toEqual([
      { id: 'w1', name: 'write_to_file', input: { path: 'hello.ts' }, display: { kind: 'diff' }, result: 'wrote hello.ts', isError: false },
    ]);
    expect(reply.body).toEqual([
      { kind: 'text', text: 'Writing it.' },
      { kind: 'tools', ids: ['w1'] },
      { kind: 'text', text: 'Done.' },
    ]);
  });

  it('keeps a tool-result frame out of the user turns', () => {
    expect(historyTurnsOf(messages, []).filter((t) => t.kind === 'user')).toHaveLength(1);
  });
});
