import { describe, it, expect } from 'vitest';
import { Agent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';
import type { Tool } from '../tools/types';

/**
 * An `ask` nobody can answer used to run.
 *
 * `executeTool` reads `if (decision.outcome === 'ask' && this.deps.toolApprovalQueue)`
 * with no else, so a host that holds a `PermissionEngine` and no approval
 * surface fell straight past the branch and executed the call. The engine's
 * own comment says what that costs: the danger gate returns `ask` for
 * catastrophe-class shell lines "even in bypass mode", because "the user opted
 * out of routine prompts, not out of a seatbelt". With nobody to ask, the
 * seatbelt was the one thing the fall-through removed.
 *
 * It is the same asymmetry this codebase keeps finding in its optional deps —
 * an absent `fileStateTracker` is no gate, an absent `privacy` is no
 * redaction, an absent `spendManager` is no limit — except that here the
 * engine is PRESENT and says no, and the missing piece is only the surface
 * that would carry the question.
 *
 * A refusal is the honest answer and already has a name: `ToolContext`'s own
 * doc lists "a command that waits for a keyboard nobody is at" under
 * `refusal`. It is not a `fault` — the tool did not fail, it never ran — and
 * counting it as one would teach the model to hesitate about a tool that
 * works, which is the reason that distinction exists.
 */

function scripted(chunks: StreamChunk[][]): Provider {
  let i = 0;
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream(_req: StreamRequest) {
      const script =
        chunks[i++] ??
        ([
          { type: 'message-start' },
          { type: 'text-delta', text: 'ok' },
          {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
        ] as unknown as StreamChunk[]);
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of script) yield c;
        },
      };
    },
  } as unknown as Provider;
}

const DANGER = 'Destructive command detected: recursive force delete (rm -rf).';

