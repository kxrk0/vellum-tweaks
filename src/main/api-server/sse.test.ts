import { describe, it, expect } from 'vitest';
import { sseChunk, SSE_HEADERS, SSE_HEARTBEAT } from './sse';

/**
 * Watching a remote turn.
 *
 * `vellum serve` can be given work — `/remote <name> <task>` POSTs
 * `/v1/chat/send` and gets a 202 — and until now there was no way to see
 * what happened next. `/remote-peek` polls `/v1/chats` for the newest
 * assistant message, so a caller could learn that a turn had ENDED and
 * nothing about it while it ran: not which tool, not a failure, not whether
 * it was still thinking.
 *
 * Server-Sent Events are the shape that fits: one long-lived GET, text over
 * the same loopback socket and the same bearer token, and a client that
 * reconnects by asking again. The payload is the harness's own `AgentEvent`,
 * not a new DTO — that type is already hand-mirrored in three places and a
 * fourth spelling of it would be the drift this repo keeps paying for.
 */

describe('the SSE wire format', () => {
  it('names the event and carries the whole payload as one JSON line', () => {
    const out = sseChunk({ type: 'text-delta', delta: 'hi' });
    expect(out).toBe('event: text-delta\ndata: {"type":"text-delta","delta":"hi"}\n\n');
  });

  /**
   * A newline inside a payload would end the SSE frame early and the rest
   * would arrive as a nameless event. JSON.stringify escapes them, which is
   * exactly why the payload is serialised whole rather than field by field.
   */
  it('survives a payload with newlines in it', () => {
    const out = sseChunk({ type: 'text-delta', delta: 'one\ntwo\n\nthree' });
    expect(out.split('\n\n')).toHaveLength(2);
    const data = out.split('\n').find((l) => l.startsWith('data: '))!.slice(6);
    expect(JSON.parse(data).delta).toBe('one\ntwo\n\nthree');
  });

  it('falls back to a named event when the payload has no type', () => {
    expect(sseChunk({ delta: 'x' } as never)).toMatch(/^event: message\n/);
  });

  /**
   * An event whose payload cannot be serialised must not take the stream
   * down — a circular reference in a tool result is a bug in that tool, not
   * a reason for the watcher to lose the rest of the turn.
   */
  it('reports an unserialisable payload instead of throwing', () => {
    const circular: Record<string, unknown> = { type: 'tool-use-start' };
    circular['self'] = circular;
    const out = sseChunk(circular as never);
    expect(out).toContain('event: tool-use-start');
    expect(out).toMatch(/data: \{.*unserialisable.*\}/);
    expect(() => JSON.parse(out.split('\n')[1]!.slice(6))).not.toThrow();
  });

  it('declares a stream that proxies and browsers will not buffer or cache', () => {
    expect(SSE_HEADERS['Content-Type']).toBe('text/event-stream');
    expect(SSE_HEADERS['Cache-Control']).toContain('no-cache');
    expect(SSE_HEADERS['Connection']).toBe('keep-alive');
    // nginx and friends buffer an event stream into uselessness by default.
    expect(SSE_HEADERS['X-Accel-Buffering']).toBe('no');
  });

  it('has a heartbeat that is a comment, so no client reads it as an event', () => {
    expect(SSE_HEARTBEAT.startsWith(':')).toBe(true);
    expect(SSE_HEARTBEAT.endsWith('\n\n')).toBe(true);
  });
});
