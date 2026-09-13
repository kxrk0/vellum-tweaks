import { describe, it, expect } from 'vitest';
import { turnStepsOpen } from './turn-fold';

const base = { streaming: false, awaiting: false, userOpened: false, answering: false };

describe('turnStepsOpen', () => {
  it('keeps a running turn open while it is still stepping', () => {
    expect(turnStepsOpen({ ...base, streaming: true })).toBe(true);
  });

  it('folds a running turn once the closing prose has held past the dwell', () => {
    expect(turnStepsOpen({ ...base, streaming: true, answering: true })).toBe(false);
  });

  it('reopens when work resumes — a new step clears answering', () => {
    expect(turnStepsOpen({ ...base, streaming: true, answering: false })).toBe(true);
  });

  it('folds a settled turn', () => {
    expect(turnStepsOpen(base)).toBe(false);
  });

  it('keeps a turn that is waiting on an answer open', () => {
    expect(turnStepsOpen({ ...base, awaiting: true, answering: true })).toBe(true);
    expect(turnStepsOpen({ ...base, awaiting: true, streaming: false })).toBe(true);
  });

  it("lets the reader's own choice outrank the dwell and the settle", () => {
    expect(turnStepsOpen({ ...base, userOpened: true })).toBe(true);
    expect(turnStepsOpen({ ...base, streaming: true, answering: true, userOpened: true })).toBe(true);
  });
});
