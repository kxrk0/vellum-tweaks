import { ipcMain } from 'electron';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { buildHunkPatch } from '../git/hunk-patch';
import { IPC } from '@shared/ipc-channels';
import type { GitStatusPoller } from '../git/status-poller';
import type { GitService } from '../git/service';
import type { WorkspaceService } from '../workspace/service';
import type { BlameLineResult, OutgoingCommits } from '@shared/types';
import { logger } from '../core/logger';
import { generateCommitMessage } from '../git/commit-message-generator';
import { groupDiffByIntent } from '../git/intent-grouper';
import { scanStagedDiffForSecrets } from '../tools/diff-scan';
import type { Provider } from '../providers/types';

/**
 * registerGitHandlers — wires the Git IPC namespace.
 *
 * IPC.Git.Status:                renderer invoke → latest cached GitStatusSummary.
 * IPC.Git.BlameLine:             renderer invoke(path, line) → BlameLineResult | null.
 * IPC.Git.GenerateCommitMessage: renderer invoke() → Conventional Commit string.
 */
export function registerGitHandlers(
  poller: GitStatusPoller,
  gitService: GitService,
  workspace: WorkspaceService,
  summariser: () => Promise<{ provider: Provider; model: string; apiKey: string } | null>
): void {
  ipcMain.handle(IPC.Git.Status, () => {
    try {
      return poller.getLatest();
    } catch (err) {
      logger.error('Git.Status failed:', err);
      return null;
    }
  });

  ipcMain.handle(IPC.Git.BlameLine, async (_event, filePath: string, line: number): Promise<BlameLineResult | null> => {
    try {
      const root = poller.getWorkspaceRoot();
      if (!root) return null;
      const git = gitService.for(root);
      const raw = await git.raw([
        'blame',
        '-L', `${line},${line}`,
        '--porcelain',
        filePath
      ]);
      return parsePortcelain(raw);
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC.Git.GenerateCommitMessage, async (): Promise<string> => {
    return generateCommitMessage({ gitService, workspace, summariser });
  });

  // /branch <name> slash command — create + checkout in one call.
  // Turn the open folder into a repository. The Changes panel offers this
  // when the workspace has no git at all — before it existed the panel told a
  // non-repo folder its working tree was clean, which is not a smaller truth,
  // it is a different and false one.
  ipcMain.handle(IPC.Git.InitRepo, async (): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    // Refuse to re-init: `git init` on an existing repo is harmless but the
    // offer should never have been shown, and silently succeeding hides that.
    try {
      const already = await gitService.for(root).checkIsRepo();
      if (already) throw new Error('This folder is already a git repository.');
    } catch (err) {
      if (err instanceof Error && err.message.includes('already a git repository')) throw err;
      // checkIsRepo throwing IS the "not a repo" answer for some git versions.
    }
    await gitService.for(root).init();
  });

  ipcMain.handle(
    IPC.Git.CreateBranch,
    async (_e, payload: { name: string; checkout?: boolean }): Promise<void> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const name = payload.name?.trim();
      if (!name) throw new Error('Branch name is required.');
      // Reject obviously bad names — git would reject most of these too but
      // we surface a friendly message instead of a raw git error.
      if (/[\s~^:?*[\\]/.test(name)) {
        throw new Error(`Invalid branch name "${name}": no spaces or special chars (~^:?*[\\).`);
      }
      const git = gitService.for(root);
      if (payload.checkout === false) {
        await git.branch([name]);
      } else {
        await git.checkoutLocalBranch(name);
      }
    },
  );

  ipcMain.handle(IPC.Git.Checkout, async (_e, name: string): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    if (!name?.trim()) throw new Error('Branch name is required.');
    const git = gitService.for(root);
    // Dirty-tree guard — a checkout that would clobber local edits should
    // fail with a readable message, not a raw git error dump.
    const status = await git.status();
    if (status.files.length > 0) {
      throw new Error('Working tree has uncommitted changes — commit or stash before switching branches.');
    }
    await git.checkout([name.trim()]);
  });

  ipcMain.handle(
    IPC.Git.Branches,
    async (): Promise<{ current: string; branches: string[] }> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const git = gitService.for(root);
      const summary = await git.branchLocal();
      return { current: summary.current, branches: summary.all };
    }
  );

  const applyHunk = async (
    relPath: string,
    hunk: string,
    opts: { reverse?: boolean; cached?: boolean }
  ): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    workspace.resolvePath(relPath);
    const patch = buildHunkPatch(relPath, hunk);
    const git = gitService.for(root);
    const args = ['apply', '--unidiff-zero', '--whitespace=nowarn'];
    if (opts.cached) args.push('--cached');
    if (opts.reverse) args.push('-R');
    // simple-git raw can't pipe stdin — write the patch to a temp file.
    const tmp = path.join(os.tmpdir(), `vlm-hunk-${randomUUID()}.patch`);
    await fs.writeFile(tmp, patch, 'utf8');
    try {
      await git.raw([...args, tmp]);
    } finally {
      await fs.unlink(tmp).catch(() => { /* temp cleanup best-effort */ });
    }
  };

  ipcMain.handle(IPC.Git.StageHunk, (_e, p: { path: string; hunk: string }) =>
    applyHunk(p.path, p.hunk, { cached: true })
  );
  ipcMain.handle(IPC.Git.UnstageHunk, (_e, p: { path: string; hunk: string }) =>
    applyHunk(p.path, p.hunk, { cached: true, reverse: true })
  );
  ipcMain.handle(IPC.Git.DiscardHunk, (_e, p: { path: string; hunk: string }) =>
    // Reverse-apply against the WORKING TREE — undoes just this hunk on disk.
    applyHunk(p.path, p.hunk, { reverse: true })
  );

  ipcMain.handle(IPC.Git.GetStagedDiff, async (): Promise<string> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    const git = gitService.for(root);
    return git.raw(['diff', '--cached']);
  });

  ipcMain.handle(IPC.Git.GetUnstagedDiff, async (): Promise<string> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    const git = gitService.for(root);
    return git.raw(['diff']);
  });

  ipcMain.handle(IPC.Git.StageAll, async (): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    await gitService.for(root).raw(['add', '-A']);
  });

  ipcMain.handle(IPC.Git.UnstageAll, async (): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    await gitService.for(root).raw(['reset']);
  });

  ipcMain.handle(IPC.Git.StageFile, async (_e, relPath: string): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    if (!relPath?.trim()) throw new Error('File path is required.');
    workspace.resolvePath(relPath);
    await gitService.for(root).raw(['add', '--', relPath]);
  });

  ipcMain.handle(IPC.Git.DiscardAll, async (): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    const git = gitService.for(root);
    await git.raw(['checkout', 'HEAD', '--', '.']);
    // -fd: untracked files AND directories; ignored files stay untouched.
    await git.raw(['clean', '-fd']);
  });

  ipcMain.handle(IPC.Git.DiscardFile, async (_e, relPath: string): Promise<void> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    if (!relPath?.trim()) throw new Error('File path is required.');
    // Chokepoint traversal guard — the path must resolve inside the root.
    workspace.resolvePath(relPath);
    const git = gitService.for(root);
    const status = await git.status();
    const entry = status.files.find((f) => f.path.replace(/\\/g, '/') === relPath.replace(/\\/g, '/'));
    if (!entry) throw new Error('File has no uncommitted changes.');
    if (entry.working_dir === '?' || entry.index === '?') {
      // Untracked — discarding means deleting the file.
      await git.raw(['clean', '-f', '--', relPath]);
    } else {
      await git.raw(['checkout', 'HEAD', '--', relPath]);
    }
  });

  ipcMain.handle(IPC.Git.GetDiff, async (): Promise<string> => {
    const root = workspace.getRoot();
    // No folder, or a folder that is not a repository: there is nothing to
    // review, which is a normal state — not an error. Throwing here surfaced
    // as "Couldn't read the diff: No workspace open" in the UI.
    if (!root) return '';
    const git = gitService.for(root);
    try {
      if (!(await git.checkIsRepo())) return '';
    } catch {
      return '';
    }
    try {
      // Intent-to-add makes NEW files visible to `git diff`. Without it the
      // agent's first file in a fresh project produced an empty review — the
      // work was all untracked. It stages an intent, never content.
      await git.raw(['add', '-N', '--', '.']).catch(() => undefined);
      // Before the first commit there is no HEAD to diff against; the plain
      // diff against the index covers exactly the same ground there.
      const hasHead = await git
        .raw(['rev-parse', '--verify', 'HEAD'])
        .then(() => true)
        .catch(() => false);
      return await git.diff(hasHead ? ['HEAD'] : []);
    } catch (err) {
      // The empty string above is the honest answer for a folder with no
      // repository. It is NOT the answer for a git that failed: returning it
      // here rendered a clean working tree over a diff that never ran, and
      // the way that happens in this app is ordinary — the agent drives git
      // through execute_command, holds `.git/index.lock` during a commit, and
      // this handler's own `git add -N` / `git diff` races it. Every caller
      // already has a catch; give them something to catch.
      logger.warn('GetDiff failed:', err);
      throw new Error(
        `Could not read the diff: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  });

  // Intent-grouped review — degrades to null on any failure so the overlay
  // always has the raw diff to fall back to.
  ipcMain.handle(IPC.Git.GroupDiffByIntent, async () => {
    try {
      return await groupDiffByIntent({ gitService, workspace, summariser });
    } catch (err) {
      logger.warn('GroupDiffByIntent failed (falling back to raw diff):', err);
      return null;
    }
  });

  // Returns a file's content as it exists at HEAD. Used by the renderer to seed
  // the left (original) pane of the side-by-side diff editor. An untracked / new
  // file has no HEAD blob, so `git show` errors — we return '' so the diff shows
  // the whole file as added (green).
  ipcMain.handle(IPC.Git.GetFileAtHead, async (_e, filePath: string): Promise<string> => {
    const root = workspace.getRoot();
    if (!root) throw new Error('No workspace open.');
    if (!filePath?.trim()) return '';
    const rel = (path.isAbsolute(filePath) ? path.relative(root, filePath) : filePath)
      .split(path.sep).join('/');
    // A path that escapes the repo root (../) can't be shown from HEAD.
    if (rel.startsWith('../')) return '';
    const git = gitService.for(root);
    try {
      return await git.show([`HEAD:${rel}`]);
    } catch {
      return '';
    }
  });

  // Local-only commit. Pre-commit hooks still run; never pushes to remote.
  ipcMain.handle(
    IPC.Git.Commit,
    async (
      _e,
      payload: { message: string; addAll?: boolean }
    ): Promise<{ hash: string; branch: string }> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const message = payload?.message?.trim();
      if (!message) throw new Error('Commit message is required.');
      const git = gitService.for(root);
      if (payload.addAll !== false) {
        await git.add('-A');
      }
      const status = await git.status();
      if (status.staged.length === 0 && status.created.length === 0 && status.renamed.length === 0 && status.deleted.length === 0) {
        throw new Error('Nothing to commit — staging area is empty.');
      }
      // Same secret gate as the agent's git_commit tool — the Review Changes
      // overlay commits through this handler, and a credential must not slip
      // into history just because the click came from the GUI.
      const staged = await git.diff(['--cached']);
      const scan = scanStagedDiffForSecrets(staged);
      if (scan.hits.length > 0) throw new Error(scan.message);
      const result = await git.commit(message);
      return { hash: result.commit, branch: result.branch };
    }
  );

  // Push current branch. Refuses main/master without explicit force, and
  // never force-pushes silently — `--force` is only added when the caller
  // sets force:true (i.e. user just typed `/push --force`).
  ipcMain.handle(
    IPC.Git.Push,
    async (
      _e,
      payload: { remote?: string; force?: boolean } | undefined
    ): Promise<{ branch: string; output: string }> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const git = gitService.for(root);
      const status = await git.status();
      const branch = status.current;
      if (!branch) throw new Error('Detached HEAD — checkout a branch first.');

      const remote = payload?.remote?.trim() || 'origin';
      const force = payload?.force === true;
      const isProtectedBranch = branch === 'main' || branch === 'master';
      if (isProtectedBranch && !force) {
        throw new Error(
          `Refusing to push "${branch}" without explicit force. Pass force:true if you really mean it.`
        );
      }
      const args = ['push', remote, branch];
      if (force) args.push('--force-with-lease');
      const output = await git.raw(args);
      return { branch, output: output.trim() };
    }
  );

  // Pull the current branch. Refuses on a dirty tree: a merge on top of
  // uncommitted work is the one git operation whose undo needs the reflog,
  // and the panel offering it cannot ask for that afterwards.
  ipcMain.handle(
    IPC.Git.Pull,
    async (
      _e,
      payload: { remote?: string; rebase?: boolean } | undefined
    ): Promise<{ output: string }> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const git = gitService.for(root);
      const status = await git.status(['-unormal']);
      const tracked = status.files.filter((f) => f.index !== '?' && f.working_dir !== '?');
      if (tracked.length > 0) {
        throw new Error(
          `Commit or stash your ${tracked.length} changed file(s) first — pulling onto a dirty tree can leave a half-merged working copy.`
        );
      }
      const remote = payload?.remote?.trim() || 'origin';
      const args = ['pull', remote];
      if (payload?.rebase === true) args.push('--rebase');
      const output = await git.raw(args);
      return { output: output.trim() };
    }
  );

  // Fetch — the one remote operation that cannot change anything locally, so
  // it needs no guard. Returns the gap it just learned about.
  ipcMain.handle(
    IPC.Git.Fetch,
    async (_e, payload: { remote?: string } | undefined): Promise<{ ahead: number; behind: number }> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const git = gitService.for(root);
      await git.raw(['fetch', payload?.remote?.trim() || 'origin', '--prune']);
      const status = await git.status(['-unormal']);
      return { ahead: status.ahead ?? 0, behind: status.behind ?? 0 };
    }
  );

  /**
   * The unpushed end of the branch. The panel shows these as the outgoing
   * section, so "2 ahead" stops being a number and becomes the two commits it
   * actually is — which is what tells you whether pushing is safe.
   */
  ipcMain.handle(
    IPC.Git.Outgoing,
    async (_e, limit?: number): Promise<OutgoingCommits> => {
      const root = workspace.getRoot();
      if (!root) return { upstream: null, commits: [] };
      const git = gitService.for(root);
      const upstream = await git
        .raw(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])
        .then((s) => s.trim() || null)
        .catch(() => null);
      // A branch that tracks nothing has no "outgoing" set to compute — every
      // commit on it would qualify, which on a fresh clone is the whole
      // history. The caller renders a different state for this.
      if (!upstream) return { upstream: null, commits: [] };
      const raw = await git
        .raw([
          'log',
          `${upstream}..HEAD`,
          `--max-count=${Math.min(Math.max(limit ?? 20, 1), 100)}`,
          // Unit separator between fields: a subject can contain anything a
          // human types, including whatever we might otherwise delimit with.
          '--format=%H%x1f%s%x1f%an%x1f%at'
        ])
        .catch(() => '');
      const commits = raw
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [hash = '', subject = '', author = '', at = '0'] = line.split('\x1f');
          return { hash: hash.slice(0, 8), subject, author, ts: Number(at) * 1000 };
        });
      return { upstream, commits };
    }
  );

  ipcMain.handle(
    IPC.Git.AddRemote,
    async (_e, payload: { name: string; url: string }): Promise<void> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      const name = (payload?.name ?? '').trim();
      const url = (payload?.url ?? '').trim();
      if (!/^[\w.-]+$/.test(name)) throw new Error(`"${name}" is not a remote name.`);
      // Only the two transports a desktop app can actually authenticate.
      if (!/^(https:\/\/|git@)/.test(url)) {
        throw new Error('A remote URL must start with https:// or git@.');
      }
      await gitService.for(root).addRemote(name, url);
    }
  );
}

/**
 * Parse a --porcelain blame output for a single line.
 * Porcelain format: first line is "<hash> <orig-line> <final-line> <count>",
 * followed by header key-value lines, then a tab-prefixed source line.
 */
function parsePortcelain(raw: string): BlameLineResult | null {
  const lines = raw.split('\n');
  if (lines.length < 2) return null;

  const commitHash = lines[0]?.split(' ')[0] ?? '';
  if (!commitHash || commitHash.length < 7) return null;

  let author = 'Unknown';
  let authorTime = '';
  let summary = '';

  for (const line of lines.slice(1)) {
    if (line.startsWith('author ')) {
      author = line.slice('author '.length).trim();
    } else if (line.startsWith('author-time ')) {
      const epoch = parseInt(line.slice('author-time '.length).trim(), 10);
      if (!isNaN(epoch)) {
        authorTime = new Date(epoch * 1000).toISOString();
      }
    } else if (line.startsWith('summary ')) {
      summary = line.slice('summary '.length).trim().slice(0, 72);
    }
  }

  return { commitHash: commitHash.slice(0, 8), author, authorTime, summary };
}
