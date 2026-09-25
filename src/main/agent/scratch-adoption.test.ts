import { describe, it, expect, vi } from 'vitest';
import { Agent } from './agent';
import { MODES } from './modes';
import { executeCommandTool } from '../tools/exec';
import type { Provider, StreamChunk } from '../providers/types';

/**
 * A project-less chat's first shell command runs in that chat's sandbox.
 *
 * The sandbox is bound lazily, on the first tool that needs a folder, and
 * only file tools asked for it. So when the FIRST call of a chat was
 * `execute_command`, no folder was bound yet and the command ran in
 * `process.cwd()` — the directory the app was launched from. Seen live
 * (2026-09-25): a `/review` in a fresh sandbox ran `git status` in the dev
 * build's own repository and reported its uncommitted files as the
 * sandbox's; the next call, a `list_files`, bound the sandbox, and `pwd`
 * then disagreed with everything before it. A write command there would
 * have changed a real repository.
 */

const SANDBOX = 'C:/Users/me/VellumCode/sessions/chat-1';

const script: StreamChunk[][] = [
  [
    { type: 'message-start' },
    { type: 'tool-use-start', id: 'tu_1', name: 'execute_command' },
    { type: 'tool-use-stop', id: 'tu_1', finalInput: { command: 'git status --short' } },
    { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
  ],
  [
    { type: 'message-start' },
    { type: 'text-delta', text: 'done' },
    { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
  ],
] as unknown as StreamChunk[][];

function provider(): Provider {
  let i = 0;
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream() {
      const chunks = script[i++] ?? script[1]!;
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

describe('the first shell command of a project-less chat', () => {
  it('runs in the chat\'s sandbox, never in the directory the app started in', async () => {
    let root: string | null = null;
    const workspace = {
      getRoot: () => root,
      resolvePath: (p: string) => p,
      getAllFiles: async () => [],
      adoptScratchRoot: vi.fn(async () => {
        root = SANDBOX;
        return SANDBOX;
      }),
    };
    const run = vi.fn(async () => ({ id: 't', code: 0, output: '' }));
    const agent = new Agent({
      provider: provider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [executeCommandTool],
      workspace: workspace as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
      terminal: { run } as never,
      currentChatId: 'chat-1',
    });

    await agent.sendMessage('what changed?');

    expect(workspace.adoptScratchRoot).toHaveBeenCalledWith('chat-1');
    expect(run).toHaveBeenCalledTimes(1);
    expect((run.mock.calls[0] as unknown[])[1]).toBe(SANDBOX);
  });

  it('is refused, not run somewhere else, when no folder can be bound', async () => {
    const workspace = {
      getRoot: () => null,
      resolvePath: (p: string) => p,
      getAllFiles: async () => [],
      adoptScratchRoot: vi.fn(async () => {
        throw new Error('EACCES: cannot create the sandbox');
      }),
    };
    const run = vi.fn(async () => ({ id: 't', code: 0, output: '' }));
    const agent = new Agent({
      provider: provider(),
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [executeCommandTool],
      workspace: workspace as never,
      mainWindow: null,
      diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
      terminal: { run } as never,
      currentChatId: 'chat-1',
    });

    await agent.sendMessage('what changed?');

    expect(run).not.toHaveBeenCalled();
    expect(JSON.stringify(agent.getHistory())).toContain('no folder is bound to this chat');
  });
});
