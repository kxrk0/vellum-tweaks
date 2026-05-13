import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ToolApprovalDecision } from '@shared/types';
import type { ToolApprovalQueue } from '../permissions/tool-approval-queue';

/**
 * registerToolApprovalHandlers — wires the renderer→main channel that delivers
 * the user's tool-approval decision back to the waiting Promise in the queue.
 *
 * The renderer invokes IPC.ToolApproval.Response (not `send`) so it can await
 * acknowledgement. We forward straight to the queue; no return value needed.
 */
export function registerToolApprovalHandlers(queue: ToolApprovalQueue): void {
  ipcMain.handle(IPC.ToolApproval.Response, (_event, decision: ToolApprovalDecision) => {
    queue.resolve(decision);
  });
}
