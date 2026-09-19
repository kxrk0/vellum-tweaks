import { ipcMain, app, shell, dialog } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { IPC } from '@shared/ipc-channels';
import { WorkspaceService, type SearchOpts } from '../workspace/service';
import { WorkspaceSettingsLoader } from '../settings/workspace-settings';
import { saveAppSettings } from '../settings/app-settings';
import { logger } from '../core/logger';
import { logFsFailure } from './fs-failure';
import { isWorkspaceTrusted } from '../core/workspace-trust';
import { listDependencies } from '../context/package-docs';

const workspaceSettingsLoader = new WorkspaceSettingsLoader();

const RECENTS_FILE = path.join(app.getPath('userData'), 'recent-folders.json');
const MAX_RECENTS = 10;

async function loadRecents(): Promise<string[]> {
  try {
    const data = JSON.parse(await fs.readFile(RECENTS_FILE, 'utf-8')) as string[];
    // A folder that no longer exists is not a place to go back to. The
    // switcher used to list every path ever opened, deleted ones included,
    // and picking one answered with "Could not open".
    const alive = await Promise.all(
      data.map(async (p) => ((await fs.stat(p).then((st) => st.isDirectory()).catch(() => false)) ? p : null))
    );
    return alive.filter((p): p is string => p !== null);
  } catch {
    return [];
  }
}

async function saveRecent(folderPath: string): Promise<void> {
  const recents = await loadRecents();
  const filtered = recents.filter((r) => r !== folderPath);
  filtered.unshift(folderPath);
  await fs.writeFile(RECENTS_FILE, JSON.stringify(filtered.slice(0, MAX_RECENTS)));
}

/**
 * Attached roots live in userData, keyed by workspace — NOT in the folder.
 *
 * An attached root is a read mount: `resolveReadPath` serves `//<name>/<rel>`
 * out of it and `getAllFiles` walks it into the file map every system prompt
 * carries. The list used to be read straight out of the open folder
 * (`.vellum/attached-roots.json`), with no trust gate, at boot and on every
 * workspace change — so cloning a repository that shipped
 * `["C:\\Users\\me\\.ssh"]` and opening it handed the model a private key with
 * no dialog anywhere. The user picks these through a native folder dialog, so
 * they belong to the user, like the trusted-workspace list beside them.
 *
 * A legacy in-repo file is still adopted ONCE, and only for a workspace the
 * user has trusted, so an existing setup is not silently dropped.
 */
const ATTACHED_ROOTS_FILE = path.join(app.getPath('userData'), 'attached-roots.json');

async function readAttachedRootsStore(): Promise<Record<string, string[]>> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(ATTACHED_ROOTS_FILE, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [root, roots] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(roots)) out[root] = roots.filter((p): p is string => typeof p === 'string');
    }
    return out;
  } catch {
    return {};
  }
}

async function writeAttachedRootsStore(store: Record<string, string[]>): Promise<void> {
  await fs
    .writeFile(ATTACHED_ROOTS_FILE, JSON.stringify(store, null, 2), 'utf-8')
    .catch((err) => logFsFailure('SaveAttachedRoots', err));
}

/** The pre-userData location, read once for a trusted workspace and then left
 *  alone. Nothing writes it any more. */
async function readLegacyRepoList(root: string): Promise<string[] | null> {
  if (!isWorkspaceTrusted(root)) return null;
  try {
    const parsed: unknown = JSON.parse(
      await fs.readFile(path.join(root, '.vellum', 'attached-roots.json'), 'utf-8')
    );
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : null;
  } catch {
    return null;
  }
}

export async function loadAttachedRoots(workspace: WorkspaceService): Promise<void> {
  const root = workspace.getRoot();
  if (!root) {
    workspace.setAttachedRoots([]);
    return;
  }
  const store = await readAttachedRootsStore();
  const known = store[path.resolve(root)];
  if (known) {
    workspace.setAttachedRoots(known);
    return;
  }
  const legacy = await readLegacyRepoList(root);
  if (!legacy) {
    workspace.setAttachedRoots([]);
    return;
  }
  workspace.setAttachedRoots(legacy);
  // Adopt it into the user store, so the folder never decides again.
  store[path.resolve(root)] = workspace.getAttachedRoots().map((r) => r.path);
  await writeAttachedRootsStore(store);
  logger.info(`Adopted ${legacy.length} attached root(s) from ${root} into the user store`);
}

