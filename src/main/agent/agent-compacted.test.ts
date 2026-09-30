import { describe, it, expect } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk } from '../providers/types';
import type { Tool } from '../tools/types';
import type { Compactor } from './compactor';

/**
 * The agent is what says a compaction happened: after each automatic pass,
 * between two steps of a turn, it emits `context-compacted` for the renderer
 * to pin on that turn. The reducer and the compactor's report are tested on
 * their own; this is the wire between them.
 */

function streamFrom(chunks: StreamChunk[]): AsyncIterable<StreamChunk> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
  };
}

const toolUseTurn = [
  { type: 'message-start' },
  { type: 'tool-use-start', id: 'tu_1', name: 'read_file' },
  { type: 'tool-use-stop', id: 'tu_1', finalInput: { path: 'a.ts' } },
  { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];
const endTurn = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'done' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

function run(compactor: Partial<Compactor>): Promise<AgentEvent[]> {
  const scripts = [toolUseTurn, endTurn];
  let i = 0;
  const provider = {
    id: 'anthropic',
    displayName: 'Stub',
    models: [{ id: 'stub-model', displayName: 'Stub', contextWindow: 200_000, inputCostPerMTok: 0, outputCostPerMTok: 0, supportsFunctionCalling: true, supportsParallelToolUse: true, supportsStreaming: true }],
    stream: () => streamFrom(scripts[i++] ?? endTurn),
  } as unknown as Provider;
  const tool: Tool = {
    capability: 'read',
    destructive: false,
    definition: { name: 'read_file', description: 'stub', input_schema: { type: 'object', properties: {} } },
    execute: async () => ({ content: 'contents' }),
  };
  const agent = new Agent({
    provider,
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [tool],
    workspace: { getRoot: () => null, resolvePath: (p: string) => p, adoptScratchRoot: async () => null } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    compactor: { broadcastUsage: () => undefined, ...compactor } as Compactor,
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return agent.sendMessage('read something').then(() => events);
}

describe('the agent says when it made room', () => {
  it('after a prune, with what the compactor reported', async () => {
    const lastPrune = { beforeTokens: 120_000, afterTokens: 60_000, keptTurns: 8, forgottenFiles: 2 };
    const events = await run({ maybePrunePass: () => true, lastPrune, shouldAutoCompact: () => false });
    expect(events).toContainEqual({ type: 'context-compacted', kind: 'pruned', ...lastPrune });
  });

  it('after a summarising compaction, with its before, after and kept turns', async () => {
    let asked = 0;
    const events = await run({
      maybePrunePass: () => false,
      lastPrune: null,
      shouldAutoCompact: () => asked++ === 0,
      compact: async () => ({ beforeTokens: 150_000, afterTokens: 30_000, preservedTurns: 8, summary: 's', durationMs: 5 }),
    });
    expect(events).toContainEqual({ type: 'context-compacted', kind: 'summarised', beforeTokens: 150_000, afterTokens: 30_000, keptTurns: 8 });
  });

  it('and says nothing when neither pass ran', async () => {
    const events = await run({ maybePrunePass: () => false, lastPrune: null, shouldAutoCompact: () => false });
    expect(events.some((e) => e.type === 'context-compacted')).toBe(false);
  });
});
