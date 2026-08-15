import { describe, it, expect } from 'vitest';
import { buildWorkingSet, MAX_WORKING_SET } from './working-set';

const noDeps = { dependents: () => [] };

describe('buildWorkingSet', () => {
  it('lists the trail newest first — the file in hand leads', () => {
    expect(buildWorkingSet(['a.ts', 'b.ts', 'c.ts'], noDeps)).toEqual(['c.ts', 'b.ts', 'a.ts']);
  });

  it('names each file s importers so blast radius is visible', () => {
    const out = buildWorkingSet(['src/core.ts'], {
      dependents: () => ['src/a.ts', 'src/b.ts'],
    });
    expect(out[0]).toBe('src/core.ts ← src/a.ts, src/b.ts');
  });

  it('counts importers past the first few instead of listing them all', () => {
    const out = buildWorkingSet(['src/core.ts'], {
      dependents: () => ['a', 'b', 'c', 'd', 'e'],
    });
    expect(out[0]).toBe('src/core.ts ← a, b, c +2 more');
  });

  it('deduplicates a re-touched file to its newest position', () => {
    expect(buildWorkingSet(['a.ts', 'b.ts', 'a.ts'], noDeps)).toEqual(['a.ts', 'b.ts']);
  });

  it('caps the list so the section stays a summary', () => {
    const many = Array.from({ length: 40 }, (_, i) => `f${i}.ts`);
    expect(buildWorkingSet(many, noDeps)).toHaveLength(MAX_WORKING_SET);
  });

  it('survives a graph that throws — it is an optimisation, not a dependency', () => {
    const out = buildWorkingSet(['a.ts'], {
      dependents: () => {
        throw new Error('graph not built');
      },
    });
    expect(out).toEqual(['a.ts']);
  });

  it('is empty for a turn that has touched nothing', () => {
    expect(buildWorkingSet([], noDeps)).toEqual([]);
  });
});
