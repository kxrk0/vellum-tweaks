// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { selectionToPrompt, MAX_SELECTION_CHARS } from './terminal-selection';

describe('selectionToPrompt', () => {
  it('fences what was selected and adds no words of its own', () => {
    expect(selectionToPrompt('npm ERR! code ELIFECYCLE')).toBe(
      '```sh\nnpm ERR! code ELIFECYCLE\n```'
    );
  });

  it('drops the padding xterm adds to a block selection', () => {
    expect(selectionToPrompt('error: boom   \n  at main   \n')).toBe(
      '```sh\nerror: boom\n  at main\n```'
    );
  });

  it('is nothing when the selection is only whitespace', () => {
    expect(selectionToPrompt('   \n\n  ')).toBeNull();
    expect(selectionToPrompt('')).toBeNull();
  });

  it('does not let a fence in the output close ours', () => {
    const out = selectionToPrompt('see ```js\nconst a = 1\n```')!;
    expect(out.startsWith('````sh')).toBe(true);
    expect(out.endsWith('````')).toBe(true);
  });

  it('keeps the tail of a long selection, because that is where the error is', () => {
    const body = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
    const out = selectionToPrompt(`${body}\nFAILED: the last frame`)!;
    expect(out).toContain('FAILED: the last frame');
    expect(out).not.toContain('line 0\n');
    expect(out).toMatch(/\[\d+ earlier lines not included\]/);
    expect(out.length).toBeLessThan(MAX_SELECTION_CHARS + 200);
  });

  it('starts a trimmed selection on a whole line', () => {
    const out = selectionToPrompt('x'.repeat(MAX_SELECTION_CHARS) + '\ntail')!;
    expect(out).not.toMatch(/\nx+\n/);
  });
});

import { terminalChatSource } from './terminal-selection';

describe('terminalChatSource', () => {
  it('lets a selection outrank the last command', () => {
    const s = terminalChatSource('TypeError: x is not a function', 'npm test\nok', 'tail');
    expect(s).toEqual({
      text: '```sh\nTypeError: x is not a function\n```',
      fromSelection: true,
    });
  });

  it('falls back to the last command when nothing is selected', () => {
    expect(terminalChatSource('', 'npm test\nok', 'tail')).toEqual({
      text: 'npm test\nok',
      fromSelection: false,
    });
  });

  it('falls back to the tail when no command has completed', () => {
    expect(terminalChatSource('  \n ', null, 'the visible tail')).toEqual({
      text: 'the visible tail',
      fromSelection: false,
    });
  });

  it('is nothing at all when the terminal is empty', () => {
    expect(terminalChatSource('', null, '   \n')).toBeNull();
  });
});
