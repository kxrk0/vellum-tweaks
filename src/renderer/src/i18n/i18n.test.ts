import { describe, expect, it, beforeEach } from 'vitest';
import { LOCALES, t, useLocaleStore } from './index';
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
});
