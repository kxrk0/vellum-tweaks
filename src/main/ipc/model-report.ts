import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ModelHabitRow } from '@shared/types';

/**
 * The model report's half that only main holds: per model, how often the
 * harness had to repair its output (telemetry/model-habits.ts). The request
 * half — calls and failures — the renderer already reads from the LLM audit
 * log.
 */
export function registerModelReportHandlers(toolMetrics: { habitSnapshot(): ModelHabitRow[] }): void {
  ipcMain.handle(IPC.ModelReport.Habits, (): ModelHabitRow[] => toolMetrics.habitSnapshot());
}
