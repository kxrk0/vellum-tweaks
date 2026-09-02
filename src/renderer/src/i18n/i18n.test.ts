import { describe, expect, it, beforeEach } from 'vitest';
import { LOCALES, pluralKey, t, useLocaleStore, loadLocale } from './index';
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
    expect(pluralKey('ticker.steps', 1)).toBe('ticker.steps.one');
    expect(pluralKey('ticker.steps', 0)).toBe('ticker.steps.many');
    expect(pluralKey('ticker.steps', 7)).toBe('ticker.steps.many');
    expect(t(pluralKey('ticker.steps', 7), { count: 7 })).toBe('7 steps');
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
