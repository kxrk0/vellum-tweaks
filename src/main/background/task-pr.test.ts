import { describe, it, expect } from 'vitest';
import { prCheckLine, taskPrBody, taskPrTitle } from './task-pr';

describe('the pull request a task opens', () => {
  it('is titled by the change, not by the tool', () => {
    expect(taskPrTitle('Fix the login redirect loop\nIt happens on Safari.')).toBe('Fix the login redirect loop');
    expect(taskPrTitle('Fix the login redirect loop')).not.toMatch(/vellum\/bg-|background task/);
  });

  it('tells a reviewer what was asked, what it did, what moved and what the checks said', () => {
    const body = taskPrBody({
      taskId: 'abcdef1234',
      prompt: 'Fix the login redirect loop',
      result: 'Guarded the redirect with a visited flag.',
      files: ['src/auth.ts', 'docs/auth.md'],
      check: { status: 'fail', stage: 'typecheck', errorCount: 2 },
    });
    expect(body).toContain('Guarded the redirect with a visited flag.');
    expect(body).toContain('> Fix the login redirect loop');
    expect(body).toContain('## Changed files (2)');
    expect(body).toContain('- `docs/auth.md`');
    expect(body).toContain('**typecheck fails** in the task\'s worktree (2 errors).');
    expect(body).toContain('`abcdef12`');
  });

  it('says the files could not be listed rather than that there were none', () => {
    const body = taskPrBody({ taskId: 'x', prompt: 'p', result: undefined, files: null, check: undefined });
    expect(body).toContain('Could not be listed');
    expect(body).not.toContain('None.');
    expect(body).toContain('The task finished without a summary of its own.');
    expect(body).toContain('Not checked.');
  });

  it('stays under the command-line limit however long the brief and file list', () => {
    const body = taskPrBody({
      taskId: 'x',
      prompt: 'word '.repeat(5_000),
      result: 'r'.repeat(20_000),
      files: Array.from({ length: 400 }, (_, i) => `src/f${i}.ts`),
      check: undefined,
    });
    expect(body.length).toBeLessThan(8_100);
    expect(taskPrBody({ taskId: 'x', prompt: 'p', result: 'r', files: Array.from({ length: 60 }, (_, i) => `f${i}`), check: undefined })).toContain('…and 10 more');
  });

  it('words every check state for someone who cannot see the task row', () => {
    expect(prCheckLine({ status: 'pass', stages: ['typecheck'] })).toBe("Passed in the task's worktree: typecheck.");
    expect(prCheckLine({ status: 'skipped', reason: 'it changed nothing' })).toBe('Not checked: it changed nothing.');
    expect(prCheckLine({ status: 'running' })).toMatch(/still running/);
  });
});
