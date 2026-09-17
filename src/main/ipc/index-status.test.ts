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

function pipelineWith(embedder: { displayName: string; modelId: string } | null) {
  return {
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

async function status(embedder: { displayName: string; modelId: string } | null): Promise<IndexStatus> {
  handlers.clear();
  vi.resetModules();
  const { registerIndexHandlers } = await import('./index');
  registerIndexHandlers(
    pipelineWith(embedder) as unknown as Parameters<typeof registerIndexHandlers>[0],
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
