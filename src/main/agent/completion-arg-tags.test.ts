import { describe, it, expect } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import { unwrapClosingToolArgs } from './completion-leak';
import { attemptCompletionTool } from '../tools/interaction';
import type { Provider, StreamChunk } from '../providers/types';

/**
 * deepseek-flash answered "naber" with a native attempt_completion whose
 * `result` ended in Cline's closing tag — `"…ona göre başlayayım.</result>\n"`
 * — and the chat showed `</result>` after the last word (user screenshot
 * 2026-09-29). The tag is the model's format habit, not the answer.
 */

describe('unwrapClosingToolArgs', () => {
  it("strips the argument's own tags at its two ends, and nothing else", () => {
    expect(unwrapClosingToolArgs('attempt_completion', { result: 'Hazırım.</result>\n' })).toEqual({ result: 'Hazırım.' });
    expect(unwrapClosingToolArgs('attempt_completion', { result: '<result>\nDone.\n</result>' })).toEqual({ result: 'Done.' });
    expect(unwrapClosingToolArgs('ask_followup_question', { question: 'Which API?</question>' })).toEqual({ question: 'Which API?' });
  });

  it('leaves a tag in the middle, another tag name, and other tools alone', () => {
    const mid = { result: 'Wrapped it in <result></result> as asked.' };
    expect(unwrapClosingToolArgs('attempt_completion', mid)).toBe(mid);
    const other = { result: 'Done.</answer>' };
    expect(unwrapClosingToolArgs('attempt_completion', other)).toBe(other);
    // A file may really end in a closing tag; write_to_file is not touched.
    const file = { path: 'a.xml', content: '<content>x</content>' };
    expect(unwrapClosingToolArgs('write_to_file', file)).toBe(file);
  });
});

function completingProvider(result: string, text = ''): Provider {
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream() {
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          const chunks = [
            { type: 'message-start' },
            ...(text ? [{ type: 'text-delta', text }] : []),
            { type: 'tool-use-start', id: 'c1', name: 'attempt_completion' },
            { type: 'tool-use-stop', id: 'c1', finalInput: { result } },
            { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
          ] as unknown as StreamChunk[];
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

function agentWith(provider: Provider, habits: { turns: string[]; repairs: string[] }): Agent {
  return new Agent({
    provider,
    apiKey: 'test',
    model: 'deepseek-flash',
    mode: MODES.agent,
    tools: [attemptCompletionTool],
    workspace: { getRoot: () => null, resolvePath: (x: string) => x, getAllFiles: async () => [] } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    toolMetrics: {
      record: () => {},
      recordTurn: (m: string) => void habits.turns.push(m),
      recordRepair: (m: string, kind: string) => void habits.repairs.push(`${m}:${kind}`),
    },
  });
}

describe('each repair is counted against the model that needed it', () => {
  it('counts the unwrapped tag and the turn', async () => {
    const habits = { turns: [] as string[], repairs: [] as string[] };
    await agentWith(completingProvider('Hazırım.</result>'), habits).sendMessage('naber');
    expect(habits.turns).toEqual(['deepseek-flash']);
    expect(habits.repairs).toEqual(['deepseek-flash:tag-wrapped-args']);
  });

  it('counts an answer written as reply text and as the completion', async () => {
    const habits = { turns: [] as string[], repairs: [] as string[] };
    await agentWith(completingProvider('Hazırım.', 'İyidir, buradayım.'), habits).sendMessage('naber');
    expect(habits.repairs).toEqual(['deepseek-flash:said-twice']);
  });

  it('counts nothing for a clean completion', async () => {
    const habits = { turns: [] as string[], repairs: [] as string[] };
    await agentWith(completingProvider('Hazırım.'), habits).sendMessage('naber');
    expect(habits.repairs).toEqual([]);
  });
});

describe('a closing tag in the completion, on the wire', () => {
  it('reaches neither the screen nor the history', async () => {
    const agent = new Agent({
      provider: completingProvider('İyiyim, hazırım.</result>\n'),
      apiKey: 'test',
      model: 'deepseek-flash',
      mode: MODES.agent,
      tools: [attemptCompletionTool],
      workspace: { getRoot: () => null, resolvePath: (x: string) => x, getAllFiles: async () => [] } as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
      terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    });
    const events: AgentEvent[] = [];
    agent.on((e) => events.push(e));
    await agent.sendMessage('naber');

    const stop = events.find((e) => e.type === 'tool-use-stop') as { finalInput: { result: string } } | undefined;
    expect(stop?.finalInput.result).toBe('İyiyim, hazırım.');
    const history = JSON.stringify(agent.getHistory());
    expect(history).toContain('İyiyim, hazırım.');
    expect(history).not.toContain('</result>');
  });
});
