import { describe, expect, it } from 'vitest';
import { appendSteeringInput, steeringDisplayText } from './steering';
import type { ContentBlock, Message } from '../providers/types';

const img = (): ContentBlock =>
  ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aa==' } }) as ContentBlock;

describe('steeringDisplayText', () => {
  it('passes a plain string through', () => {
    expect(steeringDisplayText('do it')).toBe('do it');
  });

  it('joins text blocks and marks images', () => {
    expect(steeringDisplayText([{ type: 'text', text: 'look at this' }, img()])).toBe(
      'look at this [image]'
    );
    expect(steeringDisplayText([img(), img()])).toBe('[2 images]');
  });
});

describe('appendSteeringInput', () => {
  it('pushes a fresh user message when history is empty', () => {
    const history: Message[] = [];
    appendSteeringInput(history, 'also check the tests');
    expect(history).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'also check the tests' }] },
    ]);
  });

  it('pushes a fresh user message after an assistant turn', () => {
    const history: Message[] = [
      { role: 'user', content: 'do the thing' },
      { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
    ];
    appendSteeringInput(history, 'now do the next thing');
    expect(history).toHaveLength(3);
    expect(history[2]).toEqual({
      role: 'user',
      content: [{ type: 'text', text: 'now do the next thing' }],
    });
  });

  it('merges into a trailing tool_result user frame (no consecutive user messages)', () => {
    const history: Message[] = [
      { role: 'user', content: 'run it' },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 't1', name: 'execute_command', input: {} }],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
      },
    ];
    appendSteeringInput(history, 'actually use --force');
    expect(history).toHaveLength(3);
    const last = history[2]!;
    expect(Array.isArray(last.content)).toBe(true);
    expect(last.content).toEqual([
      { type: 'tool_result', tool_use_id: 't1', content: 'ok' },
      { type: 'text', text: 'actually use --force' },
    ]);
  });

  it('converts a trailing string user message to blocks and appends', () => {
    const history: Message[] = [{ role: 'user', content: 'first' }];
    appendSteeringInput(history, 'second');
    expect(history).toHaveLength(1);
    expect(history[0]!.content).toEqual([
      { type: 'text', text: 'first' },
      { type: 'text', text: 'second' },
    ]);
  });

  it('merges ContentBlock[] input (text + image) into a trailing user frame', () => {
    const history: Message[] = [
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    ];
    appendSteeringInput(history, [{ type: 'text', text: 'see screenshot' }, img()]);
    expect(history).toHaveLength(1);
    const content = history[0]!.content as ContentBlock[];
    expect(content).toHaveLength(3);
    expect(content[1]).toEqual({ type: 'text', text: 'see screenshot' });
    expect(content[2]!.type).toBe('image');
  });

  it('pushes ContentBlock[] input as a fresh user message after an assistant turn', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
    ];
    appendSteeringInput(history, [img()]);
    expect(history).toHaveLength(3);
    expect(history[2]!.role).toBe('user');
    expect((history[2]!.content as ContentBlock[])[0]!.type).toBe('image');
  });
});