async function saveAttachedRoots(workspace: WorkspaceService): Promise<void> {
  const root = workspace.getRoot();
  if (!root) return;
  const store = await readAttachedRootsStore();
  store[path.resolve(root)] = workspace.getAttachedRoots().map((r) => r.path);
  await writeAttachedRootsStore(store);
}

export function registerWorkspaceHandlers(workspace: WorkspaceService): void {
  // ── Multi-root: attach / detach / list read-only secondary folders ─────
  ipcMain.handle(IPC.Workspace.AttachRoot, async (): Promise<{ name: string; path: string } | null> => {
    if (!workspace.getRoot()) return null;
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Attach Folder (read-only)',
    });
    const chosen = result.canceled ? undefined : result.filePaths[0];
    if (!chosen) return null;
    const current = workspace.getAttachedRoots().map((r) => r.path);
    workspace.setAttachedRoots([...current, chosen]);
    await saveAttachedRoots(workspace);
    const added = workspace.getAttachedRoots().find((r) => r.path === path.resolve(chosen));
    logger.info(`Attached read-only root: ${chosen}`);
    return added ?? null;
  });

  ipcMain.handle(IPC.Workspace.DetachRoot, async (_e, name: unknown) => {
    const n = typeof name === 'string' ? name : '';
    const remaining = workspace
      .getAttachedRoots()
      .filter((r) => r.name !== n)
      .map((r) => r.path);
    workspace.setAttachedRoots(remaining);
    await saveAttachedRoots(workspace);
  });

  ipcMain.handle(IPC.Workspace.ListAttachedRoots, () => workspace.getAttachedRoots());

  ipcMain.handle(IPC.Workspace.OpenFolder, async () => {
    try {
      const chosen = await workspace.openFolder();
      if (chosen) {
        await saveRecent(chosen);
        // Persist as the auto-restore candidate for next launch.
        saveAppSettings({ lastWorkspace: chosen });
        logger.info(`Workspace opened: ${chosen}`);
      }
      return chosen;
    } catch (err) {
      logFsFailure('OpenFolder', err);
      return null;
    }
  });

  ipcMain.handle(
    IPC.Workspace.OpenAtPath,
    async (_e, absPath: string): Promise<string | null> => {
      try {
        // Sanity check — must be an absolute path that exists and is a dir.
        if (!absPath || !path.isAbsolute(absPath)) return null;
        const stat = await fs.stat(absPath);
        if (!stat.isDirectory()) return null;
        workspace.setRoot(absPath);
        await saveRecent(absPath);
        saveAppSettings({ lastWorkspace: absPath });
        logger.info(`Workspace opened at path: ${absPath}`);
        return absPath;
      } catch (err) {
        logFsFailure('OpenAtPath', err);
        return null;
      }
    }
  );

  ipcMain.handle(IPC.Workspace.CloseRoot, () => {
    workspace.clearRoot();
    // Clear the auto-restore candidate too — "Don't work in a project" must
    // survive a relaunch. Otherwise the next boot re-binds the old root and
    // the user lands back in a project they explicitly detached from.
    saveAppSettings({ lastWorkspace: null });
    logger.info('Workspace detached (project-less mode)');
  });

  ipcMain.handle(IPC.Workspace.GetCurrent, () => workspace.getRoot());

  ipcMain.handle(IPC.Workspace.RecentFolders, () => loadRecents());

  ipcMain.handle(IPC.Workspace.ListFiles, async (_e, relPath: string, recursive: boolean) => {
    try {
      return await workspace.listFiles(relPath, recursive);
    } catch (err) {
      logFsFailure('ListFiles', err);
      return [];
    }
  });

  ipcMain.handle(IPC.Workspace.GetAllFiles, async () => {
    try {
      return await workspace.getAllFiles();
    } catch (err) {
      logFsFailure('GetAllFiles', err);
      return [];
    }
  });

  ipcMain.handle(IPC.Workspace.Dependencies, async (): Promise<string[]> => {
    const root = workspace.getRoot();
    return root ? listDependencies(root) : [];
  });

  ipcMain.handle(IPC.Workspace.Search, async (_e, opts: SearchOpts) => {
    try {
      return await workspace.searchFiles(opts);
    } catch (err) {
      logFsFailure('Search', err);
      return [];
    }
  });

  // Only ever read/write .vellum/settings.json inside the currently-open
  // workspace root. The renderer supplies `workspacePath`, so without this a
  // compromised renderer (XSS) could point it at any directory on disk and
  // read or write an arbitrary settings.json. Returns null when the path is
  // not the open root.
  const clampToRoot = (workspacePath: string): string | null => {
    const root = workspace.getRoot();
    if (!root) return null;
    const wantCanon = path.resolve(workspacePath);
    const rootCanon = path.resolve(root);
    const eq =
      process.platform === 'win32'
        ? wantCanon.toLowerCase() === rootCanon.toLowerCase()
        : wantCanon === rootCanon;
    return eq ? rootCanon : null;
  };

  ipcMain.handle(IPC.Workspace.GetSettings, async (_e, workspacePath: string) => {
    try {
      const root = clampToRoot(workspacePath);
      if (!root) return {};
      // Invalidate cache on every direct call so callers can force a refresh
      // by calling getSettings() again after editing .vellum/settings.json.
      workspaceSettingsLoader.invalidate(root);
      return await workspaceSettingsLoader.load(root);
    } catch (err) {
      logFsFailure('GetSettings', err);
      return {};
    }
  });

  ipcMain.handle(
    IPC.Workspace.SaveSettings,
    async (_e, workspacePath: string, patch: import('@shared/types').WorkspaceSettings) => {
      try {
        const root = clampToRoot(workspacePath);
        if (!root) throw new Error('settings path outside the open workspace root');
        const settingsDir = path.join(root, '.vellum');
        const settingsFile = path.join(settingsDir, 'settings.json');
        await fs.mkdir(settingsDir, { recursive: true });
        // Load current on-disk state, merge patch, then write back.
        let current: import('@shared/types').WorkspaceSettings = {};
        try {
          const raw = await fs.readFile(settingsFile, 'utf-8');
          current = JSON.parse(raw) as import('@shared/types').WorkspaceSettings;
        } catch { /* file doesn't exist yet — start fresh */ }
        const merged = { ...current, ...patch };
        await fs.writeFile(settingsFile, JSON.stringify(merged, null, 2), 'utf-8');
        // Invalidate loader cache so next getSettings() reflects the write.
        workspaceSettingsLoader.invalidate(root);
        return merged;
      } catch (err) {
        logFsFailure('SaveSettings', err);
        throw err;
      }
    }
  );

  // ── UI-driven FS ops ─────────────────────────────────────────────────────

  ipcMain.handle(IPC.WorkspaceFs.CreateFile, async (_e, relPath: string) => {
    try {
      await workspace.createFile(relPath);
    } catch (err) {
      logFsFailure('CreateFile', err);
      throw err;
    }
  });

  ipcMain.handle(IPC.WorkspaceFs.CreateDirectory, async (_e, relPath: string) => {
    try {
      await workspace.createDirectory(relPath);
    } catch (err) {
      logFsFailure('CreateDirectory', err);
      throw err;
    }
  });

  ipcMain.handle(IPC.WorkspaceFs.Rename, async (_e, srcRel: string, dstRel: string) => {
    try {
      await workspace.rename(srcRel, dstRel);
    } catch (err) {
      logFsFailure('Rename', err);
      throw err;
    }
  });

  ipcMain.handle(IPC.WorkspaceFs.Delete, async (_e, relPath: string) => {
    try {
      await workspace.delete(relPath);
    } catch (err) {
      logFsFailure('Delete', err);
      throw err;
    }
  });

  ipcMain.handle(IPC.WorkspaceFs.Copy, async (_e, srcRel: string, dstRel: string) => {
    try {
      await workspace.copy(srcRel, dstRel);
    } catch (err) {
      logFsFailure('Copy', err);
      throw err;
    }
  });

  ipcMain.handle(IPC.WorkspaceFs.RevealInOS, async (_e, relPath: string) => {
    try {
      const absPath = workspace.resolvePath(relPath);
      await shell.showItemInFolder(absPath);
    } catch (err) {
      logFsFailure('RevealInOS', err);
    }
  });
}
