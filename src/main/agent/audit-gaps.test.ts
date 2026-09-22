import { describe, it, expect, vi } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';
import type { AuditLLMRequest } from '../../shared/types';
import { LocalOnlyError } from '../privacy/egress-gate';

/**
 * The request log has one writer with two branches, and the failures a user
 * actually meets leave through neither.
 *
 * `LLMAuditLog` says it records every outbound LLM request, and everything
 * downstream believes it: `SpendManager.computeUsage` sums its rows, and
 * `digestRequests` ranks models by failure RATE — "the one you use most is
 * the one you already trust, so the one failing is the one worth seeing".
 * `errorShape` was added the day before this so a failure could say WHAT it
 * was rather than only that something went wrong.
 *
 * `streamTurn` records on exactly two of its eight exits: the end of a
 * successful turn, and the provider-error catch. The four exits in between
 * are requests that WENT OUT and did not complete —
 *
 *   stream-loop       the model streamed the same passage three times over;
 *                     the run is killed and the user is told to switch model
 *   stream-idle       nothing arrived for two minutes, twice; same
 *   silent-retry      the first of those two, before the re-stream
 *   mid-stream-drop   the connection died after visible output
 *
 * — and every one of them wrote nothing at all. So the two failures with no
 * HTTP status, no provider message and no trace anywhere else in the system
 * were also the two the log could not see: a model that stalls on every turn
 * reads as a 0% failure rate, which is not a gap in the evidence but the
 * opposite of it.
 *
 * A user's own Stop key is deliberately NOT one of these. The request went
 * out, but nothing failed, and putting it in a model's failure rate would be
 * the same lie pointing the other way.
 */

/** A stream that yields nothing and ends when the turn's signal aborts. */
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

const PASSAGE =
  'Let me check whether python3 exists first, then try npm http-server instead; ' +
  'Node may be installed, so I will run node -v and see what happens. ';

const answer = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'here is the answer' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 7, outputTokens: 3 } },
] as unknown as StreamChunk[];

/** An answer whose prompt was mostly served from cache, and partly written. */
const cachedAnswer = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'from cache' },
  {
    type: 'message-stop',
    stopReason: 'end_turn',
    usage: { inputTokens: 41_200, outputTokens: 3, cacheReadTokens: 40_000, cacheWriteTokens: 1_000 },
  },
] as unknown as StreamChunk[];

type Plan = 'silent' | 'answer' | 'loop' | 'drop' | 'local-only' | 'cached';

function provider(plan: Plan[]): Provider & { calls: number } {
  let i = 0;
  const p = {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream(req: StreamRequest) {
      const what = plan[i++] ?? 'answer';
      p.calls = i;
      if (what === 'silent') return silentStream(req);
      if (what === 'cached') return (async function* () { yield* cachedAnswer; })();
      if (what === 'loop') {
        return {
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            // Anthropic reports the prompt on message-start, which is the
            // whole point here: a runaway is billed for the prefix it read
            // and never reaches a message-stop to report anything else.
            yield {
              type: 'message-start',
              usage: { inputTokens: 4096 },
            } as unknown as StreamChunk;
            // The detector needs the tail to come round several times; a live
            // runaway sends it forever, so 400 is only a bound on the test.
            for (let n = 0; n < 400; n++) {
              yield { type: 'text-delta', text: PASSAGE } as unknown as StreamChunk;
            }
          },
        };
      }
      if (what === 'local-only') {
        // Exactly what an SDK hands back when the egress gate refuses: a
        // generic connection error whose `cause` is the real one. Measured
        // live — `vellum task` with local-only on printed
        // `Ollama Cloud (gpt-oss:120b): Connection error.`
        return {
          // eslint-disable-next-line require-yield
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            throw Object.assign(new Error('Connection error.'), {
              cause: new LocalOnlyError('ollama.com'),
            });
          },
        };
      }
      if (what === 'drop') {
        return {
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            yield { type: 'message-start' } as unknown as StreamChunk;
            yield { type: 'text-delta', text: 'half an ans' } as unknown as StreamChunk;
            throw new Error('socket hang up');
          },
        };
      }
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

/** Just enough of the log to read back what was written. */
function auditStub(): { rows: AuditLLMRequest[]; log: unknown } {
  const rows: AuditLLMRequest[] = [];
  return {
    rows,
    log: {
      record: async (r: Omit<AuditLLMRequest, 'id'>) => {
        const full = { id: String(rows.length), ...r } as AuditLLMRequest;
        rows.push(full);
        return full;
      },
    },
  };
}

