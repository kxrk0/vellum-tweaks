import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { DiffResponsePayload } from '@shared/types';
import type { DiffApprovalQueue } from '../diff/queue';

/**
 * registerDiffHandlers — wires the single renderer→main channel that
 * delivers the user's approval decision back to the waiting tool call.
 *
 * The renderer invokes IPC.Diff.Response (not `send` — it's an `invoke`
 * so it can await acknowledgement). We forward straight to the queue and
 * return nothing; the renderer doesn't need a response value.
 */
export function registerDiffHandlers(queue: DiffApprovalQueue): void {
  ipcMain.handle(IPC.Diff.Response, (_event, response: DiffResponsePayload) => {
    queue.resolve(response);
  });
}
