import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { commitTaskWork, porcelainPaths, recordSetupFootprint, taskCommitBody, taskCommitSubject } from './task-commit';

/** Against a real repository: what matters is what git ends up holding. */

let repo: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-task-commit-'));
  git('init', '-q');
  git('config', 'user.name', 'Vellum Test');
  git('config', 'user.email', 'test@vellum.invalid');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
});
afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

describe('commitTaskWork', () => {
  it('commits edits, new files and deletions, with the task as the message', async () => {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'new\n');
    const outcome = await commitTaskWork(repo, 'Add the loader', taskCommitBody('Added b.txt.', 'abcdef123'));
    expect(outcome).toEqual({ kind: 'committed', files: 2 });
    expect(git('status', '--porcelain')).toBe('');
    expect(git('log', '-1', '--format=%s')).toBe('Add the loader');
    expect(git('log', '-1', '--format=%b')).toContain('Added b.txt.');
    expect(git('rev-list', '--count', 'HEAD')).toBe('2');
  });

  it('is clean, not a failure, when the task changed nothing', async () => {
    expect(await commitTaskWork(repo, 's', 'b')).toEqual({ kind: 'clean' });
    expect(git('rev-list', '--count', 'HEAD')).toBe('1');
  });

  it("says what git said when the project's own hook refuses, and leaves the work on disk", async () => {
    const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hook, '#!/bin/sh\necho "lint failed: a.txt" >&2\nexit 1\n');
    fs.chmodSync(hook, 0o755);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
    const outcome = await commitTaskWork(repo, 's', 'b');
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' && outcome.reason).toContain('lint failed');
    expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('two\n');
  });
});

describe('what setup left behind', () => {
  it('stays out of the commit until the task itself changes it', async () => {
    // env.yaml setup ran `npm install`: a new lockfile and a rewritten tracked file.
    fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"lockfileVersion":3}\n');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'rewritten by setup\n');
    expect(await recordSetupFootprint(repo)).toBe(2);

    fs.writeFileSync(path.join(repo, 'src.ts'), 'export const x = 1;\n');
    expect(await commitTaskWork(repo, 'Add x', 'b')).toEqual({ kind: 'committed', files: 1 });
    expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('src.ts');
    // Still on disk, still the setup's.
    expect(git('status', '--porcelain')).toBe(' M a.txt\n?? package-lock.json'.trim());

    // Nothing but setup's files left: that is a clean tree for the task.
    expect(await commitTaskWork(repo, 's', 'b')).toEqual({ kind: 'clean' });

    // The task changed the lockfile itself (it added a dependency): now it is the task's.
    fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"lockfileVersion":3,"packages":{"left-pad":{}}}\n');
    expect(await commitTaskWork(repo, 'Add left-pad', 'b')).toEqual({ kind: 'committed', files: 1 });
    expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('package-lock.json');
  });

  it('reads git status paths, a rename by its new name', () => {
    expect(porcelainPaths(' M a.txt\0?? new dir/b.txt\0R  moved.ts\0old.ts\0')).toEqual(['a.txt', 'new dir/b.txt', 'moved.ts']);
  });
});

describe('the commit message', () => {
  it('is the first line of the brief, cut on a word', () => {
    expect(taskCommitSubject('\n  Fix the login redirect\nmore detail')).toBe('Fix the login redirect');
    const long = taskCommitSubject('Refactor the automation scheduler so that every trigger shares one tick and nothing else changes');
    expect(long.length).toBeLessThanOrEqual(72);
    expect(long.endsWith('…')).toBe(true);
    expect(long).not.toMatch(/\s…$/);
    expect(taskCommitSubject('   ')).toBe('Vellum background task');
  });

  it('carries the summary and the task id', () => {
    expect(taskCommitBody(undefined, 'abcdef123456')).toBe('Vellum task abcdef12');
    expect(taskCommitBody('Did it.', 'abcdef123456')).toBe('Did it.\n\nVellum task abcdef12');
  });
});
