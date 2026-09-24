import { describe, it, expect } from 'vitest';
import { Agent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';
import type { ReasoningEffort } from '@shared/reasoning-effort';

/**
 * `/effort` reaches the provider on the NEXT request after it is set — it is
 * read per request, not captured when the agent is built — and an unset
 * effort sends none, so the provider keeps its own default.
 */

function recordingProvider(seen: Array<StreamRequest['effort']>): Provider {
  return {
    id: 'ollama',
    displayName: 'Recording',
    models: [],
    honoursEffort: true,
    stream(req: StreamRequest) {
      seen.push(req.effort);
      const chunks = [
        { type: 'message-start' },
        { type: 'text-delta', text: 'done' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
      ] as unknown as StreamChunk[];
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

function agentWith(provider: Provider, effort?: () => ReasoningEffort | undefined): Agent {
  return new Agent({
    provider,
    apiKey: 'k',
    model: 'gpt-oss:120b',
    mode: MODES.ask,
    tools: [],
    workspace: { getRoot: () => '/repo', resolvePath: (p: string) => `/repo/${p}`, getAllFiles: async () => [], readFile: async () => '' } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    ...(effort ? { effort } : {}),
  });
}

describe('reasoning effort on each request', () => {
  it('carries the setting as it is when the request goes out', async () => {
    const seen: Array<StreamRequest['effort']> = [];
    let setting: ReasoningEffort | undefined = 'low';
    const agent = agentWith(recordingProvider(seen), () => setting);
    await agent.sendMessage('one');
    setting = 'high';
    await agent.sendMessage('two');
    expect(seen).toEqual(['low', 'high']);
  });

  it('sends none when nothing is set', async () => {
    const seen: Array<StreamRequest['effort']> = [];
    await agentWith(recordingProvider(seen)).sendMessage('one');
    expect(seen).toEqual([undefined]);
  });
});
