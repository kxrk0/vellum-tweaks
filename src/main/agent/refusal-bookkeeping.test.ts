import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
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

/**
 * And whose error it was, which the table exists to say.
 *
 * `tool_outcomes` was created because the persisted `tool_result` carries
 * `is_error` and nothing else, so a reader could only ever count errors — and
 * the three kinds mean opposite things: a `fault` is the harness failing, an
 * `exit` is the world answering, a `refusal` is a gate working exactly as
 * written. Measured on this machine's archive on 2026-09-22: **six rows, every
 * one `exit`** — the table has never recorded a single refusal, because the
 * write sits at the bottom of `executeTool` and every refusal returns above it.
 *
 * Time-bounded against the earliest recorded outcome, ten errored calls, six
 * recorded: the four missing were three skill-gate refusals and one
 * duplicate-call guard. Both are gates working as designed, and the archive
 * miner reported them as "kind not recorded", which is the same collapse this
 * codebase keeps undoing — `useGit.polled`, `cacheReadTokens`, the marketplace
 * stub: not-measured and measured-as-nothing are different facts.
 */

type Outcome = { toolUseId: string; kind: string };

function agentWithPersistence(opts: { deny?: boolean; gateOn?: string } = {}): {
  agent: Agent;
  outcomes: Outcome[];
  events: AgentEvent[];
} {
  const outcomes: Outcome[] = [];
  const agent = new Agent({
    provider: idleProvider(),
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [
      {
        definition: {
          name: 'execute_command',
          description: '',
          input_schema: { type: 'object', properties: {} },
        },
        capability: 'execute',
        execute: async () => ({ content: 'ran' }),
      },
    ] as never,
    workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    chatPersistence: {
      saveToolOutcome: (_chatId: string, toolUseId: string, kind: string) => {
        outcomes.push({ toolUseId, kind });
      },
      saveUiMeta: () => {},
    } as never,
    currentChatId: 'chat-1',
    ...(opts.gateOn
      ? {
          skillLoader: () => ({
            list: () => [
              { id: 'vellum-design', frontmatter: { paths: [opts.gateOn] } },
            ],
          }),
        }
      : {}),
    ...(opts.deny
      ? {
          permissionEngine: {
            decideForTool: () => ({ outcome: 'ask', reason: 'needs confirmation' }),
            getRulesStore: () => null,
          } as never,
          toolApprovalQueue: {
            request: async () => ({ decision: 'deny' }),
          } as never,
        }
      : {}),
  });
  const events: AgentEvent[] = [];
  agent.on((e) => events.push(e));
  return { agent, outcomes, events };
}

describe('tool_outcomes records WHICH refusal it was', () => {
  it('the skill gate writes a `refusal` row — three of the four missing were this', async () => {
    // The gate declines a write it could otherwise have attempted, which is
    // the definition. Its input never reaches a tool body, so the write at
    // the bottom of `executeTool` is unreachable by construction.
    const { agent, outcomes } = agentWithPersistence({ gateOn: '**/*.html' });
    const r = await exec(agent, {
      id: 'g1',
      name: 'write_to_file',
      input: { path: 'index.html', content: '<p>x</p>' },
    });

    expect(r.content).toContain('Not written');
    expect(outcomes.find((o) => o.toolUseId === 'g1')?.kind).toBe('refusal');
  });

  it('and so does the closing pass, whose row was never even opened', async () => {
    const { agent, outcomes, events } = agentWithPersistence();
    // A turn that is over refuses every non-closing tool.
    (agent as unknown as { closingOut: boolean }).closingOut = true;
    await exec(agent, { id: 'r2', name: 'execute_command', input: { command: 'ls' } });

    expect(outcomes.find((o) => o.toolUseId === 'r2')).toEqual({
      toolUseId: 'r2',
      kind: 'refusal',
    });
    // This one rejects ABOVE `executeTool`'s own start, so the pair has to
    // come from `refuseCall` — a row that only ever ends is the hang this
    // whole chokepoint was written to stop.
    const starts = events.filter((e) => e.type === 'tool-execute-start' && e.id === 'r2');
    expect(starts.length).toBe(1);
  });

  it('and the EVENT carries the kind too, which is what --json reads', async () => {
    // The row is for the archive; the event is what the renderer and
    // `vellum task --json` see. A mutant dropping it from the event leaves
    // the table perfectly correct and the live surface blind again.
    const { agent, events } = agentWithPersistence();
    (agent as unknown as { closingOut: boolean }).closingOut = true;
    await exec(agent, { id: 'e1', name: 'execute_command', input: { command: 'ls' } });

    const end = events.find((e) => e.type === 'tool-execute-end' && e.id === 'e1');
    expect((end as { errorKind?: string }).errorKind).toBe('refusal');
  });

  it('and the brake itself is a refusal, though the calls that tripped it are faults', async () => {
    // The whole four-way split in one sequence. `toolFaultRate` counts only
    // the harness's own failures — a tier firing is the harness WORKING, and
    // it is the site most likely to be mislabelled later because it reads
    // like a failure. Two malformed calls, then the soft skip, then the stop.
    const { agent, outcomes } = agentWithPersistence();
    const broken = { __invalidJson: '{"path":"a.ts"' };
    for (const id of ['1', '2', '3', '4']) {
      await exec(agent, { id, name: 'write_to_file', input: broken });
    }
    expect(outcomes.map((o) => o.kind)).toEqual(['fault', 'fault', 'refusal', 'refusal']);
  });

  it('but malformed arguments stay a `fault` — a call the model got wrong', async () => {
    // The guide's own rule: `fault` covers the tool's failure AND a call the
    // model got wrong, a missing argument or a malformed shape. Unparseable
    // JSON is the second. Calling it a refusal would take it out of
    // `toolFaultRate`, which is exactly where a model that cannot emit valid
    // arguments belongs.
    const { agent, outcomes } = agentWithPersistence();
    await exec(agent, {
      id: 'f1',
      name: 'write_to_file',
      input: { __invalidJson: '{"path":"a.ts"' },
    });
    expect(outcomes.find((o) => o.toolUseId === 'f1')?.kind).toBe('fault');
  });

  it('and a user who denied the call is a refusal, not a fault', async () => {
    const { agent, outcomes, events } = agentWithPersistence({ deny: true });
    const r = await exec(agent, { id: 'd1', name: 'execute_command', input: { command: 'rm x' } });

    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/denied/i);
    expect(outcomes.find((o) => o.toolUseId === 'd1')?.kind).toBe('refusal');

    // ONE start for one call. This rejection happens BELOW `executeTool`'s
    // single `tool-execute-start`, so it settles the open row rather than
    // announcing a second — which is the whole reason the bookkeeping is two
    // methods and not one.
    const starts = events.filter((e) => e.type === 'tool-execute-start' && e.id === 'd1');
    const ends = events.filter((e) => e.type === 'tool-execute-end' && e.id === 'd1');
    expect([starts.length, ends.length]).toEqual([1, 1]);
  });
});

