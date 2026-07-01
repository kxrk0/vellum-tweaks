import { describe, it, expect } from 'vitest';
import { extractImports } from './validator';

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
