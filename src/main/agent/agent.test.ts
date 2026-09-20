import { describe, it, expect, vi } from 'vitest';
import { Agent, type AgentEvent } from './agent';
import { MODES } from './modes';
import type {
  Provider,
  StreamChunk,
  StreamRequest,
} from '../providers/types';
import type { Tool } from '../tools/types';

/**
 * Stream helper — turn an array of StreamChunks into the async iterable
 * shape `Provider.stream` returns. The real adapters yield chunks as a
 * network stream arrives; for tests we hand back the same shape with
 * synchronous yields.
 */
function streamFrom(chunks: StreamChunk[]): AsyncIterable<StreamChunk> {
  return {
    async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
      for (const c of chunks) yield c;
    },
  };
}

/** Minimal Provider stub. `stream` is configurable per test via the script. */
function stubProvider(
  scripts: StreamChunk[][],
): Provider & { calls: StreamRequest[] } {
  let i = 0;
  const calls: StreamRequest[] = [];
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [
      {
        id: 'stub-model',
        displayName: 'Stub Model',
        contextWindow: 200_000,
        inputCostPerMTok: 0,
        outputCostPerMTok: 0,
        supportsFunctionCalling: true,
        supportsParallelToolUse: true,
        supportsStreaming: true,
      },
    ],
    stream(req: StreamRequest) {
      calls.push(req);
      const chunks = scripts[i] ?? [
        // Default: terminate cleanly when we run out of scripted turns.
        { type: 'message-start' },
        { type: 'text-delta', text: '[no more scripted turns]' },
        {
          type: 'message-stop',
          stopReason: 'end_turn',
          usage: { inputTokens: 0, outputTokens: 0 },
        },
      ];
      i++;
      return streamFrom(chunks);
    },
    calls,
  };
}

/** Bare-minimum workspace stub — Agent only calls getRoot() / resolvePath(). */
const workspaceStub = {
  getRoot: () => null,
  resolvePath: (p: string) => p,
  // File tools adopt a default working folder when nothing is bound; the stub
  // stays rootless so the tests keep exercising the no-workspace paths.
  adoptScratchRoot: async () => null,
} as unknown as import('../workspace/service').WorkspaceService;

/** Stubs for deps that are required by type but invoked only inside tools. */
const diffQueueStub = {
  request: async () => ({ id: 'd', accept: true, content: '' }),
} as unknown as import('../diff/queue').DiffApprovalQueue;

const terminalStub = {
  run: async () => ({ id: 't', code: 0, output: '' }),
};

