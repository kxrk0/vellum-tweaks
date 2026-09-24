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
 * Effort is wired, and only through a command.
 *
 * The composer's effort dial went on 2026-07-05 at the user's call
 * (`91a6f887`), and `StreamRequest.effort` stayed as a kept seam with nothing
 * setting it. On 2026-09-25 the user approved `/effort` — a command, with the
 * value read per request from the app setting / CLI pref. These hold the
 * three halves of that: the request carries it, nothing captures it at build
 * time, and no control came back into the composer.
 */
describe('reasoning effort reaches the request through /effort, and only there', () => {
  const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');

  it('the provider still maps effort to a thinking budget', () => {
    const anthropic = stripComments(read('src', 'main', 'providers', 'anthropic.ts'));
    expect(anthropic).toContain('req.effort');
    expect(anthropic).toContain('budget_tokens');
  });

  it('the request reads it per request from the deps, never a value captured when the agent was built', () => {
    const agent = stripComments(read('src', 'main', 'agent', 'agent.ts'));
    expect(agent).toContain('effort: this.deps.effort?.(),');
    const chat = stripComments(read('src', 'main', 'ipc', 'chat.ts'));
    expect(chat).toContain('effort: () => loadAppSettingsSync().reasoningEffort');
  });

  it('no control came back into the composer', () => {
    const composer = stripComments(read('src', 'renderer', 'src', 'components', 'ChatInput.tsx'));
    expect(composer, 'the composer grew an effort control again (removed 2026-07-05, 91a6f887)').not.toMatch(/effort/i);
  });

  it('the doc on the field points at the decision it reverses', () => {
    const ptypes = read('src', 'main', 'providers', 'types.ts');
    const before = ptypes.slice(0, ptypes.indexOf('effort?: ReasoningEffort;'));
    const doc = before.slice(before.lastIndexOf('/**'));
    expect(doc).toMatch(/\/effort/);
    expect(doc).toMatch(/91a6f887|2026-07-05/);
  });
});
