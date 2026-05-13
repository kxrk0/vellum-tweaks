/**
 * VsixLoader — install, manage, and persist VSCode-format VSIX extensions.
 *
 * Scope: STRICTLY themes, grammars, and snippets. Any VSIX with an activation
 * entry point (main/activationEvents/extensionDependencies/commands) is
 * rejected — those require a full extension host that this loader intentionally
 * does not implement.
 *
 * Storage layout (all under app.getPath('userData')):
 *   extensions/
 *     <publisher>.<name>/          — one folder per installed extension
 *       package.json               — original manifest (renamed for clarity)
 *       <extension files…>
 *   extensions.json                — index of all installed extensions
 */

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { extractZipFile, extractZipBuffer } from '../plugins/extract-zip';
import type {
  VsixManifest,
  InstalledExtension,
  VsixContributionKind,
  ExtensionInstallResult,
  OpenVsxResult,
} from '../../shared/types';

// ── Types ─────────────────────────────────────────────────────────────────────

interface ExtensionsIndex {
  schemaVersion: '1';
  entries: Array<{
    id: string;
    rootDir: string;
    enabled: boolean;
  }>;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Stable extension id — <publisher>.<name> in lowercase. */
function extensionId(manifest: VsixManifest): string {
  return `${manifest.publisher}.${manifest.name}`.toLowerCase();
}

/**
 * Decide which contribution kinds a manifest actually contributes.
 * Grammars are recorded but not actively registered (monaco-textmate
 * not present — see REPORT below). Themes and snippets are fully
 * supported.
 */
function extractKinds(manifest: VsixManifest): VsixContributionKind[] {
  const kinds: VsixContributionKind[] = [];
  const c = manifest.contributes;
  if (!c) return kinds;
  if (c.themes?.length) kinds.push('themes');
  if (c.grammars?.length) kinds.push('grammars');
  if (c.snippets?.length) kinds.push('snippets');
  return kinds;
}

/**
 * Validate that a manifest does NOT contain any host-requiring fields.
 * Returns `{ ok: true }` on pass, `{ ok: false, error }` on fail.
 */
function validateManifest(raw: unknown): { ok: true; manifest: VsixManifest } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'package.json is not a JSON object.' };
  }

  const m = raw as Record<string, unknown>;

  if (typeof m['name'] !== 'string' || !m['name']) {
    return { ok: false, error: 'package.json missing required field: name.' };
  }
  if (typeof m['publisher'] !== 'string' || !m['publisher']) {
    return { ok: false, error: 'package.json missing required field: publisher.' };
  }
  if (typeof m['version'] !== 'string' || !m['version']) {
    return { ok: false, error: 'package.json missing required field: version.' };
  }

  // Reject host-requiring fields.
  if (m['main'] !== undefined) {
    return { ok: false, error: 'Extension has a "main" entry point and requires a full extension host. Only data-only extensions (themes, grammars, snippets) are supported.' };
  }
  if (Array.isArray(m['activationEvents']) && (m['activationEvents'] as unknown[]).length > 0) {
    return { ok: false, error: 'Extension declares activationEvents and requires a full extension host.' };
  }
  if (Array.isArray(m['extensionDependencies']) && (m['extensionDependencies'] as unknown[]).length > 0) {
    return { ok: false, error: 'Extension has extensionDependencies which require a full extension host.' };
  }
  const contributes = m['contributes'] as Record<string, unknown> | undefined;
  if (contributes && Array.isArray(contributes['commands']) && (contributes['commands'] as unknown[]).length > 0) {
    return { ok: false, error: 'Extension contributes commands which require a full extension host.' };
  }

  // Ensure it actually contributes something we handle.
  const hasThemes = Array.isArray(contributes?.['themes']) && (contributes!['themes'] as unknown[]).length > 0;
  const hasGrammars = Array.isArray(contributes?.['grammars']) && (contributes!['grammars'] as unknown[]).length > 0;
  const hasSnippets = Array.isArray(contributes?.['snippets']) && (contributes!['snippets'] as unknown[]).length > 0;

  if (!hasThemes && !hasGrammars && !hasSnippets) {
    return { ok: false, error: 'Extension does not contribute any themes, grammars, or snippets. Nothing to install.' };
  }

  return { ok: true, manifest: m as unknown as VsixManifest };
}

// ── Class ─────────────────────────────────────────────────────────────────────

