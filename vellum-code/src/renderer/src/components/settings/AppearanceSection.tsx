import { useEffect, useState } from 'react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import type { PreparedTheme } from '@shared/types';

const KEY_THEME = 'vellum.settings.appearance.theme';
const KEY_FONT_FAMILY = 'vellum.settings.appearance.fontFamily';
const KEY_FONT_SIZE = 'vellum.settings.appearance.fontSize';
const KEY_DENSITY = 'vellum.settings.appearance.density';

function loadStr(key: string, fallback: string): string {
  return localStorage.getItem(key) ?? fallback;
}

function save(key: string, value: string): void {
  localStorage.setItem(key, value);
}

/** Apply a Monaco theme by id — renderer calls this when user picks a theme. */
function applyMonacoTheme(themeId: string): void {
  // monaco is loaded as a global by @monaco-editor/react on first editor mount.
  // We defer via requestAnimationFrame to avoid calling before the global exists.
  const tryApply = (): void => {
    if (typeof window === 'undefined') return;
    const m = (window as unknown as { monaco?: { editor?: { setTheme?: (id: string) => void } } }).monaco;
    if (m?.editor?.setTheme) {
      m.editor.setTheme(themeId);
    }
  };
  requestAnimationFrame(tryApply);
}

const BUILTIN_THEME_OPTIONS = [
  { value: 'vellum-dark', label: 'Vellum Dark (default)' },
  { value: 'charcoal', label: 'Charcoal' },
  { value: 'high-contrast', label: 'High Contrast' },
  { value: 'vs-light', label: 'Light' },
];

const FONT_FAMILY_OPTIONS = [
  { value: 'geist', label: 'Geist (default)' },
  { value: 'jetbrains-mono', label: 'JetBrains Mono' },
  { value: 'system', label: 'System UI' },
];

const FONT_SIZE_OPTIONS = [
  { value: '12', label: '12px' },
  { value: '13', label: '13px (default)' },
  { value: '14', label: '14px' },
  { value: '15', label: '15px' },
  { value: '16', label: '16px' },
];

const DENSITY_OPTIONS = [
  { value: 'compact', label: 'Compact' },
  { value: 'comfortable', label: 'Comfortable (default)' },
];

export function AppearanceSection() {
  const [theme, setTheme] = useState(() => loadStr(KEY_THEME, 'vellum-dark'));
  const [fontFamily, setFontFamily] = useState(() => loadStr(KEY_FONT_FAMILY, 'geist'));
  const [fontSize, setFontSize] = useState(() => loadStr(KEY_FONT_SIZE, '13'));
  const [density, setDensity] = useState(() => loadStr(KEY_DENSITY, 'comfortable'));
  const [extensionThemes, setExtensionThemes] = useState<PreparedTheme[]>([]);

  // Load Monaco-ready theme data from installed extensions and register them.
  useEffect(() => {
    window.api.extensions.getThemes().then((themes) => {
      setExtensionThemes(themes);
      // Register all extension themes with Monaco so they become selectable.
      if (themes.length > 0) {
        const tryRegister = (): void => {
          const monacoGlobal = (window as Window & {
            monaco?: { editor?: { defineTheme: (id: string, data: unknown) => void } }
          }).monaco?.editor;
          if (monacoGlobal) {
            for (const t of themes) {
              monacoGlobal.defineTheme(t.id, t.data);
            }
          }
        };
        requestAnimationFrame(tryRegister);
      }
    }).catch(() => {});

    // Re-register when extensions change (install/uninstall/enable).
    const unsub = window.api.extensions.onChanged(() => {
      window.api.extensions.getThemes().then((themes) => {
        setExtensionThemes(themes);
      }).catch(() => {});
    });
    return unsub;
  }, []);

  const allThemeOptions = [
    ...BUILTIN_THEME_OPTIONS,
    ...extensionThemes.map((t) => ({ value: t.id, label: t.label })),
  ];

  const handleTheme = (v: string) => {
    setTheme(v);
    save(KEY_THEME, v);
    applyMonacoTheme(v);
  };
  const handleFontFamily = (v: string) => { setFontFamily(v); save(KEY_FONT_FAMILY, v); };
  const handleFontSize = (v: string) => { setFontSize(v); save(KEY_FONT_SIZE, v); };
  const handleDensity = (v: string) => { setDensity(v); save(KEY_DENSITY, v); };

  const restoreDefaults = () => {
    handleTheme('vellum-dark');
    handleFontFamily('geist');
    handleFontSize('13');
    handleDensity('comfortable');
  };

  return (
    <SettingsSection
      title="Appearance"
      description="Visual style controls. Install extensions to add more Monaco editor themes."
      onRestoreDefaults={restoreDefaults}
    >
      <div className="vlm-settings-card">
        <SettingsRow
          variant="select"
          label="Editor Theme"
          description="Monaco editor color scheme. Install theme extensions via Settings → Extensions to add more options."
          value={theme}
          onChange={handleTheme}
          options={allThemeOptions}
        />
        <SettingsRow
          variant="select"
          label="Font Family"
          description="UI typeface. Affects all text outside the code editor."
          value={fontFamily}
          onChange={handleFontFamily}
          options={FONT_FAMILY_OPTIONS}
        />
        <SettingsRow
          variant="select"
          label="Font Size"
          description="Base font size for the application shell."
          value={fontSize}
          onChange={handleFontSize}
          options={FONT_SIZE_OPTIONS}
        />
        <SettingsRow
          variant="select"
          label="UI Density"
          description="Controls padding and spacing throughout the interface."
          value={density}
          onChange={handleDensity}
          options={DENSITY_OPTIONS}
        />
      </div>
    </SettingsSection>
  );
}
