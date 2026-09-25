// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildFindingsFixMessage, findingsPullRequest, parseFindingLine, parseFindings } from './review-findings';

describe('parseFindingLine', () => {
  it('reads the shape the brief asks for', () => {
    expect(parseFindingLine('[major] src/export.ts:12 — config read twice — cache it')).toEqual({
      kind: 'finding',
      severity: 'major',
      path: 'src/export.ts',
      line: 12,
      issue: 'config read twice',
      fix: 'cache it',
      raw: '[major] src/export.ts:12 — config read twice — cache it',
    });
  });

  it('forgives the separators and wrappers models reach for', () => {
    expect(parseFindingLine('- [Blocker] `src/a.ts:3:9` - null deref - guard it')).toMatchObject({
      severity: 'blocker', path: 'src/a.ts', line: 3, issue: 'null deref', fix: 'guard it',
    });
    expect(parseFindingLine('minor: README.md – typo in the title')).toMatchObject({
      severity: 'minor', path: 'README.md', line: null, issue: 'typo in the title', fix: '',
    });
  });

  it('keeps a line it cannot read, as it came', () => {
    expect(parseFindingLine('Overall this is close; see below.')).toEqual({ kind: 'text', raw: 'Overall this is close; see below.' });
    expect(parseFindingLine('[major] somewhere in the export code')).toMatchObject({ kind: 'text' });
  });

  it('skips blank lines', () => {
    expect(parseFindings('\n[minor] a.ts:1 — x\n\n')).toHaveLength(1);
  });
});

describe('findingsPullRequest', () => {
  it('reads pr=N from the fence', () => {
    expect(findingsPullRequest('pr=42')).toBe(42);
    expect(findingsPullRequest('pr=#7 other')).toBe(7);
    expect(findingsPullRequest('')).toBeNull();
  });
});

describe('buildFindingsFixMessage', () => {
  it('carries the findings as the reviewer wrote them', () => {
    const rows = parseFindings('[major] src/a.ts:1 — x — y\n[blocker] src/b.ts:2 — z').filter((r) => r.kind === 'finding');
    const msg = buildFindingsFixMessage(rows as never);
    expect(msg).toContain('- [major] src/a.ts:1 — x — y');
    expect(msg).toContain('- [blocker] src/b.ts:2 — z');
    expect(msg).toMatch(/say which you did not fix/);
  });
});
