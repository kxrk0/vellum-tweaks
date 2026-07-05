import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { GhService } from '../gh/service';
import type { GitService } from '../git/service';
import type { WorkspaceService } from '../workspace/service';
import { scanStagedDiffForSecrets } from '../tools/diff-scan';

/**
 * PR IPC handlers — renderer-callable GitHub CLI queries for the PR sidebar.
 * All handlers degrade gracefully when gh is unavailable.
 */
export function registerPrHandlers(
  gh: GhService,
  gitService: GitService,
  workspace: WorkspaceService,
): void {
  // Ship — the Codex-style task→PR single action: stage everything, run the
  // same secret gate as Git.Commit, branch off main/master when needed,
  // commit, push the branch, and open a DRAFT PR whose body lists the files.
  ipcMain.handle(
    IPC.Pr.Ship,
    async (
      _e,
      payload: { message: string },
    ): Promise<{ branch: string; hash: string; number: number; url: string }> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const message = payload?.message?.trim();
      if (!message) throw new Error('Ship needs a commit message.');

      const git = gitService.for(root);
      const before = await git.status();
      await git.add('-A');
      const staged = await git.status();
      if (
        staged.staged.length === 0 &&
        staged.created.length === 0 &&
        staged.renamed.length === 0 &&
        staged.deleted.length === 0
      ) {
        throw new Error('Nothing to ship — working tree is clean.');
      }
      const stagedDiff = await git.diff(['--cached']);
      const scan = scanStagedDiffForSecrets(stagedDiff);
      if (scan.hits.length > 0) throw new Error(scan.message);

      // On main/master, ship from a fresh branch; otherwise stay put.
      const original = before.current ?? 'main';
      let branch = original;
      let base: string | undefined;
      if (original === 'main' || original === 'master') {
        const slug =
          message
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 32) || 'change';
        branch = `vellum/${slug}`;
        await git.checkoutLocalBranch(branch);
        base = original;
      }

      const commit = await git.commit(message);

      let filesBlock = '';
      try {
        const files = (await git.raw(['diff', '--name-only', 'HEAD~1'])).trim();
        if (files) {
          filesBlock = `\n\n## Files\n${files.split('\n').map((f) => `- ${f}`).join('\n')}`;
        }
      } catch {
        /* first commit in a repo has no HEAD~1 — body just omits the list */
      }

      await git.push('origin', branch, ['--set-upstream']);

      const pr = await gh.create({
        title: message.split('\n')[0]!.slice(0, 72),
        body: `Shipped from Vellum Code.${filesBlock}`,
        draft: true,
        ...(base ? { base } : {}),
      });

      return { branch, hash: commit.commit, number: pr.number, url: pr.url };
    },
  );
  ipcMain.handle(IPC.Pr.Available, async () => {
    return gh.available();
  });

  ipcMain.handle(
    IPC.Pr.List,
    async (_e, opts?: { state?: 'open' | 'closed' | 'all'; limit?: number }) => {
      return gh.list(opts);
    }
  );

  ipcMain.handle(IPC.Pr.View, async (_e, numberOrUrl: number | string) => {
    return gh.view(numberOrUrl);
  });

  ipcMain.handle(IPC.Pr.Diff, async (_e, number: number) => {
    return gh.diff(number);
  });

  ipcMain.handle(IPC.Pr.Checks, async (_e, number: number) => {
    return gh.checks(number);
  });

  ipcMain.handle(
    IPC.Pr.Comment,
    async (_e, prNumber: number, path: string, line: number, body: string) => {
      await gh.comment(prNumber, { body, path, line });
    }
  );

  ipcMain.handle(IPC.Pr.CurrentUser, async () => {
    return gh.currentUser();
  });
}
