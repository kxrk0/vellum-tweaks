import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-skills-test' } }));

import { substituteVariables, type SkillSubstitutionContext } from './loader';
import type { SkillArgumentDef } from '@shared/types';

const CTX: SkillSubstitutionContext = {
  sessionId: 'sess-1',
  skillDir: '/skills/demo',
  effort: 'high'
};

describe('substituteVariables', () => {
  it('substitutes a named arg', () => {
    const defs: SkillArgumentDef[] = [{ name: 'target' }];
    expect(substituteVariables('fix $target now', defs, { target: 'parser' }, CTX)).toBe(
      'fix parser now'
    );
  });

  it('does not let a shorter arg name corrupt a longer one (prefix collision)', () => {
    const defs: SkillArgumentDef[] = [{ name: 'path' }, { name: 'pathExt' }];
    const out = substituteVariables('$path | $pathExt', defs, { path: 'A', pathExt: 'B' }, CTX);
    expect(out).toBe('A | B');
  });

  it('inserts a value containing $ literally (no $&/$1 reinterpretation)', () => {
    const defs: SkillArgumentDef[] = [{ name: 'price' }];
    expect(substituteVariables('costs $price', defs, { price: '$5.00 & up' }, CTX)).toBe(
      'costs $5.00 & up'
    );
  });

  it('escapes regex metacharacters in an arg name', () => {
    const defs: SkillArgumentDef[] = [{ name: 'a.b' }];
    // `$a.b` must match literally; `$axb` must NOT (the `.` is not a wildcard).
    const out = substituteVariables('$a.b and $axb', defs, { 'a.b': 'X' }, CTX);
    expect(out).toBe('X and $axb');
  });

  it('resolves positional $0/$1 and $ARGUMENTS', () => {
    const defs: SkillArgumentDef[] = [{ name: 'first' }, { name: 'second' }];
    const out = substituteVariables('$0-$1 :: $ARGUMENTS', defs, { first: 'a', second: 'b' }, CTX);
    expect(out).toBe('a-b :: a b');
  });

  it('falls back to an arg default when omitted', () => {
    const defs: SkillArgumentDef[] = [{ name: 'mode', default: 'fast' }];
    expect(substituteVariables('go $mode', defs, {}, CTX)).toBe('go fast');
  });

  it('substitutes $VELLUM_* context variables', () => {
    const out = substituteVariables(
      '$VELLUM_SESSION_ID $VELLUM_SKILL_DIR $VELLUM_EFFORT',
      [],
      {},
      CTX
    );
    expect(out).toBe('sess-1 /skills/demo high');
  });

  it('leaves an unknown $token untouched', () => {
    expect(substituteVariables('keep $unknown intact', [], {}, CTX)).toBe('keep $unknown intact');
  });
});
