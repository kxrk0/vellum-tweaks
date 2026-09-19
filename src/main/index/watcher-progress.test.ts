import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IndexWatcher } from './index-watcher';
import type { IndexProgress } from '@shared/types';

/**
 * Two senders shared one channel and disagreed about its payload.
 *
 * `IndexingPipeline` broadcasts the shared `IndexProgress` — `{state, current,
 * total}` — on `IPC.Index.Progress`. `IndexWatcher` broadcast its own
 * `{phase, indexed, total}` on the string `'index:progress'`, which is the
 * same channel written out by hand. The settings row reads `progress.state`:
 * on every watcher tick that was `undefined`, so the row said the index was
 * not running while it was, and `state !== 'running'` fired a full status
 * re-read once per batch.
 */

const sent: Array<{ channel: string; payload: unknown }> = [];

function fakeWindow(): unknown {
  return {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => sent.push({ channel, payload })
    }
  };
}

const noopStore = {
  setWorkspace: () => {},
  clear: () => {},
  deleteByPath: () => {},
  upsert: () => {},
  count: () => 0
};

let live: IndexWatcher | null = null;
let dir = '';

afterEach(async () => {
  await live?.stop();
  live = null;
  sent.length = 0;
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = '';
});

async function reindexEmptyWorkspace(): Promise<void> {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vellum-watch-'));
  const watcher = new IndexWatcher(
    { chunk: () => [] } as never,
    noopStore as never,
    { embed: async () => [] } as never,
    { getAllFiles: async () => [] } as never,
    fakeWindow() as never
  );
  live = watcher;
  await watcher.startWatching(dir);
  await watcher.fullReindex();
}

describe('the watcher’s progress broadcast', () => {
  it('carries the shape the renderer reads', async () => {
    await reindexEmptyWorkspace();
    for (const s of sent) {
      const p = s.payload as IndexProgress;
      // `state` is what the settings row branches on; `phase` was never read.
      expect(['idle', 'running', 'paused', 'error']).toContain(p.state);
      expect(typeof p.current).toBe('number');
      expect(typeof p.total).toBe('number');
      expect(p).not.toHaveProperty('phase');
      expect(p).not.toHaveProperty('indexed');
    }
  });

  it('ends on a state that is not running, so the row stops and reads once', async () => {
    await reindexEmptyWorkspace();
    const last = sent[sent.length - 1]!.payload as IndexProgress;
    expect(last.state).toBe('idle');
    const first = sent[0]!.payload as IndexProgress;
    expect(first.state).toBe('running');
  });
});
