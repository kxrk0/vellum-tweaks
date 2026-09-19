import { describe, it, expect } from 'vitest';
import { Agent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';
import type { Tool } from '../tools/types';

/**
 * The open-plan nudge is about the turn that just ran.
 *
 * `planNudged` resets per run; `this.plan` never did — not between runs, not
 * in `reset()`. So a plan left with open steps at the end of turn 1 nudged
 * again at the end of turn 2, which is an unrelated message: "You called
 * attempt_completion, but your plan still has 2 steps not completed", listing
 * work from a conversation ago. The model then either re-does finished work or
 * argues with the harness, and either way the user pays for a turn they did
 * not ask for.
 */

function scripted(scripts: StreamChunk[][]): Provider {
  let i = 0;
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream(_req: StreamRequest) {
      const chunks =
        scripts[i++] ??
        ([
          { type: 'message-start' },
          { type: 'text-delta', text: 'ok' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ] as unknown as StreamChunk[]);
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

const planTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: { name: 'update_plan', description: 'plan', input_schema: { type: 'object', properties: {} } },
  async execute() {
    return { content: 'plan updated' };
  },
};

const planTurn = [
  { type: 'message-start' },
  { type: 'tool-use-start', id: 'p1', name: 'update_plan' },
  {
    type: 'tool-use-stop',
    id: 'p1',
    finalInput: {
      steps: [
        { title: 'write the handler', status: 'completed' },
        { title: 'add the test', status: 'pending' },
      ],
    },
  },
  { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

const endTurn = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'done' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

function agentOver(scripts: StreamChunk[][]): Agent {
  return new Agent({
    provider: scripted(scripts),
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [planTool],
    workspace: { getRoot: () => null, resolvePath: (p: string) => p, getAllFiles: async () => [] } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
  });
}

function nudgesIn(agent: Agent): number {
  return agent
    .getHistory()
    .filter((m) => m.role === 'user')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .filter((t) => t.includes('[plan]')).length;
}

describe('the open-plan nudge belongs to the run that wrote the plan', () => {
  it('nudges once for the turn that left steps open', async () => {
    const agent = agentOver([planTurn, endTurn, endTurn]);
    await agent.sendMessage('add cursor pagination');
    expect(nudgesIn(agent)).toBe(1);
  });

  it('does not nudge a later, unrelated turn about the same stale plan', async () => {
    const agent = agentOver([planTurn, endTurn, endTurn]);
    await agent.sendMessage('add cursor pagination');
    const afterFirst = nudgesIn(agent);

    await agent.sendMessage('thanks — now add a line to the README');

    expect(nudgesIn(agent)).toBe(afterFirst);
  });

  it('forgets the plan when the conversation is reset', async () => {
    const agent = agentOver([planTurn, endTurn, endTurn]);
    await agent.sendMessage('add cursor pagination');
    agent.reset();
    // planProgress is private; the dock reads it through the turn payload.
    expect(
      (agent as unknown as { planProgress(): unknown }).planProgress()
    ).toBeUndefined();
  });
});
