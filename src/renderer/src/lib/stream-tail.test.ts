// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { settleStreamTail } from './stream-tail';

describe('settleStreamTail', () => {
  it('closes inline code that is still being typed', () => {
    expect(settleStreamTail('see `src/main/ipc')).toBe('see `src/main/ipc`');
  });

  it('leaves closed inline code alone', () => {
    expect(settleStreamTail('see `src/main` and')).toBe('see `src/main` and');
  });

  it('closes strong that is still being typed', () => {
    expect(settleStreamTail('**Sebep')).toBe('**Sebep**');
  });

  it('waits for the first character after the marker', () => {
    expect(settleStreamTail('**')).toBe('**');
    expect(settleStreamTail('word `')).toBe('word `');
  });

  it('ignores markers inside a finished code span', () => {
    expect(settleStreamTail('run `a ** b` now')).toBe('run `a ** b` now');
  });

  it('leaves a single asterisk alone — it is a bullet as often as emphasis', () => {
    expect(settleStreamTail('* first item')).toBe('* first item');
  });

  it('leaves an underscore alone', () => {
    expect(settleStreamTail('call get_user and')).toBe('call get_user and');
  });

  it('does not touch text inside an open fence', () => {
    const src = '```ts\nconst a = `template';
    expect(settleStreamTail(src)).toBe(src);
  });

  it('works on the last line only', () => {
    expect(settleStreamTail('done `a`\n\nnow `b')).toBe('done `a`\n\nnow `b`');
  });

  it('leaves a settled answer untouched', () => {
    const src = 'One **two** three `four`.\n\n- a\n- b';
    expect(settleStreamTail(src)).toBe(src);
  });

  it('is a no-op on an empty tail line', () => {
    expect(settleStreamTail('paragraph\n')).toBe('paragraph\n');
  });
});
