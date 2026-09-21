import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { RemoteRunner, RemoteOutcome } from '@shared/types';
import { SseFrames, RemoteTurn } from './remote-events';
import { normalizeRunnerUrl } from './remote-url';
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
/** How long a watch will follow a turn before reporting what it has.
 *  A remote turn is a whole agent run, so this is minutes, not the
 *  fifteen seconds a dispatch gets. */
const WATCH_TIMEOUT_MS = 10 * 60_000;

function runners(): RemoteRunner[] {
  return loadAppSettingsSync().remoteRunners ?? [];
}

export function registerRemoteHandlers(secrets: SecretStore): void {
  ipcMain.handle(IPC.Remote.List, (): RemoteRunner[] => runners());

  ipcMain.handle(
    IPC.Remote.Save,
    async (_e, payload: { name?: unknown; url?: unknown; token?: unknown }) => {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
      if (!name || !/^[\w][\w-]{0,31}$/.test(name)) {
        throw new Error('Runner name must be 1–32 word characters or dashes.');
      }
      // Scheme-only was not enough: `https://alice:s3cr3t@host/` passed it and
      // landed in app-settings.json, the plaintext file this module's header
      // says the token deliberately stays out of. See `remote-url.ts`.
      const url = normalizeRunnerUrl(typeof payload?.url === 'string' ? payload.url : '');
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

  /**
   * Stop whatever the runner is doing.
   *
   * A turn could be dispatched and watched and not stopped, so a runner
   * given the wrong work ran to the agent's sixty-minute wall clock on the
   * user's own provider budget. `aborted: false` means nothing was running,
   * which is an answer rather than an error.
   */
  ipcMain.handle(
    IPC.Remote.Abort,
    async (_e, name: unknown): Promise<{ aborted: boolean }> => {
      const n = typeof name === 'string' ? name : '';
      const runner = runners().find((r) => r.name === n);
      if (!runner) throw new Error(`No remote runner named "${n}".`);
      const token = await secrets.getKey(`${TOKEN_KEY_PREFIX}${n}`);
      if (!token) throw new Error(`No stored token for runner "${n}" — re-save it.`);

      let res: Response;
      try {
        res = await fetch(`${runner.url}/v1/chat/abort`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
        });
      } catch (err) {
        logger.warn('[remote] abort failed:', err);
        throw new Error(`Could not reach ${runner.url} — is the tunnel up?`);
      }
      if (res.status === 503) {
        throw new Error(`Runner "${n}" has no agent to stop.`);
      }
      if (!res.ok) throw new Error(`Runner responded ${res.status}.`);
      const body = (await res.json()) as { aborted?: unknown };
      return { aborted: body.aborted === true };
    },
  );

  /**
   * Dispatch and WATCH, rather than dispatch and ask again.
   *
   * The subscription is opened BEFORE the POST. SSE has no replay, so a
   * watcher that connects afterwards misses whatever already happened — and
   * on a fast turn that can be the whole thing.
   *
   * The stream is read to the end of the turn or to `WATCH_TIMEOUT_MS`,
   * whichever comes first, and either way the caller gets what arrived. A
   * watch that times out is not an error: it is a turn still running, and
   * `done: false` says exactly that.
   */
  ipcMain.handle(
    IPC.Remote.Watch,
    async (_e, name: unknown, prompt: unknown): Promise<RemoteOutcome> => {
      const n = typeof name === 'string' ? name : '';
      const p = typeof prompt === 'string' ? prompt.trim() : '';
      const runner = runners().find((r) => r.name === n);
      if (!runner) throw new Error(`No remote runner named "${n}".`);
      if (!p) throw new Error('Remote run needs a prompt.');
      const token = await secrets.getKey(`${TOKEN_KEY_PREFIX}${n}`);
      if (!token) throw new Error(`No stored token for runner "${n}" — re-save it.`);

      const headers = { authorization: `Bearer ${token}` };
      const stop = new AbortController();
      const deadline = setTimeout(() => stop.abort(), WATCH_TIMEOUT_MS);

      let stream: Response;
      try {
        stream = await fetch(`${runner.url}/v1/events`, { headers, signal: stop.signal });
      } catch (err) {
        clearTimeout(deadline);
        logger.warn('[remote] could not open the event stream:', err);
        throw new Error(
          `Could not reach ${runner.url} — is the tunnel up and \`vellum serve\` running?`
        );
      }
      if (stream.status === 503) {
        clearTimeout(deadline);
        throw new Error(`Runner "${n}" has no agent to watch — it is serving read routes only.`);
      }
      if (!stream.ok || !stream.body) {
        clearTimeout(deadline);
        throw new Error(`Runner responded ${stream.status} to the event stream.`);
      }

      try {
        const dispatch = await fetch(`${runner.url}/v1/chat/send`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ message: p }),
          signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
        });
        if (!dispatch.ok) {
          throw new Error(`Runner responded ${dispatch.status} to the dispatch.`);
        }

        const frames = new SseFrames();
        const turn = new RemoteTurn();
        const reader = stream.body.getReader();
        const decode = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          turn.take(...frames.push(decode.decode(value, { stream: true })));
          if (turn.outcome().done) break;
        }
        return turn.outcome();
      } finally {
        clearTimeout(deadline);
        stop.abort();
      }
    },
  );
}
