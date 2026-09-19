import { describe, it, expect, vi } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';

/**
 * A stream that never says anything has produced nothing to duplicate.
 *
 * The idle watchdog is armed before the first chunk, so it also fires on a
 * slow time-to-first-token — a queued free-tier OpenRouter route or a cold
 * Ollama Cloud model, which is what this install actually runs on. The branch
 * ended the run outright: no re-stream, no provider failover (the check sits
 * above it), and `runLoop` has nothing to continue from. The user resends the
 * message by hand and the whole prompt prefix plus history is billed again.
 *
 * Re-streaming an empty turn is exactly as safe as the pre-stream retry
 * `streamWithRetry` already performs. Once output HAS begun, today's
 * behaviour stands: a retry there would duplicate what the reader can see.
 */

/**
 * A stream that yields nothing and ends when the turn's signal aborts.
 *
 * Written as a manual iterator rather than an async generator: a generator
 * with no `yield` is what this has to be, and it is also what `require-yield`
 * exists to catch. The shape here says the same thing without the exception.
 */
function silentStream(req: StreamRequest): AsyncIterable<StreamChunk> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
      return {
        next: () =>
          new Promise<IteratorResult<StreamChunk>>((_resolve, reject) => {
            const signal = (req as unknown as { signal?: AbortSignal }).signal;
            const fail = (): void =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            if (signal?.aborted) return fail();
            signal?.addEventListener('abort', fail, { once: true });
          }),
      };
    },
  };
}

const answer = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'here is the answer' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

function provider(plan: Array<'silent' | 'answer'>): Provider & { calls: number } {
  let i = 0;
  const p = {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream(req: StreamRequest) {
      const what = plan[i++] ?? 'answer';
      p.calls = i;
      if (what === 'silent') return silentStream(req);
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of answer) yield c;
        },
      };
    },
    calls: 0,
  } as unknown as Provider & { calls: number };
  return p;
}

function agentOver(p: Provider): { agent: Agent; events: AgentEvent[] } {
  const agent = new Agent({
    provider: p,
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [],
    workspace: { getRoot: () => null, resolvePath: (x: string) => x, getAllFiles: async () => [] } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return { agent, events };
}

async function runPastTheWatchdog(run: Promise<unknown>): Promise<void> {
  // Two idle windows plus slack — each advance flushes the microtasks the
  // re-stream needs.
  for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(60_000);
  await run;
}

describe('a stream that idles before saying anything', () => {
  it('re-streams instead of ending the run', async () => {
    vi.useFakeTimers();
    try {
      const p = provider(['silent', 'answer']);
      const { agent, events } = agentOver(p);
      await runPastTheWatchdog(agent.sendMessage('hello'));

      expect(p.calls).toBe(2);
      expect(events.some((e) => e.type === 'error')).toBe(false);
      const last = agent.getHistory().at(-1);
      expect(JSON.stringify(last)).toContain('here is the answer');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up once, loudly, when the retry is silent too', async () => {
    vi.useFakeTimers();
    try {
      const p = provider(['silent', 'silent']);
      const { agent, events } = agentOver(p);
      await runPastTheWatchdog(agent.sendMessage('hello'));

      expect(p.calls).toBe(2);
      const err = events.find((e) => e.type === 'error') as { message?: string } | undefined;
      expect(err?.message).toMatch(/stopped responding/i);
    } finally {
      vi.useRealTimers();
    }
  });
});
