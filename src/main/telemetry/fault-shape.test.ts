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

  it('the harness copy still matches this one, on every branch', () => {
    // Lift BOTH bodies out of their sources and run them side by side.
    //
    // The earlier version of this test compared five inputs — a path, an
    // ENOENT, a refusal, a long string and an empty one — and not one of them
    // held a regex literal, which is the only branch the two copies had
    // actually drifted on. It stayed green for as long as the drift existed.
    // Measured when that was found, three of six inputs disagreed, including
    // `Invalid regular expression: /resolvePath(p: string)/` — the exact case
    // the test above names as the reason that branch exists. So the harness's
    // `--collect-faults` was failing to collapse the shape the feature was
    // built for, and that file is what feeds Marginalia's pitfalls section.
    const read = (...rel: string[]): string =>
      fs
        .readFileSync(path.join(__dirname, '..', '..', '..', ...rel), 'utf-8')
        .replace(/\r\n/g, '\n');

    const lift = (src: string, head: string, rename?: string): ((t: string) => string) => {
      const from = src.indexOf(head);
      expect(from, head).toBeGreaterThan(-1);
      const to = src.indexOf('\n}\n', from) + 3;
      expect(to).toBeGreaterThan(from);
      const body = src.slice(from, to).replace(head, rename ?? head);
      return new Function(`${body}; return faultShapeOf;`)() as (t: string) => string;
    };

    const harnessCopy = lift(read('scripts', 'run-evals.mjs'), 'function faultShapeOf(text) {');
    // The TypeScript one is lifted the same way rather than imported, so the
    // comparison is body against body — a change to either side shows up here
    // instead of only in whichever one a caller happens to exercise.
    const ours = lift(
      read('src', 'main', 'telemetry', 'tool-metrics.ts'),
      'export function faultShapeOf(text: string): string {',
      'function faultShapeOf(text) {'
    );

    // At least one input per replace, plus the shapes this repo's own tools
    // actually produce.
    const corpus: string[] = [
      "Command failed: 'npm test' in C:\\a\\b\\c exited with 1",
      'ENOENT: no such file or directory, open <path>/x.ts',
      'read_file refused: src/main/agent/agent.ts has not been read',
      'Invalid regular expression: /resolvePath(p: string)/: Unterminated group',
      'Invalid regular expression: /verify\\w+\\(/: bad',
      'Invalid regular expression: /a b c/: x',
      'no match for // in file',
      'search_files found nothing for /handleAuth|verifySession/ in src',
      'Failed to match 3/4 block(s) — SEARCH not found, nearest region shown.',
      'Missing required field: "path". Re-call the tool with this field included.',
      '"test/strings.test.js" no longer exists, so there is nothing to search.',
      'x'.repeat(400),
      '',
    ];

    // Plus a deterministic sweep, so drift has to survive more than a list
    // someone remembered to extend.
    const parts = [
      'C:\\r\\p\\f.ts',
      'a/b/c.ts',
      "'quoted'",
      '"dq"',
      '`tick`',
      '/re gex/',
      '//',
      '/x/',
      '42',
      'word',
      '(',
      ')',
      ' ',
      ':',
    ];
    for (const a of parts) {
      for (const b of parts) corpus.push(`failed ${a} at ${b} now`);
    }

    for (const input of corpus) {
      expect(harnessCopy(input), JSON.stringify(input)).toBe(ours(input));
    }
    // And the lifted body agrees with the export the app actually calls.
    expect(ours('Failed to match 3/4 block(s).')).toBe(faultShapeOf('Failed to match 3/4 block(s).'));
  });
});
