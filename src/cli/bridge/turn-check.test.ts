import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkCliTurn, followTurnWithCheck, type TurnCheckFailure } from './turn-check';
import type { ShellRunResult } from './shell-runner';
import { stripComments } from '@shared/strip-comments';

const made: string[] = [];
afterEach(() => {
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function project(opts: { tsconfig?: boolean; deps?: boolean } = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-cli-check-'));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  if (opts.tsconfig !== false) fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{}');
  if (opts.deps !== false) fs.mkdirSync(path.join(dir, 'node_modules'));
  return dir;
}

function answering(result: Partial<ShellRunResult>) {
  const runs: Array<{ command: string; cwd: string }> = [];
  const run = async (command: string, cwd: string): Promise<ShellRunResult> => {
    runs.push({ command, cwd });
    return { id: 'x', code: 0, output: '', ...result };
  };
  return { run, runs };
}

describe('checkCliTurn', () => {
  it('typechecks the project after a turn that wrote TypeScript, and names the errors', async () => {
    const dir = project();
    const { run, runs } = answering({ code: 2, output: 'a.ts(1,1): error TS2304: x\n' });
    expect(await checkCliTurn(dir, ['src/a.ts'], run)).toEqual({ stage: 'typecheck', errorCount: 1 });
    expect(runs).toEqual([{ command: 'npx tsc --noEmit --pretty false', cwd: dir }]);
  });

  it('runs nothing where it would not mean anything', async () => {
    const { run, runs } = answering({ code: 1 });
    expect(await checkCliTurn(project(), [], run)).toBeNull();
    expect(await checkCliTurn(project(), ['README.md'], run)).toBeNull();
    expect(await checkCliTurn(project({ tsconfig: false }), ['src/a.ts'], run)).toBeNull();
    expect(await checkCliTurn(project({ deps: false }), ['src/a.ts'], run)).toBeNull();
    expect(runs).toEqual([]);
  });

  it('does not call a check that timed out a failure of the code', async () => {
    const { run } = answering({ code: null, timedOut: true });
    expect(await checkCliTurn(project(), ['src/a.ts'], run)).toBeNull();
  });
});

describe('followTurnWithCheck', () => {
  const fail: TurnCheckFailure = { stage: 'typecheck', errorCount: 3 };

  it('sends a failure back once, checks the fix turn, and leaves a second failure to the person', async () => {
    const notices: string[] = [];
    const sent: string[] = [];
    let attempts = 1;
    await followTurnWithCheck({
      check: async () => fail,
      claim: () => attempts-- > 0,
      notice: (t) => notices.push(t),
      sendFix: async (p) => {
        sent.push(p);
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("The project's typecheck does not pass after your last turn (3 errors).");
    expect(notices).toEqual([
      'typecheck fails after this turn (3 errors) — sending it back to the model once.',
      'typecheck still fails (3 errors). The automatic attempt is spent; the next move is yours.',
    ]);
  });

  it('says nothing and sends nothing when the turn passes, or the fix did', async () => {
    const notices: string[] = [];
    const results = [fail, null];
    await followTurnWithCheck({
      check: async () => results.shift() ?? null,
      claim: () => true,
      notice: (t) => notices.push(t),
      sendFix: async () => {},
    });
    expect(notices).toHaveLength(1);
  });

  it('says so when the check itself cannot run', async () => {
    const notices: string[] = [];
    await followTurnWithCheck({
      check: async () => {
        throw new Error('spawn npx ENOENT');
      },
      claim: () => true,
      notice: (t) => notices.push(t),
      sendFix: async () => {},
    });
    expect(notices).toEqual(['could not run the typecheck after this turn: spawn npx ENOENT']);
  });
});

describe('both CLI paths check the turn', () => {
  // `vellum task` went without it while the REPL had it, and the eval runs
  // through `vellum task` — so the fix loop was the one thing no measurement
  // could see. Both call the same loop after the user's turn has run.
  it.each([
    ['REPL bridge', 'src/cli/bridge/agent-bridge.ts', 'await agent.sendMessage(text);'],
    ['vellum task', 'src/cli/sub-commands/task.ts', 'await runTurn(opts.task);'],
  ])('%s', (_name, file, sendCall) => {
    const src = stripComments(fs.readFileSync(path.join(process.cwd(), file), 'utf8'));
    const send = src.indexOf(sendCall);
    expect(send, `${file} no longer runs the user's turn as \`${sendCall}\``).toBeGreaterThan(-1);
    expect(src.indexOf('followTurnWithCheck(', send), `${file} never checks the turn after it runs`).toBeGreaterThan(send);
  });
});
