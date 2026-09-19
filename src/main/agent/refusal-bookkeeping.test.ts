import { describe, it, expect } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';

/**
 * A refusal is a result, and the loop's only brake reads results.
 *
 * Three rejections in `executeTool` returned before any of the bookkeeping:
 * unparseable arguments, arguments truncated mid-value, and the skill gate.
 * None of them emitted `tool-execute-start`/`-end`, so the announced row never
 * settled, and none pushed onto `recentResults`, so `tail3` stayed empty and
 * no stuck tier could ever fire on them.
 *
 * The shape that costs money: an OpenRouter or Ollama route emits
 * `write_to_file` arguments that `tryRepairJson` refuses, the loop rejects the
 * call, the model re-emits the same malformed call, forever. There is no
 * iteration cap by design — the only bound was the 60-minute wall clock.
 */

function idleProvider(): Provider {
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream(_req: StreamRequest) {
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          yield { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 0, outputTokens: 0 } };
        },
      };
    },
  } as unknown as Provider;
}

function agentWithNoTools(): { agent: Agent; events: AgentEvent[] } {
  const agent = new Agent({
    provider: idleProvider(),
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [],
    workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return { agent, events };
}

type ToolUse = { id: string; name: string; input: Record<string, unknown> };
function exec(agent: Agent, tu: ToolUse): Promise<{ content: string; isError?: boolean }> {
  return (
    agent as unknown as { executeTool(t: ToolUse): Promise<{ content: string; isError?: boolean }> }
  ).executeTool(tu);
}

describe('a refused call is recorded like any other', () => {
  it('stops a model that keeps sending the same unparseable arguments', async () => {
    const { agent } = agentWithNoTools();
    const broken = { __invalidJson: '{"path":"a.ts","content":"oops' };

    const first = await exec(agent, { id: '1', name: 'write_to_file', input: broken });
    const second = await exec(agent, { id: '2', name: 'write_to_file', input: broken });
    const third = await exec(agent, { id: '3', name: 'write_to_file', input: broken });

    expect(first.isError).toBe(true);
    expect(second.isError).toBe(true);
    // By the third identical failure a tier has to have fired — either the
    // soft skip or the hard stop. Both end the repetition; neither used to.
    expect(third.isError).toBe(true);
    expect(third.content).toMatch(/identical|three times/i);
  });

  it('settles the row it refuses, so the transcript does not hang', async () => {
    const { agent, events } = agentWithNoTools();

    await exec(agent, { id: '9', name: 'write_to_file', input: { __invalidJson: '{' } });

    const ends = events.filter((e) => e.type === 'tool-execute-end' && e.id === '9');
    expect(ends.length).toBe(1);
    expect((ends[0] as { isError?: boolean }).isError).toBe(true);
  });

  it('records a truncated-argument refusal the same way', async () => {
    const { agent } = agentWithNoTools();
    const cut = { path: 'a.ts', content: 'half a file', __truncatedArgs: true };

    await exec(agent, { id: '1', name: 'write_to_file', input: cut });
    await exec(agent, { id: '2', name: 'write_to_file', input: cut });
    const third = await exec(agent, { id: '3', name: 'write_to_file', input: cut });

    expect(third.content).toMatch(/identical|three times/i);
  });
});
