import { describe, it, expect } from 'vitest';
import { Agent } from './agent';
import { MODES } from './modes';
import type { Provider, StreamChunk, StreamRequest } from '../providers/types';

/**
 * The skill whose text compaction took away, while the gate went on vouching
 * for it.
 *
 * `run_skill` RETURNS the skill's text — that result IS the protocol the model
 * was told to follow. `pruneToolResults` clips every stale `tool_result` body
 * past 700 characters down to 400, and the `vellum-design` body measured 5,422
 * characters in every one of this machine's seven archived loads. So the first
 * compaction removes the protocol, and `Agent.skillsLoaded` — an add-only Set
 * with no removal anywhere in main — keeps reporting it as followed. The
 * gate's own refusal says what that costs: "This is asked once — every later
 * write to files <skill> covers goes straight through." The once it promised
 * is exactly what got thrown away.
 *
 * This is the `forgottenReads` bug one subsystem over, and the fix is the same
 * shape: the pass that clipped the body says whose it was, and the owner of
 * the bookkeeping stops vouching.
 *
 * Two things it must NOT do, and both are tested:
 *
 *  - It must not touch `skillsRun`. That set is what gives the session the
 *    skill's extra TOOLS (`design_contrast` and the rest) and runs its
 *    turn-end checks. Those are capabilities the session earned; compacting a
 *    transcript is no reason to take them away.
 *  - It must not reopen the gate for a skill the model never ran. The gate
 *    marks a skill when it REFUSES, deliberately — "the model may decide the
 *    skill does not apply and write anyway, and a gate that re-fires on that
 *    decision is a loop, not a rule". Reopening that one would be the loop
 *    that marking exists to prevent.
 */

function idleProvider(): Provider {
  return {
    id: 'anthropic',
    displayName: 'Stub',
    models: [],
    stream(_req: StreamRequest) {
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          yield {
            type: 'message-stop',
            stopReason: 'end_turn',
            usage: { inputTokens: 0, outputTokens: 0 },
          };
        },
      };
    },
  } as unknown as Provider;
}

const DESIGN = { id: 'vellum-design', frontmatter: { paths: ['**/*.html'] } };

function agentWithGatedSkill(): Agent {
  return new Agent({
    provider: idleProvider(),
    apiKey: 'test',
    model: 'stub-model',
    mode: MODES.agent,
    tools: [],
    workspace: { getRoot: () => null, resolvePath: (p: string) => p } as never,
    mainWindow: null,
    diffQueue: { request: async () => ({ id: 'd', accept: true, content: '' }) } as never,
    terminal: { run: async () => ({ id: 't', code: 0, output: '' }) } as never,
    skillLoader: () =>
      ({ list: () => [DESIGN], dirOf: () => null, toolDefsFor: () => [], get: () => DESIGN }) as never,
  });
}

type ToolUse = { id: string; name: string; input: Record<string, unknown> };
const exec = (agent: Agent, tu: ToolUse): Promise<{ content: string; isError?: boolean }> =>
  (
    agent as unknown as { executeTool(t: ToolUse): Promise<{ content: string; isError?: boolean }> }
  ).executeTool(tu);

const write = (agent: Agent, id: string): Promise<{ content: string; isError?: boolean }> =>
  exec(agent, { id, name: 'write_to_file', input: { path: 'index.html', content: '<p>x</p>' } });

const loadDesign = (agent: Agent, id: string): Promise<unknown> =>
  exec(agent, { id, name: 'run_skill', input: { skill: 'vellum-design' } });

describe('a skill whose body compaction clipped', () => {
  it('is asked for again, because the model no longer has it', async () => {
    const agent = agentWithGatedSkill();
    await loadDesign(agent, 'k1');

    // Loaded: the gate lets the covered write through.
    const allowed = await write(agent, 'w1');
    expect(allowed.content).not.toMatch(/have not loaded it/);

    agent.forgetSkill('vellum-design');

    const refused = await write(agent, 'w2');
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/have not loaded it/);
    expect(refused.content).toContain('vellum-design');
  });

  it('leaves a skill the model never ran alone — reopening that is the loop', async () => {
    const agent = agentWithGatedSkill();

    // The first covered write is refused, and the gate marks the skill so it
    // will not ask twice. The model never ran it.
    const first = await write(agent, 'w1');
    expect(first.content).toMatch(/have not loaded it/);

    agent.forgetSkill('vellum-design');

    const second = await write(agent, 'w2');
    expect(second.content).not.toMatch(/have not loaded it/);
  });

  it('says nothing about a skill this session has never seen', () => {
    const agent = agentWithGatedSkill();
    expect(() => agent.forgetSkill('never-heard-of-it')).not.toThrow();
  });

  it('keeps the tools the skill brought — a compaction is not a revocation', async () => {
    const agent = agentWithGatedSkill();
    await loadDesign(agent, 'k1');
    agent.forgetSkill('vellum-design');

    // `skillsRun` is what `activeSkillTools()` and `runSkillChecks()` read.
    // Clearing it here would silently strip design_contrast and the turn-end
    // checks from a session that legitimately has them.
    const run = (agent as unknown as { skillsRun: Set<string> }).skillsRun;
    expect(run.has('vellum-design')).toBe(true);
  });
});
