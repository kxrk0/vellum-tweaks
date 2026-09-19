/**
 * Consuming a remote runner's event stream.
 *
 * `/remote <name> <task>` dispatches and forgets; `/remote-peek` then does
 * two fetches to read the newest chat's last assistant message. So the only
 * way to learn what a remote runner did was to keep asking, and everything
 * between the dispatch and the answer — which is most of the turn — could
 * only be found by asking again.
 *
 * `GET /v1/events` streams it. These are the two pure halves of reading that
 * stream, kept apart from the fetch so they can be tested without a socket:
 * cutting bytes into frames, and folding frames into what a caller is told.
 */

// The outcome shape crosses the IPC boundary, so it is declared once in
// shared/types.ts. A second copy here is the drift the discipline gate
// exists to catch — and did.
import type { RemoteOutcome } from '@shared/types';

export type { RemoteOutcome };

/**
 * A byte stream cut into SSE frames.
 *
 * A frame ends at a blank line, and a frame SPLIT ACROSS READS is the normal
 * case on a slow link — which is what a `split('\n\n')` over each chunk gets
 * wrong. Comment frames (a line starting with `:`) are dropped here because
 * the only one this server sends is the heartbeat.
 */
export class SseFrames {
  private buffer = '';

  push(chunk: string): string[] {
    this.buffer += chunk;
    const out: string[] = [];
    let cut = this.buffer.indexOf('\n\n');
    while (cut >= 0) {
      const frame = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut + 2);
      if (frame && !frame.startsWith(':')) out.push(frame);
      cut = this.buffer.indexOf('\n\n');
    }
    return out;
  }
}

/** The `data:` payload of a frame, parsed, or null when it is not an event. */
function payloadOf(frame: string): Record<string, unknown> | null {
  const line = frame.split('\n').find((l) => l.startsWith('data:'));
  if (!line) return null;
  try {
    const parsed: unknown = JSON.parse(line.slice(5).trim());
    // The runner is another machine. A frame that is not JSON, or JSON that
    // is not an object, says nothing about whether the turn is still
    // running — so it is skipped rather than allowed to end the watch.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Folds a remote turn's frames into an outcome. */
export class RemoteTurn {
  private text = '';
  private readonly tools: string[] = [];
  private error: string | null = null;
  private ended = false;
  private stopped = false;
  private events = 0;

  /** Feed one or more complete frames. */
  take(...frames: string[]): void {
    for (const frame of frames) {
      const event = payloadOf(frame);
      if (!event) continue;
      this.events += 1;
      const type = typeof event['type'] === 'string' ? event['type'] : '';

      if (type === 'text-delta') {
        // `text` on this harness, `delta` on an older one. Reading only one
        // of them returned an empty answer for a turn that had plainly
        // spoken, which is worse than reporting nothing at all.
        const piece = event['text'] ?? event['delta'];
        if (typeof piece === 'string') this.text += piece;
      } else if (type === 'tool-execute-start') {
        const name = event['name'];
        if (typeof name === 'string' && name && !this.tools.includes(name)) {
          this.tools.push(name);
        }
      } else if (type === 'error') {
        const message = event['message'] ?? event['error'];
        this.error = typeof message === 'string' ? message : 'the remote turn failed';
        this.ended = true;
      } else if (type === 'aborted') {
        // `Agent.abort()` emits this and nothing else is guaranteed to
        // follow — no `turn-end`, no `error`. A watcher that knew only
        // those two sat until its ten-minute bound after the user had
        // already stopped the work.
        this.stopped = true;
        this.ended = true;
      } else if (type === 'turn-end') {
        this.ended = true;
      }
    }
  }

  outcome(): RemoteOutcome {
    return {
      text: this.text,
      tools: [...this.tools],
      error: this.error,
      done: this.ended,
      aborted: this.stopped,
      events: this.events,
    };
  }
}
