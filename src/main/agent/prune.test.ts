import { describe, expect, it } from 'vitest';
import { pruneToolResults } from './prune';
import type { ContentBlock, Message } from '../providers/types';

const LONG = 'x'.repeat(2000);
const SHORT = 'short output';

const toolResult = (content: string): Message => ({
  role: 'user',
  content: [{ type: 'tool_result', tool_use_id: 't1', content }],
});

describe('pruneToolResults', () => {
  it('prunes long string tool_result bodies, keeping the head', () => {
    const out = pruneToolResults([toolResult(LONG)]);
    const block = (out[0]!.content as ContentBlock[])[0] as { content: string };
    expect(block.content.length).toBeLessThan(500);
    expect(block.content.startsWith('xxxx')).toBe(true);
    expect(block.content).toContain('[pruned');
  });

  it('leaves short results and non-tool_result content untouched (same refs)', () => {
    const short = toolResult(SHORT);
    const assistant: Message = { role: 'assistant', content: [{ type: 'text', text: LONG }] };
    const plainUser: Message = { role: 'user', content: LONG };
    const out = pruneToolResults([short, assistant, plainUser]);
    expect(out[0]).toBe(short);
    expect(out[1]).toBe(assistant);
    expect(out[2]).toBe(plainUser);
  });

  it('does not mutate the input', () => {
    const msg = toolResult(LONG);
    const before = JSON.stringify(msg);
    pruneToolResults([msg]);
    expect(JSON.stringify(msg)).toBe(before);
  });

  it('prunes text parts and drops images inside block-array results', () => {
    const msg: Message = {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 't1',
          content: [
            { type: 'text', text: LONG },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
          ],
        } as unknown as ContentBlock,
      ],
    };
    const out = pruneToolResults([msg]);
    const inner = ((out[0]!.content as ContentBlock[])[0] as { content: Array<{ type: string; text?: string }> }).content;
    expect(inner[0]!.text).toContain('[pruned');
    expect(inner[1]!.type).toBe('text');
    expect(inner[1]!.text).toContain('image');
  });
});

describe('pruneToolResults skipTail', () => {
  const bigResult = (id: string) => ({
    role: 'user' as const,
    content: [{ type: 'tool_result' as const, tool_use_id: id, content: 'x'.repeat(2000) }],
  });

  it('leaves the last N messages untouched', () => {
    const messages = [bigResult('a'), bigResult('b'), bigResult('c')];
    const out = pruneToolResults(messages, 2);
    expect(out[0]).not.toBe(messages[0]);
    expect(out[1]).toBe(messages[1]);
    expect(out[2]).toBe(messages[2]);
  });

  it('skipTail 0 keeps the old behaviour (everything prunable)', () => {
    const messages = [bigResult('a'), bigResult('b')];
    const out = pruneToolResults(messages);
    expect(out[0]).not.toBe(messages[0]);
    expect(out[1]).not.toBe(messages[1]);
  });
});
