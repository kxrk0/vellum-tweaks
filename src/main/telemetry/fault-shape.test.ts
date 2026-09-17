import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { faultShapeOf } from './tool-metrics';

/**
 * The eval harness carries its own copy of faultShapeOf — it is plain ESM run
 * by node, and this one is TypeScript inside the Electron main process. Two
 * copies of a normalisation drift, and when they do, the shapes the harness
 * collects stop matching the shapes the app records: the same failure counted
 * twice under two names, and a measurement of the pitfalls section that is
 * measuring the wrong thing.
 */

describe('faultShapeOf', () => {
  it('collapses the parts that make one failure look like two', () => {
    const shape = faultShapeOf(
      "Command failed: 'npm run build' in C:\\Users\\o\\repo\\src exited with 127\nmore lines"
    );
    expect(shape).not.toContain('127');
    expect(shape).not.toContain('npm run build');
    expect(shape).toContain('<n>');
    expect(shape).toContain('<value>');
  });

  it('keeps two genuinely different failures apart', () => {
    expect(faultShapeOf('ENOENT: no such file')).not.toBe(faultShapeOf('EACCES: permission denied'));
  });

  it('is bounded — a stack trace is not a shape', () => {
    expect(faultShapeOf('x'.repeat(500)).length).toBeLessThanOrEqual(160);
  });

  it('collapses a regex literal, which errors embed unquoted', () => {
    // `search_files` returns the engine's own message, and the engine prints
    // the offending pattern between slashes. Four near-miss patterns produced
    // four different shapes until this, so the repeated-approach guard in
    // agent.ts could not see the wall it was built for (traced 2026-09-17).
    const shape = (p: string) =>
      faultShapeOf(`Invalid regular expression: /${p}/: Unterminated group`);
    expect(shape('resolvePath(p')).toBe(shape('resolvePath('));
    expect(shape('resolvePath(p: string)')).toBe(shape('resolvePath('));
    expect(shape('resolvePath(')).toContain('<value>');
  });

  it('a pattern that looks like a drive path still normalises as one', () => {
    // A KNOWN edge, recorded rather than hidden: `p:/` inside a pattern is
    // indistinguishable from a Windows drive root, and the path rule runs
    // first, so `/resolvePath(p:/` comes out as <path> and does not group with
    // its siblings. Reordering the rules would break real drive paths
    // (`C:/Users/o/x.ts` would lose `/Users/` to the regex rule), which is the
    // worse trade — this costs one missed grouping, that would corrupt every
    // path on Windows.
    const drivey = faultShapeOf('Invalid regular expression: /resolvePath(p:/: Unterminated group');
    expect(drivey).toContain('<path>');
  });

  it('the harness copy still matches this one', () => {
    // Read the harness's function out of the script and run it here. A test
    // that only asserts the harness HAS a copy would pass while the copy was
    // wrong; this one fails the moment the two disagree on an input.
    // Normalised to \n first: this repo checks out CRLF (core.autocrlf), and
    // the terminator below would never match against \r\n.
    const script = fs
      .readFileSync(path.join(__dirname, '..', '..', '..', 'scripts', 'run-evals.mjs'), 'utf-8')
      .replace(/\r\n/g, '\n');
    const start = script.indexOf('function faultShapeOf(text) {');
    expect(start).toBeGreaterThan(-1);
    const end = script.indexOf('\n}\n', start) + 3;
    expect(end).toBeGreaterThan(start);
    const harnessCopy = new Function(`${script.slice(start, end)}; return faultShapeOf;`)() as (
      t: string
    ) => string;

    for (const input of [
      "Command failed: 'npm test' in C:\\a\\b\\c exited with 1",
      'ENOENT: no such file or directory, open <path>/x.ts',
      'read_file refused: src/main/agent/agent.ts has not been read',
      'x'.repeat(400),
      '',
    ]) {
      expect(harnessCopy(input)).toBe(faultShapeOf(input));
    }
  });
});
