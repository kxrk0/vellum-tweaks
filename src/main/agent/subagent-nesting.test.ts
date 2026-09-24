import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-subagent-nesting-test' } }));

/**
 * A stand-in child: it records the deps it was built on and runs until told
 * to finish, so a test can reach into a RUNNING child and dispatch from it.
 */
const { FakeAgent } = vi.hoisted(() => {
  class FakeAgent {
    static all: FakeAgent[] = [];
    externalSourceThisTurn: string | null = null;
    private release: (() => void) | null = null;
    constructor(public deps: Record<string, unknown>) {
      FakeAgent.all.push(this);
    }
    on(): void {}
    updateDeps(): void {}
    getHistory(): unknown[] {
      return [];
    }
    sendMessage(): Promise<void> {
      return new Promise<void>((resolve) => {
        this.release = resolve;
      });
    }
    abort(): void {
      this.release?.();
    }
    finish(): void {
      this.release?.();
    }
  }
  return { FakeAgent };
});

vi.mock('./agent', () => ({ Agent: FakeAgent }));
vi.mock('./agent-defs', () => {
  const defs = [
    { name: 'general-purpose', mode: 'agent', instructions: 'do the work', tools: [], description: '' },
    { name: 'explore', mode: 'ask', instructions: 'look around', tools: [], description: '' },
  ];
  return {
    loadAgentDefs: async () => defs,
    resolveAgent: (name: string, d: typeof defs) => d.find((x) => x.name === name) ?? null,
  };
});

import { SubagentManager, NESTED_DISPATCH_BUDGET } from './subagent-manager';
import { toolsForMode } from '../tools/registry';
import { getMode } from './modes';
import type { AgentDeps } from './agent';
import type { BrowserWindow } from 'electron';

/**
 * Nested dispatch (Cursor's nested subagents, bounded): the top agent's
 * child may send read-only scouts of its own, a few of them, and they may
 * not send any further.
 */

const names = (a: InstanceType<typeof FakeAgent>): string[] =>
  (a.deps.tools as { definition: { name: string } }[]).map((t) => t.definition.name);

function root(): SubagentManager {
  const deps = {
    provider: { id: 'anthropic' },
    apiKey: 'k',
    model: 'm',
    workspace: { getRoot: () => null },
    hooks: { fire: async () => null },
    tools: toolsForMode(getMode('agent')),
  } as unknown as AgentDeps;
  return new SubagentManager(() => deps, { isDestroyed: () => true } as unknown as BrowserWindow);
}

async function started(n: number): Promise<InstanceType<typeof FakeAgent>> {
  await vi.waitFor(() => expect(FakeAgent.all.length).toBeGreaterThanOrEqual(n));
  return FakeAgent.all[n - 1]!;
}

beforeEach(() => {
  FakeAgent.all = [];
});

describe('a child that may nest', () => {
  it('keeps new_task and gets a dispatcher of its own', async () => {
    void root().dispatch('general-purpose', 'implement it', undefined, 'parent-call');
    const child = await started(1);
    expect(names(child)).toContain('new_task');
    expect(child.deps.subagentManager).toBeInstanceOf(SubagentManager);
  });

  it('sends read-only scouts that cannot dispatch further', async () => {
    const top = root();
    void top.dispatch('general-purpose', 'implement it', undefined, 'parent-call');
    const child = await started(1);
    const mgr = child.deps.subagentManager as SubagentManager;

    void mgr.dispatch('explore', 'find the config loader', undefined, 'child-call');
    const grandchild = await started(2);
    expect(names(grandchild)).not.toContain('new_task');
    expect(grandchild.deps.subagentManager).toBeUndefined();
    expect(names(grandchild)).not.toContain('write_to_file');

    // One list for the whole tree: the top manager sees the grandchild, filed
    // under the child's own call.
    expect(top.list().map((s) => [s.agentType, s.parentToolId])).toEqual([
      ['general-purpose', 'parent-call'],
      ['explore', 'child-call'],
    ]);
  });

  it('may not send a second writer', async () => {
    void root().dispatch('general-purpose', 'implement it');
    const child = await started(1);
    const out = await (child.deps.subagentManager as SubagentManager).dispatch('general-purpose', 'write half of it');
    expect(out).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(out.message).toMatch(/read-only/);
    expect(FakeAgent.all).toHaveLength(1);
  });

  it('runs out of dispatches instead of fanning out', async () => {
    void root().dispatch('general-purpose', 'implement it');
    const child = await started(1);
    const mgr = child.deps.subagentManager as SubagentManager;
    for (let i = 0; i < NESTED_DISPATCH_BUDGET; i++) {
      const pending = mgr.dispatch('explore', `scout ${i}`);
      const scout = await started(2 + i);
      scout.finish();
      await pending;
    }
    const over = await mgr.dispatch('explore', 'one more');
    expect(over).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(over.message).toMatch(new RegExp(`all ${NESTED_DISPATCH_BUDGET}`));
    expect(FakeAgent.all).toHaveLength(1 + NESTED_DISPATCH_BUDGET);
  });

  it('is told it may, and how many', async () => {
    void root().dispatch('general-purpose', 'implement it');
    const child = await started(1);
    const addon = (child.deps.mode as { systemPromptAddon: string }).systemPromptAddon;
    expect(addon).toContain(`up to ${NESTED_DISPATCH_BUDGET} read-only subagents`);
  });
});

describe('a child whose mode cannot dispatch', () => {
  it('gets no dispatcher and no note', async () => {
    void root().dispatch('explore', 'survey');
    const child = await started(1);
    expect(names(child)).not.toContain('new_task');
    expect(child.deps.subagentManager).toBeUndefined();
    expect((child.deps.mode as { systemPromptAddon: string }).systemPromptAddon).not.toContain('read-only subagents');
  });
});

describe('the model a child is given', () => {
  function withProvider(): SubagentManager {
    const deps = {
      provider: { id: 'ollama', models: [], metaFor: (id: string) => (id === 'gemma4:31b' ? { id } : undefined) },
      apiKey: 'k',
      model: 'gpt-oss:120b',
      workspace: { getRoot: () => null },
      hooks: { fire: async () => null },
      tools: toolsForMode(getMode('agent')),
    } as unknown as AgentDeps;
    return new SubagentManager(() => deps, { isDestroyed: () => true } as unknown as BrowserWindow);
  }

  it("inherits the parent's model when asked for one this provider does not have", async () => {
    void withProvider().dispatch('explore', 'survey', 'gpt-4', 'c1');
    expect((await started(1)).deps.model).toBe('gpt-oss:120b');
  });

  it('runs on a model the provider does have', async () => {
    void withProvider().dispatch('explore', 'survey', 'gemma4:31b', 'c2');
    expect((await started(1)).deps.model).toBe('gemma4:31b');
  });
});
