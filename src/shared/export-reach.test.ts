import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from './strip-comments';

/**
 * An exported function nobody calls — anywhere, including its own file.
 *
 * `module-reach.test.ts` asks this of FILES and found three. The same question
 * at symbol level found one: `license-manager.ts` shipped `signLicense`, a
 * DEV-ONLY licence minter with no caller and no test, while
 * `license-manager.test.ts` carried its own one-line `sign` helper to do the
 * same thing. Two implementations of one operation, and the one that shipped
 * in the desktop bundle and the npm package was the dead one.
 *
 * Deliberately NARROW. An export used only inside its own file is not a
 * finding: 51 of those exist — `MAX_TARGET_CHARS`, `TOOL_RESULT_HEAD_CHARS`,
 * `OPENROUTER_EMBED_URL` — and they are constants named so a reader can find
 * them, not surfaces that promise a caller. A gate on those would be churn.
 * The question here is only whether a symbol is reachable AT ALL.
 *
 * `export type` and `export interface` are `types-reachable.test.ts`'s, and a
 * re-export (`export { X } from './y'`) is not a declaration, so neither is
 * matched here.
 *
 * Comments come out of the sources first, the rule `event-producers.test.ts`
 * states as "a gate a sentence can satisfy is not a gate". Written without it,
 * this file's own doc comment named `signLicense` and the sweep read that as
 * the caller — the gate passed on the very symbol it was written for.
 */

const SRC = path.resolve(__dirname, '..');

const DECLARATION = /^export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/gm;

/**
 * Exported names that appear nowhere else — not in another file, and not even
 * again in the file that declares them.
 *
 * Pure and exported for the reason `orphansIn` and `classify` are: a sweep
 * over a tree that is already clean cannot tell a working rule from one that
 * finds nothing, so the rule is asked with input of its own.
 */
export function unreferencedExports(raw: ReadonlyMap<string, string>): string[] {
  // Stripping is the RULE's business, not the caller's. Left to the caller it
  // was unobservable on a clean tree: a mutant that skipped it survived the
  // sweep, because no comment in `src` happened to name a dead export once
  // both had gone.
  const sources = new Map([...raw].map(([f, t]) => [f, stripComments(t)]));
  const out: string[] = [];
  for (const [file, text] of sources) {
    if (file.includes('.test.') || file.includes('.bench.') || file.endsWith('.d.ts')) continue;
    for (const m of text.matchAll(DECLARATION)) {
      const name = m[1]!;
      const re = new RegExp(`\\b${name}\\b`, 'g');
      // Minus one for the declaration itself.
      let uses = (text.match(re) ?? []).length - 1;
      if (uses === 0) {
        for (const [other, t] of sources) {
          if (other === file) continue;
          if (new RegExp(`\\b${name}\\b`).test(t)) {
            uses = 1;
            break;
          }
        }
      }
      if (uses === 0) out.push(`${file}  ${name}`);
    }
  }
  return out.sort();
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('unreferencedExports', () => {
  const map = (o: Record<string, string>): Map<string, string> => new Map(Object.entries(o));

  it('names an export nothing reaches', () => {
    expect(unreferencedExports(map({ 'a.ts': 'export function mint() {}' }))).toEqual(['a.ts  mint']);
  });

  it('counts a use inside the declaring file', () => {
    expect(
      unreferencedExports(map({ 'a.ts': 'export function mint() {}\nconst x = mint();' }))
    ).toEqual([]);
  });

  it('counts a use in another file', () => {
    expect(
      unreferencedExports(map({ 'a.ts': 'export function mint() {}', 'b.ts': 'mint();' }))
    ).toEqual([]);
  });

  it('counts a use from a test, because a tested helper is reached', () => {
    expect(
      unreferencedExports(map({ 'a.ts': 'export function mint() {}', 'a.test.ts': 'mint();' }))
    ).toEqual([]);
  });

  it('is not satisfied by a longer name containing this one', () => {
    expect(
      unreferencedExports(map({ 'a.ts': 'export function mint() {}', 'b.ts': 'mintToken();' }))
    ).toEqual(['a.ts  mint']);
  });

  it('leaves types and re-exports to the gates that own them', () => {
    expect(
      unreferencedExports(
        map({
          'a.ts': "export type Mint = string;\nexport interface Minted { x: 1 }\nexport { Q } from './q';",
        })
      )
    ).toEqual([]);
  });

  it('is not satisfied by a name that appears only in a comment', () => {
    // A gate a sentence can satisfy is not a gate. This file's own doc comment
    // named `signLicense`, and without stripping the sweep read that as the
    // caller — passing on the very symbol it was written for.
    expect(
      unreferencedExports(
        map({ 'a.ts': 'export function mint() {}', 'b.ts': '// mint() was removed\nconst q = 1;' })
      )
    ).toEqual(['a.ts  mint']);
    expect(
      unreferencedExports(
        map({ 'a.ts': 'export function mint() {}', 'b.ts': '/** mint */\nconst q = 1;' })
      )
    ).toEqual(['a.ts  mint']);
  });

  it('does not sweep tests or ambient declarations for their own exports', () => {
    expect(
      unreferencedExports(map({ 'a.test.ts': 'export const helper = 1;', 'v.d.ts': 'export const z = 1;' }))
    ).toEqual([]);
  });
});

describe('every exported symbol in src is reachable', () => {
  it('has none that nothing names', () => {
    const files = walk(SRC);
    const sources = new Map(
      files.map((f) => [
        path.relative(SRC, f).split(path.sep).join('/'),
        fs.readFileSync(f, 'utf8'),
      ])
    );
    expect(unreferencedExports(sources), 'nothing names these').toEqual([]);
  });
});
