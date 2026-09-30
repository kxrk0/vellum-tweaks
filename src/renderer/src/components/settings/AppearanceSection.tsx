import { useCallback, useEffect, useRef, useState } from 'react';
import { useT, type TranslationKey } from '@/i18n';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SettingsPanel } from './SettingsPanel';
import type { InstalledExtension, PreparedTheme } from '@shared/types';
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

type Tt = (key: TranslationKey, vars?: Record<string, string | number>) => string;

/** The option lists, worded when shown: "(default)" and the theme names are the reader's words; font names are names. */
function appThemeOptions(tt: Tt) {
  return [
    { value: 'dark', label: tt('appearance.defaultOf', { name: tt('appearance.dark') }) },
    { value: 'light', label: tt('appearance.light') },
    { value: 'hc', label: tt('appearance.highContrast') },
  ];
}

function fontFamilyOptions(tt: Tt) {
  return [
    { value: 'geist', label: tt('appearance.defaultOf', { name: 'Geist' }) },
    { value: 'newsreader', label: tt('appearance.serifOf', { name: 'Newsreader' }) },
    { value: 'geist-mono', label: 'Geist Mono' },
    { value: 'system', label: tt('appearance.systemFont') },
  ];
}

function fontSizeOptions(tt: Tt) {
  return ['12', '13', '14', '15', '16'].map((v) => ({ value: v, label: v === '13' ? tt('appearance.defaultOf', { name: `${v}px` }) : `${v}px` }));
}

function densityOptions(tt: Tt) {
  return [
    { value: 'compact', label: tt('appearance.compact') },
    { value: 'comfortable', label: tt('appearance.defaultOf', { name: tt('appearance.comfortable') }) },
  ];
}

export function AppearanceSection() {
  const tt = useT();
  const [theme, setThemeState] = useState(() => loadStr(APPEARANCE_KEYS.theme, APPEARANCE_DEFAULTS.theme));
  const [fontFamily, setFontFamily] = useState(() => loadStr(APPEARANCE_KEYS.fontFamily, APPEARANCE_DEFAULTS.fontFamily));
  const [fontSize, setFontSize] = useState(() => loadStr(APPEARANCE_KEYS.fontSize, APPEARANCE_DEFAULTS.fontSize));
  const [density, setDensity] = useState(() => loadStr(APPEARANCE_KEYS.density, APPEARANCE_DEFAULTS.density));
  const [extensionThemes, setExtensionThemes] = useState<PreparedTheme[]>([]);
  const [extensions, setExtensions] = useState<InstalledExtension[]>([]);
  const [extError, setExtError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const refreshExtensions = useCallback((): void => {
    void window.api.extensions
      .list()
      .then(setExtensions)
      .catch(() => setExtensions([]));
  }, []);

  // `extensions.install`, `.list` and `.uninstall` all had handlers, bridges
  // and mirrors and no caller on screen: themes from a `.vsix` were read and
  // offered in the picker above, while the only way to GET a `.vsix` there
  // was to copy it into userData by hand — and the only way to remove one
  // was to delete the folder.
  const installVsix = useCallback(
    async (file: File): Promise<void> => {
      setExtError(null);
      try {
        const result = await window.api.extensions.install({ zipData: await file.arrayBuffer() });
        if (!result.ok) setExtError(result.error ?? tt('settings.appearance.ext.failed'));
      } catch (err) {
        setExtError(err instanceof Error ? err.message : String(err));
      }
      refreshExtensions();
    },
    [refreshExtensions, tt]
  );

  const removeExtension = useCallback(
    async (id: string): Promise<void> => {
      setExtError(null);
      try {
        await window.api.extensions.uninstall(id);
      } catch (err) {
        setExtError(err instanceof Error ? err.message : String(err));
      }
      refreshExtensions();
    },
    [refreshExtensions]
  );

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

    refreshExtensions();

    const unsub = window.api.extensions.onChanged(() => {
      window.api.extensions.getThemes().then((themes) => {
        setExtensionThemes(themes);
      }).catch(() => {});
      refreshExtensions();
    });
    return unsub;
  }, [refreshExtensions]);

  const allThemeOptions = [
    ...appThemeOptions(tt),
    ...extensionThemes.map((t) => ({ value: t.id, label: tt('appearance.editorOnly', { name: t.label }) })),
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
      title={tt('settings.section.appearance')}
      description={tt('settings.appearance.description')}
      onRestoreDefaults={restoreDefaults}
    >
      <SettingsPanel
        title={tt('settings.appearance.colour')}
        note={tt('settings.appearance.colourNote')}
      >
        <SettingsRow
          variant="select"
          label={tt('settings.appearance.theme')}
          value={theme}
          onChange={handleTheme}
          options={allThemeOptions}
        />
      </SettingsPanel>

      <SettingsPanel
        title={tt('settings.appearance.type')}
        note={tt('settings.appearance.typeNote')}
      >
        <SettingsRow
          variant="select"
          label={tt('settings.appearance.fontFamily')}
          value={fontFamily}
          onChange={handleFontFamily}
          options={fontFamilyOptions(tt)}
        />
        <SettingsRow
          variant="select"
          label={tt('settings.appearance.fontSize')}
          value={fontSize}
          onChange={handleFontSize}
          options={fontSizeOptions(tt)}
        />
        <SettingsRow
          variant="select"
          label={tt('settings.appearance.density')}
          description={tt('settings.appearance.densityNote')}
          value={density}
          onChange={handleDensity}
          options={densityOptions(tt)}
        />
      </SettingsPanel>

      <SettingsPanel
        title={tt('settings.appearance.ext.title')}
        note={tt('settings.appearance.ext.note')}
      >
        <div className="flex flex-col gap-2 px-3 py-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded border border-border-default px-2 py-1 text-[12px] text-text-secondary hover:bg-bg-elevated"
              onClick={() => fileRef.current?.click()}
            >
              {tt('settings.appearance.ext.install')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".vsix"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void installVsix(file);
              }}
            />
          </div>

          {extError ? (
            <div className="text-[12px] leading-relaxed text-warning">{extError}</div>
          ) : null}

          {extensions.length === 0 ? (
            <div className="text-[12px] text-text-muted">{tt('settings.appearance.ext.empty')}</div>
          ) : (
            <ul className="flex flex-col gap-1">
              {extensions.map((ext) => {
                const id = `${ext.manifest.publisher}.${ext.manifest.name}`;
                return (
                  <li key={id} className="flex items-center justify-between gap-3 text-[12px]">
                    <span className="min-w-0 truncate text-text-secondary">
                      {ext.manifest.displayName || ext.manifest.name}
                      {' '}
                      <span className="text-text-muted">
                        {/* What it ACTUALLY contributed, from the loader's own
                            record — this app registers themes and stops at
                            grammars and snippets, so a row that claimed more
                            than it delivers would be the lie the install
                            button exists to avoid. */}
                        {ext.kinds.length > 0
                          ? ext.kinds.join(', ')
                          : tt('settings.appearance.ext.nothing')}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="shrink-0 text-text-tertiary hover:text-danger"
                      onClick={() => void removeExtension(id)}
                    >
                      {tt('settings.appearance.ext.remove')}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SettingsPanel>
    </SettingsSection>
  );
}
