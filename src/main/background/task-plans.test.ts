import { describe, it, expect } from 'vitest';
import { draftTaskPlan, stepBrief } from './task-plans';
import type { Provider, StreamChunk } from '../providers/types';

function answering(text: string, seen: string[] = []): Provider {
  return {
    id: 'deepseek',
    displayName: 'DeepSeek',
    models: [],
    stream(req: { system: string; messages: Array<{ content: string }> }) {
      seen.push(req.system, req.messages[0]!.content);
      const chunks = [
        { type: 'message-start' },
        { type: 'text-delta', text },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 3, outputTokens: 5 } },
      ] as unknown as StreamChunk[];
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

const STEPS = {
  steps: [
    { id: 'api', title: 'CSV writer', brief: 'Add src/export/csv.ts.', parent: null, done: ['npx vitest run src/export'] },
    { id: 'ui', title: 'Export button', brief: 'Add the button that calls it.', parent: 'api', done: [] },
  ],
};

describe('draftTaskPlan', () => {
  it('asks the chat\'s model with the project facts, and returns the checked tree', async () => {
    const seen: string[] = [];
    const r = await draftTaskPlan('CSV export for the accountant', 'Folder: ledger', {
      provider: answering('```json\n' + JSON.stringify(STEPS) + '\n```', seen),
      model: 'deepseek-flash',
      apiKey: 'k',
    });
    expect(r.ok && r.plan.nodes.map((n) => [n.id, n.parent])).toEqual([
      ['api', null],
      ['ui', 'api'],
    ]);
    expect(r.ok && r.plan).toMatchObject({ request: 'CSV export for the accountant', draftedBy: 'deepseek-flash' });
    expect(seen[1]).toContain('Folder: ledger');
    expect(seen[0]).toMatch(/JSON only/);
  });

  it('names the model when its plan cannot be used, and what was wrong', async () => {
    const r = await draftTaskPlan('x', '', {
      provider: answering(JSON.stringify({ steps: [{ id: 'a', title: 'A', brief: 'a', parent: 'nope' }] })),
      model: 'deepseek-flash',
      apiKey: 'k',
    });
    expect(r).toMatchObject({ ok: false, reason: /DeepSeek \(deepseek-flash\) drafted a plan.*not in the plan/ });
  });

  it('refuses an empty request before any call', async () => {
    const seen: string[] = [];
    expect(await draftTaskPlan('  ', '', { provider: answering('', seen), model: 'm', apiKey: 'k' })).toMatchObject({ ok: false });
    expect(seen).toEqual([]);
  });
});

describe('stepBrief', () => {
  it('titles the task by the step and tells it what it builds on', () => {
    const plan = { id: 'p', request: 'CSV export', nodes: STEPS.steps, createdAt: 0 };
    const brief = stepBrief(plan, STEPS.steps[1]!);
    expect(brief.split('\n')[0]).toBe('Export button');
    expect(brief).toContain('builds on the step "CSV writer"');
    expect(brief).toContain('Add the button that calls it.');
  });
});
