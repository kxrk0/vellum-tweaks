import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { WorkspaceService } from '../workspace/service';
import type { DiffApprovalQueue } from '../diff/queue';

/**
 * Apply a chat code block to its file (Cursor's "Apply" affordance) —
 * ask/plan-mode answers become one-click edits. The proposal rides the SAME
 * diff-approval queue as agent writes: the user reviews the diff, can edit
 * it in place, and permission-mode auto-accept applies as configured. The
 * write only happens on an accept/edit decision.
 */
export function registerSnippetApplyHandlers(
  workspace: WorkspaceService,
  diffQueue: DiffApprovalQueue
): void {
  ipcMain.handle(
    IPC.Snippet.Apply,
    async (_e, relPath: string, content: string): Promise<{ applied: boolean; noop?: boolean }> => {
      let current = '';
      let kind: 'create' | 'overwrite' = 'create';
      try {
        current = await workspace.readFile(relPath);
        kind = 'overwrite';
      } catch {
        // File doesn't exist — create.
      }
      if (content === current) return { applied: false, noop: true };

      const response = await diffQueue.request({
        path: relPath,
        current,
        proposed: content,
        kind,
        reason: 'Apply code block from chat',
      });

      if (response.decision === 'apply') {
        await workspace.writeFile(relPath, content);
        return { applied: true };
      }
      if (response.decision === 'edit' && response.edited !== undefined) {
        await workspace.writeFile(relPath, response.edited);
        return { applied: true };
      }
      return { applied: false };
    }
  );
}
