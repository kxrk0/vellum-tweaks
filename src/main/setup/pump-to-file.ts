export interface ReaderLike {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
}

export interface WritableLike {
  write(chunk: Uint8Array): boolean;
  once(event: string, listener: (...args: unknown[]) => void): void;
  end(cb: (err?: Error | null) => void): void;
  destroy(): void;
}

/**
 * Pump a web ReadableStream reader into a Node Writable WITH backpressure and
 * error propagation, returning the byte count. The old portable-git download
 * loop ignored `write()`'s boolean return (so a slow disk let the WriteStream
 * buffer the whole ~50 MB in memory) AND never listened for the stream's
 * 'error' event — a mid-download write failure (disk full) emitted an unhandled
 * 'error' that the surrounding try/catch could NOT see (it fires async on the
 * emitter), so it crashed the process. Isolated from electron/fs so it's
 * unit-testable.
 */
export async function pumpToFile(
  reader: ReaderLike,
  out: WritableLike,
  onProgress: (received: number) => void
): Promise<number> {
  let received = 0;
  const failed = new Promise<never>((_, reject) => out.once('error', (e) => reject(e)));
  try {
    await Promise.race([
      (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          if (!out.write(value)) {
            // Buffer full — wait for it to drain before reading more.
            await new Promise<void>((r) => out.once('drain', () => r()));
          }
          received += value.byteLength;
          onProgress(received);
        }
      })(),
      failed
    ]);
    await new Promise<void>((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    return received;
  } catch (e) {
    out.destroy();
    throw e;
  }
}
