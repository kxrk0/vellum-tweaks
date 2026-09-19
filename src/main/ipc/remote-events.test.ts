import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { SseFrames, RemoteTurn } from './remote-events';

/**
 * Reading a remote turn off the wire.
 *
 * `/remote <name> <task>` fires and forgets; `/remote-peek` then does two
 * fetches to read the newest chat's last assistant message. So the way to
 * find out what a remote runner did was to keep asking — and everything
 * between the dispatch and the answer, which is most of the turn, could
 * only be found by asking again.
 *
 * `GET /v1/events` streams it. These are the two pure halves of consuming
 * that: cutting the byte stream into frames, and folding the frames into
 * what a caller wants to be told.
 */

describe('SseFrames', () => {
  it('yields a frame only once its blank line has arrived', () => {
    const f = new SseFrames();
    expect(f.push('event: turn-started\ndata: {"type":"turn-started"}')).toEqual([]);
    expect(f.push('\n\n')).toEqual(['event: turn-started\ndata: {"type":"turn-started"}']);
  });

  it('cuts several frames out of one chunk', () => {
    const f = new SseFrames();
    const out = f.push('event: a\ndata: 1\n\nevent: b\ndata: 2\n\n');
    expect(out).toHaveLength(2);
  });

  /**
   * A frame split across TCP reads is the normal case on a slow link, and
   * the one a naive `split('\n\n')` gets wrong.
   */
  it('reassembles a frame split across chunks', () => {
    const f = new SseFrames();
    expect(f.push('event: text-de')).toEqual([]);
    expect(f.push('lta\ndata: {"type":"text-delta","text":"hi"}')).toEqual([]);
    const out = f.push('\n\nevent: turn-end\ndata: {}\n\n');
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('"text":"hi"');
  });

  it('drops comment frames, which is all a heartbeat is', () => {
    const f = new SseFrames();
    expect(f.push(': keep-alive\n\n')).toEqual([]);
    expect(f.push('event: x\ndata: 1\n\n')).toHaveLength(1);
  });
});

describe('RemoteTurn', () => {
  const feed = (turn: RemoteTurn, type: string, extra: Record<string, unknown> = {}): void => {
    turn.take(`event: ${type}\ndata: ${JSON.stringify({ type, ...extra })}\n\n`);
  };

  it('collects the answer out of the deltas', () => {
    const t = new RemoteTurn();
    feed(t, 'text-delta', { text: 'RE' });
    feed(t, 'text-delta', { text: 'ADY' });
    expect(t.outcome().text).toBe('READY');
  });

  /**
   * The event carries its prose under `text` on this harness and `delta` on
   * an older one. Reading only one of them returned an empty answer for a
   * turn that had plainly spoken, which is worse than saying nothing.
   */
  it('reads prose under either field name', () => {
    const t = new RemoteTurn();
    feed(t, 'text-delta', { text: 'a' });
    feed(t, 'text-delta', { delta: 'b' });
    expect(t.outcome().text).toBe('ab');
  });

  it('is not done until the turn ends', () => {
    const t = new RemoteTurn();
    feed(t, 'turn-started');
    feed(t, 'text-delta', { text: 'x' });
    expect(t.outcome().done).toBe(false);
    feed(t, 'turn-end');
    expect(t.outcome().done).toBe(true);
  });

  /** What the watcher reports while it waits: which tools ran. */
  it('names the tools it saw run, in order, without repeating a name', () => {
    const t = new RemoteTurn();
    feed(t, 'tool-execute-start', { name: 'read_file' });
    feed(t, 'tool-execute-start', { name: 'read_file' });
    feed(t, 'tool-execute-start', { name: 'execute_command' });
    expect(t.outcome().tools).toEqual(['read_file', 'execute_command']);
  });

  it('carries a turn that ended in error, and ends the wait', () => {
    const t = new RemoteTurn();
    feed(t, 'text-delta', { text: 'partial' });
    feed(t, 'error', { message: 'provider refused' });
    const out = t.outcome();
    expect(out.error).toBe('provider refused');
    expect(out.done).toBe(true);
    expect(out.text).toBe('partial');
  });

  /**
   * The runner is another machine. A frame that is not JSON, or JSON that
   * is not an event, is skipped rather than allowed to end the watch — a
   * malformed frame says nothing about whether the turn is still running.
   */
  it('ignores a frame it cannot read', () => {
    const t = new RemoteTurn();
    t.take('event: text-delta\ndata: {not json\n\n');
    t.take('event: x\ndata: "a string"\n\n');
    feed(t, 'text-delta', { text: 'ok' });
    const out = t.outcome();
    expect(out.text).toBe('ok');
    expect(out.done).toBe(false);
  });

  /**
   * A stopped turn is not a failed one, and it is not a running one either.
   *
   * `Agent.abort()` emits `{ type: 'aborted' }` and nothing else is
   * guaranteed to follow — no `turn-end`, no `error`. A watcher that knew
   * only those two would sit there until its ten-minute bound after the
   * user had already stopped the work, which is the whole value of being
   * able to stop it.
   */
  it('ends the wait on an abort, and says it was stopped rather than failed', () => {
    const t = new RemoteTurn();
    feed(t, 'text-delta', { text: 'half an ans' });
    feed(t, 'aborted');
    const out = t.outcome();
    expect(out.done).toBe(true);
    expect(out.aborted).toBe(true);
    expect(out.error).toBeNull();
    expect(out.text).toBe('half an ans');
  });

  it('is not aborted when it simply ended', () => {
    const t = new RemoteTurn();
    feed(t, 'turn-end');
    expect(t.outcome().done).toBe(true);
    expect(t.outcome().aborted).toBe(false);
  });

  it('reports how many events it saw, so a silent turn is distinguishable', () => {
    const t = new RemoteTurn();
    expect(t.outcome().events).toBe(0);
    feed(t, 'turn-started');
    feed(t, 'token-usage', { inputTokens: 10 });
    expect(t.outcome().events).toBe(2);
  });
});

describe('the watch subscribes before it dispatches', () => {
  /**
   * A source gate, because the property is an ORDER and the thing it
   * protects against is a race that only shows up on a fast turn.
   *
   * SSE has no replay. A watcher that POSTs first and connects afterwards
   * misses everything that happened in between — and on a remote runner
   * answering in two seconds that can be the whole turn, leaving the caller
   * to conclude from an empty stream that nothing ran.
   */
  it('opens /v1/events before POSTing /v1/chat/send', () => {
    const src = readFileSync(path.join(__dirname, 'remote.ts'), 'utf-8');
    const handler = src.slice(src.indexOf('IPC.Remote.Watch'));
    expect(handler, 'no Remote.Watch handler in remote.ts').toBeTruthy();
    const subscribe = handler.indexOf('/v1/events');
    const dispatch = handler.indexOf('/v1/chat/send');
    expect(subscribe, 'the watch never opens the event stream').toBeGreaterThan(-1);
    expect(dispatch, 'the watch never dispatches').toBeGreaterThan(-1);
    expect(
      subscribe,
      'the watch dispatches before it subscribes, so a fast turn is missed'
    ).toBeLessThan(dispatch);
  });
});