/**
 * `refuseCall`'s own doc says "Every refusal now lands here". Five did not.
 *
 * The PreToolUse hook block, the no-approver policy ask, the hook's
 * PermissionRequest deny, the user's deny and the queue's own error each
 * emitted `tool-execute-end` inline and returned — so none of them reached
 * `recentResults`, which is the ONLY input the stuck tiers read.
 *
 * That matters most exactly where it fired: a permission decision is
 * DETERMINISTIC. A deny rule denies the same call every time, so a model that
 * re-sends it cannot ever make progress — the one repetition guaranteed to run
 * to the 60-minute wall clock was the one the brake could not see.
 */
describe('a denied call feeds the brake', () => {
  it('three identical denials end the repetition', async () => {
    const { agent } = agentWithPersistence({ deny: true });
    const call = { name: 'execute_command', input: { command: 'rm -rf /' } };

    await exec(agent, { id: '1', ...call });
    await exec(agent, { id: '2', ...call });
    const third = await exec(agent, { id: '3', ...call });

    expect(third.content).toMatch(/identical|three times/i);
  });

  /**
   * The behavioural cases above pin the five that exist. This is what stops a
   * SIXTH being written the way those five were — a refusal is three lines of
   * `this.emit` away from looking finished, and every one of them did.
   */
  it('and no refusal announces itself outside the chokepoint', () => {
    const src = stripComments(
      fs.readFileSync(path.join(__dirname, 'agent.ts'), 'utf8')
    );
    // `errorKind: 'refusal'` may now only appear as an ARGUMENT. An inline
    // `tool-execute-end` carrying it is a rejection that skipped
    // `recentResults` and the outcome row.
    const inline = src.match(/this\.emit\(\{[^}]*errorKind:\s*'refusal'/g) ?? [];
    expect(inline).toEqual([]);
  });

  it('and the kind is required, so a new site has to decide', () => {
    // It was optional, and an omitted kind reads as `fault` everywhere
    // downstream: six gates working exactly as written were counted against
    // `toolFaultRate` by default.
    const src = stripComments(fs.readFileSync(path.join(__dirname, 'agent.ts'), 'utf8'));
    for (const method of ['refuseCall', 'settleRefusal']) {
      const at = src.indexOf(`private ${method}(`);
      expect(at).toBeGreaterThan(-1);
      const sig = src.slice(at, src.indexOf('{', src.indexOf('):', at)));
      expect(sig).toContain('errorKind: ToolErrorKind');
      expect(sig).not.toContain('errorKind?:');
    }
  });

  it('and the settle half is what writes the outcome row', () => {
    // Behaviourally covered above, but only through the stub persistence; a
    // mutant moving the write back under `executeTool`'s bottom would make
    // every refusal silent again while the deny cases still pass.
    const src = stripComments(fs.readFileSync(path.join(__dirname, 'agent.ts'), 'utf8'));
    const at = src.indexOf('private settleRefusal(');
    const body = src.slice(at, src.indexOf('private ', at + 10));
    expect(body).toMatch(/saveToolOutcome\(\s*this\.deps\.currentChatId,\s*tu\.id,\s*errorKind/);
  });
});
