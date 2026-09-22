import { describe, it, expect } from 'vitest';
import { ruleProblems, ruleProblemSummary } from './rule-shape';

const forbidden = {
  id: 'domain-pure',
  kind: 'forbidden-import',
  description: 'domain depends on nothing',
  severity: 'error',
  forbiddenImport: { source: 'src/domain/**', forbidden: 'axios' },
};

describe('ruleProblems', () => {
  it('says nothing about rules that can be applied', () => {
    expect(ruleProblems([forbidden])).toEqual([]);
  });

  it('names a kind that is not one of the five', () => {
    // Measured against the real validator: `evaluateRule` is an exhaustive
    // switch with no `default`, so an unknown kind returns undefined, the
    // caller's `violations.push(...v)` throws `v is not iterable`, the loop
    // over EVERY rule aborts, and `file-ops.ts` catches it into `[]`. One
    // misspelling switched off the whole file, in silence.
    const problems = ruleProblems([{ ...forbidden, kind: 'forbidden_import' }]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('forbidden_import');
    expect(problems[0]).toContain('domain-pure');
  });

  it('names a rule whose kind has no block to work from', () => {
    // The quieter half: the evaluator returns [] from its own guard and the
    // rule never fires. Written by hand in a minute of using the feature.
    const { forbiddenImport: _drop, ...noBlock } = forbidden;
    const problems = ruleProblems([noBlock]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('forbiddenImport');
    expect(problems[0]).toContain('can never fire');
  });

  it('checks the block each kind actually needs', () => {
    expect(ruleProblems([{ id: 'a', kind: 'layer', severity: 'error' }])[0]).toContain('layers');
    expect(ruleProblems([{ id: 'a', kind: 'naming', severity: 'error' }])[0]).toContain('naming');
    expect(
      ruleProblems([{ id: 'a', kind: 'required-import', severity: 'error' }])[0]
    ).toContain('requiredImport');
  });

  it('asks nothing of a custom rule, which is deferred by design', () => {
    // `evaluateRule` logs it and returns [] — a documented deferral, not a
    // broken rule, and refusing the file for one would be a false report.
    expect(ruleProblems([{ id: 'a', kind: 'custom', severity: 'error' }])).toEqual([]);
  });

  it('names a rule with no id, because a violation prints it', () => {
    const { id: _drop, ...noId } = forbidden;
    const problems = ruleProblems([noId]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('rule #1');
  });

  it('refuses an entry that is not a mapping at all', () => {
    expect(ruleProblems(['just a string'])[0]).toContain('not a mapping');
    expect(ruleProblems([null])[0]).toContain('not a mapping');
    expect(ruleProblems([['a', 'list']])[0]).toContain('not a mapping');
  });

  it('stops at a bad kind, because nothing else about the rule can matter', () => {
    // Once the kind is unknown the rule cannot be applied at all, so the
    // missing `id:` beside it is not a second thing to fix - and a rule
    // with BOTH is the only fixture that can tell the early return from
    // its absence, since an unknown kind has no block to require.
    expect(ruleProblems([{ id: 'a', kind: 'nope', severity: 'error' }])).toHaveLength(1);
    expect(ruleProblems([{ kind: 'nope', severity: 'error' }])).toHaveLength(1);
  });

  it('keeps file order, so the reader can find them', () => {
    const problems = ruleProblems([
      forbidden,
      { id: 'second', kind: 'nope' },
      { id: 'third', kind: 'layer' },
    ]);
    expect(problems[0]).toContain('second');
    expect(problems[1]).toContain('third');
  });
});

describe('ruleProblemSummary', () => {
  it('is null when every rule can be applied', () => {
    expect(ruleProblemSummary([forbidden])).toBeNull();
  });

  it('bounds itself — a doctor row is not a list of twenty', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, kind: 'nope' }));
    const summary = ruleProblemSummary(many) ?? '';
    expect(summary).toContain('and 6 more');
    expect(summary).toContain('r0');
    expect(summary).not.toContain('r5');
  });

  it('leads with the problem, because doctor trims the tail', () => {
    // `shortReason` cuts a reason at 90 characters. Led by the preamble, the
    // sixty-eight it costs left the reader a count and none of the content —
    // measured on the row this produces.
    const summary = ruleProblemSummary([{ id: 'domain-pure', kind: 'nope' }]) ?? '';
    expect(summary.slice(0, 90)).toContain('domain-pure');
    expect(summary.slice(0, 90)).toContain('nope');
  });

  it('says no rule is in effect, because that is what the loader does', () => {
    expect(ruleProblemSummary([{ id: 'a', kind: 'nope' }])).toContain(
      'no rule in architecture.yaml is in effect'
    );
  });
});
