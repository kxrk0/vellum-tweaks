import { describe, it, expect } from 'vitest';
import { findFailureRegions, truncateToolOutput, TOOL_RESULT_MAX_LINES } from './trim-output';

/** A test run: banner, a wall of passes, one real failure, a summary. */
function testRun(passes: number, opts: { failAt?: number } = {}): string {
  const failAt = opts.failAt ?? Math.floor(passes / 2);
  const lines = ['$ npm test', 'RUN v4.1.9 /repo', ''];
  for (let i = 0; i < passes; i++) {
    if (i === failAt) {
      lines.push(
        ' FAIL  src/auth.test.ts > verifySession > rejects an expired token',
        'AssertionError: expected false to be true',
        'Expected: true',
        'Received: false',
        '  at src/auth.test.ts:42:18'
      );
    }
    lines.push(` ✓ src/mod${i}.test.ts > case ${i} passed`);
  }
  lines.push('', 'Test Files  1 failed | 40 passed (41)', 'Tests  1 failed | 812 passed (813)');
  return lines.join('\n');
}

describe('findFailureRegions', () => {
  it('finds nothing in a clean run', () => {
    const lines = Array.from({ length: 500 }, (_, i) => ` ✓ case ${i} passed`);
    expect(findFailureRegions(lines)).toEqual([]);
  });

  it.each([
    ['vitest', ' FAIL  src/a.test.ts'],
    ['mark', ' ✕ rejects an expired token'],
    ['tsc', "src/a.ts(4,1): error TS2322: Type 'x' is not assignable"],
    ['npm', 'npm ERR! code ELIFECYCLE'],
    ['python', 'Traceback (most recent call last)'],
    ['go', 'panic: runtime error: index out of range'],
    ['assertion', 'AssertionError: expected false to be true'],
    ['rustc', 'error[E0308]: mismatched types'],
  ])('recognises a %s failure', (_name, line) => {
    expect(findFailureRegions(['ok', line, 'ok'])).toHaveLength(1);
  });

  it('does not fire on ordinary passing output', () => {
    const lines = [
      ' ✓ handles an error path correctly',
      'Reading error-handling.ts',
      'no errors found',
      '  errors: 0',
    ];
    expect(findFailureRegions(lines)).toEqual([]);
  });

  it('merges failures that sit close together', () => {
    const lines = ['a', 'FAIL one', 'b', 'c', 'FAIL two', 'd'];
    expect(findFailureRegions(lines)).toHaveLength(1);
  });

  it('keeps distant failures as separate regions', () => {
    const lines = ['FAIL one', ...Array.from({ length: 50 }, () => 'pass'), 'FAIL two'];
    expect(findFailureRegions(lines)).toHaveLength(2);
  });
});

describe('truncateToolOutput on a failing run', () => {
  const content = testRun(TOOL_RESULT_MAX_LINES + 500);
  const trimmed = truncateToolOutput(content);

  it('keeps the failure that head-and-tail would have dropped', () => {
    // The whole point: the assertion is in the middle of the output.
    expect(trimmed).toContain('rejects an expired token');
    expect(trimmed).toContain('AssertionError: expected false to be true');
    expect(trimmed).toContain('Received: false');
  });

  it('keeps the banner and the summary', () => {
    expect(trimmed).toContain('$ npm test');
    expect(trimmed).toContain('Tests  1 failed | 812 passed (813)');
  });

  it('actually shrinks the output', () => {
    expect(trimmed.length).toBeLessThan(content.length);
  });

  it('says what it dropped', () => {
    expect(trimmed).toMatch(/passing lines hidden/);
    expect(trimmed).toMatch(/output trimmed to the 1 failing section/);
  });

  it('leaves a run that fits alone', () => {
    const small = testRun(20);
    expect(truncateToolOutput(small)).toBe(small);
  });

  it('still head-and-tails a clean oversized run', () => {
    const clean = Array.from(
      { length: TOOL_RESULT_MAX_LINES + 500 },
      (_, i) => ` ✓ src/mod${i}.test.ts > case ${i} passed`
    ).join('\n');
    const out = truncateToolOutput(clean);
    expect(out).toMatch(/lines .+ hidden/);
    expect(out).not.toMatch(/failing section/);
  });

  it('carries the recovery hint through', () => {
    const out = truncateToolOutput(content, 'full output at //tool-output/run.txt');
    expect(out).toContain('//tool-output/run.txt');
  });

  it('handles a failure inside the banner without duplicating it', () => {
    const lines = ['npm ERR! code ELIFECYCLE', ...Array.from({ length: 3000 }, () => 'noise')];
    const out = truncateToolOutput(lines.join('\n'));
    expect(out.match(/npm ERR! code ELIFECYCLE/g)).toHaveLength(1);
  });
});
