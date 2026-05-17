import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import {
  clearBoostActivity,
  disconnect as disconnectDiscord
} from '../discord/rpc';

let enabled = true;

export function isDiscordRpcEnabled(): boolean {
  return enabled;
}

export function registerDiscordHandlers(): void {
  ipcMain.handle(
    IPC.Discord.SetEnabled,
    async (_e, value: boolean): Promise<void> => {
      enabled = value;
      // Disabling — tear down the IPC connection so Discord immediately
      // drops the activity. Enabling is lazy: we only connect on the
      // next boost start, which avoids an unnecessary IPC handshake on
      // app launch when the user isn't gaming yet.
      if (!enabled) {
        await clearBoostActivity().catch(() => undefined);
        await disconnectDiscord().catch(() => undefined);
      }
    }
  );
}
