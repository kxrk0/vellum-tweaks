// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { estimateTurnHeight } from './turn-height';
import type { Turn } from '@/stores/chat';

/**
 * The numbers below are the heights the real renderer produced for these exact
 * shapes, read off the running app (80-turn fixture, 720px chat column):
 * a user line 79px, and assistant turns of 101 / 241 / 662 / 1369px. The
 * estimator does not have to hit them — it has to stop being wrong by
 * multiples, which is what a flat 200px guess was.
 */

const para = (n: number): string =>
  Array.from({ length: n }, (_, i) =>
    `Paragraf ${i + 1}: bu satır ölçüm için yazıldı ve gerçek bir cevabın uzunluğunu taklit ediyor, ` +
    `çünkü sanal listenin tahmin hatası ancak gerçek yüksekliklerle ortaya çıkar.`
  ).join('\n\n');

const code = (n: number): string =>
  '```ts\n' +
  Array.from({ length: n }, (_, i) => `export const value${i} = compute(${i}, { retries: 3 });`).join('\n') +
  '\n```';

function assistant(body: Turn extends { kind: 'assistant'; turn: infer A } ? A['body'] : never): Turn {
  return {
    kind: 'assistant',
    turn: { id: 'a', thinking: '', text: '', toolCallIds: [], body, streaming: false },
  };
}

/** Within 15% of what the renderer actually produced. */
function expectNear(actual: number, measured: number): void {
  expect(Math.abs(actual - measured) / measured).toBeLessThan(0.15);
}

describe('estimateTurnHeight', () => {
  it('matches a measured user line', () => {
    const turn: Turn = {
      kind: 'user',
      turn: { id: 'u', text: 'Adım 3: şu davranışı kontrol eder misin, kaydırma sırasında bir şey takılıyor gibi.', ts: 0 },
    };
    expectNear(estimateTurnHeight(turn), 79);
  });

  it('matches a measured one-word answer', () => {
    expectNear(
      estimateTurnHeight(assistant([
        { kind: 'thinking', text: 'Adım 0 için önce dosyayı okumam gerek.', startedAt: 0 },
        { kind: 'text', text: 'Tamam.' },
      ])),
      101
    );
  });

  it('matches a measured answer with one tool call', () => {
    expectNear(
      estimateTurnHeight(assistant([
        { kind: 'thinking', text: 'x', startedAt: 0 },
        { kind: 'tools', ids: ['tu_a'] },
        { kind: 'text', text: `## Adım 1\n\n${para(2)}` },
      ])),
      241
    );
  });

  it('matches a measured answer with a code block', () => {
    expectNear(
      estimateTurnHeight(assistant([
        { kind: 'thinking', text: 'x', startedAt: 0 },
        { kind: 'tools', ids: ['tu_a', 'tu_b'] },
        { kind: 'text', text: `## Adım 2\n\n${para(5)}\n\n${code(8)}` },
      ])),
      662
    );
  });

  it('matches a measured long answer', () => {
    expectNear(
      estimateTurnHeight(assistant([
        { kind: 'thinking', text: 'x', startedAt: 0 },
        { kind: 'tools', ids: ['tu_a', 'tu_b', 'tu_c'] },
        { kind: 'text', text: `## Adım 3\n\n${para(9)}\n\n${code(20)}\n\n${para(4)}` },
      ])),
      1369
    );
  });

  it('counts an unclosed fence — a code block still streaming in', () => {
    const open = estimateTurnHeight(assistant([{ kind: 'text', text: '```ts\nconst a = 1;\nconst b = 2;' }]));
    const closed = estimateTurnHeight(assistant([{ kind: 'text', text: '```ts\nconst a = 1;\nconst b = 2;\n```' }]));
    expect(open).toBe(closed);
  });

  it('falls back to the flat mirrors when a replayed turn has no body', () => {
    const turn: Turn = {
      kind: 'assistant',
      turn: { id: 'a', thinking: 'hm', text: para(2), toolCallIds: ['x'], body: [], streaming: false },
    };
    expect(estimateTurnHeight(turn)).toBeGreaterThan(150);
  });
});
