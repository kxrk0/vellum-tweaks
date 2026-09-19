import { describe, it, expect } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk } from '../providers/types';

/**
 * The leak strip, on the path the user is actually on.
 *
 * `tool-arg-leak.test.ts` has ten assertions and every one of them calls
 * `stripToolArgLeak`, which production does not: `agent.ts` imported only the
 * FINDER and wrote the removal itself, `joined.slice(0, joined.length -
 * leak.length)`. Measured before this test existed — break the tested strip
 * and the suite goes red; break the production strip and all of `src/main/agent`
 * stays green while the reader sees a screenful of JSON.
 *
 * So this drives a real Agent over a stub provider and asserts on what the
 * transcript and the history end up holding. The two implementations are one
 * now, but a test that reaches the wire is what keeps them that way.
 */

const LEAK = '{"path":"index.html","start_line":1,"end_line":200}';

function leakingProvider(): Provider {
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream() {
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          const chunks = [
            { type: 'message-start' },
            { type: 'text-delta', text: 'Edited index.html.\n' },
            { type: 'text-delta', text: LEAK },
            {
              type: 'message-stop',
              stopReason: 'end_turn',
              usage: { inputTokens: 1, outputTokens: 1 },
            },
          ] as unknown as StreamChunk[];
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

function agentOver(p: Provider): { agent: Agent; events: AgentEvent[] } {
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
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return { agent, events };
}

describe('a tool call the model typed instead of making', () => {
  it('does not reach the history, where it would be re-sent every turn', async () => {
    const { agent } = agentOver(leakingProvider());
    await agent.sendMessage('write the page');

    const history = JSON.stringify(agent.getHistory());
    expect(history).toContain('Edited index.html.');
    expect(history).not.toContain('start_line');
  });

  it('is taken back off the screen too, not only out of the history', async () => {
    const { agent, events } = agentOver(leakingProvider());
    await agent.sendMessage('write the page');

    // The text already streamed; the transcript is corrected by replacing the
    // tail it ends with. The tail carries the separator the leak sat behind —
    // removing the object and leaving its blank line is a visible hole.
    const replace = events.find(
      (e) => e.type === 'text-replace-tail'
    ) as { find?: string; replace?: string } | undefined;
    expect(replace?.find).toBe('\n' + LEAK);
    expect(replace?.replace).toBe('');
  });

  it('leaves a turn with no leak in it alone', async () => {
    const clean = {
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      stream() {
        return {
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            const chunks = [
              { type: 'message-start' },
              { type: 'text-delta', text: 'Edited index.html.' },
              {
                type: 'message-stop',
                stopReason: 'end_turn',
                usage: { inputTokens: 1, outputTokens: 1 },
              },
            ] as unknown as StreamChunk[];
            for (const c of chunks) yield c;
          },
        };
      },
    } as unknown as Provider;

    const { agent, events } = agentOver(clean);
    await agent.sendMessage('write the page');

    expect(JSON.stringify(agent.getHistory())).toContain('Edited index.html.');
    expect(events.some((e) => e.type === 'text-replace-tail')).toBe(false);
  });
});