const shellTurn = [
  { type: 'message-start' },
  { type: 'tool-use-start', id: 'x1', name: 'execute_command' },
  { type: 'tool-use-stop', id: 'x1', finalInput: { command: 'rm -rf /' } },
  { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

const endTurn = [
  { type: 'message-start' },
  { type: 'text-delta', text: 'done' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
] as unknown as StreamChunk[];

/** An engine that answers `ask` the way the danger gate does. */
const askingEngine = {
  getMode: () => 'bypass-permissions',
  decideForTool: () => ({ outcome: 'ask', reason: DANGER, source: 'rule' }),
  getRulesStore: () => null,
};

function run(extra: Record<string, unknown>): {
  ran: string[];
  agent: Agent;
  kinds: string[];
} {
  const ran: string[] = [];
  const kinds: string[] = [];
  const shellTool: Tool = {
    capability: 'execute',
    destructive: true,
    definition: {
      name: 'execute_command',
      description: 'run a command',
      input_schema: { type: 'object', properties: {} },
    },
    async execute(input: unknown) {
      ran.push((input as { command: string }).command);
      return { content: 'ran' };
    },
  } as unknown as Tool;

  const agent = new Agent({
    provider: scripted([shellTurn, endTurn, endTurn]),
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [shellTool],
    workspace: {
      getRoot: () => null,
      resolvePath: (p: string) => p,
      getAllFiles: async () => [],
    } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    ...extra,
  } as never);
  agent.on((e) => {
    if (e.type === 'tool-execute-end' && e.isError) kinds.push(e.errorKind ?? 'fault');
  });
  return { ran, agent, kinds };
}

/** Every tool_result the turn produced, as text. */
function resultsOf(agent: Agent): string {
  return agent
    .getHistory()
    .filter((m) => m.role === 'user')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n');
}

describe('a permission question with nobody to answer it', () => {
  it('refuses the call instead of running it', async () => {
    const { ran, agent } = run({ permissionEngine: askingEngine });
    await agent.sendMessage('clean up');

    expect(ran, 'a catastrophe-class command ran with nobody asked').toEqual([]);
    // The model is told why, in the engine's own words, so it can choose
    // something else rather than retry the same line.
    expect(resultsOf(agent)).toContain('recursive force delete');
  });

  it('runs it when a surface says yes', async () => {
    const { ran, agent } = run({
      permissionEngine: askingEngine,
      toolApprovalQueue: { request: async () => ({ decision: 'allow' }) },
    });
    await agent.sendMessage('clean up');
    expect(ran).toEqual(['rm -rf /']);
  });

  it('and refuses when it says no', async () => {
    const { ran, agent } = run({
      permissionEngine: askingEngine,
      toolApprovalQueue: { request: async () => ({ decision: 'deny' }) },
    });
    await agent.sendMessage('clean up');
    expect(ran).toEqual([]);
    expect(resultsOf(agent)).toContain('denied');
  });

  it('a host with no engine at all is unchanged — no gate, no refusal', async () => {
    // Stated rather than left implied: this fix does not give an engine to a
    // host that has none. `vellum chat` still runs every command it is given.
    const { ran, agent } = run({});
    await agent.sendMessage('clean up');
    expect(ran).toEqual(['rm -rf /']);
  });
});

/**
 * A permission refusal is not the tool failing.
 *
 * All five exits from the hook/permission block emit `tool-execute-end`
 * with `isError: true` and no `errorKind`, and an absent field means
 * `fault` — the reading `ToolResult.errorKind` documents, and the one
 * every consumer applies. None of the five is a fault: `refusal` is
 * defined in that same doc as "the harness DECLINING something it could
 * otherwise have attempted", with read-before-edit and "a command that
 * waits for a keyboard nobody is at" given as the examples.
 *
 * Where it lands, checked rather than assumed. It does NOT reach
 * `recentFaults`, `ToolMetricsStore` or `tool_outcomes`: all four of
 * those are recorded in the branch that actually RAN the tool, below
 * these early returns, so a refused call was never counted there at all.
 * What it does reach is the EVENT, and two things read it. The renderer
 * draws a refusal differently from a failure. And `vellum task --json`
 * streams these events as NDJSON, which is what `scripts/run-fold.mjs`
 * folds: `if (ev.errorKind !== 'exit' && ev.errorKind !== 'refusal')
 * toolFaults++`. So an unnamed permission refusal counted against
 * `toolFaultRate` — the number the eval prints precisely to separate the
 * harness's own failures from the world answering and from the harness
 * declining on purpose.
 *
 * The same mistake `design_contrast` and `execute_command`’s background
 * branch were already fixed for, one layer up.
 */
describe('who the harness blames for a refusal', () => {
  const denyingEngine = {
    getMode: () => 'ask',
    decideForTool: () => ({ outcome: 'deny', reason: 'Blocked by rule: Bash(rm:*)', source: 'rule' }),
    getRulesStore: () => null,
  };

  it('a policy deny is a refusal, not a fault', async () => {
    const { kinds, agent } = run({ permissionEngine: denyingEngine });
    await agent.sendMessage('clean up');
    expect(kinds).toEqual(['refusal']);
  });

  it('so is a question with nobody to answer it', async () => {
    const { kinds, agent } = run({ permissionEngine: askingEngine });
    await agent.sendMessage('clean up');
    expect(kinds).toEqual(['refusal']);
  });

  it('so is a user saying no', async () => {
    const { kinds, agent } = run({
      permissionEngine: askingEngine,
      toolApprovalQueue: { request: async () => ({ decision: 'deny' }) },
    });
    await agent.sendMessage('clean up');
    expect(kinds).toEqual(['refusal']);
  });

  it('so is a PreToolUse hook blocking the call', async () => {
    const { kinds, ran, agent } = run({
      hooks: { fire: async () => ({ outcome: 'block', reason: 'not on main' }) },
    });
    await agent.sendMessage('clean up');
    expect(ran).toEqual([]);
    expect(kinds).toEqual(['refusal']);
  });

  it('and a PermissionRequest hook blocking it', async () => {
    const { kinds, ran, agent } = run({
      permissionEngine: askingEngine,
      toolApprovalQueue: { request: async () => ({ decision: 'allow' }) },
      hooks: {
        fire: async (event: string) =>
          event === 'PermissionRequest' ? { outcome: 'block', reason: 'no' } : undefined,
      },
    });
    await agent.sendMessage('clean up');
    expect(ran).toEqual([]);
    expect(kinds).toEqual(['refusal']);
  });

  it('an allowed call emits no refusal at all', async () => {
    // The other side of the line: nothing here widens `refusal` to cover an
    // ordinary call the engine permitted.
    const { kinds, ran, agent } = run({
      permissionEngine: {
        getMode: () => 'bypass-permissions',
        decideForTool: () => ({ outcome: 'allow', source: 'mode' }),
        getRulesStore: () => null,
      },
    });
    await agent.sendMessage('clean up');
    expect(ran).toEqual(['rm -rf /']);
    expect(kinds).toEqual([]);
  });
});
