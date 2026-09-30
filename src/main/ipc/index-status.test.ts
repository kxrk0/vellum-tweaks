import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IPC } from '@shared/ipc-channels';
import type { IndexStatus } from '@shared/types';

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (..._args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    }),
    on: vi.fn(),
  },
}));

const handlers = new Map<string, (..._args: unknown[]) => unknown>();
const _event = {} as Electron.IpcMainInvokeEvent;

/**
 * The status reports the embedder the pipeline is RUNNING with.
 *
 * `GetSettings` cannot answer this: with nothing saved it returns
 * `DEFAULT_EMBEDDER`, while `initIndexEmbedder` derives the real one from the
 * provider keys that exist — and a stored config that can no longer be built
 * (a key was removed) leaves none at all while the setting still names it.
 * Those are three different states and the stored value tells them apart in
 * none of them. Only one of them explains why `search_code` reports itself
 * unavailable, which it once did forever with the reason in a log line.
 */

function pipelineWith(
  embedder: { displayName: string; modelId: string } | null,
  lastError: string | null = null
) {
  return {
    getLastError: () => lastError,
    isAccountRefused: () => false,
    getProgress: () => ({ state: 'idle' as const, current: 0, total: 0 }),
    getEmbedder: () => embedder ?? undefined,
    runFullReindex: vi.fn(),
    cancel: vi.fn(),
    indexDocSource: vi.fn(),
    removeDocSource: vi.fn(),
    setEmbedder: vi.fn(),
  };
}

const store = { count: () => 1240, listDocSources: () => [] };

async function status(
  embedder: { displayName: string; modelId: string } | null,
  lastError: string | null = null
): Promise<IndexStatus> {
  handlers.clear();
  vi.resetModules();
  const { registerIndexHandlers } = await import('./index');
  registerIndexHandlers(
    pipelineWith(embedder, lastError) as unknown as Parameters<typeof registerIndexHandlers>[0],
    store as unknown as Parameters<typeof registerIndexHandlers>[1]
  );
  const handler = handlers.get(IPC.Index.Status);
  expect(handler, 'Index.Status handler was never registered').toBeTruthy();
  return (await handler!(_event)) as IndexStatus;
}

beforeEach(() => {
  handlers.clear();
});

describe('Index.Status', () => {
  it('names the live embedder, not the stored setting', async () => {
    const s = await status({ displayName: 'OpenRouter', modelId: 'openai/text-embedding-3-small' });
    expect(s.embedder).toEqual({ name: 'OpenRouter', model: 'openai/text-embedding-3-small' });
  });

  it('says null when the pipeline has none', async () => {
    // What a removed key, or a machine with no provider that serves
    // embeddings, actually looks like — and the only signal the UI can show
    // instead of a silent, permanently unavailable search_code.
    const s = await status(null);
    expect(s.embedder).toBeNull();
  });

  it('still carries the count and the progress', async () => {
    const s = await status(null);
    expect(s.count).toBe(1240);
    expect(s.progress.state).toBe('idle');
  });
});

/**
 * SetSettings persists the CHOICE, never the credential.
 *
 * `EmbedderConfig` carries an `apiKey` because `createEmbedder` takes one
 * inline, and the handler wrote the object it was handed straight to
 * `userData/index-settings.json` — plain text, in an app that keeps every
 * other provider key behind DPAPI.
 */
describe('Index.SetSettings', () => {
  it('writes the provider and drops the key', async () => {
    handlers.clear();
    vi.resetModules();

    const written: Array<{ file: string; body: string }> = [];
    vi.doMock('node:fs/promises', () => ({
      writeFile: async (file: string, body: string) => { written.push({ file, body }); },
      readFile: async () => { throw new Error('ENOENT'); },
    }));
    vi.doMock('electron', () => ({
      ipcMain: {
        handle: vi.fn((channel: string, fn: (..._a: unknown[]) => unknown) => {
          handlers.set(channel, fn);
        }),
        on: vi.fn(),
      },
      app: { getPath: () => '/tmp/vellum-index-test' },
    }));

    const { registerIndexHandlers } = await import('./index');
    const pipeline = pipelineWith({ displayName: 'OpenRouter', modelId: 'm' });
    registerIndexHandlers(
      pipeline as unknown as Parameters<typeof registerIndexHandlers>[0],
      store as unknown as Parameters<typeof registerIndexHandlers>[1],
      { getApiKey: async () => 'sk-or-secret', getKey: async () => null } as never
    );

    await handlers.get(IPC.Index.SetSettings)!(_event, {
      provider: 'openrouter',
      apiKey: 'sk-or-secret',
    });

    expect(written).toHaveLength(1);
    expect(written[0]!.body).not.toContain('sk-or-secret');
    expect(JSON.parse(written[0]!.body)).toEqual({ provider: 'openrouter' });
  });
});

/**
 * `null` is the way back to automatic.
 *
 * `loadSettings` answers null for "never chosen" and `initIndexEmbedder` then
 * derives the embedder from the provider keys that exist. Without a way to
 * clear the file the first pick would be a one-way door: a user who tried
 * OpenAI once could never return to "follow my keys" short of editing
 * userData by hand.
 */
describe('Index.SetSettings — clearing', () => {
  it('deletes the saved choice and writes nothing in its place', async () => {
    handlers.clear();
    vi.resetModules();

    const writes: string[] = [];
    const removed: string[] = [];
    vi.doMock('node:fs/promises', () => ({
      writeFile: async (file: string) => { writes.push(file); },
      readFile: async () => { throw new Error('ENOENT'); },
      rm: async (file: string) => { removed.push(file); },
    }));
    vi.doMock('electron', () => ({
      ipcMain: {
        handle: vi.fn((channel: string, fn: (..._a: unknown[]) => unknown) => {
          handlers.set(channel, fn);
        }),
        on: vi.fn(),
      },
      app: { getPath: () => '/tmp/vellum-index-test' },
    }));

    const { registerIndexHandlers } = await import('./index');
    const pipeline = pipelineWith(null);
    registerIndexHandlers(
      pipeline as unknown as Parameters<typeof registerIndexHandlers>[0],
      store as unknown as Parameters<typeof registerIndexHandlers>[1],
      { getApiKey: async () => null, getKey: async () => null } as never
    );

    await handlers.get(IPC.Index.SetSettings)!(_event, null);

    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatch(/index-settings\.json$/);
    expect(writes).toEqual([]);
    // And the index is rebuilt against whatever the keys now resolve to.
    expect(pipeline.runFullReindex).toHaveBeenCalled();
  });
});

/**
 * And WHY the last pass did not run.
 *
 * `IPC.Index.Error` is a broadcast; `CodebaseIndexRow` subscribes when
 * Settings → General is opened, which is long after boot. So the message
 * explaining an empty index went to a channel nobody was on and was gone —
 * measured 2026-09-22, when neither registered project had a single chunk and
 * the status could say the state was `error` but not what the error was.
 */
describe('Index.Status carries the reason, not just the state', () => {
  it('answers with the pipeline’s last error', async () => {
    const s = await status(null, 'No embedder configured.');
    expect(s.lastError).toBe('No embedder configured.');
  });

  it('and null when the last pass had nothing to report', async () => {
    expect((await status({ displayName: 'OpenRouter', modelId: 'm' })).lastError).toBeNull();
  });
});
