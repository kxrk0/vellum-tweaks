import { describe, it, expect } from 'vitest';
import { extractCatchUpTail, type CatchUpMessage } from './catch-up';

const user = (text: string): CatchUpMessage => ({ role: 'user', content: text });
const assistant = (...texts: string[]): CatchUpMessage => ({
  role: 'assistant',
  content: texts.map((t) => ({ type: 'text', text: t })),
});
const toolResultFrame = (): CatchUpMessage => ({
  role: 'user',
  content: [{ type: 'tool_result' }, { type: 'tool_result' }],
});
const toolUseTurn = (text: string): CatchUpMessage => ({
  role: 'assistant',
  content: [{ type: 'text', text }, { type: 'tool_use' }],
});

describe('extractCatchUpTail', () => {
  it('returns empty for empty history and no partial', () => {
    expect(extractCatchUpTail([], '')).toBe('');
  });

  it('collects assistant text streamed after the last real user message', () => {
    const history = [user('do the thing'), assistant('working on it')];
    expect(extractCatchUpTail(history, '')).toBe('working on it');
  });

  it('stops at the last real user message — earlier turns stay out', () => {
    const history = [
      user('first ask'),
      assistant('old answer'),
      user('second ask'),
      assistant('fresh answer'),
    ];
    expect(extractCatchUpTail(history, '')).toBe('fresh answer');
  });

  it('walks through tool_result frames instead of breaking on them', () => {
    const history = [
      user('run the loop'),
      toolUseTurn('let me check the file'),
      toolResultFrame(),
      assistant('found it, fixing now'),
    ];
    expect(extractCatchUpTail(history, '')).toBe('let me check the file\nfound it, fixing now');
  });

  it('appends the in-flight partial after the committed tail', () => {
    const history = [user('go'), assistant('step one done')];
    expect(extractCatchUpTail(history, 'step two in prog')).toBe('step one done\nstep two in prog');
  });

  it('returns just the partial when nothing is committed yet', () => {
    expect(extractCatchUpTail([user('go')], 'streaming…')).toBe('streaming…');
  });

  it('handles string-content assistant messages', () => {
    const history: CatchUpMessage[] = [user('go'), { role: 'assistant', content: 'plain string' }];
    expect(extractCatchUpTail(history, '')).toBe('plain string');
  });

  it('joins multiple text blocks within one assistant turn in order', () => {
    const history = [user('go'), assistant('part a', 'part b')];
    expect(extractCatchUpTail(history, '')).toBe('part a\npart b');
  });
});
