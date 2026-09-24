import { describe, it, expect } from 'vitest';
import { Agent } from './agent';
import { MODES } from './modes';
import { instrumentationLines, buildInstrumentationNudge, DEBUG_MARKER } from './debug-mode';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';
import type { Tool } from '../tools/types';

/**
 * Debug mode's last step is checked, not trusted: a debug turn that ends with
 * `vellum-debug` lines still in the files it wrote gets them handed back once,
 * by path and line. Any other mode, or a clean file, is left alone.
 */

describe('instrumentationLines', () => {
  it('finds the marked lines, 1-based', () => {
    expect(instrumentationLines(`a\nconsole.log(x) // ${DEBUG_MARKER}\nb\nprint(y)  # ${DEBUG_MARKER}`)).toEqual([2, 4]);
    expect(instrumentationLines('clean\nfile')).toEqual([]);
  });
});

describe('buildInstrumentationNudge', () => {
  it('names each file and line, and caps a long list', () => {
    const nudge = buildInstrumentationNudge([
      { path: 'src/a.ts', lines: [3] },
      { path: 'src/b.ts', lines: [1, 2, 3, 4, 5, 6, 7, 8] },
    ]);
    expect(nudge).toContain('9 lines of instrumentation');
    expect(nudge).toContain('- src/a.ts: line 3');
    expect(nudge).toContain('- src/b.ts: lines 1, 2, 3, 4, 5, 6 and 2 more');
    expect(nudge).toContain(`search for ${DEBUG_MARKER}`);
  });
});

function scripted(scripts: StreamChunk[][]): Provider {
  let i = 0;
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream(_req: StreamRequest) {
      const chunks = scripts[i++] ?? endTurn;
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

const endTurn = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'Fixed: the cache key ignored the locale.' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

const writeTurn = (content: string) =>
  [
    { type: 'message-start' },
    { type: 'tool-use-start', id: 'w1', name: 'write_to_file' },
    { type: 'tool-use-stop', id: 'w1', finalInput: { path: 'src/cache.ts', content } },
    { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
  ] as unknown as StreamChunk[];

function agentOver(mode: keyof typeof MODES, scripts: StreamChunk[][]): Agent {
  const files = new Map<string, string>();
  const writeTool: Tool = {
    capability: 'write',
    destructive: false,
    definition: { name: 'write_to_file', description: 'write', input_schema: { type: 'object', properties: {} } },
    async execute(input) {
      files.set(String(input['path']), String(input['content']));
      return { content: 'written' };
    },
  };
  return new Agent({
    provider: scripted(scripts),
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES[mode],
    tools: [writeTool],
    workspace: {
      getRoot: () => '/repo',
      resolvePath: (p: string) => `/repo/${p}`,
      getAllFiles: async () => [],
      readFile: async (rel: string) => {
        const f = files.get(rel);
        if (f === undefined) throw new Error(`ENOENT ${rel}`);
        return f;
      },
    } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
  });
}

function nudges(agent: Agent): string[] {
  return agent
    .getHistory()
    .filter((m) => m.role === 'user')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .filter((t) => t.includes('[debug]'));
}

const instrumented = `export const key = (id, locale) => id;\nconsole.error('[${DEBUG_MARKER}] locale', locale); // ${DEBUG_MARKER}\n`;

describe('a debug turn that ends with its instrumentation still in', () => {
  it('gets it handed back once, by path and line', async () => {
    const agent = agentOver('debug', [writeTurn(instrumented), endTurn, endTurn, endTurn]);
    await agent.sendMessage('the cache returns the wrong locale');
    const got = nudges(agent);
    expect(got).toHaveLength(1);
    expect(got[0]).toContain('src/cache.ts: line 2');
  });

  it('is left alone when the file it wrote is clean', async () => {
    const agent = agentOver('debug', [writeTurn('export const key = (id, locale) => `${id}:${locale}`;\n'), endTurn]);
    await agent.sendMessage('the cache returns the wrong locale');
    expect(nudges(agent)).toHaveLength(0);
  });

  it('is not checked in any other mode', async () => {
    const agent = agentOver('agent', [writeTurn(instrumented), endTurn]);
    await agent.sendMessage('the cache returns the wrong locale');
    expect(nudges(agent)).toHaveLength(0);
  });
});
