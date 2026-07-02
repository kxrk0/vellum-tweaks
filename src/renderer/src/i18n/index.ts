/**
 * Lightweight i18n — no library, no async catalogues, no build step.
 *
 * Architecture (designed for MANY locales):
 *  - `en.ts` is the typed source of truth; every locale file is
 *    `Record<TranslationKey, string>`, so adding a language = one new file +
 *    one LOCALES entry, and a missing key is a compile error.
 *  - `t(key, vars)` resolves from the active locale with English fallback.
 *  - The active locale lives in a Zustand store (persisted); components that
 *    render strings subscribe via `useT()` so a language switch re-renders
 *    them immediately — no reload.
 */
import { create } from 'zustand';
import { en, type TranslationKey } from './en';
import { tr } from './tr';

export type { TranslationKey };

export interface LocaleMeta {
  id: string;
  /** Native name, shown untranslated in the picker (how users find their own
   *  language regardless of the current UI language). */
  nativeName: string;
  dict: Record<TranslationKey, string>;
}

export const LOCALES: readonly LocaleMeta[] = [
  { id: 'en', nativeName: 'English', dict: en },
  { id: 'tr', nativeName: 'Türkçe', dict: tr },
];

const STORAGE_KEY = 'vellum.locale';

function initialLocale(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && LOCALES.some((l) => l.id === stored)) return stored;
    // First run — match the OS language when we ship it.
    const nav = navigator.language?.slice(0, 2).toLowerCase();
    if (nav && LOCALES.some((l) => l.id === nav)) return nav;
  } catch {
    /* storage/navigator unavailable */
  }
  return 'en';
}

interface LocaleState {
  locale: string;
  setLocale(id: string): void;
}

export const useLocaleStore = create<LocaleState>((set) => ({
  locale: initialLocale(),
  setLocale: (id) => {
    if (!LOCALES.some((l) => l.id === id)) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* storage unavailable */
    }
    set({ locale: id });
  },
}));

function resolve(locale: string, key: TranslationKey): string {
  const meta = LOCALES.find((l) => l.id === locale);
  return meta?.dict[key] ?? en[key];
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in vars ? String(vars[name]) : m
  );
}

/** Non-reactive translate — for code outside React (toasts, one-shot strings).
 *  Reads the store at call time. */
export function t(key: TranslationKey, vars?: Record<string, string | number>): string {
  return interpolate(resolve(useLocaleStore.getState().locale, key), vars);
}

/** Reactive translate hook — components re-render on language switch. */
export function useT(): (key: TranslationKey, vars?: Record<string, string | number>) => string {
  const locale = useLocaleStore((s) => s.locale);
  return (key, vars) => interpolate(resolve(locale, key), vars);
}
