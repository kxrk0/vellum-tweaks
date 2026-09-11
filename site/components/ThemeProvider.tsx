'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { DEFAULT_THEME, THEME_STORAGE_KEY, isThemeName, type ThemeName } from '../lib/theme';

/**
 * The theme is one attribute on <html>, and this is its only writer.
 *
 * `_themes.scss` redefines the palette under `:root[data-theme='…']`, so
 * switching is a matter of setting that attribute — no classes to compose, no
 * compiled names to split, nothing for the server and the client to disagree
 * about. The pre-paint script in <head> sets it before anything renders so the
 * page never flashes the wrong palette; this provider adopts that value in an
 * effect and owns it from then on.
 */

interface ThemeContextValue {
  theme: ThemeName;
  setTheme: (next: ThemeName) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  setTheme: () => {},
});

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>(DEFAULT_THEME);

  // Adopt whatever the boot script decided. Reading it here rather than in
  // useState's initialiser keeps the first client render identical to the
  // server's, which is what hydration compares.
  useEffect(() => {
    const fromDom = document.documentElement.dataset.theme;
    if (isThemeName(fromDom)) setThemeState(fromDom);
    // Deliberately once: this adopts, it does not observe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setTheme = useCallback((next: ThemeName) => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Private window or blocked storage. The choice still applies to this
      // page; it just will not survive a reload, which is better than throwing.
    }
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}
