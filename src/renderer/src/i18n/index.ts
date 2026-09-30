import { useCallback } from 'react';
/**
 * Lightweight i18n — no library, no build step.
 *
 * Architecture (designed for MANY locales, boot-bundle friendly):
 *  - `en.ts` is the typed source of truth AND the always-bundled fallback.
 *    Every locale file is `Record<TranslationKey, string>`, so adding a
 *    language = one new file + one LOADERS entry, and a missing key is a
 *    compile error.
 *  - The other ten dictionaries (~700 KB of source) are NOT eagerly imported —
 *    they're code-split and dynamically loaded when the active locale needs
 *    them. Until a dictionary lands, keys resolve to the English fallback, then
 *    re-render once it arrives (the store bumps `rev`).
 *  - `t(key, vars)` resolves from the loaded active locale with English
 *    fallback. Components subscribe via `useT()` so a language switch (and the
 *    async dictionary landing) re-renders them.
 */
import { create } from 'zustand';
import { en, type TranslationKey } from './en';

export type { TranslationKey };

type Dict = Record<TranslationKey, string>;

export interface LocaleMeta {
  id: string;
  /** Native name, shown untranslated in the picker (how users find their own
   *  language regardless of the current UI language). */
  nativeName: string;
}

export const LOCALES: readonly LocaleMeta[] = [
  { id: 'en', nativeName: 'English' },
  { id: 'tr', nativeName: 'Türkçe' },
  { id: 'de', nativeName: 'Deutsch' },
  { id: 'es', nativeName: 'Español' },
  { id: 'fr', nativeName: 'Français' },
  { id: 'it', nativeName: 'Italiano' },
  { id: 'pt', nativeName: 'Português' },
  { id: 'ru', nativeName: 'Русский' },
  { id: 'ja', nativeName: '日本語' },
  { id: 'ko', nativeName: '한국어' },
  { id: 'zh', nativeName: '简体中文' },
];

// Dynamic-import loaders — each locale module exports a named const matching
// its id (`export const tr = {...}`). English is omitted; it's always loaded.
const LOADERS: Record<string, () => Promise<Record<string, Dict>>> = {
  tr: () => import('./tr'),
  de: () => import('./de'),
  es: () => import('./es'),
  fr: () => import('./fr'),
  it: () => import('./it'),
  pt: () => import('./pt'),
  ru: () => import('./ru'),
  ja: () => import('./ja'),
  ko: () => import('./ko'),
  zh: () => import('./zh'),
};

const loaded: Record<string, Dict> = { en };

/** Load a locale's dictionary on demand (idempotent). The public way to AWAIT
 *  a swap — the store and the boot preload call `ensureLoaded` directly, since
 *  neither waits. */
export async function loadLocale(id: string): Promise<void> {
  return ensureLoaded(id);
}

async function ensureLoaded(id: string): Promise<void> {
  if (id === 'en' || loaded[id]) return;
  const loader = LOADERS[id];
  if (!loader) return;
  try {
    const mod = await loader();
    const dict = mod[id];
    if (dict) {
      loaded[id] = dict;
      // Bump rev so `useT()` subscribers re-render now that real strings exist.
      useLocaleStore.setState((s) => ({ rev: s.rev + 1 }));
    }
  } catch {
    /* keep English fallback if the chunk fails to load */
  }
}

const STORAGE_KEY = 'vellum.locale';

function matchLocale(tag: string | undefined): string | null {
  const id = tag?.slice(0, 2).toLowerCase();
  return id && LOCALES.some((l) => l.id === id) ? id : null;
}

function initialLocale(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && LOCALES.some((l) => l.id === stored)) return stored;
    // First run — match the real OS language. The main process forwards
    // app.getLocale() through the preload bridge; fall back to the
    // browser-reported locales if that's somehow absent.
    const osLocale = (window as unknown as { __vlmSystemLocale?: string }).__vlmSystemLocale;
    const candidates = [osLocale, ...(navigator.languages ?? []), navigator.language];
    for (const c of candidates) {
      const hit = matchLocale(c);
      if (hit) return hit;
    }
  } catch {
    /* storage/navigator unavailable */
  }
  return 'en';
}

interface LocaleState {
  locale: string;
  /** Bumped whenever a lazily-loaded dictionary lands, to force `useT()`
   *  subscribers to re-render with the real strings. */
  rev: number;
  setLocale(id: string): void;
}

export const useLocaleStore = create<LocaleState>((set) => ({
  locale: initialLocale(),
  rev: 0,
  setLocale: (id) => {
    if (!LOCALES.some((l) => l.id === id)) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* storage unavailable */
    }
    set({ locale: id });
    void ensureLoaded(id);
  },
}));

// Kick off the dictionary load for the initial locale (OS/stored) so a
// non-English first run swaps in its strings as soon as the chunk arrives.
const initialLoad = ensureLoaded(useLocaleStore.getState().locale);

/**
 * How long the first paint waits for the reader's dictionary. The chunk is
 * local, so it lands in milliseconds; the ceiling is for a chunk that never
 * does, when the window opens in English rather than not at all.
 */
const LOCALE_WAIT_MS = 1_500;

/**
 * Resolves once the starting language's strings are in, or at the ceiling.
 * The renderer paints after it: a component that reads `t()` at render and
 * does not subscribe through `useT()` otherwise kept the English it first
 * painted with (the welcome tip, in a Turkish window, bench shot 2026-09-30).
 */
export function localeReady(): Promise<void> {
  return Promise.race([initialLoad, new Promise<void>((resolve) => setTimeout(resolve, LOCALE_WAIT_MS))]);
}

function resolve(locale: string, key: TranslationKey): string {
  // The key is the last resort, never a crash. A dictionary that is one
  // deploy behind (a lazily-loaded locale that has not landed, a dev server
  // whose module graph is mid-swap) must not take a whole surface down with
  // it — an ExploreGroup once rendered `explore.moreSteps` through an
  // undefined template and the error boundary swallowed the transcript.
  // Showing the key says exactly what is missing and keeps the page up.
  return loaded[locale]?.[key] ?? en[key] ?? key;
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (typeof template !== 'string') return String(template);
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

/** Reactive translate hook — components re-render on language switch and when
 *  a lazily-loaded dictionary lands (via `rev`). */
export function useT(): (key: TranslationKey, vars?: Record<string, string | number>) => string {
  const locale = useLocaleStore((s) => s.locale);
  const rev = useLocaleStore((s) => s.rev);
  // Stable while the language is. It used to be a fresh closure on every
  // render, which silently voided every `useMemo`/`useCallback` that listed it
  // as a dependency — and in the transcript that is most of them.
  return useCallback(
    (key, vars) => interpolate(resolve(locale, key), vars),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `rev` is not
    // unused: `resolve` reads a mutable dictionary map, and the bump is the
    // only signal that a lazily-loaded locale has landed.
    [locale, rev]
  );
}

/** Bases that have both a `.one` and a `.many` variant in the dictionary. */
export type PluralBase = {
  [K in TranslationKey]: K extends `${infer B}.one`
    ? `${B}.many` extends TranslationKey
      ? B
      : never
    : never;
}[TranslationKey];

/** Pick the `.one` / `.many` key for a count — pass the result to t()/useT().
 *  Kept as a key-picker (not a translator) so both the reactive and
 *  non-reactive paths reuse it. */
export function pluralKey(base: PluralBase, count: number): TranslationKey {
  return `${base}.${count === 1 ? 'one' : 'many'}` as TranslationKey;
}
