import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { MarketplaceListing } from '../../shared/types';
import { MarketplaceFetcher } from '../plugins/marketplace-fetcher';
import type { PluginInstaller } from '../plugins/installer';
import type { OrgPolicyLoader } from '../org/policy-loader';

const fetcher = new MarketplaceFetcher();

/**
 * Register IPC handlers for the plugin marketplace.
 * The installer already holds a PluginHost reference, so installing a plugin
 * automatically triggers the PluginHost.Changed broadcast via plugin-host.ts.
 */
export function registerMarketplaceHandlers(
  installer: PluginInstaller,
  orgPolicyLoader?: OrgPolicyLoader
): void {
  ipcMain.handle(IPC.Marketplace.Fetch, async () => {
    return fetcher.fetchRegistry();
  });

  ipcMain.handle(IPC.Marketplace.Refresh, async () => {
    return fetcher.fetchRegistry({ force: true });
  });

  ipcMain.handle(IPC.Marketplace.Install, async (_e, listing: MarketplaceListing) => {
    if (orgPolicyLoader?.get().policy?.disablePluginInstall) {
      throw new Error('Plugin installation is disabled by org policy.');
    }
    await installer.installFromMarketplace(listing);
  });
}
