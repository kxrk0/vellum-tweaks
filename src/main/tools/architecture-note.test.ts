import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { architectureNote } from './file-ops';
// From @shared/types, where `file-ops.ts` gets it. This said
// `from '../architecture/validator'`, which has never exported that name —
// a type-only import, so esbuild erased it and the test ran with the
// annotation unchecked. Nothing told it, because `npm run typecheck`
// EXCLUDES `src/**/*.test.ts`.
import type { ArchRuleViolation } from '@shared/types';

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
 * `architectureNote` is a pure `(violations) => string`, so it is CALLED here.
 * It used to be checked by grepping its own source for the strings it happens
 * to contain, which meant the two branches could be swapped — errors counted,
 * warnings enumerated — and all four tests still passed, while the model got
 * a wall of soft preferences and no word about the rule it actually broke.
 * What stays a source test is the one thing a call cannot see: that every
 * write path appends the note at all.
 */
const SRC = fs.readFileSync(path.resolve(__dirname, 'file-ops.ts'), 'utf8');

const v = (over: Partial<ArchRuleViolation> = {}): ArchRuleViolation =>
  ({
    severity: 'error',
    message: 'ui must not import from main',
    ruleId: 'layer-boundary',
    ...over,
  }) as ArchRuleViolation;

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

  it('says nothing when nothing is wrong', () => {
    expect(architectureNote([])).toBe('');
  });

  it('names the errors — rule id, message and line', () => {
    const note = architectureNote([v({ line: 42 })]);
    expect(note).toContain('breaks 1 rule(s)');
    expect(note).toContain('layer-boundary');
    expect(note).toContain('ui must not import from main');
    expect(note).toContain('line 42');
  });

  it('counts the warnings and lists none of them', () => {
    // A rule the user marked `warning` is a preference; a wall of them after
    // every write is how a signal becomes noise.
    const warnings = Array.from({ length: 6 }, (_, i) =>
      v({ severity: 'warning', ruleId: `soft-${i}`, message: `prefer something ${i}` })
    );
    const note = architectureNote(warnings);
    expect(note).toContain('6 architecture warning(s)');
    for (const w of warnings) {
      expect(note).not.toContain(w.ruleId);
      expect(note).not.toContain(w.message);
    }
  });

  it('caps a long error list and says how many it cut', () => {
    const many = Array.from({ length: 9 }, (_, i) => v({ ruleId: `r${i}` }));
    const note = architectureNote(many);
    expect(note).toContain('breaks 9 rule(s)');
    expect(note).toContain('(+4 more)');
    expect(note).toContain('r4');
    expect(note).not.toContain('r5');
  });

  it('reports both kinds together, errors first', () => {
    const note = architectureNote([v({ severity: 'warning', ruleId: 'soft' }), v({ ruleId: 'hard' })]);
    expect(note.indexOf('hard')).toBeLessThan(note.indexOf('warning(s)'));
    expect(note).toContain('1 architecture warning(s)');
  });
});
