import { describe, it, expect } from 'vitest';
import { truncateToolOutput, TOOL_RESULT_MAX_CHARS } from './trim-output';

/** 500 lines of exactly 100 chars each → ~50 KB, comfortably over the cap. */
function makeLines(n: number): string[] {
  return Array.from({ length: n }, (_, i) => 'L' + String(i).padStart(4, '0') + 'x'.repeat(95));
}

describe('truncateToolOutput', () => {
  it('returns content unchanged when it already fits the budget', () => {
    const small = 'a\nb\nc';
    expect(truncateToolOutput(small)).toBe(small);
    const atCap = 'x'.repeat(TOOL_RESULT_MAX_CHARS);
    expect(truncateToolOutput(atCap)).toBe(atCap);
  });

  it('keeps WHOLE lines from head and tail and reports the exact hidden range', () => {
    const lines = makeLines(500);
    const content = lines.join('\n'); // ~50,499 chars
    expect(content.length).toBeGreaterThan(TOOL_RESULT_MAX_CHARS);

    const out = truncateToolOutput(content);
    expect(out).not.toBe(content);

    // Head begins at the very first line; tail ends at the very last line.
    expect(out.startsWith(lines[0]!)).toBe(true);
    expect(out.trimEnd().endsWith(lines[499]!)).toBe(true);

    // A middle line is hidden.
    expect(out).not.toContain('L0250');

    // The kept head lines are WHOLE (no mid-line cut): everything before the
    // marker splits back into exactly-100-char lines.
    const headPart = out.split('\n\n... [')[0]!;
    for (const l of headPart.split('\n')) {
      expect(l.length).toBe(100);
    }

    // Actionable marker with concrete line numbers and counts.
    expect(out).toContain('hidden');
    expect(out).toContain('Showing lines 1–');
    expect(out).toContain('of 500');
    // Names the tool's real parameters, so the model can act on the advice.
    expect(out).toContain('start_line/end_line');
  });

  it('falls back to a character slice for a single giant line (no line structure)', () => {
    const giant = 'x'.repeat(TOOL_RESULT_MAX_CHARS + 10_000); // one line, no \n
    const out = truncateToolOutput(giant);
    expect(out).toContain('characters truncated');
    expect(out).not.toContain('Showing lines');
    expect(out.length).toBeLessThan(giant.length);
  });

  it('falls back to a character slice when a few huge lines exhaust the budgets', () => {
    // 3 lines, each larger than the head budget → no whole head line fits.
    const content = [('a'.repeat(25_000)), ('b'.repeat(25_000)), ('c'.repeat(25_000))].join('\n');
    const out = truncateToolOutput(content);
    expect(out).toContain('characters truncated');
  });
});

/**
 * Taken verbatim from a real failing `npm test` in this repo, then padded on
 * BOTH sides — a suite with more than one failing file prints an early failure
 * far from the 30-line head and the 30-line tail, which is the case the
 * failure view exists for.
 */
describe('a failing test run keeps WHERE it failed, not only what', () => {
  const VITEST_FAILURE = [
    '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯',
    '',
    ' FAIL  src/main/tools/file-ops.test.ts > says HOW a block matched > warns when a block landed only on its first and last line',
    'AssertionError: expected \'Applied 1 block(s) to C:\\Users\\…\' to match /only on their first and last line/i',
    '',
    '- Expected:',
    '/only on their first and last line/i',
    '',
    '+ Received:',
    '"Applied 1 block(s) to g.ts. (1 block(s) matched after whitespace or indentation differences — copy from the file exactly next time)"',
    '',
    ' ❯ src/main/tools/file-ops.test.ts:564:21',
    '    562|     const { content, onDisk } = await editWith(STALE_SEARCH, REPL…',
    '    563|',
    '    564|     expect(content).toMatch(/only on their first and last line/i);',
    '       |                     ^',
    '    565|     expect(content).toMatch(/read it before editing it again/i);',
    '    566|     // Not the whitespace sentence.',
  ];

  const passing = (n: number, off: number): string[] =>
    Array.from({ length: n }, (_, i) => ` ✓ src/main/area${(i + off) % 40}/t-${i + off}.test.ts (7 tests) 12ms`);

  const run = [' RUN  v4.1.9', '', ...passing(1300, 0), ...VITEST_FAILURE, ...passing(1300, 1300)].join('\n');

  it('keeps the file:line:col and the code frame, not just the message', () => {
    const out = truncateToolOutput(run);
    expect(out.length).toBeLessThan(run.length);

    // What already worked.
    expect(out).toContain('AssertionError: expected');
    expect(out).toContain('FAIL  src/main/tools/file-ops.test.ts');

    // The line number of the assertion, and the frame under it. Without the
    // locator pattern these fall outside the ±6 window around AssertionError,
    // because the Expected/Received diff uses those six lines up.
    expect(out).toContain('file-ops.test.ts:564:21');
    expect(out).toContain('564|     expect(content).toMatch');
  });

  it('does not treat a shell prompt as a failure', () => {
    // `❯ ` at a line start is starship / oh-my-posh, and execute_command
    // results carry prompts. The locator pattern asks for path:line:col.
    const shell = [
      ...passing(1200, 0),
      '❯ npm run build',
      '❯ ls -la',
      '❯ cd src && node index.mjs',
      ...passing(1200, 1200),
    ].join('\n');

    const out = truncateToolOutput(shell);
    // No failure anywhere → the plain head-and-tail shape, not the failure one.
    expect(out).toContain('lines');
    expect(out).not.toContain('failing section(s)');
  });
});
