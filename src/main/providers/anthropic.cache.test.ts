import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { markConversationCacheBreakpoint } from './anthropic';

const eph = { type: 'ephemeral' };

describe('markConversationCacheBreakpoint', () => {
  it('no-ops on an empty message list', () => {
    const messages: Anthropic.MessageParam[] = [];
    markConversationCacheBreakpoint(messages);
    expect(messages).toEqual([]);
  });

  it('converts a string user message into a cached text block', () => {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: 'do the thing' }];
    markConversationCacheBreakpoint(messages);
    expect(messages[0]!.content).toEqual([
      { type: 'text', text: 'do the thing', cache_control: eph }
    ]);
  });

  it('marks the last block of a tool_result user frame', () => {
    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'read_file', input: {} }] },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'file contents' },
          { type: 'text', text: 'steering note' }
        ]
      }
    ];
    markConversationCacheBreakpoint(messages);
    const last = messages[2]!.content as Array<{ cache_control?: unknown }>;
    // Only the LAST cacheable block carries the breakpoint.
    expect(last[0]!.cache_control).toBeUndefined();
    expect(last[1]!.cache_control).toEqual(eph);
    // Earlier messages untouched.
    expect(messages[0]!.content).toBe('go');
  });

  it('skips thinking and empty text blocks when picking the breakpoint', () => {
    const messages = [
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'ok' },
          { type: 'thinking', thinking: 'hmm', signature: 'sig' },
          { type: 'text', text: '' }
        ]
      }
    ] as unknown as Anthropic.MessageParam[];
    markConversationCacheBreakpoint(messages);
    const blocks = messages[0]!.content as Array<{ cache_control?: unknown }>;
    expect(blocks[0]!.cache_control).toEqual(eph);
    expect(blocks[1]!.cache_control).toBeUndefined();
    expect(blocks[2]!.cache_control).toBeUndefined();
  });

  it('no-ops on an empty string message', () => {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: '' }];
    markConversationCacheBreakpoint(messages);
    expect(messages[0]!.content).toBe('');
  });
});
