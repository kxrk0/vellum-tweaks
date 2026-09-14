import { ipcMain, type BrowserWindow } from 'electron';
import path from 'node:path';
import os from 'node:os';
import { IPC } from '@shared/ipc-channels';
import type { GitConnection, GhRepoSummary, McpCatalogEntry } from '@shared/types';
import { GITHUB_TOKEN_KEY, type GitConnectionService } from '../git/connection';
import type { GithubService } from '../gh/github';
import type { TerminalManager } from '../terminal/manager';
import type { SecretStore } from '../secrets';
import type { WorkspaceService } from '../workspace/service';
import type { MCPManager } from '../mcp/manager';
import { MCP_CATALOG, catalogEntry, entryToServerConfig } from '../mcp/catalog';
import { logger } from '../core/logger';

/** Where a clone lands when the user doesn't pick a folder. Same root the
 *  session sandboxes use, so a machine has ONE place Vellum writes to. */
export function defaultCloneDir(): string {
  return path.join(os.homedir(), 'VellumCode', 'repos');
}

/**
 * registerGitConnectionHandlers — the git/GitHub wiring namespaces:
 * connection state, sign-in, repositories, and the MCP catalog install that
 * hands the agent GitHub's own tools.
 */
export function registerGitConnectionHandlers(deps: {
  mainWindow: BrowserWindow;
  connection: GitConnectionService;
  github: GithubService;
  terminal: TerminalManager;
  secrets: SecretStore;
  workspace: WorkspaceService;
  mcp: MCPManager;
}): void {
  const { mainWindow, connection, github, terminal, secrets, workspace, mcp } = deps;

  const broadcast = async (): Promise<void> => {
    try {
      const status = await connection.status(true);
      if (!mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.GitConnection.Changed, status);
    } catch (err) {
      logger.debug('GitConnection broadcast failed', err);
    }
  };

  ipcMain.handle(IPC.GitConnection.Status, async (_e, force?: boolean): Promise<GitConnection> => {
    return connection.status(force === true);
  });

  ipcMain.handle(
    IPC.GitConnection.SetIdentity,
    async (_e, payload: { name: string; email: string }): Promise<void> => {
      await connection.setIdentity(payload?.name ?? '', payload?.email ?? '');
      void broadcast();
    }
  );

  // ── GitHub account ─────────────────────────────────────────────────────────

  /**
   * Sign-in runs in a REAL terminal session, not a hidden child process:
   * `gh auth login --web` prints a one-time code the user has to type into a
   * browser, and a device-code flow the user cannot see is a hang. The token
   * stays in gh's own keyring — we never read it, so there is nothing here to
   * leak. The renderer adopts the returned session in the terminal dock.
   */
  ipcMain.handle(IPC.GitHub.Login, async (): Promise<{ sessionId: string }> => {
    const meta = await terminal.create({
      title: 'GitHub sign-in',
      cwd: workspace.getRoot() ?? os.homedir(),
      cols: 100,
      rows: 24
    });
    terminal.write(meta.id, 'gh auth login --hostname github.com --git-protocol https --web\r');
    // gh writes its credential when the browser round-trip finishes; nothing
    // tells us when that is, so re-probe on a short delay AND let the panel's
    // own refresh catch it. Both are cheap; a stale "not signed in" is not.
    setTimeout(() => void broadcast(), 20_000);
    setTimeout(() => void broadcast(), 60_000);
    return { sessionId: meta.id };
  });

  ipcMain.handle(IPC.GitHub.Logout, async (): Promise<void> => {
    // Two credentials, two removals — and the PAT goes even if gh isn't
    // installed, which is the case where it was the only one.
    await secrets.deleteKey(GITHUB_TOKEN_KEY);
    try {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      await promisify(execFile)('gh', ['auth', 'logout', '--hostname', 'github.com'], {
        timeout: 15_000,
        windowsHide: true
      });
    } catch {
      // gh missing, or no gh credential to remove — the PAT is already gone.
    }
    connection.invalidate();
    void broadcast();
  });

  ipcMain.handle(IPC.GitHub.SetToken, async (_e, token: string): Promise<void> => {
    const value = (token ?? '').trim();
    if (!value) throw new Error('Paste a token, or sign in with the GitHub CLI instead.');
    // GitHub's own prefixes. A pasted password or a truncated token fails at
    // the first API call otherwise, with a 401 that says nothing about this.
    if (!/^(gh[pousr]_|github_pat_)/.test(value)) {
      throw new Error(
        'That does not look like a GitHub token (they start with ghp_, gho_, ghu_, ghs_, ghr_ or github_pat_).'
      );
    }
    await secrets.setKey(GITHUB_TOKEN_KEY, value);
    connection.invalidate();
    void broadcast();
  });

  ipcMain.handle(IPC.GitHub.HasToken, async (): Promise<boolean> => {
    return (await secrets.getKey(GITHUB_TOKEN_KEY)) !== null;
  });

  ipcMain.handle(IPC.GitHub.ListRepos, async (_e, limit?: number): Promise<GhRepoSummary[]> => {
    return github.listRepos(typeof limit === 'number' ? limit : 50);
  });

  ipcMain.handle(
    IPC.GitHub.Clone,
    async (_e, payload: { nameWithOwner: string; parentDir?: string }): Promise<string> => {
      const dir = payload?.parentDir?.trim() || defaultCloneDir();
      const target = await github.clone(payload.nameWithOwner, dir);
      connection.invalidate();
      return target;
    }
  );

  ipcMain.handle(
    IPC.GitHub.Publish,
    async (_e, payload: { name: string; private: boolean }): Promise<string> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('Open a folder first — there is nothing to publish.');
      const url = await github.publish(root, {
        name: payload?.name ?? path.basename(root),
        private: payload?.private !== false
      });
      connection.invalidate();
      void broadcast();
      return url;
    }
  );

  ipcMain.handle(IPC.GitHub.DefaultCloneDir, (): string => defaultCloneDir());

  // ── MCP catalog ────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.McpCatalog.List, (): McpCatalogEntry[] => MCP_CATALOG);

  ipcMain.handle(
    IPC.McpCatalog.Install,
    async (_e, payload: { id: string }): Promise<void> => {
      const entry = catalogEntry(payload?.id ?? '');
      if (!entry) throw new Error(`No catalogued MCP server with id "${payload?.id}".`);
      // An account-level server belongs to the USER, not to whichever folder
      // is open — installing it from a per-session sandbox used to write it
      // into that sandbox, where it was never seen again.
      const config = { ...entryToServerConfig(entry), scope: 'global' as const };
      const existing = mcp.getConfigs();
      // Re-installing replaces rather than duplicates: a second entry under
      // the same name would shadow the first and confuse every status row.
      const servers = [...existing.filter((s) => s.name !== config.name), config];
      await mcp.saveConfig(servers);
      await mcp.loadConfig(workspace.getRoot());
      await mcp.start(config.name);
    }
  );
}
