import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fsMod from 'node:fs';
import * as os from 'node:os';
import * as pathMod from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-verify-test' } }));
vi.mock('../core/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import type { VerifyConfig } from '@shared/types';
import { parseErrorCount, VerificationRunner } from './runner';

function makeRunner(): VerificationRunner {
  const stub = {} as never;
  return new VerificationRunner(stub, stub, stub);
}

describe('parseErrorCount', () => {
  it('typecheck — counts `error TSxxxx` occurrences (ANSI-stripped)', () => {
    const out =
      'src/a.ts(10,5): error TS2304: Cannot find name x.\n' +
      'src/b.ts(2,1): error TS2552: Did you mean y.\n';
    expect(parseErrorCount('typecheck', out)).toBe(2);
  });

  it('typecheck — no errors → undefined', () => {
    expect(parseErrorCount('typecheck', 'clean build, no problems')).toBeUndefined();
  });

  it('lint — sums errorCount across the eslint JSON report (ignoring leading noise)', () => {
    const report = JSON.stringify([
      { filePath: 'a.ts', errorCount: 3 },
      { filePath: 'b.ts', errorCount: 1 },
      { filePath: 'c.ts', errorCount: 0 },
    ]);
    expect(parseErrorCount('lint', `> eslint\n${report}`)).toBe(4);
  });

  it('lint — non-JSON output → undefined', () => {
    expect(parseErrorCount('lint', 'eslint crashed: cannot find config')).toBeUndefined();
  });

  it('tests — parses "N failed"', () => {
    expect(parseErrorCount('tests', 'Tests  3 failed | 40 passed (43)')).toBe(3);
  });

  it('tests — no failures mentioned → undefined', () => {
    expect(parseErrorCount('tests', 'Tests  40 passed (40)')).toBeUndefined();
  });
});

describe('getAutoStages', () => {
  const cfg = (over: Partial<VerifyConfig>): VerifyConfig => ({
    enabled: true,
    stages: [
      { stage: 'typecheck', enabled: true },
      { stage: 'lint', enabled: true },
      { stage: 'tests', enabled: true },
    ],
    blockOnFail: true,
    ...over,
  });

  it('defaults to typecheck-only when autoStages is unset (legacy config)', () => {
    const r = makeRunner();
    r.setConfig(cfg({ autoStages: undefined }));
    expect(r.getAutoStages()).toEqual(['typecheck']);
  });

  it('honors configured autoStages', () => {
    const r = makeRunner();
    r.setConfig(cfg({ autoStages: ['typecheck', 'tests'] }));
    expect(r.getAutoStages()).toEqual(['typecheck', 'tests']);
  });

  it('drops a requested stage that is globally disabled', () => {
    const r = makeRunner();
    r.setConfig(
      cfg({
        stages: [
          { stage: 'typecheck', enabled: true },
          { stage: 'lint', enabled: false },
          { stage: 'tests', enabled: true },
        ],
        autoStages: ['typecheck', 'lint', 'tests'],
      })
    );
    expect(r.getAutoStages()).toEqual(['typecheck', 'tests']);
  });

  it('returns empty when no requested stage is enabled (auto-verify no-ops)', () => {
    const r = makeRunner();
    r.setConfig(
      cfg({
        stages: [{ stage: 'typecheck', enabled: false }],
        autoStages: ['typecheck'],
      })
    );
    expect(r.getAutoStages()).toEqual([]);
  });
});

describe('checkIn — a finished task, in its own worktree', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const d of made.splice(0)) fsMod.rmSync(d, { recursive: true, force: true });
  });

  function worktree(files: Record<string, string>, dirs: string[] = []): string {
    const dir = fsMod.mkdtempSync(pathMod.join(os.tmpdir(), 'vlm-checkin-'));
    made.push(dir);
    for (const [name, body] of Object.entries(files)) fsMod.writeFileSync(pathMod.join(dir, name), body);
    for (const d of dirs) fsMod.mkdirSync(pathMod.join(dir, d));
    return dir;
  }

  function runnerAnswering(code: number, output: string) {
    const runs: Array<{ command: string; cwd: string | undefined }> = [];
    const terminal = {
      run: async (command: string, cwd: string | undefined) => {
        runs.push({ command, cwd });
        return { id: 'x', code, output };
      },
    };
    const runner = new VerificationRunner({} as never, {} as never, terminal as never);
    return { runner, runs };
  }

  const tsProject = { 'tsconfig.json': '{}', 'package.json': '{"scripts":{"test":"vitest"}}' };

  it('runs the typecheck in the worktree, not the open folder, and reports a pass', async () => {
    const dir = worktree(tsProject, ['node_modules']);
    const { runner, runs } = runnerAnswering(0, '');
    expect(await runner.checkIn(dir, ['src/a.ts'], [])).toEqual({ status: 'pass', stages: ['typecheck'] });
    expect(runs).toEqual([{ command: 'npx tsc --noEmit --pretty false', cwd: dir }]);
  });

  it('names the failing stage and its error count', async () => {
    const dir = worktree(tsProject, ['node_modules']);
    const { runner } = runnerAnswering(2, 'src/a.ts(1,1): error TS2304: x\nsrc/b.ts(2,2): error TS2304: y\n');
    expect(await runner.checkIn(dir, ['src/a.ts'], [])).toEqual({ status: 'fail', stage: 'typecheck', errorCount: 2 });
  });

  it('does not call a worktree without dependencies a failure', async () => {
    const dir = worktree(tsProject);
    const { runner, runs } = runnerAnswering(1, 'npm ERR!');
    const check = await runner.checkIn(dir, ['src/a.ts'], []);
    expect(check).toMatchObject({ status: 'skipped' });
    expect(check.status === 'skipped' && check.reason).toMatch(/node_modules/);
    expect(runs).toEqual([]);
  });

  it('says no check applies when the task only touched files no stage reads', async () => {
    const dir = worktree(tsProject, ['node_modules']);
    const { runner, runs } = runnerAnswering(0, '');
    expect(await runner.checkIn(dir, ['README.md'], [])).toMatchObject({ status: 'skipped' });
    expect(runs).toEqual([]);
  });
});
