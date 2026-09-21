import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * A setting nobody reads is a switch that does nothing.
 *
 * `AppSettings` is the userData file main owns, so every field on it is a
 * promise main keeps. `reasoningEffort` was not: it had a doc line
 * ("Reasoning effort for agent turns. Default 'medium'.") and appeared in no
 * other file in the tree — nothing wrote it, nothing read it, and the control
 * it was the persistence half of had been removed by user call on 2026-07-05
 * (`91a6f887`, "drop the token counter and the effort dial"). The field and
 * its `ReasoningEffort` type outlived it and vouched for each other, which is
 * why `types-reachable.test.ts` stayed green: the type WAS used, by the dead
 * field.
 *
 * The sibling of this gate is in `index/auto-index.test.ts`, which asks the
 * same question of `.vellum/settings.json`'s `KNOWN_KEYS` — that one found
 * six. Two surfaces, two extractions, one property.
 *
 * The settings MODULE is excluded, because defaulting and merging a field is
 * not reading it: `app-settings.ts` names every key by construction, so
 * including it would make the check pass for everything.
 */

const ROOT = process.cwd();

function appSettingsFields(): string[] {
  const types = readFileSync(join(ROOT, 'src', 'shared', 'types.ts'), 'utf-8');
  const block = /export interface AppSettings \{([\s\S]*?)\n\}/.exec(types);
  if (!block) throw new Error('AppSettings is no longer an interface this can read');
  return [...block[1]!.matchAll(/^\s*([a-zA-Z_][A-Za-z0-9_]*)\??\s*:/gm)].map((m) => m[1]!);
}

/** Every non-test source under `src/main`, comments stripped, minus the writer. */
function mainWithoutTheWriter(): string {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts') && !e.name.includes('.test.') && e.name !== 'app-settings.ts')
        out.push(stripComments(readFileSync(p, 'utf-8')));
    }
  };
  walk(join(ROOT, 'src', 'main'));
  return out.join('\n');
}

describe('every AppSettings field reaches something', () => {
  const fields = appSettingsFields();

  it('parsed the interface', () => {
    // The guard on the guard: a regex that stopped matching would pass the
    // check below with an empty list.
    expect(fields.length).toBeGreaterThan(10);
    expect(fields).toContain('lastWorkspace');
  });

  it('excludes the writer, and would notice if it stopped', () => {
    // The exclusion is what makes the check below mean anything, and today
    // it changes no answer — every live field is read outside the writer
    // too, so a mutant that drops it stays green. `sanitizeProvider` is
    // declared in `app-settings.ts` and named nowhere else in main, so it is
    // the control: it must read as UNREAD here.
    const main = mainWithoutTheWriter();
    expect(
      /\bsanitizeProvider\b/.test(main),
      'the settings writer is no longer excluded, so the check below passes for anything it merges'
    ).toBe(false);
  });

  it('is read somewhere in main outside the settings writer', () => {
    const main = mainWithoutTheWriter();
    const unread = fields.filter((f) => !new RegExp(`\\b${f}\\b`).test(main));
    expect(
      unread,
      `app-settings.json carries these and nothing in main reads them:\n${unread.join('\n')}`
    ).toEqual([]);
  });
});

/**
 * The half that is NOT a defect, stated so the next sweep does not "fix" it.
 *
 * `StreamRequest.effort` and the Anthropic adapter that maps it to a thinking
 * budget stay on purpose — the same commit that removed the dial said so:
 * "the StreamRequest.effort field and the provider adapters stay for that
 * future switch". So the field reads as unused and is a kept seam, while
 * `agent.ts` states the omission at the one place a request is built.
 */
describe('the effort seam is kept, and says that it is not wired', () => {
  const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');

  it('the provider still maps effort to a thinking budget', () => {
    const anthropic = stripComments(read('src', 'main', 'providers', 'anthropic.ts'));
    expect(anthropic).toContain('req.effort');
    expect(anthropic).toContain('budget_tokens');
  });

  it('and nothing sends one, which the request site says out loud', () => {
    const agent = read('src', 'main', 'agent', 'agent.ts');
    expect(agent, 'a turn now sends an effort nothing can set').not.toMatch(
      /^\s*effort:/m
    );
    expect(agent, 'the omission is no longer explained where the request is built').toMatch(
      /effort deliberately omitted/
    );
  });

  it('the field itself carries the decision, not just the mapping', () => {
    // It used to read as a live parameter. A reader who wires it needs to
    // meet the user call that unwired it, at the declaration.
    const ptypes = read('src', 'main', 'providers', 'types.ts');
    // The block ATTACHED to the field, which is the last one before it — a
    // leftmost match runs from the first `/**` in the file and would pass on
    // any earlier paragraph that happened to carry the words.
    const before = ptypes.slice(0, ptypes.indexOf("effort?: 'low'"));
    const at = before.lastIndexOf('/**');
    expect(at, 'the effort field lost its doc block').toBeGreaterThan(-1);
    const doc = before.slice(at);
    // Two independent facts, not an alternation: an alternation means
    // dropping one of them still passes, which is how the mutation sweep
    // walked a version of this that kept only the date.
    expect(doc, 'the declaration no longer says the field is unset today').toMatch(
      /nothing sets it|no caller|not wired|unset/i
    );
    expect(doc, 'the declaration no longer points at the decision').toMatch(
      /91a6f887|2026-07-05/
    );
  });
});
