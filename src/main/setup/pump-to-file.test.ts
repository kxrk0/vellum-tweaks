import { describe, it, expect } from 'vitest';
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
    // Give the loop a tick to hit the drain wait, then release it.
    await Promise.resolve();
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
});
