import { describe, it, expect } from 'vitest';
import { MAX_JUDGED_DIFF_CHARS, buildJudgePrompt, parseVerdict } from './attempt-judge';

/** The judge sees the work and the harness's facts, and names a lane by number. */
describe('the attempts judge', () => {
  it('shows each lane numbered, with its facts and a capped diff, never its model', () => {
    const prompt = buildJudgePrompt('Add a CSV export', [
      { taskId: 'a', diff: 'diff --git a/x b/x\n+one', facts: ['1 file changed', 'the project\'s checks pass (typecheck)'] },
      { taskId: 'b', diff: 'y'.repeat(MAX_JUDGED_DIFF_CHARS + 50), facts: ['done-when `npm test`: fail'], summary: 'Added it.' },
    ]);
    expect(prompt).toContain('<brief>\nAdd a CSV export\n</brief>');
    expect(prompt).toContain('## Attempt 1\n- 1 file changed');
    expect(prompt).toContain('- done-when `npm test`: fail');
    expect(prompt).toContain('- It says: Added it.');
    expect(prompt).toContain('cut at 24 KB');
    expect(prompt).toContain('"pick": <attempt number 1-2>');
  });

  it('reads a verdict wrapped in a fence or prose, and refuses one that names no lane', () => {
    expect(parseVerdict('Here you go:\n```json\n{"pick": 2, "why": "It passes the tests."}\n```', 2)).toEqual({ ok: true, index: 1, why: 'It passes the tests.' });
    expect(parseVerdict('{"pick": 3, "why": "x"}', 2)).toMatchObject({ ok: false });
    expect(parseVerdict('{"pick": "1"}', 2)).toMatchObject({ ok: false });
    expect(parseVerdict('I would keep the first one.', 2)).toMatchObject({ ok: false });
    expect(parseVerdict('{"pick": 1}', 2)).toEqual({ ok: true, index: 0, why: 'It gave no reason.' });
  });
});
