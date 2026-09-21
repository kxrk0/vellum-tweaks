import { quotedLiterals } from '@shared/quoted-literals';
import { describe, expect, it, beforeEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { LOCALES, pluralKey, t, useLocaleStore, loadLocale, type TranslationKey } from './index';
import { en } from './en';
import { tr } from './tr';
import { de } from './de';
import { es } from './es';
import { fr } from './fr';
import { it as itDict } from './it';
import { pt } from './pt';
import { ru } from './ru';
import { ja } from './ja';
import { ko } from './ko';
import { zh } from './zh';

// Static import of every dictionary — the app lazy-loads these, but the
// completeness check must see all of them at once.
const ALL_DICTS: Record<string, Record<string, string>> = {
  en, tr, de, es, fr, it: itDict, pt, ru, ja, ko, zh,
};

describe('i18n', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useLocaleStore.setState({ locale: 'en' });
  });

  it('every locale covers every English key (no runtime blanks)', () => {
    const keys = Object.keys(en);
    for (const locale of LOCALES) {
      const dict = ALL_DICTS[locale.id];
      expect(dict, `${locale.id} has no dictionary`).toBeTruthy();
      for (const key of keys) {
        expect(dict![key], `${locale.id} missing ${key}`).toBeTruthy();
      }
      // No extra keys either — dead translations rot.
      expect(Object.keys(dict!).sort()).toEqual(keys.sort());
    }
  });

  it('translates via the active locale and falls back to English', async () => {
    expect(t('terminal.clear')).toBe('Clear');
    useLocaleStore.getState().setLocale('tr');
    await loadLocale('tr');
    expect(t('terminal.clear')).toBe('Temizle');
  });

  it('interpolates {vars}', async () => {
    useLocaleStore.getState().setLocale('tr');
    await loadLocale('tr');
    expect(t('chat.queuedCount', { count: 3 })).toBe('3 mesaj çalışan ajan için sırada');
  });

  it('ignores unknown locales', () => {
    useLocaleStore.getState().setLocale('xx');
    expect(useLocaleStore.getState().locale).toBe('en');
  });

  it('renders the key when nothing can translate it, instead of throwing', () => {
    // A dictionary one deploy behind — a lazily-loaded locale that has not
    // landed, a dev server mid-swap — must not take a whole surface down with
    // it. `explore.moreSteps` once reached `interpolate` as undefined and the
    // error boundary swallowed the transcript.
    const missing = 'definitely.not.a.key' as unknown as TranslationKey;
    expect(() => t(missing)).not.toThrow();
    expect(t(missing)).toBe('definitely.not.a.key');
    expect(t(missing, { count: 2 })).toBe('definitely.not.a.key');
  });

  it('persists the chosen locale', () => {
    useLocaleStore.getState().setLocale('tr');
    expect(window.localStorage.getItem('vellum.locale')).toBe('tr');
  });

  it('ships the full locale set', () => {
    expect(LOCALES.map((l) => l.id)).toEqual([
      'en', 'tr', 'de', 'es', 'fr', 'it', 'pt', 'ru', 'ja', 'ko', 'zh',
    ]);
  });

  it('pluralKey picks .one for 1 and .many otherwise', () => {
    expect(pluralKey('run.plan', 1)).toBe('run.plan.one');
    expect(pluralKey('run.plan', 0)).toBe('run.plan.many');
    expect(pluralKey('run.plan', 7)).toBe('run.plan.many');
    expect(t(pluralKey('run.plan', 7), { count: 7 })).toBe('updated the plan 7 times');
  });

  it('every .one plural key has a .many sibling and vice versa', () => {
    const keys = Object.keys(en);
    for (const key of keys) {
      if (key.endsWith('.one')) {
        expect(keys, `${key} lacks .many`).toContain(key.replace(/\.one$/, '.many'));
      }
      if (key.endsWith('.many')) {
        expect(keys, `${key} lacks .one`).toContain(key.replace(/\.many$/, '.one'));
      }
    }
  });
});

