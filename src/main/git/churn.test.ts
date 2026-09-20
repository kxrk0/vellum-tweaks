import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GitService } from './service';

/**
 * The churn section, on a host with exactly one turn.
 *
 * `churnSummary` is sync and answers `[]` on a cold cache, kicking a
 * background refresh — so a session's FIRST prompt goes without the section
 * and every later one has it. That is right for a window and for the REPL.
 * It is wrong for `vellum task`, where the first turn is the only turn: the
 * section would be permanently empty, which a model reads as "this repository
 * has no churn" rather than "nobody asked yet".
 *
 * Against a real repository, because the answer comes from `git log` and a
 * mock of it would only prove the mock.
 */
describe('churn for a one-shot run', () => {
  let repo: string;

  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  };

  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-churn-'));
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    // `hot.ts` changes four times, `cold.ts` once. The summary keeps files
    // with three or more changes, so only one of them should survive.
    for (let i = 0; i < 4; i += 1) {
      fs.writeFileSync(path.join(repo, 'hot.ts'), `export const v = ${i};\n`, 'utf8');
      git('add', '-A');
      git('commit', '-q', '-m', `change ${i}`);
    }
    fs.writeFileSync(path.join(repo, 'cold.ts'), 'export const c = 1;\n', 'utf8');
    git('add', '-A');
    git('commit', '-q', '-m', 'cold');
  });

  afterAll(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it('answers nothing on the first sync call — what a one-shot run would send', () => {
    const service = new GitService();
    expect(service.churnSummary(repo)).toEqual([]);
  });

  it('warmChurn waits for the answer instead of guessing it has arrived', async () => {
    const service = new GitService();
    const lines = await service.warmChurn(repo);
    expect(lines.join(' ')).toMatch(/hot\.ts \(4 changes\)/);
    // Below the three-change floor, so it is not orientation, it is noise.
    expect(lines.join(' ')).not.toMatch(/cold\.ts/);
  });

  it('serves the second call from the cache, so a REPL pays once', async () => {
    const service = new GitService();
    const first = await service.warmChurn(repo);
    expect(first.join(' ')).toMatch(/hot\.ts \(4 changes\)/);

    // Move the repository under it. Within the 30-minute TTL the answer must
    // not change — asserted on CONTENT rather than on elapsed time, because a
    // second `git log` over five commits is fast enough that a stopwatch
    // cannot tell a cache from a re-run. Mutation proved exactly that: the
    // timing version passed with the cache check deleted.
    for (let i = 0; i < 4; i += 1) {
      fs.writeFileSync(path.join(repo, 'later.ts'), `export const l = ${i};\n`, 'utf8');
      git('add', '-A');
      git('commit', '-q', '-m', `later ${i}`);
    }

    const again = await service.warmChurn(repo);
    expect(again).toEqual(first);
    expect(again.join(' ')).not.toMatch(/later\.ts/);

    // A fresh service has no cache and sees the new history, which is what
    // says the repository really did move.
    expect((await new GitService().warmChurn(repo)).join(' ')).toMatch(/later\.ts/);
  });

  it('is empty and quiet where there is no repository', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-nogit-'));
    const service = new GitService();
    await expect(service.warmChurn(plain)).resolves.toEqual([]);
    fs.rmSync(plain, { recursive: true, force: true });
  });
});
