'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { paperTheme, inkTheme } from '../styles/tokens.stylex';
import { DEFAULT_THEME, THEME_STORAGE_KEY, isThemeName, type ThemeName } from '../lib/theme';

/**
 * The theme lives in two places at once, on purpose.
 *
 * `data-theme` on <html> is set before first paint by the boot script, so the
 * page never flashes the wrong palette. React cannot read that during render
 * without a hydration mismatch, so this provider adopts it in an effect and is
 * the single writer from then on. The StyleX theme class goes on a wrapper
 * INSIDE body rather than on <html>: createTheme emits a class, and the class
 * on the server-rendered <html> would not match what the boot script decided.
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

const styles = stylex.create({
  shell: {
    minHeight: '100dvh',
    display: 'flex',
    flexDirection: 'column',
  },
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>(DEFAULT_THEME);

  // Adopt whatever the boot script decided. Reading it here rather than in
  // useState's initialiser keeps the first client render identical to the
  // server's, which is what hydration compares.
  useEffect(() => {
    const fromDom = document.documentElement.dataset.theme;
    if (isThemeName(fromDom) && fromDom !== theme) setThemeState(fromDom);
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

  // graphite is the base `defineVars` value, so it needs no override class.
  const themeClass = theme === 'paper' ? paperTheme : theme === 'ink' ? inkTheme : null;

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      <div {...stylex.props(themeClass, styles.shell)}>{children}</div>
    </ThemeContext.Provider>
  );
}
