import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { logger } from '../core/logger';
import { fetchUrlAsMarkdown } from '../tools/web-tools';

/**
 * Registers the `web:fetch` IPC handler. The renderer calls this via
 * `window.api.web.fetch(url)` to inline page content for the @web mention.
 * Delegates entirely to `fetchUrlAsMarkdown` from web-tools.ts — no
 * duplication of fetch/parse logic here.
 */
export function registerWebHandlers(): void {
  ipcMain.handle(IPC.Web.Fetch, async (_e, url: string) => {
    try {
      return await fetchUrlAsMarkdown(url);
    } catch (err) {
      logger.error('web:fetch failed for', url, err);
      // Re-throw so the renderer receives a rejected promise and can show a toast.
      throw err;
    }
  });
}
