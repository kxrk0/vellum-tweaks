import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { taskSummary as toSummary, type BackgroundManager } from '../background/manager';
import type { BackgroundTaskSummary, BackgroundDispatchRequest } from '@shared/types';
import type { TaskPreviewResult } from '@shared/types';
import { getCurrentChatId } from './chat';

/** A renderer-sent file list, or none for the whole change. */
export function filesArg(only: unknown): string[] | undefined {
  if (only === undefined) return undefined;
  if (!Array.isArray(only) || !only.every((p) => typeof p === 'string')) throw new Error('Files to apply must be a list of paths.');
  return only;
}

/** The one terminal call this needs; the desktop's TerminalManager answers it. */
interface ShellOpener {
  create(opts: { cwd: string; title: string }): Promise<{ id: string }>;
}

export function registerBackgroundHandlers(manager: BackgroundManager, terminals: ShellOpener): void {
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
        resumeTaskId: req.resumeTaskId,
        ...(req.pullRequest !== undefined ? { pullRequest: req.pullRequest } : {}),
        ...(req.issue !== undefined ? { issue: req.issue } : {}),
        ...(req.fixChecks ? { fixChecks: true } : {}),
        ...(req.acceptance ? { acceptance: req.acceptance } : {}),
        ...(req.attemptGroup ? { attemptGroup: req.attemptGroup } : {}),
        ...(req.model ? { model: req.model } : {}),
        ...(req.carryChanges ? { carryChanges: true } : {}),
        // The chat on screen asked for it: that chat shows it while it works.
        ...(getCurrentChatId() ? { originChatId: getCurrentChatId()! } : {}),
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

  ipcMain.handle(IPC.Background.Apply, (_e, id: string, only?: unknown): Promise<{ files: number }> =>
    manager.applyTask(id, filesArg(only))
  );

  ipcMain.handle(IPC.Background.Preview, (_e, id: string): Promise<TaskPreviewResult> => manager.previewTask(id));

  ipcMain.handle(IPC.Background.StopPreview, (_e, id: string): Promise<void> => manager.stopPreview(id));

  ipcMain.handle(IPC.Background.Retry, async (_e, id: string): Promise<BackgroundTaskSummary> => toSummary(await manager.retryTask(id)));

  ipcMain.handle(IPC.Background.AskAboutTask, (_e, id: string, question: string): Promise<string> => manager.askAboutTask(id, question));

  ipcMain.handle(IPC.Background.JudgeAttempts, (_e, group: string): Promise<{ taskId: string; why: string }> =>
    manager.judgeAttempts(group)
  );

  ipcMain.handle(IPC.Background.UndoMerge, (_e, id: unknown): Promise<void> => {
    if (typeof id !== 'string') throw new Error('Undo needs the task id.');
    return manager.undoMerge(id);
  });

  ipcMain.handle(IPC.Background.MergeReady, (): Promise<{ merged: number; stoppedAt?: { taskId: string; reason: string } }> =>
    manager.mergeReady()
  );

  ipcMain.handle(IPC.Background.OpenTerminal, async (_e, id: string): Promise<{ sessionId: string }> => {
    const cwd = manager.worktreeOf(id);
    const task = manager.list().find((t) => t.id === id);
    const { id: sessionId } = await terminals.create({ cwd, title: `task ${task?.branch ?? id.slice(0, 8)}` });
    return { sessionId };
  });

  ipcMain.handle(IPC.Background.Tidy, (): Promise<{ removed: number; kept: number }> => manager.tidyWorktrees());

  ipcMain.handle(IPC.Background.Tell, (_e, id: string, text: string): void => manager.tellTask(id, text));

  ipcMain.handle(IPC.Background.Discard, (_e, id: string): Promise<void> => manager.discardTask(id));

  ipcMain.handle(IPC.Background.PushToPr, (_e, id: string): Promise<{ branch: string }> =>
    manager.pushToPullRequest(id)
  );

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
