import { describe, it, expect } from 'vitest';
import { acceptanceRefusal, MAX_ACCEPTANCE_COMMANDS, splitAcceptance } from './acceptance';

describe('splitAcceptance', () => {
  it('takes the done: lines out of the brief, in order, once each', () => {
    expect(splitAcceptance('Add a CSV export\ndone: npm test\n  Done:  grep -q x a.ts  \nKeep it small.\ndone: npm test')).toEqual({
      brief: 'Add a CSV export\nKeep it small.',
      commands: ['npm test', 'grep -q x a.ts'],
    });
  });

  it('leaves a brief with none as it is, and drops an empty done:', () => {
    expect(splitAcceptance('Fix it.')).toEqual({ brief: 'Fix it.', commands: [] });
    expect(splitAcceptance('Fix it.\ndone:')).toEqual({ brief: 'Fix it.', commands: [] });
    // "done" inside a sentence is prose, not a criterion.
    expect(splitAcceptance('Say when it is done: then stop').commands).toEqual([]);
  });
});

describe('acceptanceRefusal', () => {
  it('accepts short one-line commands and refuses the rest by reason', () => {
    expect(acceptanceRefusal(['npm test'])).toBeNull();
    expect(acceptanceRefusal('npm test')).toMatch(/list/);
    expect(acceptanceRefusal(['a\nb'])).toMatch(/one line/);
    expect(acceptanceRefusal([' '])).toMatch(/no command/);
    expect(acceptanceRefusal(['x'.repeat(501)])).toMatch(/501 characters/);
    expect(acceptanceRefusal(Array.from({ length: MAX_ACCEPTANCE_COMMANDS + 1 }, (_, i) => `c${i}`))).toMatch(/at most/);
  });
});
