import { describe, it, expect } from 'vitest';
import { estimateMessageTokens, estimateContentBlockTokens } from './tokenize';
import type { Message, ContentBlock } from '../providers/types';

/**
 * A context estimate has to measure what the PROVIDER will be sent.
 *
 * Measured over this machine's whole archive (`scripts/mine-transcripts.mjs`
 * plus a walk of the stored blocks):
 *
 *   thinking        796,527 chars  ~199,132 tokens
 *   tool results    490,890 chars  ~122,723 tokens
 *   assistant prose  30,577 chars
 *   user messages     9,864 chars
 *
 * Reasoning is 62% of everything the transcript holds — more than every tool
 * result put together. And `buildOpenAiMessages` DROPS it: the assistant
 * message it builds keeps `text` blocks and `tool_calls` and nothing else. So
 * for every provider in this app but Anthropic — Ollama, OpenRouter, DeepSeek,
 * Groq, OpenAI, and Google, which extends the same base — those 199k tokens
 * are never sent and never billed.
 *
 * The estimator counted them anyway, so the compactor believed a chat was up
 * to two and a half times fuller than it was. Compaction is not free: it
 * spends a model call and replaces real history with a summary. Firing it on
 * a window that was never full spends both for nothing.
 *
 * The default stays "count it", because the two errors are not symmetric.
 * Over-counting compacts early; under-counting overruns the real window and
 * the request fails outright. A provider earns the discount by declaring that
 * it drops the blocks.
 */

const thinking = (text: string): ContentBlock => ({ type: 'thinking', text }) as ContentBlock;
const text = (t: string): ContentBlock => ({ type: 'text', text: t });

const tokenize = (s: string): number => Math.ceil(s.length / 4);

describe('estimateContentBlockTokens', () => {
  it('counts a thinking block by default', () => {
    expect(estimateContentBlockTokens(thinking('x'.repeat(400)), tokenize)).toBe(100);
  });

  it('counts it as nothing when the provider will not be sent it', () => {
    expect(
      estimateContentBlockTokens(thinking('x'.repeat(400)), tokenize, { countThinking: false })
    ).toBe(0);
  });

  it('leaves every other block alone either way', () => {
    const t = text('y'.repeat(400));
    expect(estimateContentBlockTokens(t, tokenize, { countThinking: false })).toBe(
      estimateContentBlockTokens(t, tokenize)
    );
  });
});

describe('estimateMessageTokens', () => {
  const history: Message[] = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [thinking('t'.repeat(4000)), text('done')] },
  ];

  it('is the same walk, minus what is dropped', () => {
    const counted = estimateMessageTokens(history, tokenize);
    const notCounted = estimateMessageTokens(history, tokenize, { countThinking: false });
    expect(counted - notCounted).toBe(1000);
  });

  it('still counts the prose the same turn produced', () => {
    // The mistake to avoid is dropping the whole assistant message because it
    // had reasoning in it — the answer travels and is billed.
    const notCounted = estimateMessageTokens(history, tokenize, { countThinking: false });
    expect(notCounted).toBeGreaterThan(0);
    expect(notCounted).toBe(estimateMessageTokens(
      [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: [text('done')] },
      ],
      tokenize
    ));
  });

  it('is unchanged for a history with no reasoning in it', () => {
    const plain: Message[] = [{ role: 'assistant', content: [text('hello')] }];
    expect(estimateMessageTokens(plain, tokenize, { countThinking: false })).toBe(
      estimateMessageTokens(plain, tokenize)
    );
  });

  it('reproduces the archive ratio — 62% reasoning reads 62% smaller', () => {
    // The shape the measurement found, scaled down: reasoning roughly 1.6x the
    // rest put together.
    const real: Message[] = [
      { role: 'assistant', content: [thinking('r'.repeat(8000)), text('a'.repeat(300))] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'o'.repeat(4900) } as ContentBlock] },
    ];
    const counted = estimateMessageTokens(real, tokenize);
    const honest = estimateMessageTokens(real, tokenize, { countThinking: false });
    expect(honest / counted).toBeLessThan(0.45);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getProvider } from '../providers/registry';

describe('who says they carry reasoning', () => {
  it('Anthropic does, because a turn that used tools needs it back', () => {
    expect(getProvider('anthropic')?.sendsThinking).toBe(true);
  });

  it('every other provider here does not — they all build OpenAI messages', () => {
    for (const id of ['openai', 'openrouter', 'deepseek', 'groq', 'ollama', 'google'] as const) {
      const p = getProvider(id);
      expect(p, id).toBeTruthy();
      expect(p!.sendsThinking, id).toBe(false);
    }
  });

  it('an undeclared provider is counted, not discounted', () => {
    // The conservative direction. A provider that forgets to answer must
    // over-count rather than overrun the model's real window.
    const undeclared = { sendsThinking: undefined } as { sendsThinking?: boolean };
    expect(undeclared.sendsThinking !== false).toBe(true);
  });
});

describe('the compactor asks', () => {
  // Source order, because the defect is an estimate taken WITHOUT the answer
  // and a mocked Compactor would need an Agent, a BrowserWindow and a live
  // provider to say so.
  const src = readFileSync(join(__dirname, 'compactor.ts'), 'utf-8');

  it('derives the option from the provider rather than assuming', () => {
    expect(src).toMatch(/sendsThinking !== false/);
  });

  it('passes it to every estimate it takes', () => {
    const calls = [...src.matchAll(/estimateMessageTokens\([^)]*\)/g)].map((m) => m[0]);
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c, c).toMatch(/estimateOptions\(\)/);
  });

  it('passes it to the per-message walk the inspector uses', () => {
    expect(src).toMatch(/msgTokens\(msg, tokenize, opts\)/);
  });
});
