/**
 * PluginHost — scans <userData>/plugins/ at boot, loads enabled plugins,
 * and exposes their contributions (skills, themes) to the rest of the app.
 *
 * Plugin layout:
 *   <userData>/plugins/<plugin-id>/
 *     vellum-plugin.json   — manifest (required)
 *     skills/              — *.md skill files (when contributes.skills === true)
 *     themes/              — CSS files listed in contributes.themes
 */

import fs from 'node:fs/promises';
import { cjsDirname } from '../core/module-dir';
import path from 'node:path';
import { app } from 'electron';
import type {
  InstalledPlugin,
  PluginManifest,
  PluginCommandDef,
  PluginCommandContribution,
  PluginToolDef,
  PluginToolContribution
} from '../../shared/types';

const STATE_FILE = 'plugins-state.json';

interface PersistedState {
  enabled: Record<string, boolean>;
}

export class PluginHost {
  private plugins = new Map<string, InstalledPlugin>();
  private listeners = new Set<() => void>();
  readonly pluginsDir: string;
  private stateFile: string;

  constructor() {
    this.pluginsDir = path.join(app.getPath('userData'), 'plugins');
    this.stateFile = path.join(app.getPath('userData'), STATE_FILE);
  }

  async load(): Promise<void> {
    await fs.mkdir(this.pluginsDir, { recursive: true });

    // Seed bundled example plugin on first launch (plugins dir was just created / empty).
    await this.seedExample();

    const enabledMap = await this.readState();
    const entries = await fs.readdir(this.pluginsDir, { withFileTypes: true });

    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const rootDir = path.join(this.pluginsDir, e.name);
      const manifestPath = path.join(rootDir, 'vellum-plugin.json');

      try {
        const raw = await fs.readFile(manifestPath, 'utf8');
        const manifest = JSON.parse(raw) as PluginManifest;
        const validation = this.validate(manifest);

        if (!validation.ok) {
          this.plugins.set(e.name, {
            manifest,
            rootDir,
            enabled: false,
            loadError: validation.error
          });
          continue;
        }

        this.plugins.set(manifest.id, {
          manifest,
          rootDir,
          enabled: enabledMap[manifest.id] ?? true
        });
      } catch (err) {
        this.plugins.set(e.name, {
          manifest: { id: e.name, name: e.name, version: '0.0.0', description: '', api: '1' },
          rootDir,
          enabled: false,
          loadError: err instanceof Error ? err.message : 'Failed to read manifest'
        });
      }
    }

