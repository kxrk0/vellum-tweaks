'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { THEME_CLASS, ALL_THEME_CLASSES } from '../styles/theme-classes';
import { DEFAULT_THEME, THEME_STORAGE_KEY, isThemeName, type ThemeName } from '../lib/theme';

/**
 * One owner at a time, and the owner writes to <html>.
 *
 * The pre-paint script in <head> applies the stored theme's class before
 * anything renders, so the page never flashes the wrong palette. React cannot
 * read that during render without a hydration mismatch, so this provider adopts
 * it in an effect and is the only writer from then on.
 *
 * The class goes on <html> rather than on a wrapper inside <body>, because
 * `createTheme` REDEFINES custom properties on the element that wears it and
 * custom properties inherit downward. On a wrapper, `<body>`'s own background —
 * which is a token — could not see it, and the switch changed nothing visible.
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

/**
 * `createTheme` compiles to TWO class names ("xb76hrn xbyffi2"), and
 * DOMTokenList.add throws InvalidCharacterError on a token containing a space.
 * It threw before localStorage was written, so the click appeared to do
 * nothing AND the choice did not survive a reload — one fault reading as two.
 */
const tokens = (cls: string): string[] => cls.split(/\s+/).filter(Boolean);

function applyTheme(name: ThemeName): void {
  const root = document.documentElement;
  root.dataset.theme = name;
  for (const cls of ALL_THEME_CLASSES) root.classList.remove(...tokens(cls));
  root.classList.add(...tokens(THEME_CLASS[name]));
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
    applyTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Private window or blocked storage. The choice still applies to this
      // page; it just will not survive a reload, which is better than throwing.
    }
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}
