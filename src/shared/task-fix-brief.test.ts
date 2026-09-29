import { describe, it, expect } from 'vitest';
import { buildTaskFixPrompt } from './task-fix-brief';

/** What goes back to a task whose work is red: the red, and nothing to cheat with. */
describe('buildTaskFixPrompt', () => {
  it('is nothing to send when nothing is red', () => {
    expect(buildTaskFixPrompt({ status: 'pass', stages: ['typecheck'] }, [{ command: 'npm test', status: 'pass', exitCode: 0 }])).toBeNull();
    expect(buildTaskFixPrompt(undefined, undefined)).toBeNull();
  });

  it('names the failing check and each failing done-when line with what it printed', () => {
    const brief = buildTaskFixPrompt({ status: 'fail', stage: 'typecheck', errorCount: 3 }, [
      { command: 'npm test', status: 'fail', exitCode: 1, tail: 'FAIL src/csv.test.ts > header row' },
      { command: 'npm run lint', status: 'pass', exitCode: 0 },
    ])!;
    expect(brief).toMatch(/^Make the work in this worktree pass/);
    expect(brief).toContain("typecheck check fails (3 errors)");
    expect(brief).toContain('`npm test` exits 1');
    expect(brief).toContain('FAIL src/csv.test.ts > header row');
    expect(brief).not.toContain('npm run lint');
    expect(brief).toMatch(/Do not weaken, skip or delete a test/);
  });

  it('keeps the end of a long printout, where the reason is', () => {
    const tail = `${'x'.repeat(10_000)}THE REASON`;
    const brief = buildTaskFixPrompt(undefined, [{ command: 'npm test', status: 'fail', exitCode: 1, tail }])!;
    expect(brief).toContain('THE REASON');
    expect(brief.length).toBeLessThan(5_000);
  });
});