    this.notify();
  }

  list(): InstalledPlugin[] {
    return [...this.plugins.values()];
  }

  get(id: string): InstalledPlugin | undefined {
    return this.plugins.get(id);
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const p = this.plugins.get(id);
    if (!p) return;
    p.enabled = enabled;
    await this.writeState();
    this.notify();
  }

  async uninstall(id: string): Promise<void> {
    const p = this.plugins.get(id);
    if (!p) return;
    await fs.rm(p.rootDir, { recursive: true, force: true });
    this.plugins.delete(id);
    await this.writeState();
    this.notify();
  }

  /**
   * Install a plugin from a directory of files.
   * Worker B (marketplace) uses this after downloading + extracting a zip.
   */
  async installFromDir(sourceDir: string, manifest: PluginManifest): Promise<void> {
    // manifest.id becomes the install directory — validate BEFORE any path use.
    // installFromFolder validates first, but the marketplace path (PluginInstaller)
    // only checked id == listing.id, so a hostile registry serving an id like
    // "../../evil" would traverse out of the plugins dir here (fs.rm + fs.cp).
    if (!isValidPluginId(manifest.id)) {
      throw new Error(`Invalid plugin id "${String(manifest.id)}" — refusing to install (path-unsafe).`);
    }
    const dest = path.join(this.pluginsDir, manifest.id);
    await fs.rm(dest, { recursive: true, force: true });
    await fs.cp(sourceDir, dest, { recursive: true });
    this.plugins.set(manifest.id, { manifest, rootDir: dest, enabled: true });
    await this.writeState();
    this.notify();
  }

  /**
   * Install from a local folder path chosen by the user.
   * Reads the manifest from sourceDir/vellum-plugin.json, validates, copies.
   */
  async installFromFolder(folderPath: string): Promise<void> {
    const manifestPath = path.join(folderPath, 'vellum-plugin.json');
    const raw = await fs.readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(raw) as PluginManifest;
    const validation = this.validate(manifest);
    if (!validation.ok) throw new Error(validation.error);
    await this.installFromDir(folderPath, manifest);
  }

  /**
   * Aggregate every enabled plugin's declarative slash command contributions.
   * Reads each plugin's `contributes.commands` JSON file lazily on call —
   * cheap (single JSON parse per plugin) and lets edits surface on next
   * call without restarting the host.
   *
   * Invalid contributions (bad shape, missing fields) are dropped with a
   * console warning; one bad plugin doesn't break the rest.
   */
  async commandContributions(): Promise<PluginCommandContribution[]> {
    const out: PluginCommandContribution[] = [];
    for (const p of this.plugins.values()) {
      if (!p.enabled || p.loadError) continue;
      const rel = p.manifest.contributes?.commands;
      if (!rel) continue;
      const filePath = path.join(p.rootDir, rel);
      let raw: string;
      try {
        raw = await fs.readFile(filePath, 'utf8');
      } catch {
        continue;
      }
      let defs: unknown;
      try {
        defs = JSON.parse(raw);
      } catch (err) {
        console.warn(`[plugins] ${p.manifest.id}: invalid commands JSON — ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (!Array.isArray(defs)) {
        console.warn(`[plugins] ${p.manifest.id}: commands JSON must be an array`);
        continue;
      }
      for (const d of defs) {
        if (!isPluginCommandDef(d)) {
          console.warn(`[plugins] ${p.manifest.id}: skipping malformed command def`);
          continue;
        }
        out.push({ ...d, pluginId: p.manifest.id });
      }
    }
    return out;
  }

  /**
   * Aggregate every enabled plugin's declarative tool contributions
   * (v1.5 SDK). Reads each plugin's `contributes.tools` JSON file lazily.
   * Same defensive validation pattern as commandContributions().
   */
  async toolContributions(): Promise<PluginToolContribution[]> {
    const out: PluginToolContribution[] = [];
    for (const p of this.plugins.values()) {
      if (!p.enabled || p.loadError) continue;
      const rel = p.manifest.contributes?.tools;
      if (!rel) continue;
      const filePath = path.join(p.rootDir, rel);
      let raw: string;
      try {
        raw = await fs.readFile(filePath, 'utf8');
      } catch {
        continue;
      }
      let defs: unknown;
      try {
        defs = JSON.parse(raw);
      } catch (err) {
        console.warn(`[plugins] ${p.manifest.id}: invalid tools JSON — ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (!Array.isArray(defs)) {
        console.warn(`[plugins] ${p.manifest.id}: tools JSON must be an array`);
        continue;
      }
      for (const d of defs) {
        if (!isPluginToolDef(d)) {
          console.warn(`[plugins] ${p.manifest.id}: skipping malformed tool def`);
          continue;
        }
        out.push({ ...d, pluginId: p.manifest.id, rootDir: p.rootDir });
      }
    }
    return out;
  }

  /** Returns absolute paths of all enabled plugin theme CSS files. */
  themeFiles(): string[] {
    const paths: string[] = [];
    for (const p of this.plugins.values()) {
      if (!p.enabled) continue;
      const themes = p.manifest.contributes?.themes;
      if (!themes || themes.length === 0) continue;
      for (const rel of themes) {
        paths.push(path.join(p.rootDir, rel));
      }
    }
    return paths;
  }

  /** Expose manifest validation so external callers (e.g. the IPC handler) can
   *  reuse the same rules without duplicating them. */
  validateManifest(m: PluginManifest): { ok: true } | { ok: false; error: string } {
    return this.validate(m);
  }

  private validate(m: PluginManifest): { ok: true } | { ok: false; error: string } {
    if (!isValidPluginId(m.id))
      return { ok: false, error: 'Invalid plugin id (must be lowercase letters, digits, hyphens; 2-64 chars)' };
    if (!m.name) return { ok: false, error: 'Missing plugin name' };
    if (!m.version) return { ok: false, error: 'Missing version' };
    if (m.api !== '1') return { ok: false, error: `Unsupported api version "${m.api}"` };
    return { ok: true };
  }

  private async readState(): Promise<Record<string, boolean>> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.stateFile, 'utf8')) as PersistedState;
      return parsed.enabled ?? {};
    } catch {
      return {};
    }
  }

  private async writeState(): Promise<void> {
    const enabled: Record<string, boolean> = {};
    for (const p of this.plugins.values()) enabled[p.manifest.id] = p.enabled;
    const state: PersistedState = { enabled };
    await fs.writeFile(this.stateFile, JSON.stringify(state, null, 2), 'utf8');
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  /**
   * Copy the bundled example plugin into <userData>/plugins/vellum-example
   * only on the very first launch (when no entries exist in the plugins dir).
   *
   * (Note: the helper below also exposes the type-guard used to filter
   * declarative command contributions.)
   */
  private async seedExample(): Promise<void> {
    const dest = path.join(this.pluginsDir, 'vellum-example');

    // Skip if already seeded.
    try {
      await fs.access(dest);
      return;
    } catch {
      // Not present — proceed to seed.
    }

    // Every step from here is inside the try, which is what the line below
    // has always promised. It was not: the path computation sat ABOVE it and
    // reached for `__dirname`, which does not exist when the CLI loads this
    // module as ESM — so a `ReferenceError` escaped `seedExample`, escaped
    // `load()`, and the CLI loaded no plugins at all.
    try {
      const src = path.join(bundledResourcesDir(), 'plugins', 'example');
      await fs.access(src);
      await fs.cp(src, dest, { recursive: true });
    } catch {
      // Bundled example not found — skip silently. Non-fatal.
    }
  }
}