function agentOver(p: Provider, log: unknown): { agent: Agent; events: AgentEvent[] } {
  const agent = new Agent({
    provider: p,
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [],
    workspace: {
      getRoot: () => null,
      resolvePath: (x: string) => x,
      getAllFiles: async () => [],
    } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    auditLog: log as never,
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return { agent, events };
}

async function runPastTheWatchdog(run: Promise<unknown>): Promise<void> {
  for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(60_000);
  await run;
}

describe('the request log and the failures a user actually meets', () => {
  it('records a stall, and says which one it was', async () => {
    vi.useFakeTimers();
    try {
      const { rows, log } = auditStub();
      const { agent, events } = agentOver(provider(['silent', 'silent']), log);
      await runPastTheWatchdog(agent.sendMessage('hello'));

      expect((events.find((e) => e.type === 'error') as { message?: string })?.message).toMatch(
        /stopped responding/i
      );
      // Two requests went out, so two rows. The first is the attempt the
      // harness recovered from; the second is the one that ended the run.
      expect(rows.map((r) => r.status)).toEqual(['error', 'error']);
      expect(rows.map((r) => r.errorKind)).toEqual(['silent-retry', 'stream-idle']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the recovered attempt apart from the success that followed it', async () => {
    vi.useFakeTimers();
    try {
      const { rows, log } = auditStub();
      const { agent } = agentOver(provider(['silent', 'answer']), log);
      await runPastTheWatchdog(agent.sendMessage('hello'));

      expect(rows.map((r) => r.status)).toEqual(['error', 'success']);
      expect(rows[0]?.errorKind).toBe('silent-retry');
      expect(rows[1]?.inputTokens).toBe(7);
    } finally {
      vi.useRealTimers();
    }
  });

  it('records a model that repeated itself, with what the stream did cost', async () => {
    const { rows, log } = auditStub();
    const { agent, events } = agentOver(provider(['loop']), log);
    await agent.sendMessage('hello');

    expect((events.find((e) => e.type === 'error') as { message?: string })?.message).toMatch(
      /repeating itself/i
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('error');
    expect(rows[0]?.errorKind).toBe('stream-loop');
    // The turn produced text, so it has a time-to-first-token, and the
    // provider reported the prompt it read. The old error branch dropped
    // every measurement it had — so a runaway stream cost 4,096 real input
    // tokens and `SpendManager.computeUsage` counted none of them.
    expect(rows[0]?.ttftMs).toBeTypeOf('number');
    expect(rows[0]?.inputTokens).toBe(4096);
  });

  it('still writes exactly one row for an ordinary turn', async () => {
    const { rows, log } = auditStub();
    const { agent } = agentOver(provider(['answer']), log);
    await agent.sendMessage('hello');

    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('success');
    expect(rows[0]?.errorKind).toBeUndefined();
    expect(rows[0]?.outputTokens).toBe(3);
  });

  it('carries both cache counters, because one of them is the bill', async () => {
    // A cache WRITE is billed at 1.25x input where a read is 0.1x, so a
    // session that rebuilds its prefix every turn costs twelve times one that
    // reuses it. The adapter had reported the number since caching was added
    // and nothing read it.
    const { rows, log } = auditStub();
    const { agent } = agentOver(provider(['cached']), log);
    await agent.sendMessage('hello');

    expect(rows).toHaveLength(1);
    expect(rows[0]?.inputTokens).toBe(41_200);
    expect(rows[0]?.cacheReadTokens).toBe(40_000);
    expect(rows[0]?.cacheWriteTokens).toBe(1_000);
  });

  it('leaves both out when the provider mentioned neither', async () => {
    const { rows, log } = auditStub();
    const { agent } = agentOver(provider(['answer']), log);
    await agent.sendMessage('hello');

    expect(rows[0]?.cacheReadTokens).toBeUndefined();
    expect(rows[0]?.cacheWriteTokens).toBeUndefined();
  });

  it('records a connection that died after visible output, and what said so', async () => {
    const { rows, log } = auditStub();
    const { agent } = agentOver(provider(['drop', 'answer']), log);
    await agent.sendMessage('hello');

    // The nudge recovers the turn; the dropped request still failed, and it
    // is the one exit here that HAS a provider message to shape.
    expect(rows.map((r) => r.status)).toEqual(['error', 'success']);
    expect(rows[0]?.errorKind).toBe('mid-stream-drop');
    expect(rows[0]?.errorShape).toMatch(/socket hang up/i);
  });

  it('leaves a user’s own Stop out of the model’s failure rate', async () => {
    vi.useFakeTimers();
    try {
      const { rows, log } = auditStub();
      const { agent } = agentOver(provider(['silent']), log);
      const run = agent.sendMessage('hello');
      await vi.advanceTimersByTimeAsync(10);
      agent.abort();
      await vi.advanceTimersByTimeAsync(10);
      await run;

      // The request went out and was billed, but nothing FAILED. A row here
      // would put the Stop key into the model's failure rate.
      expect(rows).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * Local-only mode is the user's own switch, and the request never left the
 * machine — so "Connection error." is not merely unhelpful, it names the
 * wrong party. Measured live: `vellum task` with local-only on printed
 * `Ollama Cloud (gpt-oss:120b): Connection error.` while the audit row, which
 * unwraps `cause`, already carried `Local-only mode is on. Outbound request to
 * <value> was blocked.` The log knew; the banner did not.
 *
 * `local-only` is the kind `AuditLLMRequest.errorKind` names in its own
 * comment — "e.g. 'rate-limit', 'local-only', 'auth'" — and nothing had ever
 * written it.
 */
describe('a request the machine itself refused', () => {
  it('says so, instead of blaming the provider', async () => {
    const { rows, log } = auditStub();
    const { agent, events } = agentOver(provider(['local-only']), log);
    await agent.sendMessage('hello');

    const err = events.find((e) => e.type === 'error') as { message?: string };
    expect(err?.message).toMatch(/local-only/i);
    expect(err?.message).toContain('ollama.com');
    expect(err?.message).not.toMatch(/Connection error/);
    expect(rows[0]?.errorKind).toBe('local-only');
  });

  it('finds it however deep the SDK wrapped it', async () => {
    const nested = {
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream() {
        return {
          // eslint-disable-next-line require-yield
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            throw Object.assign(new Error('fetch failed'), {
              cause: Object.assign(new Error('Connection error.'), {
                cause: new LocalOnlyError('api.anthropic.com'),
              }),
            });
          },
        };
      },
    } as unknown as Provider;

    const { rows, log } = auditStub();
    const { agent, events } = agentOver(nested, log);
    await agent.sendMessage('hello');

    expect((events.find((e) => e.type === 'error') as { message?: string })?.message).toContain(
      'api.anthropic.com'
    );
    expect(rows[0]?.errorKind).toBe('local-only');
  });
});
