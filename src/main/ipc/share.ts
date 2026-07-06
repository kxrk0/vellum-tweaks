import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { GhService } from '../gh/service';

/** Backend-free conversation sharing — a secret gist via the user's own
 *  gh CLI auth. The renderer serializes the transcript; main only ships it. */
export function registerShareHandlers(gh: GhService): void {
  ipcMain.handle(
    IPC.Share.CreateGist,
    (_e, content: string, filename: string, description: string): Promise<string> =>
      gh.createGist(content, filename, description)
  );
}