/**
 * Where the files that ship with the app live.
 *
 * TOLD, not guessed — the rule `builtInSkillsDir` states next door: a headless
 * run happens in somebody else's directory, so `process.cwd()` is not the
 * repository and `__dirname` does not exist at all when the CLI loads this as
 * ESM. The CLI's bin shim declares `VELLUM_RESOURCES_DIR`; packaged Electron
 * has `process.resourcesPath`; a dev run of the desktop app is the only case
 * left, and there `cjsDirname()` really answers.
 */
function bundledResourcesDir(): string {
  const declared = process.env['VELLUM_RESOURCES_DIR'];
  if (declared) return declared;
  if (app.isPackaged) return process.resourcesPath;
  const dir = cjsDirname();
  return dir ? path.join(dir, '../../../../resources') : path.join(process.cwd(), 'resources');
}

/** A plugin id becomes a directory name under <userData>/plugins, so it must be
 *  a single safe path segment. The charset (lowercase alnum + hyphen, no dots or
 *  separators, 2-64 chars) makes traversal impossible. Shared by manifest
 *  validation and every install path. */
export function isValidPluginId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,63}$/.test(id);
}

function isPluginCommandDef(v: unknown): v is PluginCommandDef {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  if (typeof r['id'] !== 'string' || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(r['id'])) return false;
  if (typeof r['description'] !== 'string') return false;
  if (typeof r['body'] !== 'string') return false;
  if (r['label'] !== undefined && typeof r['label'] !== 'string') return false;
  return true;
}

function isPluginToolDef(v: unknown): v is PluginToolDef {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  // Agent tool names use snake_case in the model-facing API.
  if (typeof r['id'] !== 'string' || !/^[a-z][a-z0-9_]{1,63}$/.test(r['id'])) return false;
  if (typeof r['description'] !== 'string') return false;

  // Backend XOR — exactly one of {command, script}.
  const hasCommand = typeof r['command'] === 'string' && (r['command'] as string).length > 0;
  const hasScript = typeof r['script'] === 'string' && (r['script'] as string).length > 0;
  if (hasCommand === hasScript) return false; // both or neither = invalid

  if (r['input_schema'] !== undefined && (typeof r['input_schema'] !== 'object' || r['input_schema'] === null)) return false;
  if (r['capability'] !== undefined && r['capability'] !== 'read' && r['capability'] !== 'execute') return false;
  if (r['timeoutMs'] !== undefined && (typeof r['timeoutMs'] !== 'number' || !Number.isFinite(r['timeoutMs']))) return false;
  return true;
}
