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
 *
 * The remaining way to wait forever was the READ. A server that keeps the
 * connection open and stops sending never errors and never finishes, so the
 * loop sat on `reader.read()` with nothing to end it: the portable-git install
 * is fire-and-forget at boot, so its status stayed 'downloading' for the life
 * of the session and the user never got Git Bash — which is what decides the
 * shell dialect the agent is told about, and a model told the wrong one wrote
 * cmd syntax into a bash shell.
 *
 * The guard is per-read and rolling, so it measures SILENCE and not total
 * time: a 50 MB download over a slow link keeps going as long as bytes keep
 * arriving. A write that never drains is not covered — a disk that fails
 * emits 'error', which is already raced above, and one that merely stops is a
 * different failure with no remote party to blame.
 */

/** No bytes for this long is a dead connection, not a slow one. */
const STALL_MS = 60_000;

/** One read, with a deadline that is cleared whichever way it settles — a
 *  timer per chunk would leave thousands armed across a large download. */
async function readOrStall(
  reader: ReaderLike,
  stallMs: number,
  received: number
): Promise<{ done: boolean; value?: Uint8Array }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `Download stalled: no data for ${stallMs}ms after ${received} bytes`
              )
            ),
          stallMs
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function pumpToFile(
  reader: ReaderLike,
  out: WritableLike,
  onProgress: (received: number) => void,
  stallMs: number = STALL_MS
): Promise<number> {
  let received = 0;
  const failed = new Promise<never>((_, reject) => out.once('error', (e) => reject(e)));
  try {
    await Promise.race([
      (async () => {
        for (;;) {
          const { done, value } = await readOrStall(reader, stallMs, received);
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