function makeAgent(
  scripts: StreamChunk[][],
  opts: {
    tools?: Tool[];
    mode?: keyof typeof MODES;
    chatPersistence?: import('../persistence/chat-store').ChatPersistence;
    currentChatId?: string;
    hooks?: import('../hooks/manager').HookManager;
    workspace?: import('../workspace/service').WorkspaceService;
    permissionEngine?: import('../permissions/permission-engine').PermissionEngine;
    toolApprovalQueue?: import('../permissions/tool-approval-queue').ToolApprovalQueue;
  } = {},
): { agent: Agent; provider: ReturnType<typeof stubProvider>; events: AgentEvent[] } {
  const provider = stubProvider(scripts);
  const agent = new Agent({
    provider,
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES[opts.mode ?? 'agent'],
    tools: opts.tools ?? [],
    workspace: opts.workspace ?? workspaceStub,
    mainWindow: null,
    diffQueue: diffQueueStub,
    terminal: terminalStub,
    chatPersistence: opts.chatPersistence,
    currentChatId: opts.currentChatId,
    hooks: opts.hooks,
    permissionEngine: opts.permissionEngine,
    toolApprovalQueue: opts.toolApprovalQueue,
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return { agent, provider, events };
}

/** Make a stub tool with a recorded call list. */
function makeStubTool(
  name: string,
  result: string | (() => Promise<string>),
): Tool & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  return {
    capability: 'read',
    destructive: false,
    definition: {
      name,
      description: `stub ${name}`,
      input_schema: { type: 'object', properties: {} },
    },
    async execute(input) {
      calls.push(input);
      const content = typeof result === 'function' ? await result() : result;
      return { content };
    },
    calls,
  };
}

// --------------------------------------------------------------------------
// Tests
// --------------------------------------------------------------------------

describe('workspace ground check', () => {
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

  it('refuses a tool call once the bound repo changed mid-turn', async () => {
    // One WorkspaceService is shared by every session, so binding another
    // project while a turn runs used to redirect its writes to that repo.
    // The first read is the turn capturing its ground; every later read is
    // the world after the user bound another project mid-run.
    let reads = 0;
    const movingWorkspace = {
      getRoot: () => (reads++ === 0 ? 'C:/work/alpha' : 'C:/work/beta'),
      resolvePath: (p: string) => p,
      getAllFiles: async () => [],
    } as unknown as import('../workspace/service').WorkspaceService;

    const tool = makeStubTool('read_file', 'contents');
    const provider = stubProvider([toolUseTurn, endTurn]);
    const agent = new Agent({
      provider,
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [tool],
      workspace: movingWorkspace,
      mainWindow: null,
      diffQueue: diffQueueStub,
      terminal: terminalStub,
    });
    const events: AgentEvent[] = [];
    agent.on((e) => events.push(e));

    await agent.sendMessage('read something');

    expect(tool.calls).toHaveLength(0);
    const failed = events.find(
      (e) => e.type === 'tool-execute-end' && e.isError
    ) as Extract<AgentEvent, { type: 'tool-execute-end' }> | undefined;
    expect(failed?.result).toContain('workspace changed');
  });

  it('runs the tool normally while the repo stays put', async () => {
    const tool = makeStubTool('read_file', 'contents');
    const { agent } = makeAgent([toolUseTurn, endTurn], { tools: [tool] });
    await agent.sendMessage('read something');
    expect(tool.calls).toEqual([{ path: 'a.ts' }]);
  });
});

describe('Agent.runLoop', () => {
  it('terminates after one turn on a plain text response', async () => {
    const { agent, provider, events } = makeAgent([
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'merhaba' },
        { type: 'text-delta', text: ' dünya' },
        {
          type: 'message-stop',
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 2 },
        },
      ],
    ]);

    await agent.sendMessage('hi');

    expect(provider.calls).toHaveLength(1);
    expect(agent.getHistory()).toHaveLength(2);
    expect(agent.getHistory()[0]!.role).toBe('user');
    expect(agent.getHistory()[1]!.role).toBe('assistant');
    expect(events.map((e) => e.type)).toContain('turn-end');
    expect(events.map((e) => e.type)).toContain('text-delta');
    // turn-end stopReason
    const turnEnd = events.find((e) => e.type === 'turn-end') as
      | Extract<AgentEvent, { type: 'turn-end' }>
      | undefined;
    expect(turnEnd?.stopReason).toBe('end_turn');
  });

  it('auto-continues a turn cut off at the output-length limit', async () => {
    const { agent, provider, events } = makeAgent([
      // Turn 1: truncated at the length cap.
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'first half' },
        { type: 'message-stop', stopReason: 'max_tokens', usage: { inputTokens: 1, outputTokens: 2 } },
      ],
      // Turn 2: the continuation finishes cleanly.
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'second half' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 2 } },
      ],
    ]);

    await agent.sendMessage('write a long file');

    // It re-invoked the provider to finish, and the nudge reached the MODEL.
    // The nudge is deliberately not broadcast: it is the harness talking to
    // the model, and showing it read as the app interrupting the user.
    expect(provider.calls).toHaveLength(2);
    const userTexts = agent
      .getHistory()
      .filter((m) => m.role === 'user')
      .flatMap((m) =>
        typeof m.content === 'string'
          ? [m.content]
          : m.content
              .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
              .map((b) => b.text)
      );
    expect(userTexts.join('|')).toMatch(/cut off/i);
    expect(events.some((e) => e.type === 'user-injected')).toBe(false);
  });

  it('salvages a mid-stream connection drop and auto-continues', async () => {
    const { MidStreamError } = await import('../providers/retry');
    let call = 0;
    const provider: Provider & { calls: StreamRequest[] } = {
      id: 'anthropic',
      displayName: 'Stub',
      models: [],
      calls: [],
      stream(req: StreamRequest) {
        this.calls.push(req);
        call++;
        if (call === 1) {
          // First turn: some visible text, then the connection dies.
          return {
            async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
              yield { type: 'message-start' };
              yield { type: 'text-delta', text: 'first half' };
              throw new MidStreamError(new Error('socket hang up'));
            },
          };
        }
        return streamFrom([
          { type: 'message-start' },
          { type: 'text-delta', text: 'second half' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ]);
      },
    };
    const agent = new Agent({
      provider,
      apiKey: 'test',
      model: 'stub-model',
      mode: MODES['agent'],
      tools: [],
      workspace: workspaceStub,
      mainWindow: null,
      diffQueue: diffQueueStub,
      terminal: terminalStub,
    });
    const events: AgentEvent[] = [];
    agent.on((e) => events.push(e));

    await agent.sendMessage('write something long');

    // Salvaged partial + re-stream, no dead turn.
    expect(provider.calls).toHaveLength(2);
    const history = agent.getHistory();
    const texts = history
      .filter((m) => m.role === 'assistant')
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((b): b is { type: 'text'; text: string } => (b as { type: string }).type === 'text')
      .map((b) => b.text);
    expect(texts.join('|')).toContain('first half');
    expect(texts.join('|')).toContain('second half');
    const userTexts = agent
      .getHistory()
      .filter((m) => m.role === 'user')
      .flatMap((m) =>
        typeof m.content === 'string'
          ? [m.content]
          : m.content
              .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
              .map((b) => b.text)
      );
    expect(userTexts.join('|')).toMatch(/connection drop/i);
    expect(events.some((e) => e.type === 'user-injected')).toBe(false);
  });

  it('keeps going while each cut segment actually says something', async () => {
    // Gemini 3.x through Google's OpenAI-compatible endpoint ends every stream
    // after 5–150 characters with no finish_reason. A flat budget of three cut
    // a page-long answer off and said nothing about it (log, 2026-09-14), so a
    // segment that produced text refunds the round it cost.
    const truncated: StreamChunk[] = [
      { type: 'message-start' },
      { type: 'text-delta', text: 'more…' },
      { type: 'message-stop', stopReason: 'max_tokens', usage: { inputTokens: 1, outputTokens: 2 } },
    ];
    const { agent, provider } = makeAgent([truncated, truncated, truncated, truncated, truncated]);

    await agent.sendMessage('write an enormous file');

    // All five cut segments ran — and the sixth call is the stub's clean
    // close, which is how the run ends. The old flat budget stopped at four
    // with the answer unfinished.
    expect(provider.calls.length).toBeGreaterThan(4);
  });

  it('stops when the continues stop producing anything', async () => {
    const silent: StreamChunk[] = [
      { type: 'message-start' },
      { type: 'message-stop', stopReason: 'max_tokens', usage: { inputTokens: 1, outputTokens: 0 } },
    ];
    const { agent, provider } = makeAgent([silent, silent, silent, silent, silent, silent]);

    await agent.sendMessage('write an enormous file');

    // Initial turn + exactly MAX_TRUNCATION_CONTINUES (3) empty continues.
    // (The empty-turn guard is not in play: the stop reason is max_tokens.)
    expect(provider.calls).toHaveLength(4);
  });

  it('on stop_reason=tool_use, runs the tool and continues until end_turn', async () => {
    const readFile = makeStubTool('read_file', 'file body');
    const { agent, provider } = makeAgent(
      [
        // Turn 1: emit a tool_use
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tu_1', name: 'read_file' },
          {
            type: 'tool-use-stop',
            id: 'tu_1',
            finalInput: { path: 'a.ts' },
          },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        // Turn 2: text + end_turn
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'okudum' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [readFile] },
    );

    await agent.sendMessage('oku a.ts');

    expect(provider.calls).toHaveLength(2);
    expect(readFile.calls).toEqual([{ path: 'a.ts' }]);
    // History: user → assistant(tool_use) → user(tool_result) → assistant(text)
    const history = agent.getHistory();
    expect(history).toHaveLength(4);
    expect(history[2]!.role).toBe('user');
    const toolResult = (history[2]!.content as Array<{ type: string }>)[0];
    expect(toolResult?.type).toBe('tool_result');
  });

  it('unrepairable tool-arg JSON returns a clear error without invoking the tool', async () => {
    const readFile = makeStubTool('read_file', 'file body');
    const { agent, provider } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tu_1', name: 'read_file' },
          { type: 'tool-use-stop', id: 'tu_1', finalInput: { __invalidJson: '{"path": broken' } },
          { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'retrying' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
      ],
      { tools: [readFile] },
    );

    await agent.sendMessage('oku');

    // The tool body never ran — the guard answered instead.
    expect(readFile.calls).toHaveLength(0);
    expect(provider.calls).toHaveLength(2);
    const history = agent.getHistory();
    const resultBlock = (history[2]!.content as Array<{ type: string; content?: string; is_error?: boolean }>)[0]!;
    expect(resultBlock.type).toBe('tool_result');
    expect(resultBlock.is_error).toBe(true);
    expect(String(resultBlock.content)).toMatch(/not valid JSON/i);
  });

  it('parallel new_task dispatches run concurrently (Promise.all path)', async () => {
    let inflight = 0;
    let maxInflight = 0;
    const newTask = makeStubTool('new_task', async () => {
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      await new Promise((r) => setTimeout(r, 20));
      inflight--;
      return 'subagent done';
    });

    const { agent, provider } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'a', name: 'new_task' },
          { type: 'tool-use-stop', id: 'a', finalInput: { prompt: 'A' } },
          { type: 'tool-use-start', id: 'b', name: 'new_task' },
          { type: 'tool-use-stop', id: 'b', finalInput: { prompt: 'B' } },
          { type: 'tool-use-start', id: 'c', name: 'new_task' },
          { type: 'tool-use-stop', id: 'c', finalInput: { prompt: 'C' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'tüm subagentlar bitti' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      // `multitask` is gone; its capability set was `agent`'s exactly, which
      // is what this test is about — a mode cleared for `subagent`.
      { tools: [newTask], mode: 'agent' },
    );

    await agent.sendMessage('üç şey aynı anda');

    // Sequential path would top out at 1; parallel path = 3.
    expect(maxInflight).toBe(3);
    expect(newTask.calls).toHaveLength(3);
    expect(provider.calls).toHaveLength(2);
  });

  it('attempt_completion is terminal — does NOT trigger another model call', async () => {
    const completion = makeStubTool('attempt_completion', 'final summary');
    const { agent, provider } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'done', name: 'attempt_completion' },
          {
            type: 'tool-use-stop',
            id: 'done',
            finalInput: { result: 'kazandık' },
          },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [completion] },
    );

    await agent.sendMessage('bitti mi?');

    // Only one provider call — the loop did NOT recurse after the terminal tool.
    expect(provider.calls).toHaveLength(1);
    expect(completion.calls).toHaveLength(1);
  });

  it('closes the turn exactly once when nothing steers the model afterwards', async () => {
    const completion = makeStubTool('attempt_completion', 'final summary');
    const { agent, events } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'done', name: 'attempt_completion' },
          { type: 'tool-use-stop', id: 'done', finalInput: { result: 'bitti' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [completion] },
    );

    await agent.sendMessage('bitir');

    // The renderer opens a fresh turn at the next message-start once a turn is
    // finalised, so exactly ONE turn-end may carry final:true — and it is the
    // one sendMessage emits after runLoop returns. Per-iteration turn-ends are
    // never final: a single turn cannot tell an iteration boundary from the end
    // of the run.
    const ends = events.filter((e) => e.type === 'turn-end') as Array<{
      type: 'turn-end';
      final?: boolean;
    }>;
    expect(ends.filter((e) => e.final === true)).toHaveLength(1);
    expect(ends[ends.length - 1]!.final).toBe(true);
    expect(events.filter((e) => e.type === 'turn-started')).toHaveLength(1);
  });

  it('never marks an iteration final, however the turn stopped', async () => {
    // A single iteration cannot tell an iteration boundary from the end of the
    // run: runLoop continues on a max_tokens cutoff, an empty-turn retry,
    // queued steering, a mid-stream drop and a failover. Guessing here closed
    // the turn mid-run and the next message-start opened a second one.
    const rooted = {
      getRoot: () => 'C:/repo',
      resolvePath: (p: string) => `C:/repo/${p}`,
      adoptScratchRoot: async () => null,
      getAllFiles: async () => [],
    } as unknown as import('../workspace/service').WorkspaceService;
    const write: Tool = {
      capability: 'write',
      destructive: false,
      definition: {
        name: 'write_to_file',
        description: 'stub write',
        input_schema: { type: 'object', properties: {} },
      },
      async execute() {
        return { content: 'wrote' };
      },
    };
    const completion = makeStubTool('attempt_completion', 'final summary');
    const { agent, events } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'w', name: 'write_to_file' },
          { type: 'tool-use-stop', id: 'w', finalInput: { path: 'a.ts', content: 'x' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'done', name: 'attempt_completion' },
          { type: 'tool-use-stop', id: 'done', finalInput: { result: 'bitti' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [write, completion], workspace: rooted },
    );

    await agent.sendMessage('yaz ve bitir');

    const ends = events.filter((e) => e.type === 'turn-end') as Array<{
      type: 'turn-end';
      final?: boolean;
    }>;
    // Every per-iteration turn-end is non-final.
    expect(ends.some((e) => e.final === false)).toBe(true);
    // …and the turn is still closed exactly once, by sendMessage.
    expect(ends.filter((e) => e.final === true)).toHaveLength(1);
    expect(events.filter((e) => e.type === 'turn-started')).toHaveLength(1);
  });

  it('ask_followup_question pauses the loop (status awaiting_user)', async () => {
    const ask = makeStubTool('ask_followup_question', 'q');
    const { agent, provider } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'q', name: 'ask_followup_question' },
          {
            type: 'tool-use-stop',
            id: 'q',
            finalInput: { question: 'hangisi?' },
          },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [ask] },
    );

    await agent.sendMessage('belirsiz şey');
    expect(provider.calls).toHaveLength(1);
    expect(ask.calls).toHaveLength(1);
  });

  it('has no step cap: a run of 55 tool calls runs all 55', async () => {
    const tool = makeStubTool('read_file', () => Promise.resolve(`r-${Math.random()}`));
    // Fifty-five iterations that each request the same tool, inputs varied so
    // the stuck detector stays quiet. A 50-step ceiling used to stop this at
    // 50 with an error; a task is as many steps as it takes.
    const scripts: StreamChunk[][] = [];
    for (let i = 0; i < 55; i++) {
      scripts.push([
        { type: 'message-start' },
        { type: 'tool-use-start', id: `tu_${i}`, name: 'read_file' },
        {
          type: 'tool-use-stop',
          id: `tu_${i}`,
          finalInput: { path: `f${i}.ts` },
        },
        {
          type: 'message-stop',
          stopReason: 'tool_use',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ]);
    }
    scripts.push([
      { type: 'message-start' },
      { type: 'text-delta', text: 'done' },
      { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
    ]);
    const { agent, provider, events } = makeAgent(scripts, { tools: [tool] });

    await agent.sendMessage('long');

    expect(provider.calls.length).toBe(56);
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
  });

  it('the wall clock is the guard against a run that never ends', async () => {
    // Each call moves the clock 25 minutes; the third iteration finds the
    // hour gone and the loop stops with a message that names the budget.
    const realNow = Date.now;
    let offset = 0;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
    const tool = makeStubTool('read_file', () => { offset += 25 * 60_000; return Promise.resolve('r'); });
    const scripts: StreamChunk[][] = [];
    for (let i = 0; i < 10; i++) {
      scripts.push([
        { type: 'message-start' },
        { type: 'tool-use-start', id: `tu_${i}`, name: 'read_file' },
        { type: 'tool-use-stop', id: `tu_${i}`, finalInput: { path: `f${i}.ts` } },
        { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
      ]);
    }
    const { agent, provider, events } = makeAgent(scripts, { tools: [tool] });
    try {
      await agent.sendMessage('forever');
    } finally {
      spy.mockRestore();
    }
    expect(provider.calls.length).toBeLessThan(10);
    const err = events.find((e) => e.type === 'error') as Extract<AgentEvent, { type: 'error' }> | undefined;
    expect(err?.message).toMatch(/60-minute wall-clock/);
  });

  it('a model repeating itself is stopped, not streamed for an hour', async () => {
    // Chunks keep arriving, so the idle watchdog never fires; the passage is
    // the same each time. Three copies in and the turn ends with an error.
    const passage =
      'Python3 does not seem to be available. Let me check whether python3 exists, ' +
      'then try npm http-server instead; Node may be installed, so I will run node -v. ';
    const script: StreamChunk[] = [{ type: 'message-start' }];
    for (let i = 0; i < 400; i++) script.push({ type: 'thinking-delta', text: passage });
    script.push({ type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } });
    const { agent, provider, events } = makeAgent([script]);
    await agent.sendMessage('serve it');
    expect(provider.calls.length).toBe(1);
    const err = events.find((e) => e.type === 'error') as Extract<AgentEvent, { type: 'error' }> | undefined;
    expect(err?.message).toMatch(/repeating itself/);
    const thought = events.filter((e) => e.type === 'thinking-delta').length;
    expect(thought).toBeLessThan(400);
  });

  it('a fully-empty completion re-streams and recovers (no synthetic user turn)', async () => {
    // Provider returns end_turn with no text, no tool, no thinking — a transient
    // empty completion. The loop must re-stream the same context (NOT inject a
    // nudge, which would double the trailing user message) and recover when the
    // retry produces a real answer.
    const emptyTurn: StreamChunk[] = [
      { type: 'message-start' },
      {
        type: 'message-stop',
        stopReason: 'end_turn',
        usage: { inputTokens: 1, outputTokens: 0 },
      },
    ];
    const { agent, provider, events } = makeAgent([
      emptyTurn,
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'recovered answer' },
        {
          type: 'message-stop',
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ],
    ]);

    await agent.sendMessage('hi');

    // First empty turn re-streamed; second produced the answer.
    expect(provider.calls).toHaveLength(2);
    // No error surfaced — the retry cleared the transient empty response.
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    // History stayed well-formed: exactly user → assistant (no doubled user).
    const history = agent.getHistory();
    expect(history).toHaveLength(2);
    expect(history[0]!.role).toBe('user');
    expect(history[1]!.role).toBe('assistant');
    const textBlock = (history[1]!.content as Array<{ type: string; text?: string }>).find(
      (b) => b.type === 'text',
    );
    expect(textBlock?.text).toBe('recovered answer');
  });

  it('a persistently-empty completion exhausts retries and surfaces an error', async () => {
    const emptyTurn: StreamChunk[] = [
      { type: 'message-start' },
      {
        type: 'message-stop',
        stopReason: 'end_turn',
        usage: { inputTokens: 1, outputTokens: 0 },
      },
    ];
    // Three empty turns: 1 initial + 2 retries (MAX_EMPTY_RETRIES) → error.
    const { agent, provider, events } = makeAgent([emptyTurn, emptyTurn, emptyTurn]);

    await agent.sendMessage('hi');

    expect(provider.calls).toHaveLength(3);
    const err = events.find((e) => e.type === 'error') as
      | Extract<AgentEvent, { type: 'error' }>
      | undefined;
    expect(err?.message).toMatch(/empty response/i);
  });

  it('repeated identical tool call three times in a row trips the loop guard', async () => {
    const readFile = makeStubTool('read_file', 'same body');
    const sameInputTurn: StreamChunk[] = [
      { type: 'message-start' },
      { type: 'tool-use-start', id: 'x', name: 'read_file' },
      { type: 'tool-use-stop', id: 'x', finalInput: { path: 'same.ts' } },
      {
        type: 'message-stop',
        stopReason: 'tool_use',
        usage: { inputTokens: 1, outputTokens: 1 },
      },
    ];
    const { agent } = makeAgent(
      [sameInputTurn, sameInputTurn, sameInputTurn, [
        { type: 'message-start' },
        { type: 'text-delta', text: 'done' },
        {
          type: 'message-stop',
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ]],
      { tools: [readFile] },
    );

    await agent.sendMessage('repeat');
    // Tool ran on the first two turns; third was short-circuited by the
    // loop guard so the tool was NOT executed a third time.
    expect(readFile.calls).toHaveLength(2);
  });

  it('three identical FAILING calls stop the agent loop with stopReason tool-stuck', async () => {
    // Tool always throws — its catch path marks isError:true and tracks
    // the failure. After three consecutive identical errors the Tier-2
    // guard sets `stuck`, runLoop bails with 'tool-stuck' and emits an
    // error event explaining the stop.
    const dudTool: Tool = {
      capability: 'execute',
      destructive: false,
      definition: {
        name: 'run_tsc',
        description: 'stub run_tsc',
        input_schema: { type: 'object', properties: {} },
      },
      async execute() {
        throw new Error('tsc spawn failed');
      },
    };

    const failingTurn: StreamChunk[] = [
      { type: 'message-start' },
      { type: 'tool-use-start', id: 'rt', name: 'run_tsc' },
      { type: 'tool-use-stop', id: 'rt', finalInput: {} },
      {
        type: 'message-stop',
        stopReason: 'tool_use',
        usage: { inputTokens: 1, outputTokens: 1 },
      },
    ];

    // Script enough turns that without the Tier-2 break the loop would
    // run the full iteration cap. With the break it exits well before.
    const scripts: StreamChunk[][] = [];
    for (let i = 0; i < 6; i++) scripts.push(failingTurn);

    const executes: number[] = [];
    const counted: Tool = {
      ...dudTool,
      async execute() {
        executes.push(1);
        throw new Error('tsc spawn failed');
      },
    };

    const { agent, provider } = makeAgent(scripts, { tools: [counted] });
    await agent.sendMessage('try and fail');

    // Two calls reach the tool. The third is Tier 1 (identical input, twice
    // already), the fourth is Tier 2, and the closing pass is refused at
    // EXECUTION although the script still names run_tsc — a tool taken away
    // has to be taken away where it runs, not only in the list the model is
    // offered, or the pass that asks for an account hands back a fourth
    // attempt at the call that had just failed three times.
    expect(executes).toHaveLength(2);
    // Three attempts, the short-circuited one, one closing pass, and out —
    // nowhere near a wall-clock's worth of iterations.
    expect(provider.calls.length).toBe(5);
  });

  it('spends a last pass on the account, with nothing left to fail with', async () => {
    // The loop used to end on a bare error line, and everything the turn had
    // learned went with it — which file it was after, which input never
    // worked, what it needed from the user. The reader got "same tool failed
    // three times" and a transcript to reconstruct it from.
    //
    // This is not the end-of-turn steering removed on 2026-08-17: that fired
    // on a turn that had FINISHED and bought a second summary. A stuck turn
    // has written none, and the closing pass holds no tool it could fail with.
    const dudTool: Tool = {
      capability: 'execute',
      destructive: false,
      definition: {
        name: 'run_tsc',
        description: 'stub run_tsc',
        input_schema: { type: 'object', properties: {} },
      },
      async execute() {
        throw new Error('tsc spawn failed');
      },
    };
    const closer = makeStubTool('attempt_completion', 'done');
    const failingTurn: StreamChunk[] = [
      { type: 'message-start' },
      { type: 'tool-use-start', id: 'rt', name: 'run_tsc' },
      { type: 'tool-use-stop', id: 'rt', finalInput: {} },
      { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
    ] as unknown as StreamChunk[];

    const scripts: StreamChunk[][] = [];
    for (let i = 0; i < 8; i++) scripts.push(failingTurn);

    const { agent, provider } = makeAgent(scripts, { tools: [dudTool, closer] });
    await agent.sendMessage('try and fail');

    const closing = provider.calls[provider.calls.length - 1]!;
    // Nothing but the calls that END a turn: "try once more" is not a move.
    expect(closing.tools.map((t) => t.name)).toEqual(['attempt_completion']);
    // And the model is told what happened and what to say about it.
    const handoff = JSON.stringify(closing.messages);
    expect(handoff).toMatch(/failed three times with identical input/);
    expect(handoff).toMatch(/Do not claim the task is done/);
  });

  it('ends after the closing pass even when the model ignores it', async () => {
    // The narrowed list can come back EMPTY — a mode or an agent def that
    // carries neither interaction tool — and a model that then writes prose,
    // or names a tool it no longer holds, must not drop back into the loop it
    // was just disarmed for. The end is the harness's, not the model's.
    const dudTool: Tool = {
      capability: 'execute',
      destructive: false,
      definition: {
        name: 'run_tsc',
        description: 'stub run_tsc',
        input_schema: { type: 'object', properties: {} },
      },
      async execute() {
        throw new Error('tsc spawn failed');
      },
    };
    const failingTurn: StreamChunk[] = [
      { type: 'message-start' },
      { type: 'tool-use-start', id: 'rt', name: 'run_tsc' },
      { type: 'tool-use-stop', id: 'rt', finalInput: {} },
      { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
    ] as unknown as StreamChunk[];

    const scripts: StreamChunk[][] = [];
    for (let i = 0; i < 12; i++) scripts.push(failingTurn);

    const { agent, provider } = makeAgent(scripts, { tools: [dudTool] });
    await agent.sendMessage('try and fail');

    // Three attempts, the short-circuited fourth, one closing pass. No more.
    expect(provider.calls.length).toBe(5);
    expect(provider.calls[4]!.tools).toEqual([]);
  });

  it('refuses a tool the closing pass no longer holds, instead of running it', async () => {
    // Narrowing the advertised list is a promise; deps.tools is where it gets
    // kept. Without the execution-side refusal the model could name the tool
    // anyway and get a FOURTH go at the call that had just failed three times
    // — inside the pass whose whole point is that there is nothing left to try.
    let executes = 0;
    const dudTool: Tool = {
      capability: 'execute',
      destructive: false,
      definition: {
        name: 'run_tsc',
        description: 'stub run_tsc',
        input_schema: { type: 'object', properties: {} },
      },
      async execute() {
        executes++;
        throw new Error('tsc spawn failed');
      },
    };
    const failingTurn: StreamChunk[] = [
      { type: 'message-start' },
      { type: 'tool-use-start', id: 'rt', name: 'run_tsc' },
      { type: 'tool-use-stop', id: 'rt', finalInput: {} },
      { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
    ] as unknown as StreamChunk[];

    const scripts: StreamChunk[][] = [];
    for (let i = 0; i < 12; i++) scripts.push(failingTurn);

    // attempt_completion is present, so the narrowed list is NOT empty — the
    // model simply ignores it and asks for run_tsc again.
    const { agent, events } = makeAgent(scripts, {
      tools: [dudTool, makeStubTool('attempt_completion', 'done')],
    });
    await agent.sendMessage('try and fail');

    expect(executes).toBe(2);
    const refusal = events
      .filter((e) => e.type === 'tool-execute-end')
      .map((e) => (e as Extract<AgentEvent, { type: 'tool-execute-end' }>).result)
      .join('\n');
    expect(refusal).toMatch(/is not available\. This turn is over/);
  });

  it('names the APPROACH when the same failure keeps arriving under different arguments', async () => {
    // The shape observed on 2026-09-17, traced from a real run: asked which
    // file defines `resolvePath`, the model sent six regex variants in ten
    // seconds — `resolvePath(p:`, `resolvePath(p: string)`, `resolvePath(p`,
    // `resolvePath(` — five of them failing the same way. Every INPUT
    // differed, so the identical-input tiers never fired and the loop paid
    // for the same mistake until the turn died.
    const attempts: string[] = [];
    const badRegex: Tool = {
      capability: 'read',
      destructive: false,
      definition: {
        name: 'search_files',
        description: 'stub search_files',
        input_schema: { type: 'object', properties: {} },
      },
      async execute(input: Record<string, unknown>) {
        attempts.push(String(input['pattern']));
        // One shape, different offending character each time — exactly what a
        // regex engine returns for a near-miss pattern.
        return {
          content: `Invalid regular expression: /${String(input['pattern'])}/: Unterminated group`,
          isError: true,
        };
      },
    };

    // Three of the four patterns the run actually sent. The fourth it sent,
    // `resolvePath(p:`, normalises differently — `p:/` trips the Windows
    // drive-letter rule in faultShapeOf and comes out as <path>. That is a
    // real edge of the normaliser, pinned in fault-shape.test.ts rather than
    // papered over here; three consecutive failures of one shape is what the
    // guard promises and what the rest of that run supplied.
    const patterns = ['resolvePath(p: string)', 'resolvePath(p', 'resolvePath(', 'resolvePath'];
    const scripts: StreamChunk[][] = patterns.map((pattern, i) => [
      { type: 'message-start' },
      { type: 'tool-use-start', id: `s${i}`, name: 'search_files' },
      { type: 'tool-use-stop', id: `s${i}`, finalInput: { pattern } },
      { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
    ]);
    scripts.push([
      { type: 'message-start' },
      { type: 'text-delta', text: 'giving up on the regex' },
      { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
    ]);

    const { agent, events } = makeAgent(scripts, { tools: [badRegex] });
    await agent.sendMessage('which file defines resolvePath');

    // Every call ran: this is advice, not a block. A third failure of a shape
    // can still be the right call with a genuinely different argument, and
    // refusing it would take away a working escape route.
    expect(attempts).toEqual(patterns);

    const ends = events.filter(
      (e): e is Extract<AgentEvent, { type: 'tool-execute-end' }> => e.type === 'tool-execute-end'
    );
    // Silent for the first two — two can be a typo and a correction.
    expect(ends[0]!.result).not.toMatch(/the approach is/i);
    expect(ends[1]!.result).not.toMatch(/the approach is/i);
    // The third says what is actually wrong, and says the opposite of the
    // older guidance: not "change arguments", which is what the model was
    // already doing, but "do something structurally different".
    expect(ends[2]!.result).toMatch(/the arguments are not the problem/i);
    expect(ends[2]!.result).toMatch(/structurally different/i);
  });

  it('what the model was told is what the transcript shows', async () => {
    // The harness note is appended to the tool result BEFORE the event is
    // emitted. Appending it afterwards would leave the model acting on text
    // the Inspect panel cannot show, and that panel is meant to be the whole
    // truth about a run.
    const dud: Tool = {
      capability: 'read',
      destructive: false,
      definition: {
        name: 'search_files',
        description: 'stub',
        input_schema: { type: 'object', properties: {} },
      },
      async execute() {
        return { content: 'Invalid regular expression: Unterminated group', isError: true };
      },
    };
    const scripts: StreamChunk[][] = [0, 1, 2].map((i) => [
      { type: 'message-start' },
      { type: 'tool-use-start', id: `d${i}`, name: 'search_files' },
      { type: 'tool-use-stop', id: `d${i}`, finalInput: { pattern: `p${i}` } },
      { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
    ]);
    scripts.push([
      { type: 'message-start' },
      { type: 'text-delta', text: 'done' },
      { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
    ]);

    const { agent, provider, events } = makeAgent(scripts, { tools: [dud] });
    await agent.sendMessage('search');

    const emitted = events
      .filter((e): e is Extract<AgentEvent, { type: 'tool-execute-end' }> => e.type === 'tool-execute-end')
      .map((e) => e.result);
    const noted = emitted.find((t) => /the arguments are not the problem/i.test(t ?? ''));
    expect(noted).toBeTruthy();

    // The same text reached the model, in a tool_result block.
    const sent = JSON.stringify(provider.calls.at(-1)?.messages ?? []);
    expect(sent).toContain('The arguments are not the problem');
  });

  it('a mode refusal names a move the MODEL can make, not one only the user can', async () => {
    // Traced 2026-09-17: `vellum task` defaults to ask mode, which filters the
    // write tools. Asked to add a line to README, the model called
    // replace_in_file, was told "switch to a mode that allows writes" — which
    // it has no way to do — and called it twice more before the turn died.
    // A remedy the reader cannot perform is not a remedy.
    const scripts: StreamChunk[][] = [
      [
        { type: 'message-start' },
        { type: 'tool-use-start', id: 'w1', name: 'write_to_file' },
        { type: 'tool-use-stop', id: 'w1', finalInput: { path: 'README.md', content: 'x' } },
        { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'here is the change instead' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
    ];
    // No write tool in the list — exactly what ask mode leaves the model with.
    const { agent, events } = makeAgent(scripts, {
      tools: [makeStubTool('read_file', 'body')],
      mode: 'ask',
    });
    await agent.sendMessage('add a comment to README.md');

    const refusal = events.find(
      (e): e is Extract<AgentEvent, { type: 'tool-execute-end' }> =>
        e.type === 'tool-execute-end' && /not available/i.test(String(e.result))
    );
    expect(refusal).toBeTruthy();
    expect(refusal!.result).toMatch(/you cannot change that from here/i);
    expect(refusal!.result).toMatch(/answer with the change instead/i);
    // The old advice is gone: it sent the model after something out of reach.
    expect(refusal!.result).not.toMatch(/switch to a mode/i);
  });

  it('persists every user / assistant frame when chatPersistence is wired', async () => {
    const appendMessage = vi.fn();
    const fakePersistence = {
      appendMessage,
    } as unknown as import('../persistence/chat-store').ChatPersistence;

    const tool = makeStubTool('read_file', 'body');
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 't', name: 'read_file' },
          { type: 'tool-use-stop', id: 't', finalInput: { path: 'a' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'ok' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [tool], chatPersistence: fakePersistence, currentChatId: 'chat-1' },
    );

    await agent.sendMessage('hi');

    // Persistence sequence: user prompt, assistant(tool_use), user(tool_result), assistant(text).
    const calls = appendMessage.mock.calls;
    expect(calls).toHaveLength(4);
    expect(calls[0]![1]).toBe('user');
    expect(calls[1]![1]).toBe('assistant');
    expect(calls[2]![1]).toBe('user');
    expect(calls[3]![1]).toBe('assistant');
  });

  /**
   * Whose error it was, recorded where it is known.
   *
   * A persisted `tool_result` carries `type`, `tool_use_id`, `content` and
   * `is_error` and nothing else, so reading the archive back could only count
   * errors. Measured on this machine's archive, all thirty-six had no kind —
   * and at least eleven were the harness working: five writes refused for an
   * unloaded skill, six `design_contrast` exits reporting the count its own
   * description calls the finding. `ToolMetricsStore` has always drawn that
   * line; the transcript never could.
   */
  it('records WHOSE error a failed tool call answered with', async () => {
    const saveToolOutcome = vi.fn();
    const fakePersistence = {
      appendMessage: vi.fn(),
      saveToolOutcome,
    } as unknown as import('../persistence/chat-store').ChatPersistence;

    const refuses: Tool = {
      capability: 'read',
      destructive: false,
      definition: { name: 'read_file', description: 'stub', input_schema: { type: 'object', properties: {} } },
      async execute() {
        return { content: 'Not written — read it first.', isError: true, errorKind: 'refusal' };
      },
    };

    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 't', name: 'read_file' },
          { type: 'tool-use-stop', id: 't', finalInput: { path: 'a' } },
          { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'ok' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
      ],
      { tools: [refuses], chatPersistence: fakePersistence, currentChatId: 'chat-1' },
    );

    await agent.sendMessage('hi');

    expect(saveToolOutcome).toHaveBeenCalledWith('chat-1', 't', 'refusal');
  });

  it('defaults a failure that names no kind to a fault, the way the type reads', async () => {
    const saveToolOutcome = vi.fn();
    const fakePersistence = {
      appendMessage: vi.fn(),
      saveToolOutcome,
    } as unknown as import('../persistence/chat-store').ChatPersistence;

    const breaks: Tool = {
      capability: 'read',
      destructive: false,
      definition: { name: 'read_file', description: 'stub', input_schema: { type: 'object', properties: {} } },
      async execute() {
        return { content: 'boom', isError: true };
      },
    };

    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 't', name: 'read_file' },
          { type: 'tool-use-stop', id: 't', finalInput: { path: 'a' } },
          { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'ok' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
      ],
      { tools: [breaks], chatPersistence: fakePersistence, currentChatId: 'chat-1' },
    );

    await agent.sendMessage('hi');

    expect(saveToolOutcome).toHaveBeenCalledWith('chat-1', 't', 'fault');
  });

  it('records nothing for a call that succeeded — there is no kind to record', async () => {
    const saveToolOutcome = vi.fn();
    const fakePersistence = {
      appendMessage: vi.fn(),
      saveToolOutcome,
    } as unknown as import('../persistence/chat-store').ChatPersistence;

    const tool = makeStubTool('read_file', 'body');
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 't', name: 'read_file' },
          { type: 'tool-use-stop', id: 't', finalInput: { path: 'a' } },
          { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'ok' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
      ],
      { tools: [tool], chatPersistence: fakePersistence, currentChatId: 'chat-1' },
    );

    await agent.sendMessage('hi');

    expect(saveToolOutcome).not.toHaveBeenCalled();
  });

  it('abort() during a stream resolves the turn as aborted', async () => {
    // Provider that hangs until aborted.
    const provider: Provider = {
      id: 'anthropic',
      displayName: 'Stub',
      models: [
        {
          id: 'stub-model',
          displayName: 'Stub',
          contextWindow: 200_000,
          inputCostPerMTok: 0,
          outputCostPerMTok: 0,
          supportsFunctionCalling: true,
          supportsParallelToolUse: false,
          supportsStreaming: true,
        },
      ],
      stream(req: StreamRequest) {
        return {
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            yield { type: 'message-start' };
            await new Promise((resolve, reject) => {
              req.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            });
          },
        };
      },
    };
    const agent = new Agent({
      provider,
      apiKey: 'k',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: workspaceStub,
      mainWindow: null,
      diffQueue: diffQueueStub,
      terminal: terminalStub,
    });
    const events: AgentEvent[] = [];
    agent.on((e) => events.push(e));

    const promise = agent.sendMessage('hang');
    // Abort after the stream gets going.
    await new Promise((r) => setTimeout(r, 10));
    agent.abort();
    await promise;

    expect(events.map((e) => e.type)).toContain('aborted');
  });

  it('reset() clears history and active abort', async () => {
    const { agent } = makeAgent([
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'a' },
        {
          type: 'message-stop',
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ],
    ]);
    await agent.sendMessage('hi');
    expect(agent.getHistory()).toHaveLength(2);
    agent.reset();
    expect(agent.getHistory()).toHaveLength(0);
  });

  it('canonical Anthropic tool-name aliases resolve (Read → read_file)', async () => {
    const readFile = makeStubTool('read_file', 'aliased body');
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          // Model emits the Anthropic-canonical "Read" name — alias map should
          // resolve it to our snake_case `read_file`.
          { type: 'tool-use-start', id: 'a', name: 'Read' },
          { type: 'tool-use-stop', id: 'a', finalInput: { path: 'x.ts' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'ok' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [readFile] },
    );

    await agent.sendMessage('please Read x.ts');
    expect(readFile.calls).toEqual([{ path: 'x.ts' }]);
  });

  /**
   * The permission pair, two more of the events `HooksTab` offers and nothing
   * fired.
   *
   * `PermissionEngine.decide` is pure and synchronous, so the hooks belong at
   * the one place its answer is ACTED on — here, where the three refusal
   * sources meet: the engine's own policy, a hook, and the user at the
   * approval prompt. `by` names which, for a matcher.
   *
   * A hook can only TIGHTEN. `block` denies; there is deliberately no path
   * from `continue` to allow — it falls through to the ordinary approval
   * prompt — so a hook cannot grant permission the engine withheld. That is
   * safe by construction and pinned below anyway, since it is the property
   * that would be quietly lost.
   */
  function permissionHarness(opts: {
    outcome: 'deny' | 'ask';
    approval?: 'allow' | 'deny';
    hookBlocks?: boolean;
  }) {
    const fired: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const hooks = {
      fire: vi.fn(async (event: string, payload: Record<string, unknown>) => {
        fired.push({ event, payload });
        if (event === 'PermissionRequest' && opts.hookBlocks) {
          return { hookId: 'h1', outcome: 'block', reason: 'policy says no', durationMs: 1 };
        }
        return null;
      }),
    } as unknown as import('../hooks/manager').HookManager;

    const asked: Array<Record<string, unknown>> = [];
    const toolApprovalQueue = {
      request: vi.fn(async (req: Record<string, unknown>) => {
        asked.push(req);
        return { decision: opts.approval ?? 'allow' };
      }),
    } as unknown as import('../permissions/tool-approval-queue').ToolApprovalQueue;

    const permissionEngine = {
      decideForTool: () => ({ outcome: opts.outcome, reason: 'mode says no', source: 'mode' }),
      getMode: () => 'ask',
      getRulesStore: () => null,
    } as unknown as import('../permissions/permission-engine').PermissionEngine;

    const readFile = makeStubTool('read_file', 'THE FILE');
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tu_p', name: 'read_file' },
          { type: 'tool-use-stop', id: 'tu_p', finalInput: { path: 'x.ts' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'done' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [readFile], hooks, permissionEngine, toolApprovalQueue },
    );
    return { agent, fired, asked, readFile };
  }

  it('fires PermissionDenied when the engine refuses on policy', async () => {
    const h = permissionHarness({ outcome: 'deny' });
    await h.agent.sendMessage('read it');

    const denied = h.fired.find((f) => f.event === 'PermissionDenied');
    expect(denied, 'the refusal was silent').toBeDefined();
    expect(denied!.payload['name']).toBe('read_file');
    expect(denied!.payload['by']).toBe('policy');
    expect(h.readFile.calls).toEqual([]);
  });

  it('fires PermissionRequest before a human is asked', async () => {
    const h = permissionHarness({ outcome: 'ask', approval: 'allow' });
    await h.agent.sendMessage('read it');

    const req = h.fired.findIndex((f) => f.event === 'PermissionRequest');
    expect(req, 'nothing announced the question').toBeGreaterThan(-1);
    // Asked, then — with no hook answer — the user was asked as usual.
    expect(h.asked).toHaveLength(1);
    expect(h.readFile.calls).toEqual([{ path: 'x.ts' }]);
  });

  it('a hook answering block denies it, and the user is never asked', async () => {
    const h = permissionHarness({ outcome: 'ask', hookBlocks: true });
    await h.agent.sendMessage('read it');

    expect(h.asked, 'the prompt fired anyway').toEqual([]);
    expect(h.readFile.calls).toEqual([]);
    const denied = h.fired.find((f) => f.event === 'PermissionDenied');
    expect(denied!.payload['by']).toBe('hook');
    expect(denied!.payload['reason']).toContain('policy says no');
  });

  it('a hook cannot turn an ask into an allow', async () => {
    // `continue` is the only other answer, and it falls through to the
    // prompt. The tool runs only because the USER allowed it.
    const h = permissionHarness({ outcome: 'ask', approval: 'deny' });
    await h.agent.sendMessage('read it');

    expect(h.asked).toHaveLength(1);
    expect(h.readFile.calls, 'a hook granted what the engine withheld').toEqual([]);
    const denied = h.fired.find((f) => f.event === 'PermissionDenied');
    expect(denied!.payload['by']).toBe('user');
  });

  /**
   * The batch boundary, the last of the twelve with an obvious producer.
   *
   * "Run something once the agent has finished a round of tool calls" is the
   * classic automation, and `PostToolBatch` was in the dropdown with nothing
   * behind it. It fires from the `finally` that already closes the frame, so
   * a batch that threw, was stopped mid-way, or lost its window still
   * reports — those are exactly the rounds worth reacting to.
   */
  it('fires PostToolBatch once a round of tool calls is over', async () => {
    const fired: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const hooks = {
      fire: vi.fn(async (event: string, payload: Record<string, unknown>) => {
        fired.push({ event, payload });
        return null;
      }),
    } as unknown as import('../hooks/manager').HookManager;

    const readFile = makeStubTool('read_file', 'ok');
    const listFiles = makeStubTool('list_files', 'ok');
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tu_1', name: 'read_file' },
          { type: 'tool-use-stop', id: 'tu_1', finalInput: { path: 'a.ts' } },
          { type: 'tool-use-start', id: 'tu_2', name: 'list_files' },
          { type: 'tool-use-stop', id: 'tu_2', finalInput: { path: '.' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'done' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [readFile, listFiles], hooks },
    );

    await agent.sendMessage('go');

    const batch = fired.filter((f) => f.event === 'PostToolBatch');
    expect(batch, 'the round ended in silence').toHaveLength(1);
    expect(batch[0]!.payload['count']).toBe(2);
    expect(batch[0]!.payload['failed']).toBe(0);
    // `HookManager.matches` regex-tests `name`, so a matcher of one tool in
    // the round matches the round.
    expect(String(batch[0]!.payload['name'])).toContain('list_files');
    // It comes after the calls it is reporting on, not before them.
    const lastPost = fired.map((f) => f.event).lastIndexOf('PostToolUse');
    const at = fired.map((f) => f.event).indexOf('PostToolBatch');
    expect(at).toBeGreaterThan(lastPost);
  });

  it('counts the failures in the round it reports', async () => {
    const fired: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const hooks = {
      fire: vi.fn(async (event: string, payload: Record<string, unknown>) => {
        fired.push({ event, payload });
        return null;
      }),
    } as unknown as import('../hooks/manager').HookManager;

    const ok = makeStubTool('read_file', 'ok');
    const bad: Tool = {
      capability: 'read',
      destructive: false,
      definition: { name: 'list_files', description: 'd', input_schema: { type: 'object' } },
      execute: async () => ({ content: 'no', isError: true }),
    };
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tu_1', name: 'read_file' },
          { type: 'tool-use-stop', id: 'tu_1', finalInput: { path: 'a.ts' } },
          { type: 'tool-use-start', id: 'tu_2', name: 'list_files' },
          { type: 'tool-use-stop', id: 'tu_2', finalInput: { path: '.' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'done' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [ok, bad], hooks },
    );

    await agent.sendMessage('go');

    const batch = fired.find((f) => f.event === 'PostToolBatch')!;
    expect(batch.payload['count']).toBe(2);
    expect(batch.payload['failed']).toBe(1);
  });

  it('PreToolUse hook returning "block" prevents tool execution', async () => {
    // Minimal HookManager stub — only the .fire() surface is touched by
    // the agent loop, so we mimic just that and assert on call shape.
    const fired: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const hooks = {
      fire: vi.fn(async (event: string, payload: Record<string, unknown>) => {
        fired.push({ event, payload });
        if (event === 'PreToolUse' && payload['name'] === 'read_file') {
          return { hookId: 'h1', outcome: 'block', reason: 'security policy', durationMs: 1 };
        }
        return null;
      }),
    } as unknown as import('../hooks/manager').HookManager;

    const readFile = makeStubTool('read_file', 'NEVER SEEN');
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tu_b', name: 'read_file' },
          { type: 'tool-use-stop', id: 'tu_b', finalInput: { path: 'secret.env' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'blocked' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [readFile], hooks },
    );

    await agent.sendMessage('read it');

    // Tool's execute() must NOT have been called.
    expect(readFile.calls).toEqual([]);

    // The PreToolUse fire must have happened with the right payload.
    const preFire = fired.find(
      (f) => f.event === 'PreToolUse' && f.payload['name'] === 'read_file',
    );
    expect(preFire).toBeDefined();

    // The tool_result message in history must carry the block reason so
    // the model sees why nothing happened.
    const history = agent.getHistory();
    const userTurn = history[2];
    expect(userTurn?.role).toBe('user');
    const toolResult = (userTurn?.content as Array<{ type: string; content: unknown }>)[0];
    expect(toolResult?.type).toBe('tool_result');
    const content = String(toolResult?.content ?? '');
    expect(content).toContain('security policy');
  });

  it('PostToolUse fires with the tool result after a successful execute', async () => {
    const fired: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const hooks = {
      fire: vi.fn(async (event: string, payload: Record<string, unknown>) => {
        fired.push({ event, payload });
        return null;
      }),
    } as unknown as import('../hooks/manager').HookManager;

    const readFile = makeStubTool('read_file', 'file body');
    const { agent } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tu_p', name: 'read_file' },
          { type: 'tool-use-stop', id: 'tu_p', finalInput: { path: 'a.ts' } },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'done' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [readFile], hooks },
    );

    await agent.sendMessage('read');

    expect(readFile.calls).toEqual([{ path: 'a.ts' }]);
    const post = fired.find((f) => f.event === 'PostToolUse');
    expect(post).toBeDefined();
    expect(post?.payload['name']).toBe('read_file');
    expect(post?.payload['result']).toBe('file body');
  });

  // --------------------------------------------------------------------------
  // Edge-case / failure-mode tests
  // --------------------------------------------------------------------------

  it('provider stream throws mid-turn — emits error event and does not crash', async () => {
    // The provider yields one chunk then throws. The agent's catch block in
    // singleTurn() should absorb the exception, emit an 'error' event, and
    // return 'error' — NOT propagate to the caller.
    //
    // NOTE: the current implementation does handle this correctly via the
    // try/catch in singleTurn(). No turn-end is emitted on the error path —
    // that is intentional (turn-end is inside the try block, before catch).
    const provider: Provider = {
      id: 'anthropic',
      displayName: 'Stub',
      models: [
        {
          id: 'stub-model',
          displayName: 'Stub',
          contextWindow: 200_000,
          inputCostPerMTok: 0,
          outputCostPerMTok: 0,
          supportsFunctionCalling: true,
          supportsParallelToolUse: false,
          supportsStreaming: true,
        },
      ],
      stream() {
        return {
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            yield { type: 'message-start' };
            throw new Error('network failure mid-stream');
          },
        };
      },
    };

    const agent = new Agent({
      provider,
      apiKey: 'k',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [],
      workspace: workspaceStub,
      mainWindow: null,
      diffQueue: diffQueueStub,
      terminal: terminalStub,
    });
    const events: AgentEvent[] = [];
    agent.on((e) => events.push(e));

    // Must resolve (not reject) — the agent absorbs the exception.
    await expect(agent.sendMessage('hi')).resolves.toBeUndefined();

    const errEvent = events.find((e) => e.type === 'error') as
      | Extract<AgentEvent, { type: 'error' }>
      | undefined;
    expect(errEvent).toBeDefined();
    expect(errEvent?.message).toMatch(/network failure/i);

    // History must contain exactly the user message — no partial assistant
    // frame from the incomplete stream.
    expect(agent.getHistory()).toHaveLength(1);
    expect(agent.getHistory()[0]!.role).toBe('user');
  });

  it('tool throws a non-Error value — loop continues and result carries the string', async () => {
    // executeTool catch branch: `err instanceof Error ? err.message : String(err)`
    // So a thrown string like 'oops string' should end up as the tool_result content.
    const throwingTool: Tool & { calls: Record<string, unknown>[] } = {
      capability: 'read',
      destructive: false,
      definition: {
        name: 'bad_tool',
        description: 'always throws a primitive',
        input_schema: { type: 'object', properties: {} },
      },
      async execute() {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'oops string';
      },
      calls: [],
    };

    const { agent, provider } = makeAgent(
      [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'tt_1', name: 'bad_tool' },
          { type: 'tool-use-stop', id: 'tt_1', finalInput: {} },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        // Second turn — model reacts to the error result.
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'handled the error' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [throwingTool] },
    );

    await agent.sendMessage('trigger throw');

    // Two provider calls: tool turn + recovery turn.
    expect(provider.calls).toHaveLength(2);

    // The tool_result in history must be is_error:true and carry 'oops string'.
    const history = agent.getHistory();
    // user(prompt) → assistant(tool_use) → user(tool_result) → assistant(text)
    expect(history).toHaveLength(4);
    const toolResultMsg = history[2]!;
    expect(toolResultMsg.role).toBe('user');
    const block = (toolResultMsg.content as Array<{
      type: string;
      content: unknown;
      is_error?: boolean;
    }>)[0];
    expect(block?.type).toBe('tool_result');
    expect(block?.is_error).toBe(true);
    expect(String(block?.content)).toContain('oops string');
  });

  it('abort() during a tool — signal is forwarded to ToolContext and aborted event fires', async () => {
    // Documents the actual cancellation surface: agent.abort() fires the
    // AbortController that is passed to ToolContext.signal. A well-behaved
    // tool can honour it; a tool that doesn't will finish naturally.
    //
    // The tool here resolves immediately once the abort signal fires.
    // We use a Promise race inside the tool: either it resolves via the
    // signal or (if abort comes before addEventListener is set up) via
    // a microtask poll on signal.aborted — so it is never stuck.
    let abortSignalReceived = false;

    const abortableTool: Tool & { calls: Record<string, unknown>[] } = {
      capability: 'read',
      destructive: false,
      definition: {
        name: 'slow_tool',
        description: 'resolves once abort signal fires',
        input_schema: { type: 'object', properties: {} },
      },
      async execute(_input: Record<string, unknown>, ctx) {
        await new Promise<void>((resolve) => {
          if (ctx.signal.aborted) {
            abortSignalReceived = true;
            resolve();
            return;
          }
          ctx.signal.addEventListener('abort', () => {
            abortSignalReceived = true;
            resolve();
          }, { once: true });
        });
        return { content: 'done after abort' };
      },
      calls: [],
    };

    // Provider: stream completes synchronously (tool_use), then tool hangs
    // until aborted. A second call (after tool resolves + loop continues)
    // returns the default end_turn script from stubProvider.
    const provider: Provider & { streamCalls: number } = {
      id: 'anthropic',
      displayName: 'Stub',
      streamCalls: 0,
      models: [
        {
          id: 'stub-model',
          displayName: 'Stub',
          contextWindow: 200_000,
          inputCostPerMTok: 0,
          outputCostPerMTok: 0,
          supportsFunctionCalling: true,
          supportsParallelToolUse: false,
          supportsStreaming: true,
        },
      ],
      stream(this: { streamCalls: number }) {
        this.streamCalls++;
        if (this.streamCalls === 1) {
          return streamFrom([
            { type: 'message-start' },
            { type: 'tool-use-start', id: 'ab_1', name: 'slow_tool' },
            { type: 'tool-use-stop', id: 'ab_1', finalInput: {} },
            {
              type: 'message-stop',
              stopReason: 'tool_use',
              usage: { inputTokens: 1, outputTokens: 1 },
            },
          ]);
        }
        // Second call: end the loop cleanly.
        return streamFrom([
          { type: 'message-start' },
          { type: 'text-delta', text: 'recovered' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ]);
      },
    };

    const agent = new Agent({
      provider,
      apiKey: 'k',
      model: 'stub-model',
      mode: MODES.agent,
      tools: [abortableTool],
      workspace: workspaceStub,
      mainWindow: null,
      diffQueue: diffQueueStub,
      terminal: terminalStub,
    });
    const events: AgentEvent[] = [];
    agent.on((e) => events.push(e));

    const promise = agent.sendMessage('run slow tool');
    // Yield to the microtask queue so the stream finishes and the tool starts.
    await Promise.resolve();
    await Promise.resolve();
    agent.abort();
    await promise;

    expect(abortSignalReceived).toBe(true);
    expect(events.map((e) => e.type)).toContain('aborted');
  });

  it('abort during tool execution stops the loop — no fresh model call', async () => {
    // Reproduces the swallowed-abort bug: `currentAbort` is recreated at the top
    // of every singleTurn and nulled in its finally, so an abort landing during
    // tool execution (after this iteration's stream already completed) used to be
    // lost when the next iteration installed a fresh, non-aborted controller —
    // the loop kept going. The sticky `abortRequested` flag + the
    // between-iteration check must stop it instead.
    let toolStarted = false;
    const slowTool: Tool & { calls: Record<string, unknown>[] } = {
      capability: 'read',
      destructive: false,
      definition: {
        name: 'read_file',
        description: 'resolves when aborted',
        input_schema: { type: 'object', properties: {} },
      },
      async execute(_input, ctx) {
        toolStarted = true;
        await new Promise<void>((resolve) => {
          if (ctx.signal.aborted) { resolve(); return; }
          ctx.signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return { content: 'aborted mid-read' };
      },
      calls: [],
    };

    const { agent, provider, events } = makeAgent(
      [
        // Turn 1: model requests the tool.
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 's1', name: 'read_file' },
          { type: 'tool-use-stop', id: 's1', finalInput: { path: 'a.ts' } },
          { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
        // Turn 2: must NEVER run — if the abort were swallowed the loop would
        // consume this and stream the forbidden text.
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'SHOULD_NOT_APPEAR' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
      ],
      { tools: [slowTool] },
    );

    const promise = agent.sendMessage('read then abort');
    // Pump microtasks until the tool is mid-execution, then abort.
    while (!toolStarted) await Promise.resolve();
    agent.abort();
    await promise;

    // Exactly ONE model call — the loop stopped after the aborted tool.
    expect(provider.calls).toHaveLength(1);
    expect(events.map((e) => e.type)).toContain('aborted');
    expect(
      events.some(
        (e) => e.type === 'text-delta' && (e as { text: string }).text.includes('SHOULD_NOT_APPEAR'),
      ),
    ).toBe(false);
  });

  it('retries a transient pre-stream 429 on the provider stream and recovers', async () => {
    // Proves streamWithRetry is wired into the agent's stream: a retryable error
    // raised before the first chunk is retried (not surfaced), and the recovered
    // attempt produces the answer.
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const provider: Provider = {
        id: 'anthropic',
        displayName: 'Stub',
        models: [
          {
            id: 'stub-model',
            displayName: 'Stub',
            contextWindow: 200_000,
            inputCostPerMTok: 0,
            outputCostPerMTok: 0,
            supportsFunctionCalling: true,
            supportsParallelToolUse: false,
            supportsStreaming: true,
          },
        ],
        stream() {
          attempts++;
          if (attempts === 1) {
            // First attempt throws a retryable 429 before yielding any chunk.
            return {
              // eslint-disable-next-line require-yield
              async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
                throw Object.assign(new Error('rate limited'), { status: 429 });
              },
            };
          }
          return streamFrom([
            { type: 'message-start' },
            { type: 'text-delta', text: 'recovered after retry' },
            { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
          ]);
        },
      };
      const agent = new Agent({
        provider,
        apiKey: 'k',
        model: 'stub-model',
        mode: MODES.agent,
        tools: [],
        workspace: workspaceStub,
        mainWindow: null,
        diffQueue: diffQueueStub,
        terminal: terminalStub,
      });
      const events: AgentEvent[] = [];
      agent.on((e) => events.push(e));

      const promise = agent.sendMessage('hi');
      await vi.runAllTimersAsync();
      await promise;

      // Two stream attempts: the 429, then the success.
      expect(attempts).toBe(2);
      // The retry absorbed the 429 — no error surfaced to the user.
      expect(events.find((e) => e.type === 'error')).toBeUndefined();
      const last = agent.getHistory().at(-1);
      const textBlock = (last?.content as Array<{ type: string; text?: string }>).find(
        (b) => b.type === 'text',
      );
      expect(textBlock?.text).toBe('recovered after retry');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sendMessage after ask_followup_question resumes from a clean state', async () => {
    // First turn: model asks a follow-up → loop pauses (awaiting_user).
    // Second turn (follow-up sendMessage): loop starts fresh with the new user
    // text; exactly one more provider call is made and history grows by 2.
    const ask = makeStubTool('ask_followup_question', 'q');
    const { agent, provider } = makeAgent(
      [
        // Turn 1: ask_followup_question → pause
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'q1', name: 'ask_followup_question' },
          {
            type: 'tool-use-stop',
            id: 'q1',
            finalInput: { question: 'which option?' },
          },
          {
            type: 'message-stop',
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
        // Turn 2 (after resume): model responds with end_turn
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'got your answer' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ],
      ],
      { tools: [ask] },
    );

    await agent.sendMessage('ambiguous request');

    // Paused after 1 provider call.
    expect(provider.calls).toHaveLength(1);

    const historyBeforeResume = agent.getHistory().length;

    // User answers the follow-up.
    await agent.sendMessage('option A');

    // Exactly one additional model call on resume.
    expect(provider.calls).toHaveLength(2);

    // History grew: new user message + new assistant message.
    expect(agent.getHistory().length).toBe(historyBeforeResume + 2);

    // The new user message must be 'option A'.
    const newUserMsg = agent.getHistory()[historyBeforeResume];
    expect(newUserMsg?.role).toBe('user');
    expect(newUserMsg?.content).toBe('option A');

    // Final assistant message must contain 'got your answer'.
    const lastMsg = agent.getHistory().at(-1);
    expect(lastMsg?.role).toBe('assistant');
    const textBlock = (lastMsg?.content as Array<{ type: string; text?: string }>).find(
      (b) => b.type === 'text',
    );
    expect(textBlock?.text).toBe('got your answer');
  });
});

