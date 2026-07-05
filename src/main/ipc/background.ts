import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { BackgroundManager } from '../background/manager';
import type { BackgroundTaskSummary, BackgroundDispatchRequest } from '@shared/types';

function toSummary(t: ReturnType<BackgroundManager['list']>[number]): BackgroundTaskSummary {
  return {
    id: t.id,
    prompt: t.prompt,
    mode: t.mode,
    status: t.status,
    chatId: t.chatId,
    createdAt: t.createdAt,
    startedAt: t.startedAt,
    endedAt: t.endedAt,
    branch: t.branch,
    prUrl: t.prUrl,
    recentOutput: t.recentOutput,
    error: t.error
  };
}

export function registerBackgroundHandlers(manager: BackgroundManager): void {
  ipcMain.handle(IPC.Background.List, (): BackgroundTaskSummary[] => {
    return manager.list().map(toSummary);
  });

  ipcMain.handle(
    IPC.Background.Dispatch,
    async (_e, req: BackgroundDispatchRequest): Promise<BackgroundTaskSummary> => {
      const task = await manager.dispatch({
        prompt: req.prompt,
        mode: req.mode,
        branch: req.branch,
        isolateInWorktree: req.isolate,
        autoOpenPR: req.autoPr,
        resumeTaskId: req.resumeTaskId
      });
      return toSummary(task);
    }
  );

  ipcMain.handle(IPC.Background.Abort, (_e, id: string): void => {
    manager.abort(id);
  });

  ipcMain.handle(IPC.Background.Merge, async (_e, id: string): Promise<void> => {
    await manager.mergeTask(id);
  });

  ipcMain.handle(
    IPC.Background.Diff,
    async (_e, id: string): Promise<{ branch: string; shortstat: string; diff: string }> => {
      return manager.taskDiff(id);
    }
  );

  ipcMain.handle(IPC.Background.OpenPR, (_e, id: string): Promise<string> =>
    manager.openPRFor(id)
  );
}
