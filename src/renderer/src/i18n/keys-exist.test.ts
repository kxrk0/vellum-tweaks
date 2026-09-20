import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * A key a component asks for and the dictionary does not have.
 *
 * `i18n.test.ts` holds the locales against each other — every locale covers
 * every English key — and `check:i18n` is a ratchet against hardcoded English
 * in components. Neither asks the other direction: does the key a call site
 * names exist at all? It fails the way the fallback is written to fail, which
 * is by rendering the key itself, so a typo reaches the screen as
 * `chat.sendButtnn` and nothing goes red.
 *
 * Measured when this landed: 1,341 keys defined, 1,118 asked for by a
 * literal, none missing. It is a ratchet, not a repair.
 *
 * Two call sites build a key at runtime and are named here rather than
 * guessed at, because a scan that cannot see them reports their keys as dead:
 * `PRDetailOverlay` builds `prdetail.tab_<name>`, and `ToolCallCard` builds
 * `<base>.live` / `<base>.done` for every tool verb — 96 of the dictionary's
 * keys, which is what a first pass of this wrongly called unused.
 */

const I18N = __dirname;
const RENDERER = path.resolve(I18N, '..');

/** Prefixes whose keys are completed at runtime. */
const BUILT_AT_RUNTIME = ['prdetail.tab_'];
/** Suffixes `ToolCallCard` appends to a verb base. */
const TENSES = ['.live', '.done'];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !e.name.includes('.test.')) out.push(p);
  }
  return out;
}

const english = stripComments(fs.readFileSync(path.join(I18N, 'en.ts'), 'utf-8'));
const defined = new Set(
  [...english.matchAll(/^\s*['"]([A-Za-z0-9_.-]+)['"]\s*:/gm)].map((m) => m[1]!)
);

const asked = new Map<string, string[]>();
for (const file of walk(RENDERER)) {
  if (file.startsWith(I18N + path.sep)) continue;
  const rel = path.relative(RENDERER, file).replace(/\\/g, '/');
  const code = stripComments(fs.readFileSync(file, 'utf-8'));
  for (const m of code.matchAll(/\b(?:t|tt|pluralKey)\(\s*'([A-Za-z0-9_.-]+)'/g)) {
    const list = asked.get(m[1]!) ?? [];
    if (!list.includes(rel)) list.push(rel);
    asked.set(m[1]!, list);
  }
}

describe('every key a component asks for', () => {
  it('is one the dictionary has', () => {
    const missing: string[] = [];
    for (const [key, files] of [...asked].sort()) {
      if (defined.has(key)) continue;
      // `pluralKey('x', n)` resolves to `x.one` / `x.many`.
      if (defined.has(key + '.one') || defined.has(key + '.many')) continue;
      // A verb base: ToolCallCard appends the tense.
      if (TENSES.some((suffix) => defined.has(key + suffix))) continue;
      if (BUILT_AT_RUNTIME.some((p) => key.startsWith(p))) continue;
      missing.push(`${key}  asked for by ${files.join(', ')}`);
    }
    expect(
      missing,
      `asked for and not in en.ts — these render as the raw key:\n${missing.join('\n')}`
    ).toEqual([]);
  });

  it('read enough of both sides to mean anything', () => {
    // The guard on the guard: a regex that stopped matching would pass the
    // check above in silence.
    expect(defined.size).toBeGreaterThan(1000);
    expect(asked.size).toBeGreaterThan(800);
  });
});
