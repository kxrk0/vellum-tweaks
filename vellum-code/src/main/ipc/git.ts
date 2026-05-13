import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { GitStatusPoller } from '../git/status-poller';
import type { GitService } from '../git/service';
import type { BlameLineResult } from '@shared/types';
import { logger } from '../core/logger';

/**
 * registerGitHandlers — wires the Git IPC namespace.
 *
 * IPC.Git.Status:     renderer invoke → latest cached GitStatusSummary.
 * IPC.Git.BlameLine:  renderer invoke(path, line) → BlameLineResult | null.
 */
export function registerGitHandlers(poller: GitStatusPoller, gitService: GitService): void {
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
