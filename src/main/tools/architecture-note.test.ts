import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Architecture rules were computed on every write and thrown away.
 *
 * `.vellum/architecture.yaml` is loaded at boot, `ArchitectureValidator` runs
 * on every write, and the violations ride into the diff-approval payload —
 * where `DiffPreviewOverlay` renders them properly. That overlay only opens in
 * `ask` and `plan`. Bypass is the app's mode, so no overlay ever opened: the
 * user who wrote the rules got nothing, and the agent — the one party that
 * could act on them — was never told at all.
 *
 * The note is built inside file-ops from a plain array, so it is checked here
 * through the module's own source rather than by constructing a ToolContext:
 * what matters is that the write paths carry it.
 */
const SRC = fs.readFileSync(path.resolve(__dirname, 'file-ops.ts'), 'utf8');

describe('architecture violations reach the model', () => {
  it('every successful write path appends the note', () => {
    // The four result strings a successful write or patch returns. Matched on
    // the template alone: one of them sits in a multi-line `return {`, and a
    // pattern that assumed the single-line shape found three and missed it —
    // which is how the note came to be missing from that path in the first
    // place.
    const results = SRC.match(/content: `(?:Wrote|Applied)[^`]*`/g) ?? [];
    expect(results.length, 'expected the four write/patch result strings').toBeGreaterThanOrEqual(4);
    for (const r of results) {
      expect(r, `a write result without the architecture note: ${r.slice(0, 60)}`).toContain(
        '${archNote}'
      );
    }
  });

  it('both write tools compute the note from their own violations', () => {
    expect(SRC).toContain('const archNote = architectureNote(violations);');
    expect(SRC).toContain('const archNote = architectureNote(patchViolations);');
  });

  it('errors are named and warnings are only counted', () => {
    // A rule the user marked `warning` is a preference; a wall of them after
    // every write is how a signal becomes noise.
    const fn = SRC.slice(SRC.indexOf('function architectureNote'));
    const body = fn.slice(0, fn.indexOf('\n}'));
    expect(body).toContain("severity === 'error'");
    expect(body).toContain("severity === 'warning'");
    expect(body).toContain('v.ruleId');
    // Warnings are summarised, never listed one by one.
    expect(body).not.toMatch(/warnings\s*\.\s*map\(/);
  });

  it('says nothing when nothing is wrong', () => {
    const fn = SRC.slice(SRC.indexOf('function architectureNote'));
    expect(fn.slice(0, fn.indexOf('\n}'))).toContain("return ''");
  });
});
