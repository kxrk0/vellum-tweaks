import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { pumpToFile, type ReaderLike, type WritableLike } from './pump-to-file';

function fakeReader(chunks: Uint8Array[]): ReaderLike {
  let i = 0;
  return {
    read: () =>
      Promise.resolve(i < chunks.length ? { done: false, value: chunks[i++] } : { done: true })
  };
}

/** Writable fake on top of EventEmitter; `writeReturns` controls backpressure. */
class FakeOut extends EventEmitter {
  written: Uint8Array[] = [];
  ended = false;
  destroyed = false;
  endErr: Error | null = null;
  constructor(private writeReturns: (n: number) => boolean = () => true) {
    super();
  }
  write(chunk: Uint8Array): boolean {
    this.written.push(chunk);
    return this.writeReturns(this.written.length);
  }
  end(cb: (err?: Error | null) => void): void {
    this.ended = true;
    cb(this.endErr);
  }
  destroy(): void {
    this.destroyed = true;
  }
}

const asWritable = (o: FakeOut): WritableLike => o as unknown as WritableLike;
const chunk = (n: number): Uint8Array => new Uint8Array(n);

describe('pumpToFile', () => {
  it('writes all chunks, ends, and returns the byte count', async () => {
    const out = new FakeOut();
    const progress: number[] = [];
    const total = await pumpToFile(fakeReader([chunk(10), chunk(5)]), asWritable(out), (r) =>
      progress.push(r)
    );
    expect(total).toBe(15);
    expect(out.written).toHaveLength(2);
    expect(out.ended).toBe(true);
    expect(progress).toEqual([10, 15]);
  });

  it('waits for drain on backpressure (write returns false)', async () => {
    // First write returns false → pumpToFile awaits 'drain' before the 2nd read.
    const out = new FakeOut((n) => n !== 1);
    const p = pumpToFile(fakeReader([chunk(1), chunk(1)]), asWritable(out), () => {});
    // Wait until the loop is actually listening, rather than guessing a number
    // of microtasks: `read` goes through a stall race now, so a fixed
    // `await Promise.resolve()` emitted 'drain' into an empty room and the
    // pump waited for a release that had already happened.
    while (out.listenerCount('drain') === 0) await Promise.resolve();
    out.emit('drain');
    const total = await p;
    expect(total).toBe(2);
    expect(out.ended).toBe(true);
  });

  it('rejects AND destroys the stream on a mid-pump write error (the crash fix)', async () => {
    const out = new FakeOut();
    // Never-ending reader so the only way to settle is the error path.
    const reader: ReaderLike = { read: () => new Promise(() => {}) };
    const p = pumpToFile(reader, asWritable(out), () => {});
    await Promise.resolve();
    out.emit('error', new Error('ENOSPC: disk full'));
    await expect(p).rejects.toThrow(/ENOSPC/);
    expect(out.destroyed).toBe(true);
  });

  it('propagates an end() error', async () => {
    const out = new FakeOut();
    out.endErr = new Error('flush failed');
    const p = pumpToFile(fakeReader([chunk(3)]), asWritable(out), () => {});
    await expect(p).rejects.toThrow(/flush failed/);
    expect(out.destroyed).toBe(true);
  });
  /**
   * The last way this loop could wait forever. A server that keeps the
   * connection open and stops sending never errors and never finishes, so the
   * loop sat on `reader.read()` with nothing to end it — and the portable-git
   * install is fire-and-forget at boot, so its status stayed 'downloading' for
   * the life of the session and the user never got Git Bash.
   */
  it('rejects when the connection goes silent, naming how far it got', async () => {
    const out = new FakeOut();
    // One chunk, then silence — the shape of a server that stops sending.
    let served = false;
    const reader: ReaderLike = {
      read: () => {
        if (served) return new Promise(() => {});
        served = true;
        return Promise.resolve({ done: false, value: chunk(7) });
      },
    };
    const p = pumpToFile(reader, asWritable(out), () => {}, 20);
    await expect(p).rejects.toThrow(/stalled: no data for 20ms after 7 bytes/);
    expect(out.destroyed).toBe(true);
  });

  it('measures SILENCE, not total time — a slow download that keeps arriving finishes', async () => {
    // Fake time only here: a hook on the describe would also have silenced
    // the 20ms stall above, which needs its timer to actually fire.
    vi.useFakeTimers();
    const out = new FakeOut();
    // Four chunks, each landing just inside the window. Total elapsed runs
    // well past it, which a total deadline would kill and this must not.
    let served = 0;
    const reader: ReaderLike = {
      read: () =>
        new Promise((resolve) => {
          setTimeout(() => {
            if (served >= 4) return resolve({ done: true });
            served++;
            resolve({ done: false, value: chunk(1) });
          }, 25);
        }),
    };
    try {
      const done = pumpToFile(reader, asWritable(out), () => {}, 60);
      // Real time made this a coin toss: 25ms of margin against a 60ms window
      // is nothing on a loaded machine, and the suite runs 216 files at once.
      // It failed there and nowhere else.
      await vi.advanceTimersByTimeAsync(500);
      expect(await done).toBe(4);
      expect(out.ended).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves no timer armed after a normal finish', async () => {
    // A timer per chunk would leave thousands of them across a 50 MB download.
    const out = new FakeOut();
    const before = process.getActiveResourcesInfo?.().length ?? 0;
    await pumpToFile(fakeReader([chunk(1), chunk(1), chunk(1)]), asWritable(out), () => {}, 5000);
    const after = process.getActiveResourcesInfo?.().length ?? 0;
    expect(after).toBeLessThanOrEqual(before);
  });
});
