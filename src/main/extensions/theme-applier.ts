/**
 * Theme applier — converts a VSCode-format theme JSON into a Monaco
 * theme definition and serialises it for the renderer to call
 * `monaco.editor.defineTheme(...)` with.
 *
 * Runs in the MAIN process (file system access), returns a plain
 * serialisable object that the renderer applies.
 *
 * Mapping strategy:
 *  - `tokenColors`  → Monaco `rules` (scope + foreground/fontStyle)
 *  - `colors`       → Monaco `colors` (1-to-1 key pass-through for
 *                     keys Monaco supports; silently drops the rest)
 *  - Theme type ('vs-dark'/'hc-black'/'vs') drives Monaco's `base`.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  InstalledExtension,
  MonacoTokenRule,
  MonacoThemeData,
  PreparedTheme,
} from '../../shared/types';

export type { PreparedTheme };

// ── VSCode theme JSON shapes ──────────────────────────────────────────────────

interface VsTokenSettingValue {
  foreground?: string;
  background?: string;
  fontStyle?: string;
}

interface VsTokenColor {
  name?: string;
  scope?: string | string[];
  settings?: VsTokenSettingValue;
}

interface VsThemeJson {
  name?: string;
  type?: string;
  colors?: Record<string, string>;
  tokenColors?: VsTokenColor[];
  /** Some themes use `include` to extend another theme file. */
  include?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE_MAP: Record<string, 'vs' | 'vs-dark' | 'hc-black'> = {
  'vs-dark': 'vs-dark',
  'hc-black': 'hc-black',
  dark: 'vs-dark',
  vs: 'vs',
  light: 'vs',
};

function resolveBase(type?: string): 'vs' | 'vs-dark' | 'hc-black' {
  if (!type) return 'vs-dark';
  return BASE_MAP[type.toLowerCase()] ?? 'vs-dark';
}

/** Normalise a hex colour to the 6-char format Monaco expects (no leading #). */
function normaliseColor(raw: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  // Strip leading #
  const stripped = raw.replace(/^#/, '');
  // 8-char = rgba → drop alpha; 6-char = rgb; 3-char → expand
  if (stripped.length === 8) return stripped.slice(0, 6).toUpperCase();
  if (stripped.length === 6) return stripped.toUpperCase();
  if (stripped.length === 3) {
    return (stripped[0]! + stripped[0]! + stripped[1]! + stripped[1]! + stripped[2]! + stripped[2]!).toUpperCase();
  }
  return undefined;
}

function buildRules(tokenColors: VsTokenColor[]): MonacoTokenRule[] {
  const rules: MonacoTokenRule[] = [];
  for (const tc of tokenColors) {
    const settings = tc.settings ?? {};
    const fg = settings.foreground ? normaliseColor(settings.foreground) : undefined;
    const fontStyle = settings.fontStyle;
    if (!fg && !fontStyle) continue;

    const scopes = Array.isArray(tc.scope)
      ? tc.scope
      : typeof tc.scope === 'string'
        ? tc.scope.split(',').map((s) => s.trim())
        : [''];

    for (const scope of scopes) {
      if (!scope) continue;
      const rule: MonacoTokenRule = { token: scope };
      if (fg) rule.foreground = fg;
      if (fontStyle) rule.fontStyle = fontStyle;
      rules.push(rule);
    }
  }
  return rules;
}

function buildColors(raw: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val !== 'string') continue;
    const norm = normaliseColor(val);
    if (norm) out[key] = `#${norm}`;
  }
  return out;
}

/**
 * Load a theme JSON from disk, following `include` chains up to depth 3.
 * Merges parent colours first then child colours win (VSCode semantics).
 */
async function loadThemeJson(filePath: string, depth = 0): Promise<VsThemeJson> {
  if (depth > 3) return {};
  const raw = await fs.readFile(filePath, 'utf8').catch(() => '{}');
  // Theme JSON files may have comments (JSONC) — strip them.
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  let parsed: VsThemeJson;
  try {
    parsed = JSON.parse(stripped) as VsThemeJson;
  } catch {
    return {};
  }

  if (typeof parsed.include === 'string') {
    const includePath = path.resolve(path.dirname(filePath), parsed.include);
    const parent = await loadThemeJson(includePath, depth + 1);
    return {
      ...parent,
      ...parsed,
      colors: { ...(parent.colors ?? {}), ...(parsed.colors ?? {}) },
      tokenColors: [...(parent.tokenColors ?? []), ...(parsed.tokenColors ?? [])],
    };
  }
  return parsed;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Extract all themes from an installed extension as Monaco-ready theme data.
 * Returns an empty array when the extension contributes no themes or all
 * theme files are missing / corrupt.
 */
export async function extractThemes(ext: InstalledExtension): Promise<PreparedTheme[]> {
  const contributions = ext.manifest.contributes?.themes ?? [];
  const results: PreparedTheme[] = [];

  for (const contrib of contributions) {
    if (typeof contrib.path !== 'string' || !contrib.path) continue;

    const absPath = path.resolve(ext.rootDir, contrib.path);
    const themeJson = await loadThemeJson(absPath).catch(() => null);
    if (!themeJson) continue;

    // Derive a stable Monaco id: publisher.name.label (spaces → dashes).
    const safeLabel = contrib.label.replace(/\s+/g, '-').toLowerCase();
    const id = `vsix-${ext.manifest.publisher}-${ext.manifest.name}-${safeLabel}`.toLowerCase();

    const base = resolveBase(themeJson.type ?? contrib.uiTheme);
    const tokenColors = themeJson.tokenColors ?? [];
    const colors = buildColors(themeJson.colors ?? {});

    // Themes with zero tokenColors still produce valid Monaco themes (color-only).
    const rules = buildRules(tokenColors);

    results.push({
      id,
      label: contrib.label,
      data: { base, inherit: true, rules, colors },
    });
  }

  return results;
}