export class VsixLoader {
  private readonly extensionsDir: string;
  private readonly indexPath: string;
  /** In-memory cache, rebuilt from disk on load() and after each mutation. */
  private installed: InstalledExtension[] = [];
  private changeListeners: Array<() => void> = [];

  constructor() {
    const userData = app.getPath('userData');
    this.extensionsDir = path.join(userData, 'extensions');
    this.indexPath = path.join(userData, 'extensions.json');
  }

  /** Load persisted index from disk. Call once at app boot. */
  async load(): Promise<void> {
    await fs.mkdir(this.extensionsDir, { recursive: true });
    this.installed = await this._loadFromDisk();
  }

  list(): InstalledExtension[] {
    return this.installed.slice();
  }

  onChange(cb: () => void): void {
    this.changeListeners.push(cb);
  }

  // ── Install from .vsix file path ─────────────────────────────────────────

  async installFromZip(zipPath: string): Promise<ExtensionInstallResult> {
    return this._installFromZipSource({ zipPath });
  }

  async installFromBuffer(buf: Buffer): Promise<ExtensionInstallResult> {
    return this._installFromZipSource({ zipData: buf });
  }

  // ── Install from Open VSX marketplace ────────────────────────────────────

  async installFromMarketplace(extensionId_: string): Promise<ExtensionInstallResult> {
    // extensionId_ is "publisher.name" or "publisher/name" — normalise.
    const normalised = extensionId_.replace('/', '.');
    const [publisher, ...nameParts] = normalised.split('.');
    if (!publisher || nameParts.length === 0) {
      return { ok: false, error: `Invalid extension id: "${extensionId_}". Expected "publisher.name".` };
    }
    const name = nameParts.join('.');

    try {
      const metaUrl = `https://open-vsx.org/api/${publisher}/${name}`;
      const metaResp = await fetch(metaUrl);
      if (!metaResp.ok) {
        return { ok: false, error: `Open VSX: extension "${extensionId_}" not found (HTTP ${metaResp.status}).` };
      }

      interface OpenVsxMeta {
        version?: string;
        files?: { download?: string };
      }
      const meta = await metaResp.json() as OpenVsxMeta;
      const downloadUrl = meta?.files?.download;
      if (typeof downloadUrl !== 'string' || !downloadUrl) {
        return { ok: false, error: 'Open VSX: no download URL in API response.' };
      }

      const vsixResp = await fetch(downloadUrl);
      if (!vsixResp.ok) {
        return { ok: false, error: `Failed to download VSIX from Open VSX (HTTP ${vsixResp.status}).` };
      }

      const arrayBuf = await vsixResp.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      return this._installFromZipSource({ zipData: buf });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // ── Search Open VSX marketplace ──────────────────────────────────────────

  async searchMarketplace(query: string): Promise<OpenVsxResult[]> {
    if (!query.trim()) return [];
    try {
      const url = `https://open-vsx.org/api/-/search?query=${encodeURIComponent(query)}&size=20`;
      const resp = await fetch(url);
      if (!resp.ok) return [];

      interface SearchResponse {
        extensions?: Array<{
          namespace?: string;
          name?: string;
          displayName?: string;
          version?: string;
          description?: string;
          files?: { download?: string; icon?: string };
        }>;
      }
      const data = await resp.json() as SearchResponse;
      const items = data?.extensions ?? [];

      return items
        .filter((item) => typeof item.namespace === 'string' && typeof item.name === 'string')
        .map((item): OpenVsxResult => ({
          extensionId: `${item.namespace}.${item.name}`,
          displayName: item.displayName ?? item.name ?? '',
          version: item.version ?? '',
          description: item.description,
          publisher: item.namespace ?? '',
          downloadUrl: item.files?.download ?? '',
          iconUrl: item.files?.icon,
        }))
        .filter((r) => r.downloadUrl);
    } catch {
      return [];
    }
  }

  // ── Uninstall ─────────────────────────────────────────────────────────────

  async uninstall(id: string): Promise<void> {
    const entry = this.installed.find((e) => extensionId(e.manifest) === id);
    if (!entry) return;
    await fs.rm(entry.rootDir, { recursive: true, force: true }).catch(() => {});
    this.installed = this.installed.filter((e) => extensionId(e.manifest) !== id);
    await this._persistIndex();
    this._notifyChanged();
  }

  // ── Enable / disable ─────────────────────────────────────────────────────

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const entry = this.installed.find((e) => extensionId(e.manifest) === id);
    if (!entry) return;
    entry.enabled = enabled;
    await this._persistIndex();
    this._notifyChanged();
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private async _installFromZipSource(
    source: { zipPath: string; zipData?: never } | { zipData: Buffer; zipPath?: never }
  ): Promise<ExtensionInstallResult> {
    const tmpDir = path.join(this.extensionsDir, `.tmp-install-${Date.now()}`);
    await fs.mkdir(tmpDir, { recursive: true });

    try {
      if (source.zipPath) {
        await extractZipFile(source.zipPath, tmpDir);
      } else if (source.zipData) {
        await extractZipBuffer(source.zipData, tmpDir);
      } else {
        return { ok: false, error: 'No zip source provided.' };
      }

      const { manifest, manifestDir } = await this._locateManifest(tmpDir);
      const validation = validateManifest(manifest);
      if (!validation.ok) {
        return { ok: false, error: validation.error };
      }

      const id = extensionId(validation.manifest);
      const destDir = path.join(this.extensionsDir, id);

      // Remove any existing installation before replacing.
      await fs.rm(destDir, { recursive: true, force: true }).catch(() => {});
      await fs.rename(manifestDir, destDir);

      const kinds = extractKinds(validation.manifest);
      const ext: InstalledExtension = {
        manifest: validation.manifest,
        rootDir: destDir,
        enabled: true,
        kinds,
      };

      // Replace or append.
      const idx = this.installed.findIndex((e) => extensionId(e.manifest) === id);
      if (idx >= 0) {
        this.installed[idx] = ext;
      } else {
        this.installed.push(ext);
      }

      await this._persistIndex();
      this._notifyChanged();
      return { ok: true, manifest: validation.manifest };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Locate `package.json` inside an extracted VSIX tree.
   * VSIXs use an `extension/` subfolder by convention.
   * Searches: <root>/package.json, <root>/extension/package.json, <root>/<any-dir>/package.json
   */
  private async _locateManifest(
    root: string
  ): Promise<{ manifest: unknown; manifestDir: string }> {
    // Direct root.
    const direct = path.join(root, 'package.json');
    if (existsSync(direct)) {
      const raw = await fs.readFile(direct, 'utf8');
      return { manifest: JSON.parse(raw), manifestDir: root };
    }

    // One level deep — check `extension/` first (VSIX convention), then any dir.
    const entries = await fs.readdir(root, { withFileTypes: true });
    // Prioritise "extension" folder which is the VSIX standard.
    const sorted = entries
      .filter((e) => e.isDirectory())
      .sort((a, _b) => (a.name === 'extension' ? -1 : 0));

    for (const e of sorted) {
      const sub = path.join(root, e.name, 'package.json');
      if (existsSync(sub)) {
        const raw = await fs.readFile(sub, 'utf8');
        return { manifest: JSON.parse(raw), manifestDir: path.join(root, e.name) };
      }
    }

    throw new Error('Invalid VSIX: no package.json found at archive root, in extension/, or in any immediate subdirectory.');
  }

  private async _loadFromDisk(): Promise<InstalledExtension[]> {
    if (!existsSync(this.indexPath)) return [];

    let index: ExtensionsIndex;
    try {
      const raw = await fs.readFile(this.indexPath, 'utf8');
      index = JSON.parse(raw) as ExtensionsIndex;
    } catch {
      return [];
    }

    const results: InstalledExtension[] = [];
    for (const entry of index.entries) {
      const pkgPath = path.join(entry.rootDir, 'package.json');
      if (!existsSync(pkgPath)) continue; // extension directory was deleted manually
      try {
        const raw = await fs.readFile(pkgPath, 'utf8');
        const parsed = JSON.parse(raw);
        const validation = validateManifest(parsed);
        if (!validation.ok) continue;
        results.push({
          manifest: validation.manifest,
          rootDir: entry.rootDir,
          enabled: entry.enabled,
          kinds: extractKinds(validation.manifest),
        });
      } catch {
        // Corrupt manifest — skip silently; don't block boot.
      }
    }
    return results;
  }

  private async _persistIndex(): Promise<void> {
    const index: ExtensionsIndex = {
      schemaVersion: '1',
      entries: this.installed.map((e) => ({
        id: extensionId(e.manifest),
        rootDir: e.rootDir,
        enabled: e.enabled,
      })),
    };
    await fs.writeFile(this.indexPath, JSON.stringify(index, null, 2), 'utf8');
  }

  private _notifyChanged(): void {
    for (const cb of this.changeListeners) {
      cb();
    }
  }
}
