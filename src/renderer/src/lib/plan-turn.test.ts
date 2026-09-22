// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { computePlanView } from './plan-turn';
import { PLAN_READY_MARKER } from './plan-prompt';

const PLAN = `Başlık: Improve site\n\nÖzet: do things\n\n1. Step one\n2. Step two\n${PLAN_READY_MARKER}`;

describe('computePlanView', () => {
  it('renders the plan card for a completed plan WHILE in plan mode', () => {
    const v = computePlanView(PLAN, true, false);
    expect(v.isPlanTurn).toBe(true);
    expect(v.planText).not.toContain(PLAN_READY_MARKER); // marker stripped
    expect(v.planText).toContain('Step one');
  });

  it('renders the live plan card while streaming in plan mode', () => {
    const v = computePlanView('Başlık: writing…', true, true);
    expect(v.isPlanTurn).toBe(true);
  });

  it('does NOT render a plan card outside plan mode — even with the marker (the reported bug)', () => {
    const v = computePlanView(PLAN, false, false);
    expect(v.isPlanTurn).toBe(false);
    // the marker must never leak into the visible text either
    expect(v.visibleText).not.toContain(PLAN_READY_MARKER);
    expect(v.visibleText).toContain('Step one');
  });

  it('does NOT render a plan card while streaming outside plan mode', () => {
    expect(computePlanView('some normal answer', false, true).isPlanTurn).toBe(false);
  });

  it('a completed turn in plan mode with no marker is not a plan card', () => {
    // not streaming + no marker → planReady false → not a plan turn
    expect(computePlanView('just an answer', true, false).isPlanTurn).toBe(false);
  });

  it('leaves ordinary text untouched (besides marker strip) for non-plan turns', () => {
    const v = computePlanView('hello world', false, false);
    expect(v.visibleText).toBe('hello world');
  });
});
