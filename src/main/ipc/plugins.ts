import { ipcMain, BrowserWindow, app, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { IPC } from '@shared/ipc-channels';
import type { PluginHost } from '../plugins/plugin-host';
import type { InstalledPlugin, PluginManifest } from '../../shared/types';
import { extractZipFile, extractZipBuffer } from '../plugins/extract-zip';

/**
 * Payload accepted by the `plugins:install` IPC handler.
 * At least one of the three fields must be present.
 *
 *  - folderPath  — install from a local directory the user has on disk
 *  - zipPath     — install from a .zip archive path on disk
 *  - zipData     — install from an in-memory zip transferred as ArrayBuffer
 */
export type PluginInstallOpts =
  | { folderPath: string; zipPath?: never; zipData?: never }
  | { zipPath: string; folderPath?: never; zipData?: never }
  | { zipData: ArrayBuffer; folderPath?: never; zipPath?: never };

export type PluginInstallResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Register IPC handlers for the plugin host.
 * Changed broadcasts are triggered via PluginHost.onChange().
 */
export function registerPluginHandlers(
  pluginHost: PluginHost,
  getWindow: () => BrowserWindow | null,
  /**
   * The org policy, when this host has one.
   *
   * Optional because the CLI builds no policy loader, and an absent one
   * must mean "no policy" rather than "refuse everything".
   */
  orgPolicyLoader?: { get(): { policy: { disablePluginInstall?: boolean } | null } }
): void {
  // Broadcast list to renderer whenever plugins change.
  pluginHost.onChange(() => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.Plugins.Changed, pluginHost.list() satisfies InstalledPlugin[]);
    }
  });

  ipcMain.handle(IPC.Plugins.List, () => {
    return pluginHost.list() satisfies InstalledPlugin[];
  });

  ipcMain.handle(IPC.Plugins.SetEnabled, async (_e, id: string, enabled: boolean) => {
    await pluginHost.setEnabled(id, enabled);
  });

  ipcMain.handle(IPC.Plugins.Uninstall, async (_e, id: string) => {
    await pluginHost.uninstall(id);
  });

  ipcMain.handle(
    IPC.Plugins.Install,
    async (_e, opts: PluginInstallOpts): Promise<PluginInstallResult> => {
      // `disablePluginInstall` is documented as "Disable plugin install
      // (lock the marketplace)" and `ipc/marketplace.ts` honoured it, while
      // this route — folder, zip path, in-memory zip — checked nothing.
      // That left the enforcement inverted: there is no registry behind
      // the marketplace on any machine today, so the only install path
      // that FUNCTIONS was the unguarded one, and "Install from folder"
      // in Settings → Plugins is what a user reaches for.
      //
      // A refusal rather than a throw, because this channel answers
      // `{ok, error}` and the renderer prints `error` inline.
      if (orgPolicyLoader?.get().policy?.disablePluginInstall) {
        return { ok: false, error: 'Plugin installation is disabled by org policy.' };
      }
      try {
        if (opts.folderPath) {
          await pluginHost.installFromFolder(opts.folderPath);
          return { ok: true };
        }

        if (opts.zipPath || opts.zipData) {
          return await installFromZip(pluginHost, opts);
        }

        return { ok: false, error: 'At least one of folderPath, zipPath, or zipData is required.' };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle(IPC.Plugins.GetThemeFiles, () => {
    return pluginHost.themeFiles();
  });

  ipcMain.handle(IPC.Plugins.GetCommands, async () => {
    return pluginHost.commandContributions();
  });

  ipcMain.handle(IPC.Plugins.OpenFolder, async (): Promise<boolean> => {
    await fs.mkdir(pluginHost.pluginsDir, { recursive: true }).catch(() => {});
    const err = await shell.openPath(pluginHost.pluginsDir);
    return err === '';
  });
}

/**
 * Extract a zip (from path or buffer), validate its manifest, then delegate
 * to PluginHost.installFromDir(). Cleans up the temp extract directory on
 * failure so no partial state is left on disk.
 */
async function installFromZip(
  pluginHost: PluginHost,
  opts: { zipPath?: string; zipData?: ArrayBuffer }
): Promise<PluginInstallResult> {
  const tmpRoot = path.join(
    app.getPath('userData'),
    'plugins-tmp',
    `zip-install-${Date.now()}`
  );
  await fs.mkdir(tmpRoot, { recursive: true });

  try {
    if (opts.zipPath) {
      await extractZipFile(opts.zipPath, tmpRoot);
    } else if (opts.zipData) {
      // ArrayBuffer travels across IPC; convert to Buffer for yauzl.
      await extractZipBuffer(Buffer.from(opts.zipData), tmpRoot);
    }

    const { manifest, manifestDir } = await locateManifestAndDir(tmpRoot);

    const validation = pluginHost.validateManifest(manifest);
    if (!validation.ok) {
      return { ok: false, error: validation.error };
    }

    await pluginHost.installFromDir(manifestDir, manifest);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    // Best-effort cleanup; never throws.
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Locate `vellum-plugin.json` inside an extracted directory tree.
 * Searches:
 *   1. <root>/vellum-plugin.json
 *   2. <root>/<subdir>/vellum-plugin.json  (single-level nesting, e.g. zip with a top-level folder)
 *
 * Throws with a clear message when no manifest is found so the caller can
 * surface it back to the renderer.
 */
async function locateManifestAndDir(
  root: string
): Promise<{ manifest: PluginManifest; manifestDir: string }> {
  const direct = path.join(root, 'vellum-plugin.json');
  try {
    const raw = await fs.readFile(direct, 'utf8');
    return { manifest: JSON.parse(raw) as PluginManifest, manifestDir: root };
  } catch { /* not at root — check one level down */ }

  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const subDir = path.join(root, e.name);
    const sub = path.join(subDir, 'vellum-plugin.json');
    try {
      const raw = await fs.readFile(sub, 'utf8');
      return { manifest: JSON.parse(raw) as PluginManifest, manifestDir: subDir };
    } catch { /* keep looking */ }
  }

  throw new Error(
    'Invalid plugin zip: no vellum-plugin.json manifest found at the archive root or its immediate subdirectory.'
  );
}
