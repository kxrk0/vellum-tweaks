import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { RemoteRunner } from '@shared/types';
import type { SecretStore } from '../secrets';
import { loadAppSettingsSync, saveAppSettings } from '../settings/app-settings';
import { logger } from '../core/logger';

/**
 * Remote runners — dispatch a prompt to another machine's `vellum serve`.
 *
 * The API server binds loopback-only by design (DNS-rebind defense), so a
 * "remote" runner is reached through the user's own SSH tunnel
 * (`ssh -L 3839:127.0.0.1:3839 host`) and configured here as a plain
 * 127.0.0.1 URL + that server's bearer token. The token is stored in the
 * DPAPI-backed SecretStore, never in app-settings JSON. Deliberately plain
 * `fetch` (NOT guardedFetch): the SSRF guard blocks loopback, which is
 * exactly where a tunnelled runner lives, and the URL is user-configured
 * rather than model-controlled.
 */

const TOKEN_KEY_PREFIX = 'remote-runner:';
const RUN_TIMEOUT_MS = 15_000;

function runners(): RemoteRunner[] {
  return loadAppSettingsSync().remoteRunners ?? [];
}

export function registerRemoteHandlers(secrets: SecretStore): void {
  ipcMain.handle(IPC.Remote.List, (): RemoteRunner[] => runners());

  ipcMain.handle(
    IPC.Remote.Save,
    async (_e, payload: { name?: unknown; url?: unknown; token?: unknown }) => {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      const url = typeof payload?.url === 'string' ? payload.url.trim().replace(/\/+$/, '') : '';
      const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
      if (!name || !/^[\w][\w-]{0,31}$/.test(name)) {
        throw new Error('Runner name must be 1–32 word characters or dashes.');
      }
      if (!/^https?:\/\//i.test(url)) throw new Error('Runner URL must be http(s).');
      if (!token) throw new Error('Runner token is required.');

      const next = runners().filter((r) => r.name !== name);
      next.push({ name, url });
      saveAppSettings({ remoteRunners: next });
      await secrets.setKey(`${TOKEN_KEY_PREFIX}${name}`, token);
    },
  );

  ipcMain.handle(IPC.Remote.Delete, async (_e, name: unknown) => {
    const n = typeof name === 'string' ? name : '';
    saveAppSettings({ remoteRunners: runners().filter((r) => r.name !== n) });
    await secrets.deleteKey(`${TOKEN_KEY_PREFIX}${n}`);
  });

  ipcMain.handle(
    IPC.Remote.Run,
    async (_e, name: unknown, prompt: unknown): Promise<{ queued: boolean }> => {
      const n = typeof name === 'string' ? name : '';
      const p = typeof prompt === 'string' ? prompt.trim() : '';
      const runner = runners().find((r) => r.name === n);
      if (!runner) throw new Error(`No remote runner named "${n}".`);
      if (!p) throw new Error('Remote run needs a prompt.');

      const token = await secrets.getKey(`${TOKEN_KEY_PREFIX}${n}`);
      if (!token) throw new Error(`No stored token for runner "${n}" — re-save it.`);

      let res: Response;
      try {
        res = await fetch(`${runner.url}/v1/chat/send`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ message: p }),
          signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
        });
      } catch (err) {
        logger.warn('[remote] dispatch failed:', err);
        throw new Error(
          `Could not reach ${runner.url} — is the tunnel up and \`vellum serve\` running?`,
        );
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error('Runner rejected the token (401/403) — re-save it from the server\'s current session.');
      }
      if (!res.ok) {
        throw new Error(`Runner responded ${res.status}.`);
      }
      return { queued: true };
    },
  );

  ipcMain.handle(
    IPC.Remote.Peek,
    async (
      _e,
      name: unknown,
    ): Promise<{ title: string; updated: number; messageCount: number; lastAssistant: string | null }> => {
      const n = typeof name === 'string' ? name : '';
      const runner = runners().find((r) => r.name === n);
      if (!runner) throw new Error(`No remote runner named "${n}".`);
      const token = await secrets.getKey(`${TOKEN_KEY_PREFIX}${n}`);
      if (!token) throw new Error(`No stored token for runner "${n}" — re-save it.`);

      const headers = { authorization: `Bearer ${token}` };
      const listRes = await fetch(`${runner.url}/v1/chats`, {
        headers,
        signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
      }).catch(() => {
        throw new Error(`Could not reach ${runner.url} — is the tunnel up?`);
      });
      if (!listRes.ok) throw new Error(`Runner responded ${listRes.status}.`);
      const { chats } = (await listRes.json()) as {
        chats: Array<{ id: string; title?: string; updated?: number }>;
      };
      if (!Array.isArray(chats) || chats.length === 0) {
        throw new Error('Runner has no chats yet.');
      }
      const newest = [...chats].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))[0]!;

      const chatRes = await fetch(`${runner.url}/v1/chats/${encodeURIComponent(newest.id)}`, {
        headers,
        signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
      });
      if (!chatRes.ok) throw new Error(`Runner responded ${chatRes.status}.`);
      const detail = (await chatRes.json()) as {
        messageCount?: number;
        lastAssistant?: string | null;
      };
      return {
        title: newest.title ?? newest.id.slice(0, 8),
        updated: newest.updated ?? 0,
        messageCount: detail.messageCount ?? 0,
        // Older remote versions don't send lastAssistant — degrade to null.
        lastAssistant: typeof detail.lastAssistant === 'string' ? detail.lastAssistant : null,
      };
    },
  );
}
