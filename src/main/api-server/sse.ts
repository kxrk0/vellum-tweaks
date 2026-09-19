/**
 * Server-Sent Events, for watching a remote turn.
 *
 * `vellum serve` can be given work and, until this, could not be watched:
 * `/remote <name> <task>` POSTs and gets a 202, `/remote-peek` polls for the
 * newest assistant message, and everything between — which tool is running,
 * what failed, whether it is still thinking — was invisible.
 *
 * SSE is the shape that fits this server: one long-lived GET over the same
 * loopback socket, the same bearer token, plain text, and a client that
 * recovers by asking again. No second protocol, no socket upgrade.
 *
 * The payload is the harness's own `AgentEvent` serialised whole. That type
 * is already hand-mirrored in three places, and a fourth spelling of it on
 * the wire is exactly the drift this repository keeps paying for.
 */

export const SSE_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  // nginx and most reverse proxies buffer an event stream into uselessness
  // unless told not to. Loopback today, tunnelled tomorrow — a remote runner
  // is the thing people put behind one.
  'X-Accel-Buffering': 'no',
};

/** A comment frame. Keeps an idle connection alive without any client
 *  seeing an event, since a line starting with `:` is ignored by the spec. */
export const SSE_HEARTBEAT = ': keep-alive\n\n';

/** How often the heartbeat goes out on an idle stream. */
export const SSE_HEARTBEAT_MS = 15_000;

/**
 * One event as a frame.
 *
 * The payload is JSON so a newline inside it cannot end the frame early —
 * serialising field by field would put the model's own prose on the wire
 * unescaped, and a `text-delta` is mostly newlines.
 */
export function sseChunk(event: { type?: string } & Record<string, unknown>): string {
  const name = typeof event.type === 'string' && event.type ? event.type : 'message';
  let data: string;
  try {
    data = JSON.stringify(event);
  } catch {
    // A circular reference in a tool result is a bug in that tool, not a
    // reason for the watcher to lose the rest of the turn.
    data = JSON.stringify({ type: name, error: 'unserialisable event payload' });
  }
  return `event: ${name}\ndata: ${data}\n\n`;
}
