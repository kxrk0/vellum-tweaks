// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { PLAN_READY_MARKER, planFirstPrompt, approvedPlanPrompt } from './plan-prompt';

describe('planFirstPrompt', () => {
  it('embeds the verbatim task', () => {
    const out = planFirstPrompt('Add a dark-mode toggle');
    expect(out).toContain('Add a dark-mode toggle');
  });

  it('always ends the instruction with the PLAN_READY marker (producer↔consumer contract)', () => {
    const out = planFirstPrompt('anything');
    expect(out).toContain(PLAN_READY_MARKER);
  });

  it('keeps the marker before the task body so detection sees it in the reply, not the echo', () => {
    const out = planFirstPrompt('do the thing');
    expect(out.indexOf(PLAN_READY_MARKER)).toBeLessThan(out.indexOf('do the thing'));
  });

  it('preserves multi-line tasks intact', () => {
    const task = 'line one\nline two';
    expect(planFirstPrompt(task)).toContain(task);
  });

  it('tells the agent to research read-only first and emit a spec', () => {
    const out = planFirstPrompt('x').toLowerCase();
    expect(out).toContain('read-only plan mode');
    expect(out).toContain('research');
    expect(out).toContain('özet'); // spec format requested
  });
});

describe('approvedPlanPrompt', () => {
  it('carries an explicit execute directive, not bare plan text', () => {
    const out = approvedPlanPrompt('1. do X\n2. do Y');
    expect(out.toLowerCase()).toContain('implement this plan now');
  });

  it('appends the verbatim plan after the directive', () => {
    const plan = '1. do X\n2. do Y';
    const out = approvedPlanPrompt(plan);
    expect(out).toContain(plan);
    expect(out.indexOf('implement this plan')).toBeLessThan(out.indexOf(plan));
  });

  it('tells the model not to merely restate the plan', () => {
    expect(approvedPlanPrompt('p').toLowerCase()).toContain('not just restate');
  });

  it('asks for step-by-step narration, not a tool that no longer exists', () => {
    // The prompt used to instruct a call to `update_plan`; that tool is gone,
    // so the instruction was asking the model for something unreachable.
    const out = approvedPlanPrompt('p');
    expect(out).not.toContain('update_plan');
    expect(out.toLowerCase()).toContain('in order');
  });
});