describe('Agent — how a turn is allowed to end', () => {
  const rootedWorkspace = {
    getRoot: () => 'C:/work/repo',
    resolvePath: (p: string) => `C:/work/repo/${p}`,
    adoptScratchRoot: async () => null,
    getAllFiles: async () => [],
    listFiles: async () => [],
  } as unknown as import('../workspace/service').WorkspaceService;

  const writeTool = (): Tool => ({
    capability: 'write',
    destructive: false,
    definition: { name: 'write_to_file', description: 'stub', input_schema: { type: 'object', properties: {} } },
    async execute() {
      return { content: 'Wrote it.' };
    },
  });

  const planTool = (): Tool => ({
    capability: 'interact',
    destructive: false,
    definition: { name: 'update_plan', description: 'stub', input_schema: { type: 'object', properties: {} } },
    async execute() {
      return { content: 'Plan 1/2' };
    },
  });

  const writeCall = (): StreamChunk[] => [
    { type: 'message-start' },
    { type: 'tool-use-start', id: 'w1', name: 'write_to_file' },
    { type: 'tool-use-stop', id: 'w1', finalInput: { path: 'src/a.ts', content: 'x' } },
    { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
  ];
  const proseClose = (text: string): StreamChunk[] => [
    { type: 'message-start' },
    { type: 'text-delta', text },
    { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
  ];
  const lastUserText = (call: { messages: Array<{ role: string; content: unknown }> }): string => {
    const lastUser = [...call.messages].reverse().find((m) => m.role === 'user')!;
    return typeof lastUser.content === 'string'
      ? lastUser.content
      : (lastUser.content as Array<{ type: string; text?: string }>).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
  };

  it('a write followed by a prose close is a finished turn — no nudge, no second summary', async () => {
    // The model wrote its summary and stopped. Asking it for attempt_completion
    // on top bought a second reasoning block and a second summary in another
    // language (user screenshot 2026-09-02).
    const { agent, provider, events } = makeAgent(
      [writeCall(), proseClose('index.html oluşturuldu ve içeriği kontrol edildi.')],
      { tools: [writeTool()], workspace: rootedWorkspace },
    );
    await agent.sendMessage('bana tek html landing page tasarla');
    expect(provider.calls).toHaveLength(2);
    const finals = events.filter((e) => e.type === 'turn-end' && (e as { final?: boolean }).final === true);
    expect(finals).toHaveLength(1);
  });

  it('a prose close with plan steps still open gets the open steps back, once', async () => {
    const scripts: StreamChunk[][] = [
      [
        { type: 'message-start' },
        { type: 'tool-use-start', id: 'p1', name: 'update_plan' },
        { type: 'tool-use-stop', id: 'p1', finalInput: { steps: [
          { title: 'Add clamp', status: 'completed' },
          { title: 'Add the test', status: 'pending' },
        ] } },
        { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
      proseClose('Done: clamp added.'),
      proseClose('Right — the test too. Done.'),
    ];
    const { agent, provider } = makeAgent(scripts, { tools: [planTool()], workspace: rootedWorkspace });
    await agent.sendMessage('add clamp and a test');
    expect(provider.calls).toHaveLength(3);
    const text = lastUserText(provider.calls[2]!);
    expect(text).toContain('[plan]');
    expect(text).toContain('Add the test');
    expect(text).not.toContain('Add clamp');
  });

  it('a turn that wrote nothing and kept no plan is left alone', async () => {
    const { agent, provider } = makeAgent([proseClose('The answer is 4.')], { workspace: rootedWorkspace });
    await agent.sendMessage('what is 2+2');
    expect(provider.calls).toHaveLength(1);
  });
});

describe('Agent — a max_tokens cutoff stays inside one run', () => {
  it('does not split the run when the model is cut off and continues', async () => {
    // The reported case: gpt-oss hit the output cap mid-run. runLoop nudged it
    // to continue, but the turn had already been declared final, so the next
    // iteration's message-start opened a SECOND "Worked for X" block that
    // carried on the first one's work.
    const { agent, events } = makeAgent([
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'first half' },
        {
          type: 'message-stop',
          stopReason: 'max_tokens',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ],
      [
        { type: 'message-start' },
        { type: 'text-delta', text: ' second half' },
        {
          type: 'message-stop',
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ],
    ]);

    await agent.sendMessage('write something long');

    const ends = events.filter((e) => e.type === 'turn-end') as Array<{
      type: 'turn-end';
      final?: boolean;
    }>;
    // Two iterations ran…
    expect(events.filter((e) => e.type === 'message-start')).toHaveLength(2);
    // …inside ONE run: a single final close, and one turn-started.
    expect(ends.filter((e) => e.final === true)).toHaveLength(1);
    expect(ends[ends.length - 1]!.final).toBe(true);
    expect(events.filter((e) => e.type === 'turn-started')).toHaveLength(1);
  });
});

describe('Agent — a tool call typed in the chat template runs as the call it is', () => {
  it('turns a trailing <tool_call:…> into an executed tool use and strips it from the text', async () => {
    const seen: string[] = [];
    const reader: Tool = {
      capability: 'read',
      destructive: false,
      definition: { name: 'read_file', description: 'stub', input_schema: { type: 'object', properties: {} } },
      async execute(input) {
        seen.push(String(input['path']));
        return { content: 'const a = 1;' };
      },
    };
    const scripts: StreamChunk[][] = [
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'Bakıyorum.\n<tool_call:read_file{path:<|">src/a.ts<|">}<tool_call|>' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'a is 1.' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
    ];
    const { agent, provider, events } = makeAgent(scripts, {
      tools: [reader],
      workspace: {
        getRoot: () => 'C:/work/repo',
        resolvePath: (p: string) => `C:/work/repo/${p}`,
        adoptScratchRoot: async () => null,
        getAllFiles: async () => [],
        listFiles: async () => [],
      } as unknown as import('../workspace/service').WorkspaceService,
    });
    await agent.sendMessage('what is a');
    expect(seen).toEqual(['src/a.ts']);
    expect(provider.calls).toHaveLength(2);
    const history = agent.getHistory();
    const first = history.find((m) => m.role === 'assistant')!;
    const blocks = first.content as Array<{ type: string; text?: string; name?: string }>;
    expect(blocks.find((b) => b.type === 'text')?.text).toBe('Bakıyorum.');
    expect(blocks.find((b) => b.type === 'tool_use')?.name).toBe('read_file');
    expect(events.some((e) => e.type === 'text-replace-tail')).toBe(true);
    expect(events.some((e) => e.type === 'tool-execute-end' && (e as { name?: string }).name === 'read_file')).toBe(true);
  });
});
