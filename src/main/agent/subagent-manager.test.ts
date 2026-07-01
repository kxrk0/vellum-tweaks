import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-subagent-test' } }));

import { lastAssistantText } from './subagent-manager';
import type { Message } from '../providers/types';

describe('lastAssistantText', () => {
  it('returns the final assistant prose when the subagent ended on end_turn', () => {
    const history: Message[] = [
      { role: 'user', content: 'do it' },
      { role: 'assistant', content: [{ type: 'text', text: 'Here is the answer.' }] },
    ];
    expect(lastAssistantText(history)).toBe('Here is the answer.');
  });

  it('handles string-form assistant content', () => {
    const history: Message[] = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'plain string reply' },
    ];
    expect(lastAssistantText(history)).toBe('plain string reply');
  });

  it('scans back past a trailing tool_result user frame to the last assistant text', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'text', text: 'final summary' }] },
      // A trailing tool_result frame must not shadow the assistant answer.
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    ];
    expect(lastAssistantText(history)).toBe('final summary');
  });

  it('skips a tool_use-only assistant turn with no text and finds earlier prose', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'text', text: 'earlier prose' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'r' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'read_file', input: {} }] },
    ];
    expect(lastAssistantText(history)).toBe('earlier prose');
  });

  it('returns undefined when there is no assistant text at all', () => {
    const history: Message[] = [{ role: 'user', content: 'only a user message' }];
    expect(lastAssistantText(history)).toBeUndefined();
  });
});
