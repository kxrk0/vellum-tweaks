import { useEffect, useState } from 'react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SettingsPanel } from './SettingsPanel';
import type { PreparedTheme } from '@shared/types';
import {
  APPEARANCE_KEYS,
  APPEARANCE_DEFAULTS,
  setTheme as applyAndSaveTheme,
  setEditorTheme as applyAndSaveEditorTheme,
  setFontFamily as applyAndSaveFontFamily,
  setFontSize as applyAndSaveFontSize,
  setDensity as applyAndSaveDensity,
} from '@/lib/appearance';

function loadStr(key: string, fallback: string): string {
  return localStorage.getItem(key) ?? fallback;
}

const APP_THEME_VALUES = new Set(['dark', 'light', 'hc']);

const APP_THEME_OPTIONS = [
  { value: 'dark', label: 'Dark (default)' },
  { value: 'light', label: 'Light' },
  { value: 'hc', label: 'High Contrast' },
];

const FONT_FAMILY_OPTIONS = [
  { value: 'geist', label: 'Geist (default)' },
  { value: 'newsreader', label: 'Newsreader (serif)' },
  { value: 'geist-mono', label: 'Geist Mono' },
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
  const [theme, setThemeState] = useState(() => loadStr(APPEARANCE_KEYS.theme, APPEARANCE_DEFAULTS.theme));
  const [fontFamily, setFontFamily] = useState(() => loadStr(APPEARANCE_KEYS.fontFamily, APPEARANCE_DEFAULTS.fontFamily));
  const [fontSize, setFontSize] = useState(() => loadStr(APPEARANCE_KEYS.fontSize, APPEARANCE_DEFAULTS.fontSize));
  const [density, setDensity] = useState(() => loadStr(APPEARANCE_KEYS.density, APPEARANCE_DEFAULTS.density));
  const [extensionThemes, setExtensionThemes] = useState<PreparedTheme[]>([]);

  // Load Monaco-ready theme data from installed extensions and register them.
  useEffect(() => {
    window.api.extensions.getThemes().then((themes) => {
      setExtensionThemes(themes);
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

    const unsub = window.api.extensions.onChanged(() => {
      window.api.extensions.getThemes().then((themes) => {
        setExtensionThemes(themes);
      }).catch(() => {});
    });
    return unsub;
  }, []);

  const allThemeOptions = [
    ...APP_THEME_OPTIONS,
    ...extensionThemes.map((t) => ({ value: t.id, label: `${t.label} (editor only)` })),
  ];

  const handleTheme = (v: string) => {
    setThemeState(v);
    if (APP_THEME_VALUES.has(v)) applyAndSaveTheme(v);
    else applyAndSaveEditorTheme(v);
  };
  const handleFontFamily = (v: string) => { setFontFamily(v); applyAndSaveFontFamily(v); };
  const handleFontSize = (v: string) => { setFontSize(v); applyAndSaveFontSize(v); };
  const handleDensity = (v: string) => { setDensity(v); applyAndSaveDensity(v); };

  const restoreDefaults = () => {
    handleTheme(APPEARANCE_DEFAULTS.theme);
    handleFontFamily(APPEARANCE_DEFAULTS.fontFamily);
    handleFontSize(APPEARANCE_DEFAULTS.fontSize);
    handleDensity(APPEARANCE_DEFAULTS.density);
  };

  return (
    <SettingsSection
      title="Appearance"
      description="Visual style controls. Changes apply instantly. Install theme extensions to add editor color schemes."
      onRestoreDefaults={restoreDefaults}
    >
      <SettingsPanel
        title="Colour"
        note="Dark and High Contrast are charcoal; Light is a warm-paper scheme. A theme from an extension recolours the code editor only."
      >
        <SettingsRow
          variant="select"
          label="Theme"
          value={theme}
          onChange={handleTheme}
          options={allThemeOptions}
        />
      </SettingsPanel>

      <SettingsPanel
        title="Type and density"
        note="Everything outside the code editor. Font size scales the whole interface; 13px is the default."
      >
        <SettingsRow
          variant="select"
          label="Font Family"
          value={fontFamily}
          onChange={handleFontFamily}
          options={FONT_FAMILY_OPTIONS}
        />
        <SettingsRow
          variant="select"
          label="Font Size"
          value={fontSize}
          onChange={handleFontSize}
          options={FONT_SIZE_OPTIONS}
        />
        <SettingsRow
          variant="select"
          label="UI Density"
          description="Compact tightens line spacing and padding across chat, lists and settings."
          value={density}
          onChange={handleDensity}
          options={DENSITY_OPTIONS}
        />
      </SettingsPanel>
    </SettingsSection>
  );
}
