import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { useChat, type Turn } from '@/stores/chat';

/**
 * What a streamed chunk costs a long conversation's height bookkeeping.
 *
 * `estimateTurnHeight` reads a turn's height off its CONTENT — it splits every
 * markdown block line by line. That is the right price to pay once for a turn
 * nobody has seen; it is the wrong price to pay for all of them, on every
 * frame of a stream.
 *
 * The virtualizer rebuilds its whole measurement array whenever
 * `getMeasurementOptions` changes, and `getItemKey` is one of that memo's
 * dependencies (virtual-core 3.14 index.js:409-441). A `getItemKey` written
 * inline in the options object is a NEW function on every render, so the memo
 * missed every time; with nothing pending the rebuild starts at index 0
 * (`min` = 0, :478) and calls `estimateSize` for every turn whose real height
 * the virtualizer does not yet hold — which, in a long history, is nearly all
 * of them. The reducer replaces `turns` on every delta, so that was once per
 * chunk.
 *
 * Scans are counted by mocking the module ChatTimeline imports, so nothing is
 * instrumented in the component itself.
 */

let scans = 0;

vi.mock('./turn-height', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./turn-height')>();
  return {
    ...actual,
    estimateTurnHeight: (...args: Parameters<typeof actual.estimateTurnHeight>) => {
      scans++;
      return actual.estimateTurnHeight(...args);
    },
  };
});

const { ChatTimeline } = await import('../ChatTimeline');

const HISTORY = 200;

const para = (n: number): string =>
  Array.from(
    { length: n },
    (_, i) =>
      `Paragraf ${i + 1}: bu satır ölçüm için yazıldı ve gerçek bir cevabın uzunluğunu ` +
      `taklit ediyor, çünkü tahmin maliyeti ancak gerçek metin üzerinde görünür.`
  ).join('\n\n');

function history(): Turn[] {
  const out: Turn[] = [];
  for (let i = 0; i < HISTORY; i++) {
    if (i % 2 === 0) {
      out.push({ kind: 'user', turn: { id: `u${i}`, text: `Soru ${i}: ${para(1)}`, ts: 0 } });
    } else {
      const text = para(4);
      out.push({
        kind: 'assistant',
        turn: {
          id: `a${i}`,
          thinking: '',
          text,
          toolCallIds: [],
          body: [{ kind: 'text', text }],
          streaming: false,
        },
      });
    }
  }
  return out;
}

/** What the reducer does with a text delta: a new array, a new last turn. */
function streamChunk(chunk: string): void {
  act(() => {
    useChat.setState((s) => {
      const turns = s.turns.slice();
      const last = turns[turns.length - 1];
      if (last?.kind !== 'assistant') return {};
      const text = last.turn.text + chunk;
      turns[turns.length - 1] = {
        kind: 'assistant',
        turn: { ...last.turn, text, body: [{ kind: 'text', text }] },
      };
      return { turns };
    });
  });
}

// jsdom has no layout, so it ships no ResizeObserver. Both the timeline's own
// gutter probe and the virtualizer's measurement path construct one; a stub
// that never fires is right here, because a run with no measurements is the
// worst case for the estimator and the one being counted.
class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  cleanup();
  scans = 0;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = NoopResizeObserver;
  (window as unknown as { api: Record<string, unknown> }).api = {
    diff: { onRequest: () => () => {}, onResolved: () => () => {} },
    memory: { onSuggestion: () => () => {} },
    lsp: { onDiagnostics: () => () => {} },
  };
  const turns = history();
  turns.push({
    kind: 'assistant',
    turn: { id: 'live', thinking: '', text: '', toolCallIds: [], body: [], streaming: true },
  });
  useChat.setState({ turns, mode: 'agent' });
});

describe('ChatTimeline height estimates', () => {
  it('a streamed chunk does not rescan the whole history', () => {
    render(<ChatTimeline />);
    scans = 0;

    const CHUNKS = 10;
    for (let i = 0; i < CHUNKS; i++) streamChunk(`parça ${i} `);

    // One chunk must not cost a pass over every turn in the conversation.
    // Before the fix this was CHUNKS × (HISTORY + 1) — every turn, every frame.
    expect(scans).toBeLessThan(HISTORY);
  });

  it('estimates a turn it has never seen exactly once', () => {
    render(<ChatTimeline />);
    // The first pass has to price the list; it may not price it again while
    // nothing about the list has changed.
    const first = scans;
    expect(first).toBeGreaterThan(0);
    scans = 0;
    act(() => {
      useChat.setState({ mode: 'plan' });
    });
    expect(scans).toBe(0);
  });
});
