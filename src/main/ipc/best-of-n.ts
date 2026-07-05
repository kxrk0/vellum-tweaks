import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { BestOfNResult } from '@shared/types';
import type { BackgroundManager } from '../background/manager';
import type { GitService } from '../git/service';
import type { SecretStore } from '../secrets';
import type { WorkspaceService } from '../workspace/service';
import { runBestOfN } from '../agent/best-of-n';

/** Best-of-N — long-running invoke; progress is visible through the
 *  background task list the attempts run in. */
export function registerBestOfNHandlers(
  background: BackgroundManager,
  git: GitService,
  secrets: SecretStore,
  workspace: WorkspaceService,
): void {
  ipcMain.handle(
    IPC.BestOfN.Run,
    async (_e, prompt: unknown, n: unknown): Promise<BestOfNResult> => {
      const p = typeof prompt === 'string' ? prompt.trim() : '';
      if (!p) throw new Error('Best-of-N needs a task prompt.');
      const root = workspace.getRoot();
      if (!root) throw new Error('Open a workspace before running best-of-N.');
      return runBestOfN({
        prompt: p,
        n: typeof n === 'number' ? n : 3,
        workspaceRoot: root,
        background,
        git,
        secrets,
      });
    },
  );
}
