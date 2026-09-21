import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { quotedLiterals } from './quoted-literals';

/**
 * The property that matters is EQUIVALENCE, not speed.
 *
 * `quotedLiterals(hay).has(k)` must answer exactly what
 * `hay.includes("'"+k+"'") || hay.includes('"'+k+'"') || hay.includes('`'+k+'`')`
 * answered, or the i18n gate it replaces starts reporting live keys as dead.
 * Speed is why it exists — 2,108 ms to 37 ms on this repository's 7.1 MB —
 * and correctness is what is asserted, including against the real corpus.
 */

const naive = (hay: string, k: string): boolean =>
  hay.includes(`'${k}'`) || hay.includes(`"${k}"`) || hay.includes('`' + k + '`');

describe('quotedLiterals', () => {
  it('finds a literal in each of the three quote styles', () => {
    const set = quotedLiterals("const a = 'one'; const b = \"two\"; const c = `three`;");
    expect(set.has('one')).toBe(true);
    expect(set.has('two')).toBe(true);
    expect(set.has('three')).toBe(true);
  });

  it('finds BOTH literals when quotes overlap', () => {
    // `'a'b'` — a paired scan sees only `a`, and the closing quote of one
    // literal is the opening quote of the next as far as `includes` cares.
    const set = quotedLiterals("'a'b'");
    expect(set.has('a')).toBe(true);
    expect(set.has('b')).toBe(true);
  });

  it('does not invent a literal from a lone quote', () => {
    expect(quotedLiterals("it's").size).toBe(0);
  });

  it('keeps the quote styles apart', () => {
    const set = quotedLiterals(`'a" b'`);
    expect(set.has('a" b')).toBe(true);
    expect(set.has('a')).toBe(false);
  });

  it('counts a literal inside a comment, exactly as the scan it replaces did', () => {
    // Deliberately as loose as `includes`. A gate that wants comments gone
    // strips them first — this is a speed change, not a stricter rule.
    expect(quotedLiterals("// see 'chat.send'\n").has('chat.send')).toBe(true);
  });

  it('agrees with the naive scan on constructed edge cases', () => {
    const hay = [
      "t('chat.send')",
      'x("a.b")',
      't(`tool.read.live`)',
      "const s = 'he said \"hi\"';",
      "'x''y'",
      '`${a}.b`',
      "''",
    ].join('\n');
    const set = quotedLiterals(hay);
    for (const k of ['chat.send', 'a.b', 'tool.read.live', 'x', 'y', '${a}.b', '']) {
      expect(set.has(k), k).toBe(naive(hay, k));
    }
  });

  it('agrees with the naive scan on this repository, in the direction that bites', () => {
    // The corpus the gate really runs on: a synthetic case can miss a shape
    // 990 real files contain.
    //
    // Only the keys the index calls ABSENT are re-checked the slow way, and
    // that is the whole failure this could cause — a live key reported dead
    // fails the i18n gate for no reason. The other direction cannot happen:
    // every member of the set was CUT from the haystack between two quotes,
    // so the haystack contains it by construction, which the cases above
    // pin. Re-scanning all 1,296 would cost the 2.1 s this module exists to
    // remove; it would move the flake rather than fix it.
    const hay = allSources();
    const set = quotedLiterals(hay);
    const en = readFileSync(join(process.cwd(), 'src', 'renderer', 'src', 'i18n', 'en.ts'), 'utf8');
    const keys = [...en.matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(1000);

    const calledAbsent = keys.filter((k) => !set.has(k));
    expect(calledAbsent.length, 'the index found nothing at all').toBeLessThan(keys.length);
    const reallyPresent = calledAbsent.filter((k) => naive(hay, k));
    expect(reallyPresent, 'the index calls these absent and the scan finds them').toEqual([]);
  });

  it('a member of the set really occurs quoted in the source it came from', () => {
    // The other direction, on real text rather than a fixture, over a bounded
    // sample so it stays cheap.
    const hay = allSources();
    const members = [...quotedLiterals(hay)].filter((m) => m.length > 4 && m.length < 40);
    expect(members.length).toBeGreaterThan(1000);
    const step = Math.floor(members.length / 200) || 1;
    for (let i = 0; i < members.length; i += step) {
      expect(naive(hay, members[i]!), members[i]!).toBe(true);
    }
  });
});

describe('the gate it was written for uses it', () => {
  const i18n = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'src', 'i18n', 'i18n.test.ts'),
    'utf8'
  );

  it('the dead-key scan looks the key up rather than scanning for it', () => {
    expect(i18n, 'the dead-key gate no longer uses the index').toContain('quotedLiterals(');
    // The shape that cost 2,108 ms: three substring scans per key, 1,296
    // times. It reads as innocent, which is why a gate says so.
    expect(i18n, 'the per-key substring scan came back').not.toMatch(
      /haystack\.includes\(`'\$\{k\}'`\)/
    );
  });

  it('the other tree-walking gates are left alone, and that is measured', () => {
    // They ask about tens of items, not 1,296 — `event-producers` about 21
    // events, `bridge-handlers` about 55 channels, `retired-names` about a
    // dozen names. Converting them would be churn for no time saved, so the
    // index has exactly ONE caller on purpose, counted rather than asserted:
    // a hardcoded list proves nothing about the tree.
    const importers: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== 'node_modules') walk(p);
        } else if (/\.tsx?$/.test(e.name) && !p.endsWith('quoted-literals.test.ts')) {
          // An IMPORT, not a mention: a doc comment naming this module is
          // not a caller, and counting one as a caller failed the moment
          // `test-names.test.ts` cited it as a precedent.
          if (/from '[^']*quoted-literals'/.test(readFileSync(p, 'utf8'))) importers.push(p);
        }
      }
    };
    walk(join(process.cwd(), 'src'));
    expect(
      // Relative to `src`, not split on a marker: the repository path
      // holds `/src/` too, and `renderer/src` holds a second one.
      importers.map((p) => relative(join(process.cwd(), 'src'), p).split(sep).join('/')),
      'the index grew a second caller — measure that it pays there before keeping it'
    ).toEqual(['renderer/src/i18n/i18n.test.ts']);
  });
});

function allSources(): string {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(p);
      } else if (/\.tsx?$/.test(e.name)) {
        out.push(readFileSync(p, 'utf8'));
      }
    }
  };
  walk(join(process.cwd(), 'src'));
  return out.join('\n');
}
