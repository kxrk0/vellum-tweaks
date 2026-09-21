import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from './strip-comments';
import { allowedByList } from './org-allow';

/**
 * One definition of "empty means everything".
 *
 * `OrgPolicyLoader` spelled it twice, once per field, and the picker was about
 * to spell it a third time to grey out a row it may not offer. The three
 * copies would agree today and drift the first time somebody decides an empty
 * list should mean the opposite.
 */

describe('allowedByList', () => {
  it('allows everything when the policy names no list', () => {
    expect(allowedByList(undefined, 'anthropic')).toBe(true);
  });

  it('allows everything for an EMPTY list — the documented meaning', () => {
    // `OrgPolicy.allowedProviders` says so in its own doc: "empty array = all
    // allowed". A list that restricts nothing is how a policy carries the key
    // without using it.
    expect(allowedByList([], 'anthropic')).toBe(true);
  });

  it('allows a member of the list', () => {
    expect(allowedByList(['anthropic', 'openai'], 'openai')).toBe(true);
  });

  it('refuses anything outside it', () => {
    expect(allowedByList(['anthropic', 'openai'], 'openrouter')).toBe(false);
  });

  it('matches exactly — a prefix is a different provider', () => {
    expect(allowedByList(['openai'], 'openai-compatible')).toBe(false);
  });
});

describe('both sides ask the same question', () => {
  const read = (...p: string[]): string =>
    stripComments(readFileSync(join(process.cwd(), ...p), 'utf-8'));

  it('the loader no longer carries its own copy', () => {
    const loader = read('src', 'main', 'org', 'policy-loader.ts');
    expect(loader, 'policy-loader.ts does not use the shared rule').toContain('allowedByList(');
    // The shape it used to inline, twice.
    expect(
      loader,
      'policy-loader.ts still spells the empty-means-everything rule itself'
    ).not.toMatch(/allow\.length === 0/);
  });

  it('the picker asks it too, for BOTH lists', () => {
    // Naming the function once is not enough: a mutant that re-spelled only
    // the provider half left the model half calling it, and the file still
    // contained the name.
    const hook = read('src', 'renderer', 'src', 'hooks', 'useOrgAllows.ts');
    expect(hook, 'the provider half does not use the shared rule').toContain(
      'allowedByList(policy?.allowedProviders'
    );
    expect(hook, 'the model half does not use the shared rule').toContain(
      'allowedByList(policy?.allowedModels'
    );
  });
});
