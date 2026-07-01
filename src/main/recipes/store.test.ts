import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-recipes-test' } }));

import { RecipeStore, type Recipe, type RecipeArgument } from './store';

function recipe(instructions: string[], args: RecipeArgument[] = []): Recipe {
  return {
    id: 'r',
    name: 'r',
    description: '',
    source: 'user',
    arguments: args,
    steps: instructions.map((instruction) => ({ instruction })),
    tags: [],
    createdAt: 0,
    updatedAt: 0
  };
}

const store = new RecipeStore();

describe('RecipeStore.resolve', () => {
  it('substitutes a declared arg', () => {
    const out = store.resolve(recipe(['fix $target now'], [{ name: 'target', description: '' }]), {
      target: 'parser'
    });
    expect(out[0]?.instruction).toBe('fix parser now');
  });

  it('falls back to an arg default when omitted', () => {
    const out = store.resolve(recipe(['go $mode'], [{ name: 'mode', description: '', default: 'fast' }]), {});
    expect(out[0]?.instruction).toBe('go fast');
  });

  it('leaves an undeclared $token literal', () => {
    const out = store.resolve(recipe(['keep $unknown intact']), {});
    expect(out[0]?.instruction).toBe('keep $unknown intact');
  });

  it('leaves prototype-key placeholders literal (the proto-pollution-read fix)', () => {
    // Before the fix, `resolved['constructor']` resolved to Object.prototype's
    // constructor (a function) and was coerced into the instruction as garbage.
    const out = store.resolve(recipe(['$constructor $toString $__proto__ $hasOwnProperty']), {});
    expect(out[0]?.instruction).toBe('$constructor $toString $__proto__ $hasOwnProperty');
  });

  it('ignores an inherited prototype value when reading args', () => {
    // A declared arg whose name collides with a prototype key, not provided in
    // args, must use its default — not the inherited Object.prototype member.
    const out = store.resolve(
      recipe(['$toString'], [{ name: 'toString', description: '', default: 'SAFE' }]),
      {}
    );
    expect(out[0]?.instruction).toBe('SAFE');
  });

  it('substitutes across multiple steps', () => {
    const out = store.resolve(
      recipe(['step one $x', 'step two $x'], [{ name: 'x', description: '' }]),
      { x: 'Y' }
    );
    expect(out.map((s) => s.instruction)).toEqual(['step one Y', 'step two Y']);
  });
});
