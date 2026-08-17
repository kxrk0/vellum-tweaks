/**
 * What the main process actually received while the model streamed.
 *
 * "The model writes everything in one go" has three candidate causes and the
 * screen cannot tell them apart: the provider buffered the response, the model
 * genuinely produced nothing for a stretch (a local 30B re-evaluating a long
 * prompt after a tool result does exactly this), or the renderer held the
 * deltas. Recording the arrival pattern here — the one point upstream of the
 * renderer and downstream of the provider — settles which it was with numbers
 * instead of a hypothesis.
 */

export interface StreamShape {
  /** Milliseconds from the request leaving to the first text chunk landing. */
  ttftMs: number;
  /** Milliseconds spanned by the chunks themselves. */
  spanMs: number;
  chunks: number;
  chars: number;
  /** Longest silence between two chunks — the burst signature. */
  longestGapMs: number;
}

export class StreamTiming {
  private first = 0;
  private last = 0;
  private chunks = 0;
  private chars = 0;
  private longestGap = 0;

  constructor(
    private readonly startedAt: number,
    private readonly now: () => number = Date.now
  ) {}

  text(chars: number): void {
    const t = this.now();
    if (this.chunks === 0) this.first = t;
    else this.longestGap = Math.max(this.longestGap, t - this.last);
    this.last = t;
    this.chunks++;
    this.chars += chars;
  }

  /** Null when no text streamed — a tool-only iteration has nothing to say. */
  shape(): StreamShape | null {
    if (this.chunks === 0) return null;
    return {
      ttftMs: this.first - this.startedAt,
      spanMs: this.last - this.first,
      chunks: this.chunks,
      chars: this.chars,
      longestGapMs: this.longestGap,
    };
  }
}

/**
 * A response delivered in a handful of pieces was not streamed, whatever the
 * SSE framing claimed. The character floor keeps a genuinely short answer —
 * "Done." arrives in one chunk from every provider — out of the verdict.
 */
const BUFFERED_CHUNKS = 3;
const SUBSTANTIAL_CHARS = 240;

export function looksBuffered(s: StreamShape): boolean {
  return s.chunks <= BUFFERED_CHUNKS && s.chars >= SUBSTANTIAL_CHARS;
}

export function describeShape(s: StreamShape): string {
  const rate = s.spanMs > 0 ? Math.round((s.chars / s.spanMs) * 1000) : 0;
  return (
    `ttft=${s.ttftMs}ms span=${s.spanMs}ms chunks=${s.chunks} ` +
    `chars=${s.chars} maxgap=${s.longestGapMs}ms rate=${rate}c/s`
  );
}
