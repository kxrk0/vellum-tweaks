import { describe, it, expect } from 'vitest';
import { wrapContext, stripContext, CONTEXT_OPEN, CONTEXT_CLOSE } from './context-envelope';

describe('context envelope', () => {
  it('wraps the blocks the harness added and strips back to the words the user typed', () => {
    const ctx = wrapContext(['<terminal>npm test failed</terminal>', 'auto: chunk']);
    expect(ctx.startsWith(CONTEXT_OPEN)).toBe(true);
    expect(ctx.endsWith(CONTEXT_CLOSE)).toBe(true);
    expect(stripContext(`${ctx}\n\nfix the tests`)).toBe('fix the tests');
  });

  it('is empty when there is nothing to wrap, and leaves a plain message alone', () => {
    expect(wrapContext(['', '  '])).toBe('');
    expect(stripContext('just words')).toBe('just words');
  });

  it('still strips the older unmarked auto-context block from a recorded transcript', () => {
    const old = '<!-- auto-context — semantically related code -->\n\n`a.ts:1-2`\n```\nx\n```\n\n---\n\nprojeyi inceler misin';
    expect(stripContext(old)).toBe('projeyi inceler misin');
  });
});
