import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TaskPlan } from '@shared/types';
import type { TaskPlanRunner } from '../background/task-plans';

/** Starting, listing and landing task plans. Drafting is `Chat.DraftTaskPlan`,
 *  which needs the chat's model. */
export function registerTaskPlanHandlers(runner: TaskPlanRunner): void {
  ipcMain.handle(IPC.TaskPlans.Start, (_e, plan: unknown): TaskPlan => runner.start(plan));
  ipcMain.handle(IPC.TaskPlans.List, (): TaskPlan[] => runner.list());
  ipcMain.handle(IPC.TaskPlans.MergeAll, (_e, planId: unknown) => {
    if (typeof planId !== 'string') throw new Error('Name the plan to merge.');
    return runner.mergeAll(planId);
  });
}
