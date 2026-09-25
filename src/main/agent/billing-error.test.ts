import { describe, it, expect } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import { classifyProviderError, formatProviderError } from './provider-error';
import type { Provider, StreamChunk } from '../providers/types';

/**
 * An account that cannot pay is not a moment to wait out.
 *
 * The installed app ran 385 of its last 394 requests on deepseek-flash, and
 * that account is empty: DeepSeek answers 402 "Insufficient Balance". The
 * turn used to end in the raw SDK line, with Retry as the one action — the
 * one thing certain to fail the same way — and no failover, because only
 * transient errors were allowed to fail over.
 */

const outOfCredit = () =>
  Object.assign(new Error('402 Insufficient Balance'), { status: 402, error: { message: 'Insufficient Balance' } });

const answer = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'answered by the fallback' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

function provider(id: string, behaviour: 'broke' | 'answer'): Provider & { calls: number } {
  const p = {
    id,
    displayName: id === 'deepseek' ? 'DeepSeek' : 'Fallback',
    models: [],
    stream() {
      p.calls++;
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          if (behaviour === 'broke') throw outOfCredit();
          for (const c of answer) yield c;
        },
      };
    },
    calls: 0,
  } as unknown as Provider & { calls: number };
  return p;
}

function agentOver(p: Provider, failover?: Provider): { agent: Agent; events: AgentEvent[] } {
  const agent = new Agent({
    provider: p,
    apiKey: 'test',
    model: 'deepseek-flash',
    mode: MODES.agent,
    tools: [],
    workspace: { getRoot: () => null, resolvePath: (x: string) => x, getAllFiles: async () => [] } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    ...(failover ? { failover: async () => ({ provider: failover, apiKey: 'k', model: 'fallback-model' }) } : {}),
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return { agent, events };
}

describe('a turn the account cannot pay for', () => {
  it('is not retried, and says what to do instead of "wait"', async () => {
    const p = provider('deepseek', 'broke');
    const { agent, events } = agentOver(p);
    await agent.sendMessage('hello');

    expect(p.calls, 'three backoffs against an empty account').toBe(1);
    const err = events.find((e) => e.type === 'error') as Extract<AgentEvent, { type: 'error' }> | undefined;
    expect(err?.errorKind).toBe('billing');
    // Whose account, so the chat can say it in the reader's language.
    expect(err?.provider).toBe('DeepSeek');
    expect(err?.message).toContain('no credit or quota left');
    expect(err?.message).toContain('switch to another model');
    // The provider's own words stay, one line down, for the specifics.
    expect(err?.message).toContain('Insufficient Balance');
  });

  it('fails over when a fallback is configured', async () => {
    const broke = provider('deepseek', 'broke');
    const fallback = provider('openrouter', 'answer');
    const { agent, events } = agentOver(broke, fallback);
    await agent.sendMessage('hello');

    expect(events.some((e) => e.type === 'failover')).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(JSON.stringify(agent.getHistory().at(-1))).toContain('answered by the fallback');
  });
});

describe('classifyProviderError / formatProviderError', () => {
  it('names an empty account billing, before it could read as a rate limit', () => {
    const quota = Object.assign(new Error("429 you've reached your weekly usage limit"), { status: 429 });
    expect(classifyProviderError(quota)).toBe('billing');
    expect(formatProviderError(quota, 'Ollama Cloud', 'gpt-oss:120b')).not.toContain('Wait a moment');
    expect(classifyProviderError(outOfCredit())).toBe('billing');
  });

  it('leaves an ordinary rate limit as one', () => {
    const rate = Object.assign(new Error('429 Rate limit reached'), { status: 429 });
    expect(classifyProviderError(rate)).toBe('rate-limit');
    expect(formatProviderError(rate, 'Groq', 'm')).toContain('Wait a moment');
  });
});
