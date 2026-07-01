import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-verify-test' } }));

import { parseErrorCount } from './runner';

describe('parseErrorCount', () => {
  it('typecheck — counts `error TSxxxx` occurrences (ANSI-stripped)', () => {
    const out =
      'src/a.ts(10,5): error TS2304: Cannot find name x.\n' +
      'src/b.ts(2,1): error TS2552: Did you mean y.\n';
    expect(parseErrorCount('typecheck', out)).toBe(2);
  });

  it('typecheck — no errors → undefined', () => {
    expect(parseErrorCount('typecheck', 'clean build, no problems')).toBeUndefined();
  });

  it('lint — sums errorCount across the eslint JSON report (ignoring leading noise)', () => {
    const report = JSON.stringify([
      { filePath: 'a.ts', errorCount: 3 },
      { filePath: 'b.ts', errorCount: 1 },
      { filePath: 'c.ts', errorCount: 0 },
    ]);
    expect(parseErrorCount('lint', `> eslint\n${report}`)).toBe(4);
  });

  it('lint — non-JSON output → undefined', () => {
    expect(parseErrorCount('lint', 'eslint crashed: cannot find config')).toBeUndefined();
  });

  it('tests — parses "N failed"', () => {
    expect(parseErrorCount('tests', 'Tests  3 failed | 40 passed (43)')).toBe(3);
  });

  it('tests — no failures mentioned → undefined', () => {
    expect(parseErrorCount('tests', 'Tests  40 passed (40)')).toBeUndefined();
  });
});
