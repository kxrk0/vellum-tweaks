import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { countDiagnostics } from './lsp-counts';
import type { Diagnostic } from '@shared/types';

/**
 * `/pulse` told the model the code was clean, every time.
 *
 * `PulseAggregator.buildLsp()` was `// TODO(pulse): main-side LSP aggregation
 * — v1 returns zeros; the renderer overlays its own Monaco diagnostic cache
 * on top of this snapshot`, and it returned `{errors: 0, warnings: 0, info: 0,
 * hints: 0}`. No renderer overlays anything: the Pulse dashboard was deleted
 * on 2026-09-19 and the only consumer left is the `/pulse` slash command,
 * which dumps the snapshot INTO THE PROMPT. So every `/pulse` has been
 * handing the model the line `- **LSP**: 0 diagnostics (0 errors / 0
 * warnings)` as a fact about the workspace.
 *
 * The source was one module over the whole time. `DiagnosticsBridge.collect()`
 * asks the renderer for its Monaco markers, and it already draws the
 * distinction this needs: `answered: false` when nobody replied, which its own
 * doc spells out — "Nobody answered is not the code is fine". Zeros erased
 * exactly that difference, which is the rule `previewDiagnostics` and
 * `cacheReadTokens` both state in their own words.
 */

const d = (severity: Diagnostic['severity'], path = 'src/a.ts'): Diagnostic => ({
  path,
  line: 1,
  col: 1,
  severity,
  message: 'x',
});

describe('countDiagnostics', () => {
  it('answers null when nobody looked', () => {
    // The timeout, a destroyed window, or no editor listening at all.
    expect(countDiagnostics({ answered: false, markers: [], inspectedFiles: 0 })).toBeNull();
  });

  it('answers zeros when somebody looked and found nothing', () => {
    // Different fact, different value — an open editor with a clean file.
    expect(countDiagnostics({ answered: true, markers: [], inspectedFiles: 3 })).toEqual({
      errors: 0,
      warnings: 0,
      info: 0,
      hints: 0,
    });
  });

  it('counts each severity into its own bucket', () => {
    const answer = {
      answered: true,
      inspectedFiles: 2,
      markers: [d('error'), d('error'), d('warning'), d('info'), d('hint'), d('hint'), d('hint')],
    };
    expect(countDiagnostics(answer)).toEqual({ errors: 2, warnings: 1, info: 1, hints: 3 });
  });

  it('ignores a severity it does not know rather than miscounting it', () => {
    const answer = {
      answered: true,
      inspectedFiles: 1,
      markers: [d('error'), { ...d('error'), severity: 'fatal' as Diagnostic['severity'] }],
    };
    expect(countDiagnostics(answer)).toEqual({ errors: 1, warnings: 0, info: 0, hints: 0 });
  });
});

/**
 * The two places the honesty can be lost: the aggregator still returning a
 * constant, and `/pulse` printing zeros for a snapshot that says nobody
 * answered.
 */
describe('the count reaches the snapshot and the reader', () => {
  const read = (...p: string[]): string =>
    stripComments(readFileSync(join(process.cwd(), ...p), 'utf-8'));

  it('the aggregator asks rather than asserting', () => {
    const agg = read('src', 'main', 'pulse', 'aggregator.ts');
    expect(agg, 'aggregator.ts never calls countDiagnostics').toContain('countDiagnostics(');
    expect(agg, 'buildLsp still hard-codes a clean workspace').not.toMatch(
      /errors: 0, warnings: 0, info: 0, hints: 0/
    );
  });

  it('/pulse says nobody answered instead of printing zeros', () => {
    const slashes = read('src', 'renderer', 'src', 'lib', 'slash-commands.ts');
    const pulse = /id: 'pulse'[\s\S]*?\n};/.exec(slashes);
    expect(pulse, 'no pulse command found').not.toBeNull();
    // Touching null is not the same as SAYING it: `snap.lsp ?? {errors: 0…}`
    // reads as a null check and prints the lie anyway. The mutation sweep
    // walked exactly that through an earlier version of this line.
    expect(pulse![0], '/pulse does not branch on the unanswered case').toContain(
      'snap.lsp === null'
    );
    expect(pulse![0], '/pulse defaults an unanswered snapshot back to zeros').not.toMatch(
      /snap\.lsp\s*\?\?/
    );
  });
});
