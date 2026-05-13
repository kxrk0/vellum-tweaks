import { ipcMain } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { OrgPolicyLoader } from '../org/policy-loader';

export function registerOrgPolicyHandlers(
  loader: OrgPolicyLoader,
  broadcast: (channel: string, payload: unknown) => void
): void {
  ipcMain.handle(IPC.OrgPolicy.Get, () => loader.get());

  ipcMain.handle(IPC.OrgPolicy.Reload, async () => {
    await loader.load();
    return loader.get();
  });

  loader.onChange(() => broadcast(IPC.OrgPolicy.Changed, loader.get()));
}
