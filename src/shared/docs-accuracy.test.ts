import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * CLAUDE.md calls itself "the authoritative guide to this repository", and it
 * is: every session reads it before touching anything. A wrong fact in it does
 * not sit quietly — it sends the next reader to a table or a file that does not
 * exist, and the cost is a whole turn.
 *
 * That is not hypothetical. On 2026-09-18 a session went looking for
 * `vector_chunks`, which the guide named twice and which has never existed; the
 * table is `vec_index`. Checking the rest of that section against the live
 * database and the code's own constants turned up five wrong facts:
 *
 *   `vector_chunks`          → `vec_index`, and different columns
 *   `snapshots(… files JSON)`→ `manifest`, plus `size` and `kind`
 *   `permissions-rules.json` → `permissions.json` (the SAME file said so 200 lines up)
 *   `crashes/*.json`         → `crashes.jsonl`, one file, not a directory
 *   "FTS5 contentless mirror, kept in sync via triggers"
 *                            → not contentless, and exactly one trigger, for DELETE
 *
 * So this test holds the names the guide states against the code that defines
 * them. It is the `brand.test.ts` idiom: a fact that is expensive to get wrong
 * and cheap to check.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8');
const DOC = read('CLAUDE.md');

/** A name the guide must state, and the source file that proves it. */
const NAMES: Array<{ name: string; from: string }> = [
  { name: 'vec_index', from: 'src/main/index/vector-store.ts' },
  { name: 'permissions.json', from: 'src/main/permissions/rules-store.ts' },
  { name: 'crashes.jsonl', from: 'src/main/crash/crash-reporter.ts' },
  { name: 'spend-limits.json', from: 'src/main/spend/spend-manager.ts' },
  { name: 'plugins-state.json', from: 'src/main/plugins/plugin-host.ts' },
  { name: 'hooks.json', from: 'src/main/hooks/manager.ts' },
  { name: 'marketplace-cache.json', from: 'src/main/plugins/marketplace-fetcher.ts' },
  { name: 'bootstrap-error.log', from: 'src/main/index.ts' },
];

describe('CLAUDE.md names things that exist', () => {
  it.each(NAMES)('$name is in the code AND in the guide', ({ name, from }) => {
    expect(read(from), `${from} no longer declares ${name}`).toContain(name);
    expect(DOC, `the guide does not mention ${name}`).toContain(name);
  });
});

/**
 * Retired names, allowed only in a sentence that says they are retired — the
 * guide explains the `vector_chunks` mistake on purpose, and that line must not
 * read as the fact it is correcting.
 */
describe('a name that was wrong stays labelled as wrong', () => {
  const RETIRED = ['vector_chunks', 'permissions-rules.json', 'crashes/*.json'];
  const DISCLAIMER = /never|not a directory|used to|retired|no longer|corrected/i;

  it.each(RETIRED)('%s appears only where it is disowned', (bad) => {
    const offenders = DOC.split('\n').filter(
      (line) => line.includes(bad) && !DISCLAIMER.test(line)
    );
    expect(offenders, `${bad} is stated as a fact`).toEqual([]);
  });
});

/**
 * The FTS claim, because its two halves were both wrong in a way that would
 * mislead anyone debugging search: a contentless table and a trigger that does
 * not exist send you looking in the wrong place for a missing row.
 */
describe('the FTS description matches the store', () => {
  const store = read('src/main/persistence/chat-store.ts');

  it('says the insert is manual, because there is no insert trigger', () => {
    expect(store).toContain('INSERT INTO messages_fts(rowid, chat_id, role, body)');
    expect(DOC).toMatch(/every INSERT is the manual one/);
  });

  it('says an empty body is skipped, which is why the counts differ', () => {
    // 862 messages against 861 FTS rows on the machine where this was found.
    // Without this sentence that gap reads as corruption.
    expect(store).toContain('if (body) {');
    expect(DOC).toMatch(/SKIPS an empty body/);
  });
});

/**
 * The tool count, because the guide states it four times and the registry
 * states it once.
 *
 * On 2026-09-18 the heading said "eighteen", two paragraphs said "sixteen",
 * the entry beneath them said "16-entry", and `ALL` held seventeen — four
 * numbers for one fact, none of them right, in the section whose whole point
 * is that adding a tool is a decision. The measured footprint beside them was
 * as stale: 9.7 KB against a real 13.2.
 *
 * So the number comes from the array, in the spelling the guide uses.
 */
describe('CLAUDE.md agrees with the registry about how many tools there are', () => {
  const registry = read('src/main/tools/registry.ts');
  const body = registry.slice(
    registry.indexOf('const ALL: Tool[] = ['),
    registry.indexOf('\n];', registry.indexOf('const ALL: Tool[] = ['))
  );
  const count = [...body.matchAll(/^\s*\w+,\s*$/gm)].length;
  const WORDS: Record<number, string> = {
    14: 'fourteen', 15: 'fifteen', 16: 'sixteen', 17: 'seventeen',
    18: 'eighteen', 19: 'nineteen', 20: 'twenty',
  };

  it('reads a plausible count out of the ALL array', () => {
    expect(count).toBeGreaterThan(10);
    expect(count).toBeLessThanOrEqual(20);
  });

  it('heads the section with that many tools, spelled out', () => {
    expect(DOC).toContain(`### Tools — ${WORDS[count]}, on purpose`);
  });

  it('gives the same number to the registry entry', () => {
    expect(DOC).toContain(`the ${count}-entry \`ALL: Tool[]\``);
  });

  it('states no OTHER number of tools anywhere in that section', () => {
    const from = DOC.indexOf('### Tools —');
    const section = DOC.slice(from, DOC.indexOf('\n### ', from + 10));
    for (const [n, word] of Object.entries(WORDS)) {
      if (Number(n) === count) continue;
      // `\\b`, not `\b`: inside a template literal `\b` is the backspace
      // character, and a pattern nothing can match is a test that always
      // passes — which is what this one did when it was written.
      expect(section, `the section still says "${word}"`).not.toMatch(
        new RegExp(`\\b${word}\\b`, 'i')
      );
    }
  });
});
