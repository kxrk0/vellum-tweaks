import { describe, it, expect } from 'vitest';
import { extractImports, ArchitectureValidator } from './validator';

describe('extractImports', () => {
  it('extracts named / namespace / default / type imports', () => {
    const src = [
      "import { a, b } from 'mod-a';",
      "import * as ns from 'mod-b';",
      "import def from 'mod-c';",
      "import type { T } from 'mod-d';",
    ].join('\n');
    expect(extractImports(src).sort()).toEqual(['mod-a', 'mod-b', 'mod-c', 'mod-d']);
  });

  it('extracts side-effect imports (the regression — used to slip past forbidden-import)', () => {
    const src = "import 'reflect-metadata';\nimport \"./styles.css\";";
    expect(extractImports(src)).toEqual(['reflect-metadata', './styles.css']);
  });

  it('extracts mid-line require() and dynamic import() calls (the regression — line-anchored regex missed them)', () => {
    expect(extractImports("const x = require('legacy-dep');")).toEqual(['legacy-dep']);
    expect(extractImports('const m = await import("dyn-dep");')).toEqual(['dyn-dep']);
  });

  it('extracts an indented statement import', () => {
    expect(extractImports("    import { x } from 'indented';")).toEqual(['indented']);
  });

  it('does not double-count a normal from-import', () => {
    expect(extractImports("import { x } from 'only-once';")).toEqual(['only-once']);
  });

  it('returns empty for content with no imports', () => {
    expect(extractImports('const x = 1;\nfunction f() { return x; }')).toEqual([]);
  });
});

describe('a kind the switch does not know', () => {
  it('answers nothing instead of falling off the end', async () => {
    // `evaluateRule` was an exhaustive switch with no `default`, so a kind
    // that came in from YAML returned undefined and the caller's
    // `violations.push(...v)` threw `v is not iterable` — aborting the loop
    // over every OTHER rule in the file. `ArchitectureLoader` refuses such a
    // file now, so this cannot arrive from there; the switch is total anyway,
    // because a validator reached with a config it did not vet must answer
    // rather than destroy the evaluation of the rules beside it.
    const loader = {
      current: () => ({
        rules: [
          { id: 'typo', kind: 'forbidden_import', description: 'd', severity: 'error' },
          {
            id: 'good',
            kind: 'forbidden-import',
            description: 'd',
            severity: 'error',
            forbiddenImport: { source: '**', forbidden: 'axios' },
          },
        ],
      }),
    };
    const workspace = { getRoot: () => '/w' };
    const graph = { current: () => null, dependents: () => [] };
    const validator = new ArchitectureValidator(
      loader as never,
      workspace as never,
      graph as never
    );

    const violations = await validator.validateProposed('/w/a.ts', "import axios from 'axios';\n");
    // The GOOD rule beside it still fires: that is the whole point.
    expect(violations.map((v) => v.ruleId)).toEqual(['good']);
  });
});
