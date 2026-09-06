/**
 * A model that is repeating itself.
 *
 * A small model in a reasoning loop streams the same paragraph over and
 * over, and nothing upstream ends it: chunks keep arriving so the idle
 * watchdog never fires, `max_tokens` is omitted for a model the catalogue
 * does not annotate, and the 60-minute wall clock is an hour away. A free
 * OpenRouter route sat four minutes in "Thinking…" this way after a `node -v`
 * result (user report 2026-09-06). The chunks are the evidence: the tail of
 * the stream already stands, verbatim, earlier in the same stream — twice.
 *
 * The check is a substring count over the channel's own buffer, run every
 * STRIDE characters once the buffer is long enough to hold three copies.
 * Text and thinking are separate channels: a reply that quotes its own
 * reasoning is not a loop.
 */

/** Characters of tail that must already appear earlier — long enough that a
 *  repeated sentence in ordinary prose ("Let me check that.") does not count. */
const NEEDLE_CHARS = 240;
/** Earlier copies of the tail that make it a loop: with the tail itself, three. */
const COPIES = 2;
/** How often the scan runs, in characters received. */
const STRIDE = 1_000;
/** The scan window — a loop that started 200k characters ago has long tripped this. */
const WINDOW_CHARS = 200_000;

export type StreamChannel = 'text' | 'thinking';

export class RunawayDetector {
  private readonly buffers: Record<StreamChannel, string> = { text: '', thinking: '' };
  private readonly sinceScan: Record<StreamChannel, number> = { text: 0, thinking: 0 };

  /** Feed a delta; returns true the moment the channel is seen looping. */
  feed(channel: StreamChannel, delta: string): boolean {
    if (!delta) return false;
    let buf = this.buffers[channel] + delta;
    if (buf.length > WINDOW_CHARS) buf = buf.slice(buf.length - WINDOW_CHARS);
    this.buffers[channel] = buf;
    this.sinceScan[channel] += delta.length;
    if (this.sinceScan[channel] < STRIDE) return false;
    this.sinceScan[channel] = 0;
    return isLooping(buf);
  }
}

export function isLooping(buf: string): boolean {
  if (buf.length < NEEDLE_CHARS * (COPIES + 1)) return false;
  const needle = buf.slice(buf.length - NEEDLE_CHARS);
  // A tail that is mostly whitespace or padding matches itself anywhere;
  // the needle has to carry words to mean anything.
  if (needle.replace(/\s/g, '').length < 40) return false;
  const body = buf.slice(0, buf.length - NEEDLE_CHARS);
  let found = 0;
  let from = 0;
  while (found < COPIES) {
    const at = body.indexOf(needle, from);
    if (at === -1) break;
    found += 1;
    from = at + 1;
  }
  return found >= COPIES;
}
