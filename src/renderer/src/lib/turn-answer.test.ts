// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { pickAnswerIndex } from './turn-answer';
import type { RenderSegment } from './activity-run';

const text = (t: string): RenderSegment => ({ kind: 'text', text: t, blockIndex: 0 });
const tool = (id: string): RenderSegment => ({ kind: 'tool', id });
const run = (): RenderSegment => ({ kind: 'activity', members: [{ kind: 'tool', id: 'a' }] });

const live = { streaming: true, hasSignoff: false, interrupted: false };
const settled = { streaming: false, hasSignoff: false, interrupted: false };

describe('pickAnswerIndex', () => {
  it('takes prose that ends the turn', () => {
    expect(pickAnswerIndex([run(), text('done')], settled)).toBe(1);
    expect(pickAnswerIndex([run(), text('done')], live)).toBe(1);
  });

  it('leaves mid-run narration in the fold WHILE the turn streams', () => {
    // "Yazıldı. Şimdi kontrol ediyorum." is indistinguishable from a closing
    // summary until the next call arrives.
    expect(pickAnswerIndex([text('writing it now'), run()], live)).toBe(-1);
  });

  it('lifts the last prose out once the turn has settled', () => {
    // The report, then the tidying: two temporary scripts deleted after the
    // conclusion was written. The report is still the answer.
    const segments = [run(), text('here is the table'), tool('cleanup')];
    expect(pickAnswerIndex(segments, settled)).toBe(1);
  });

  it('takes the LAST prose when several stand in the turn', () => {
    const segments = [text('starting'), run(), text('the report'), tool('cleanup')];
    expect(pickAnswerIndex(segments, settled)).toBe(2);
  });

  it('has no answer when the turn signed off', () => {
    // attempt_completion's text is lifted out of the body before this runs;
    // picking a second answer would print two.
    expect(pickAnswerIndex([text('a'), run()], { ...settled, hasSignoff: true })).toBe(-1);
    expect(pickAnswerIndex([run(), text('a')], { ...settled, hasSignoff: true })).toBe(-1);
  });

  it('has no answer when the turn was cut short', () => {
    // An abort is not a conclusion, and the last thing muttered before it is
    // not addressed to anyone.
    expect(pickAnswerIndex([text('let me try'), run()], { ...settled, interrupted: true })).toBe(-1);
  });

  it('has no answer in a turn that only worked', () => {
    expect(pickAnswerIndex([run(), tool('x')], settled)).toBe(-1);
    expect(pickAnswerIndex([], settled)).toBe(-1);
  });
});
