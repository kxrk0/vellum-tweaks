import { describe, expect, it, beforeEach } from 'vitest';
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