/**
 * A translated string promises the same variables the English one does.
 *
 * `t('x', { count })` substitutes `{count}`; a locale that drops the brace
 * renders a sentence with the number missing, and one that invents `{cout}`
 * renders the literal braces on screen. The completeness check above compares
 * KEYS, and a key can be present in all eleven dictionaries and still be wrong
 * in ten of them.
 *
 * Nothing was drifting when this was written — 1,557 keys, eleven locales, zero
 * mismatches, including thirty added by hand the same day. That is the moment
 * to pin it: the failure is silent in every language the author does not read.
 */
const PLACEHOLDER = /\{([a-zA-Z0-9_]+)\}/g;
const placeholders = (value: string): Set<string> =>
  new Set([...value.matchAll(PLACEHOLDER)].map((m) => m[1]!));

describe('keys nothing asks for', () => {
  /**
   * Parity is preserved perfectly by eleven copies of a key nobody reads.
   * `check:i18n` guards that every locale carries every key and cannot see
   * this: a dead key costs eleven translations, eleven lines in every locale
   * bundle, and reads to the next person as a surface that exists. Measured
   * when this was written: 283 of 1,612, which is 3,113 lines.
   *
   * Three call sites build a key at runtime, and each leaves its BASE in the
   * source as a literal, so a key is alive when the source names it OR names
   * the base it is a suffix of:
   *
   *   tool-wording.ts  t(`${base}.${tense}`)      tool.read.live / .done
   *   i18n/index.ts    t(`${base}.${one|many}`)   the plural forms
   *   PRDetailOverlay  t(`prdetail.tab_${tb}`)    the one whole-segment case
   *
   * Deleting is safe to verify rather than to trust: `TranslationKey` is
   * `keyof typeof en`, so a key removed while a component still names it
   * statically fails the typecheck.
   */
  const SRC = path.resolve(__dirname, '..', '..', '..');

  const sources = (): string => {
    const out: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules') walk(p);
        } else if (/\.tsx?$/.test(entry.name) && !p.includes(path.join('renderer', 'src', 'i18n'))) {
          out.push(fs.readFileSync(p, 'utf8'));
        }
      }
    };
    walk(SRC);
    return out.join('\n');
  };

  it('is empty — every key is named somewhere', () => {
    const haystack = sources();
    // One pass over 7.1 MB instead of three substring scans per key. The
    // scan cost 2,108 ms of CPU against 49 ms of file reads, and under a
    // full parallel run — workers competing for cores — it reached the 25 s
    // wall and failed about one run in six while passing every time on its
    // own. `quoted-literals.ts` holds the index and the proof that it
    // answers the same thing.
    const literals = quotedLiterals(haystack);
    const named = (k: string): boolean => literals.has(k);

    const DYNAMIC_SUFFIX = /\.(live|done|one|many)$/;
    const alive = (k: string): boolean => {
      if (named(k)) return true;
      if (k.startsWith('prdetail.tab_') && haystack.includes('prdetail.tab_')) return true;
      const base = k.replace(DYNAMIC_SUFFIX, '');
      return base !== k && named(base);
    };

    const keys = Object.keys(en);
    expect(keys.length).toBeGreaterThan(1000);
    expect(keys.filter((k) => !alive(k)), 'keys defined in eleven locales and asked for nowhere').toEqual([]);
  });
});

describe('i18n placeholders', () => {
  it('every locale carries the same variables English does', () => {
    const mismatches: string[] = [];
    for (const [key, enValue] of Object.entries(en)) {
      const want = placeholders(enValue);
      for (const locale of LOCALES) {
        const value = ALL_DICTS[locale.id]?.[key];
        if (value === undefined) continue; // key parity is the test above
        const got = placeholders(value);
        const missing = [...want].filter((v) => !got.has(v));
        const extra = [...got].filter((v) => !want.has(v));
        if (missing.length > 0 || extra.length > 0) {
          mismatches.push(
            `${locale.id} ${key}: missing [${missing.join(', ')}] extra [${extra.join(', ')}]`
          );
        }
      }
    }
    expect(mismatches.sort()).toEqual([]);
  });

  it('finds enough variables to be checking anything', () => {
    // A guard on the guard: a regex that stopped matching would make the
    // assertion above pass over an empty set in every locale.
    const withVars = Object.values(en).filter((v) => placeholders(v).size > 0);
    expect(withVars.length).toBeGreaterThan(80);
  });
});
