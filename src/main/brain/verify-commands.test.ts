import { describe, it, expect, vi } from 'vitest';
import { verifyCommands, type CommandRunner } from './verify-commands';
import { factsFrom } from './commands';

const SCRIPTS = {
  test: 'vitest run',
  typecheck: 'tsc --noEmit',
  build: 'electron-vite build',
  dev: 'electron-vite dev --watch',
};

function runner(map: Record<string, { exitCode: number; output?: string; timedOut?: boolean }>): CommandRunner {
  return async (command) => {
    const name = command.split(' ').pop()!;
    const hit = map[name] ?? { exitCode: 0 };
    return { exitCode: hit.exitCode, ms: 1000, output: hit.output ?? '', timedOut: hit.timedOut ?? false };
  };
}

describe('verifyCommands', () => {
  it('runs the checks and leaves the dev server and the build alone', async () => {
    const run = vi.fn(runner({}));
    await verifyCommands(factsFrom(SCRIPTS), { cwd: '/repo', runner: 'npm run', run });
    const ran = run.mock.calls.map((c) => c[0]);
    expect(ran).toEqual(['npm run test', 'npm run typecheck']);
  });

  it('records a pass', async () => {
    const out = await verifyCommands(factsFrom({ test: 'vitest run' }), {
      cwd: '/repo',
      runner: 'npm run',
      run: runner({ test: { exitCode: 0 } }),
    });
    expect(out[0]!.verdict).toMatchObject({ ok: true, exitCode: 0 });
  });

  it('records a failure with the line that explains it', async () => {
    const out = await verifyCommands(factsFrom({ test: 'vitest run' }), {
      cwd: '/repo',
      runner: 'npm run',
      run: runner({ test: { exitCode: 1, output: '> vitest run\n\nError: Cannot find module vitest\n' } }),
    });
    expect(out[0]!.verdict).toMatchObject({ ok: false, exitCode: 1 });
    expect(out[0]!.verdict!.firstFailureLine).toContain('Cannot find module vitest');
  });

  it('calls a timeout a timeout rather than an exit code', async () => {
    const out = await verifyCommands(factsFrom({ test: 'vitest run' }), {
      cwd: '/repo',
      runner: 'npm run',
      run: runner({ test: { exitCode: 0, timedOut: true } }),
    });
    expect(out[0]!.verdict!.ok).toBe(false);
    expect(out[0]!.verdict!.firstFailureLine).toContain('no result in');
  });

  it('leaves everything unverified once the pass is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const out = await verifyCommands(factsFrom(SCRIPTS), {
      cwd: '/repo',
      runner: 'npm run',
      run: runner({}),
      signal: controller.signal,
    });
    expect(out.every((f) => f.verdict === undefined)).toBe(true);
  });

  it('stops asking once the whole budget is spent, and keeps what it got', async () => {
    let clock = 0;
    const out = await verifyCommands(factsFrom({ test: 'vitest run', typecheck: 'tsc --noEmit', lint: 'eslint .' }), {
      cwd: '/repo',
      runner: 'npm run',
      run: runner({}),
      // Ten minutes pass on the first call: the second and third are skipped.
      now: () => (clock += 9 * 60 * 1000),
    });
    const verified = out.filter((f) => f.verdict).length;
    expect(verified).toBe(1);
    expect(out.filter((f) => f.verdict === undefined).length).toBe(2);
  });
});
