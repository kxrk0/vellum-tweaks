/**
 * Appearance applier — turns the four Settings → Appearance controls into
 * real, live document mutations. Before this module these controls only
 * wrote localStorage and nothing read them back, so changing them did
 * nothing visible. Each setter both persists and applies; applyAllAppearance()
 * replays the persisted state at boot before first paint.
 *
 *   theme       → document.documentElement.dataset.theme + Monaco editor theme
 *   fontFamily  → --app-font-family CSS variable (drives body + the shell)
 *   fontSize    → documentElement.style.zoom (scales the whole UI proportionally;
 *                 the shell uses hard-coded px, so a zoom factor is the only
 *                 mechanism that affects every surface uniformly)
 *   density     → documentElement.dataset.density (CSS compact overrides)
 */

export const APPEARANCE_KEYS = {
  theme: 'vellum.settings.appearance.theme',
  fontFamily: 'vellum.settings.appearance.fontFamily',
  fontSize: 'vellum.settings.appearance.fontSize',
  density: 'vellum.settings.appearance.density',
} as const;

export const APPEARANCE_DEFAULTS = {
  theme: 'dark',
  fontFamily: 'geist',
  fontSize: '13',
  density: 'comfortable',
} as const;

type ThemeId = 'dark' | 'light' | 'hc';

const DEFAULT_FONT_STACK = "'Geist Variable', ui-sans-serif, system-ui, sans-serif";

const FONT_STACKS: Record<string, string> = {
  geist: DEFAULT_FONT_STACK,
  'geist-mono': "'Geist Mono Variable', ui-monospace, 'SFMono-Regular', monospace",
  system: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  // Editorial serif (bundled) — the closest ship-able match to Anthropic's
  // Tiempos/Copernicus register, since those faces are proprietary.
  newsreader: "'Newsreader Variable', Georgia, 'Times New Roman', serif",
};

const ZOOM_FOR_SIZE: Record<string, number> = {
  '12': 0.92,
  '13': 1,
  '14': 1.08,
  '15': 1.16,
  '16': 1.25,
};

const APP_THEME_TO_MONACO: Record<ThemeId, string> = {
  dark: 'vellum-dark',
  light: 'vellum-light',
  hc: 'hc-black',
};

interface MonacoLike {
  editor?: {
    defineTheme?: (id: string, data: unknown) => void;
    setTheme?: (id: string) => void;
  };
}

function getMonaco(): MonacoLike | undefined {
  return (window as unknown as { monaco?: MonacoLike }).monaco;
}

let lightThemeDefined = false;

/**
 * Register a light Monaco theme that matches the light shell palette so the
 * editor doesn't stay dark-on-paper. Defined lazily the first time the user
 * picks the light theme, since the Monaco global only exists once an editor
 * has mounted.
 */
function ensureLightMonacoTheme(monaco: MonacoLike): void {
  if (lightThemeDefined || !monaco.editor?.defineTheme) return;
  lightThemeDefined = true;
  monaco.editor.defineTheme('vellum-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: '1a1916' },
      { token: 'comment', foreground: '807c72', fontStyle: 'italic' },
      { token: 'keyword', foreground: '57544c', fontStyle: 'bold' },
      { token: 'string', foreground: '3f6f5f' },
      { token: 'number', foreground: '9a6a0e' },
      { token: 'type', foreground: '2f3b46' },
    ],
    colors: {
      'editor.background': '#F7F5F0',
      'editor.foreground': '#1a1916',
      'editor.lineHighlightBackground': '#ECEAE3',
      'editor.selectionBackground': '#CDC9BE',
      'editorLineNumber.foreground': '#ADA899',
      'editorLineNumber.activeForeground': '#57544c',
      'editorCursor.foreground': '#1a1916',
      'editorIndentGuide.background1': '#DEDBD2',
      'editorWidget.background': '#F2F0EA',
      'editorWidget.border': '#CDC9BE',
    },
  });
}

function applyMonacoTheme(themeId: ThemeId): void {
  const tryApply = (): void => {
    const monaco = getMonaco();
    if (!monaco?.editor?.setTheme) return;
    if (themeId === 'light') ensureLightMonacoTheme(monaco);
    monaco.editor.setTheme(APP_THEME_TO_MONACO[themeId]);
  };
  requestAnimationFrame(tryApply);
}

function isThemeId(v: string): v is ThemeId {
  return v === 'dark' || v === 'light' || v === 'hc';
}

export function applyTheme(value: string): void {
  const theme: ThemeId = isThemeId(value) ? value : 'dark';
  const root = document.documentElement;
  if (theme === 'dark') {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = theme;
  }
  applyMonacoTheme(theme);
}

/** Sets a custom Monaco theme id (from an installed extension) — editor only. */
export function applyEditorTheme(themeId: string): void {
  requestAnimationFrame(() => {
    const monaco = getMonaco();
    monaco?.editor?.setTheme?.(themeId);
  });
}

export function applyFontFamily(value: string): void {
  const stack = FONT_STACKS[value] ?? DEFAULT_FONT_STACK;
  document.documentElement.style.setProperty('--app-font-family', stack);
}

export function applyFontSize(value: string): void {
  const zoom = ZOOM_FOR_SIZE[value] ?? 1;
  // webFrame zoom scales the whole UI relative to the window (like Ctrl+/-),
  // unlike a CSS `zoom` on the height-locked root, which would clip.
  window.api?.ui?.setZoomFactor(zoom);
}

export function applyDensity(value: string): void {
  const root = document.documentElement;
  if (value === 'compact') {
    root.dataset.density = 'compact';
  } else {
    delete root.dataset.density;
  }
}

function read(key: string, fallback: string): string {
  return localStorage.getItem(key) ?? fallback;
}

/** Persist + apply in one call — used by the Settings handlers. */
export const setTheme = (v: string): void => {
  localStorage.setItem(APPEARANCE_KEYS.theme, v);
  applyTheme(v);
};
export const setEditorTheme = (v: string): void => {
  localStorage.setItem(APPEARANCE_KEYS.theme, v);
  applyEditorTheme(v);
};
export const setFontFamily = (v: string): void => {
  localStorage.setItem(APPEARANCE_KEYS.fontFamily, v);
  applyFontFamily(v);
};
export const setFontSize = (v: string): void => {
  localStorage.setItem(APPEARANCE_KEYS.fontSize, v);
  applyFontSize(v);
};
export const setDensity = (v: string): void => {
  localStorage.setItem(APPEARANCE_KEYS.density, v);
  applyDensity(v);
};

/** Replay persisted appearance at boot. Called from main.tsx before render. */
export function applyAllAppearance(): void {
  const theme = read(APPEARANCE_KEYS.theme, APPEARANCE_DEFAULTS.theme);
  if (isThemeId(theme)) applyTheme(theme);
  else applyEditorTheme(theme);
  applyFontFamily(read(APPEARANCE_KEYS.fontFamily, APPEARANCE_DEFAULTS.fontFamily));
  applyFontSize(read(APPEARANCE_KEYS.fontSize, APPEARANCE_DEFAULTS.fontSize));
  applyDensity(read(APPEARANCE_KEYS.density, APPEARANCE_DEFAULTS.density));
}
