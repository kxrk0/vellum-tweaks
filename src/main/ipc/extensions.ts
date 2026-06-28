import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { VsixLoader } from '../extensions/vsix-loader';
import type {
  InstalledExtension,
  ExtensionInstallResult,
  ExtensionImportSummary,
  OpenVsxResult,
  PreparedTheme,
} from '../../shared/types';
import { extractThemes } from '../extensions/theme-applier';

export type ExtensionInstallOpts =
  | { zipPath: string; zipData?: never }
  | { zipData: ArrayBuffer; zipPath?: never };

/**
 * Register IPC handlers for the VSIX extension loader.
 * Mirrors the pattern used by registerPluginHandlers in ipc/plugins.ts.
 */
export function registerExtensionHandlers(
  loader: VsixLoader,
  getWindow: () => BrowserWindow | null
): void {
  // Broadcast to renderer whenever the extension list changes.
  loader.onChange(() => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.Extensions.Changed, loader.list() satisfies InstalledExtension[]);
    }
  });

  ipcMain.handle(IPC.Extensions.List, () => {
    return loader.list() satisfies InstalledExtension[];
  });

  ipcMain.handle(
    IPC.Extensions.Install,
    async (_e, opts: ExtensionInstallOpts): Promise<ExtensionInstallResult> => {
      try {
        if (opts.zipPath) {
          return await loader.installFromZip(opts.zipPath);
        }
        if (opts.zipData) {
          // ArrayBuffer crosses IPC; convert to Buffer.
          return await loader.installFromBuffer(Buffer.from(opts.zipData));
        }
        return { ok: false, error: 'Install requires zipPath or zipData.' };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle(
    IPC.Extensions.InstallFromMarketplace,
    async (_e, extensionId: string): Promise<ExtensionInstallResult> => {
      return loader.installFromMarketplace(extensionId);
    }
  );

  ipcMain.handle(
    IPC.Extensions.ImportFromVSCode,
    async (): Promise<ExtensionImportSummary> => {
      return loader.importFromVSCode();
    }
  );

  ipcMain.handle(IPC.Extensions.Uninstall, async (_e, id: string) => {
    await loader.uninstall(id);
  });

  ipcMain.handle(IPC.Extensions.SetEnabled, async (_e, id: string, enabled: boolean) => {
    await loader.setEnabled(id, enabled);
  });

  ipcMain.handle(
    IPC.Extensions.SearchMarketplace,
    async (_e, query: string): Promise<OpenVsxResult[]> => {
      return loader.searchMarketplace(query);
    }
  );

  /**
   * Return Monaco-ready theme data for all enabled extensions that
   * contribute themes. The renderer calls defineTheme() with these.
   */
  ipcMain.handle(IPC.Extensions.GetThemes, async (): Promise<PreparedTheme[]> => {
    const enabled = loader.list().filter((e) => e.enabled && e.kinds.includes('themes'));
    const all: PreparedTheme[] = [];
    for (const ext of enabled) {
      const themes = await extractThemes(ext);
      all.push(...themes);
    }
    return all;
  });
}
