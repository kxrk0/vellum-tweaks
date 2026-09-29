import { describe, it, expect } from 'vitest';
import { MAX_PLAN_NODES, checkPlanNodes, extractPlanJson, planOrder, readySteps, stepState, type StepState } from './task-plan';

const node = (id: string, parent: string | null = null) => ({ id, title: `T ${id}`, brief: `do ${id}`, parent, done: [] });

describe('checkPlanNodes', () => {
  it('accepts a tree and keeps each step as written', () => {
    const r = checkPlanNodes([node('a'), node('b', 'a'), { ...node('c', 'a'), done: ['npm test'] }]);
    expect(r.ok && r.nodes.map((n) => [n.id, n.parent, n.done])).toEqual([
      ['a', null, []],
      ['b', 'a', []],
      ['c', 'a', ['npm test']],
    ]);
  });

  it('refuses, by reason, what cannot run as a plan', () => {
    expect(checkPlanNodes([])).toMatchObject({ ok: false, reason: /at least one/ });
    expect(checkPlanNodes(Array.from({ length: MAX_PLAN_NODES + 1 }, (_, i) => node(`s${i}`)))).toMatchObject({ reason: /at most/ });
    expect(checkPlanNodes([node('Bad Id')])).toMatchObject({ reason: /lowercase/ });
    expect(checkPlanNodes([node('a'), node('a')])).toMatchObject({ reason: /Two steps/ });
    expect(checkPlanNodes([node('a', 'ghost')])).toMatchObject({ reason: /not in the plan/ });
    expect(checkPlanNodes([node('a', 'a')])).toMatchObject({ reason: /itself/ });
    expect(checkPlanNodes([node('a', 'c'), node('b', 'a'), node('c', 'b')])).toMatchObject({ reason: /each other/ });
    expect(checkPlanNodes([{ ...node('a'), brief: ' ' }])).toMatchObject({ reason: /no brief/ });
    expect(checkPlanNodes([{ ...node('a'), done: ['a\nb'] }])).toMatchObject({ reason: /one line/ });
  });
});

describe('planOrder / readySteps / stepState', () => {
  it('puts parents first and keeps siblings in the plan\'s order', () => {
    expect(planOrder([node('c', 'a'), node('b'), node('a')]).map((n) => n.id)).toEqual(['b', 'a', 'c']);
  });

  it('starts a step only when its parent is done, and roots at once', () => {
    const nodes = [node('a'), node('b', 'a'), node('c')];
    const states: Record<string, StepState> = { a: 'running', b: 'waiting', c: 'waiting' };
    expect(readySteps(nodes, (id) => states[id]!).map((n) => n.id)).toEqual(['c']);
    states.a = 'unmet';
    expect(readySteps(nodes, (id) => states[id]!).map((n) => n.id)).toEqual(['c']);
    states.a = 'done';
    expect(readySteps(nodes, (id) => states[id]!).map((n) => n.id)).toEqual(['b', 'c']);
  });

  it('reads a step as unmet when its own bar failed, and running while it is measured', () => {
    expect(stepState(undefined)).toBe('waiting');
    expect(stepState({ status: 'completed', acceptance: [{ status: 'pass' }] })).toBe('done');
    expect(stepState({ status: 'completed', acceptance: [{ status: 'fail' }] })).toBe('unmet');
    expect(stepState({ status: 'completed', acceptance: [{ status: 'running' }] })).toBe('running');
    expect(stepState({ status: 'completed', check: { status: 'running' } })).toBe('running');
    expect(stepState({ status: 'failed' })).toBe('failed');
  });
});

describe('extractPlanJson', () => {
  it('reads the steps out of a fence, prose around it, or the bare object', () => {
    const steps = [node('a')];
    expect(extractPlanJson('Here is the plan:\n```json\n' + JSON.stringify({ steps }) + '\n```\nGood luck.')).toEqual(steps);
    expect(extractPlanJson('Sure. ' + JSON.stringify({ steps }))).toEqual(steps);
    expect(extractPlanJson(JSON.stringify(steps))).toEqual(steps);
    expect(extractPlanJson('no json here')).toBeNull();
  });
});
