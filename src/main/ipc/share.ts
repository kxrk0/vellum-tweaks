import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { GhService } from '../gh/service';
import { Redactor } from '../privacy/redactor';

/** Backend-free conversation sharing — a secret gist via the user's own
 *  gh CLI auth. The renderer serializes the transcript; main only ships it. */
export function registerShareHandlers(gh: GhService): void {
  const redactor = new Redactor();

  ipcMain.handle(
    IPC.Share.CreateGist,
    (_e, content: string, filename: string, description: string): Promise<string> => {
      // A gist leaves the machine — ALWAYS scrub secrets (API keys, tokens,
      // private keys pasted into the chat), regardless of the LLM-path
      // privacy settings. The link is unlisted, not private.
      const { text } = redactor.redact(content, { enableSecrets: true });
      return gh.createGist(text, filename, description);
    }
  );
}
