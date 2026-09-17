import { describe, it, expect } from 'vitest';
import { AutoFixBudget } from './auto-fix-budget';

/**
 * The budget IS the feature's safety. Sending the model back to fix its own
 * build is what the 2026-08-17 removal warned about; one attempt per user turn
 * is what makes it safe to do anyway. A failure the model cannot fix must cost
 * one turn, not a session.
 */
describe('AutoFixBudget', () => {
  it('gives one attempt and then stops', () => {
    const b = new AutoFixBudget();
    expect(b.claim()).toBe(true);
    expect(b.claim()).toBe(false);
    expect(b.claim()).toBe(false);
  });

  it('does NOT refund the attempt it just spent', () => {
    // The auto-sent message is the attempt. If it reset the budget, the fix
    // turn would earn another attempt, and another — a loop with no floor.
    const b = new AutoFixBudget();
    expect(b.claim()).toBe(true);
    b.noteDispatch('auto');
    expect(b.claim()).toBe(false);
  });

  it('a real user message is new work and restores the attempt', () => {
    const b = new AutoFixBudget();
    b.claim();
    b.noteDispatch('user');
    expect(b.available).toBe(true);
    expect(b.claim()).toBe(true);
  });

  it('survives the realistic sequence without ever running twice in a row', () => {
    const b = new AutoFixBudget();
    const fired: string[] = [];
    const turn = (origin: 'user' | 'auto'): void => {
      b.noteDispatch(origin);
      if (b.claim()) fired.push(origin);
    };

    turn('user');   // user asks; check fails; auto-fix claims
    turn('auto');   // the fix turn; check fails again; nothing left
    turn('auto');   // and still nothing
    turn('user');   // the person says something; the budget is back
    turn('auto');

    expect(fired).toEqual(['user', 'user']);
  });
});
