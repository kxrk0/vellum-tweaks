import { describe, expect, it, beforeEach } from 'vitest';
import { LOCALES, pluralKey, t, useLocaleStore } from './index';
import { en } from './en';

describe('i18n', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useLocaleStore.setState({ locale: 'en' });
  });

  it('every locale covers every English key (no runtime blanks)', () => {
    const keys = Object.keys(en);
    for (const locale of LOCALES) {
      for (const key of keys) {
        const value = locale.dict[key as keyof typeof en];
        expect(value, `${locale.id} missing ${key}`).toBeTruthy();
      }
      // No extra keys either — dead translations rot.
      expect(Object.keys(locale.dict).sort()).toEqual(keys.sort());
    }
  });

  it('translates via the active locale and falls back to English', () => {
    expect(t('terminal.clear')).toBe('Clear');
    useLocaleStore.getState().setLocale('tr');
    expect(t('terminal.clear')).toBe('Temizle');
  });

  it('interpolates {vars}', () => {
    useLocaleStore.getState().setLocale('tr');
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
    expect(pluralKey('turn.tools', 1)).toBe('turn.tools.one');
    expect(pluralKey('turn.tools', 0)).toBe('turn.tools.many');
    expect(pluralKey('turn.tools', 7)).toBe('turn.tools.many');
    expect(t(pluralKey('turn.tools', 7), { count: 7 })).toBe('7 tools');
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
