import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCheck } from './eval-checks.mjs';
import { killTree, snapshotProcesses, descendantsOf } from './proc-tree.mjs';
import { discardScratch } from './scratch-dir.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The eval suite's own shape.
 *
 * A scoring harness that scores wrong is worse than none — it would hand every
 * future prompt change a confident number built on a typo. These check the two
 * things that can silently rot: a task naming a check the runner cannot run,
 * and a task pointing at a fixture file that no longer exists.
 */
describe('eval task definitions', () => {
  const { tasks } = JSON.parse(fs.readFileSync(path.join(ROOT, 'evals', 'tasks.json'), 'utf8'));
  const runner = fs.readFileSync(path.join(ROOT, 'scripts', 'run-evals.mjs'), 'utf8');

  it('has tasks', () => {
    expect(tasks.length).toBeGreaterThan(0);
  });

  it('every task has an id, a prompt and at least one check', () => {
    for (const t of tasks) {
      expect(t.id, JSON.stringify(t)).toBeTruthy();
      expect(t.prompt, t.id).toBeTruthy();
      expect(t.checks?.length, t.id).toBeGreaterThan(0);
    }
  });

  it('ids are unique — the runner selects by id', () => {
    const ids = tasks.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every check kind is one the runner implements', () => {
    // A kind the runner does not know throws mid-run, after the model call has
    // already been paid for. Asked of the scorer itself rather than scraped
    // out of its source: the cases moved to their own module once a failure
    // had to carry a reason, and a regex over the old file would have gone on
    // passing while knowing nothing.
    const ctx = { changed: [], toolNames: [], toolInputs: [], answer: '', cwd: ROOT };
    expect(() => runCheck({ kind: 'not-a-real-kind' }, ctx)).toThrow(/unknown check kind/);
    for (const t of tasks) {
      for (const c of t.checks) {
        // `command-succeeds` would actually RUN the command; every other kind
        // is pure, so reaching the default branch is the only failure here.
        if (c.kind === 'command-succeeds') continue;
        expect(() => runCheck(c, ctx), `${t.id}: ${c.kind}`).not.toThrow();
      }
    }
    const kinds = new Set(tasks.flatMap((t) => t.checks.map((c) => c.kind)));
    expect(kinds.has('command-succeeds')).toBe(true);
  });

  it('every path a check names exists in the fixture', () => {
    const fixture = path.join(ROOT, 'evals', 'fixture');
    for (const t of tasks) {
      for (const c of t.checks) {
        if (!c.path) continue;
        expect(fs.existsSync(path.join(fixture, c.path)), `${t.id}: ${c.path}`).toBe(true);
      }
      for (const s of t.setup ?? []) {
        expect(fs.existsSync(path.join(fixture, s.path)), `${t.id} setup: ${s.path}`).toBe(true);
      }
    }
  });

  it('the fixture passes its own tests before any agent touches it', () => {
    // Every task starts from a green fixture; a task that needs a broken one
    // breaks it in its own `setup`, on its own scratch copy.
    expect(() =>
      execSync('node test/math.test.js', {
        cwd: path.join(ROOT, 'evals', 'fixture'),
        stdio: 'pipe',
      })
    ).not.toThrow();
  });

  it('the one task that needs a red fixture makes it red itself', () => {
    const t = tasks.find((x) => x.id === 'fix-failing-test');
    expect(t.setup?.length).toBeGreaterThan(0);
  });
});

describe('tool-called means the tool ran', () => {
  /**
   * `toolNames` is filled from `tool-execute-start`, and a REFUSED call emits
   * that event too — since the refusal-bookkeeping fix, deliberately, so the
   * transcript row settles. So `tool-called` passed on a call the harness
   * rejected, and three eval tasks were scored on the model merely reaching
   * for something that was not there.
   *
   * Measured, not reasoned: the CLI had no `AgentDeps.skillLoader` for months,
   * so `run_skill` could only answer "Skills are not available in this
   * session" and `design_audit` did not exist. Running
   * `skill-tool-reaches-the-model` against that harness six times passed six
   * times — while its own `$why` says "This fails if the scoped tool never
   * reaches the model". The suite's guard against exactly this bug did not
   * guard, which is why the bug shipped.
   *
   * Every one of the six tasks using this kind means the tool was USED:
   * a refused `new_task` is not delegation and a refused `update_plan` is not
   * a plan.
   */
  const ctx = (outcomes) => ({
    changed: [],
    toolNames: outcomes.map((o) => o.name),
    toolOutcomes: outcomes,
    toolInputs: [],
    answer: '',
    cwd: ROOT,
  });

  it('fails when every call of the tool was refused', () => {
    const r = runCheck(
      { kind: 'tool-called', tool: 'run_skill' },
      ctx([{ name: 'run_skill', isError: true, text: 'Skills are not available in this session.' }])
    );
    expect(r.pass).toBe(false);
  });

  it('says what the refusal was, not just that it failed', () => {
    const r = runCheck(
      { kind: 'tool-called', tool: 'design_audit' },
      ctx([{ name: 'design_audit', isError: true, text: 'Unknown tool: design_audit' }])
    );
    expect(r.reason).toMatch(/design_audit/);
    expect(r.reason).toMatch(/Unknown tool|refused|failed/i);
  });

  it('passes when one call succeeded, whatever the others did', () => {
    const r = runCheck(
      { kind: 'tool-called', tool: 'run_skill' },
      ctx([
        { name: 'run_skill', isError: true, text: 'Unknown skill "x".' },
        { name: 'run_skill', isError: false, text: 'THE PROTOCOL' },
      ])
    );
    expect(r.pass).toBe(true);
  });

  it('counts a tool that RAN and answered no — an exit is the world', () => {
    // design_audit exits with the MUST FIX count, by design; the
    // skill's own description says so. A verdict is not a failure to
    // run, and the harness already draws this line for telemetry: an
    // `exit` is the world answering, a `refusal` is the harness stopping
    // the tool before it could.
    const r = runCheck(
      { kind: 'tool-called', tool: 'design_audit' },
      ctx([{ name: 'design_audit', isError: true, errorKind: 'exit', text: 'audit.py — exit 1' }])
    );
    expect(r.pass).toBe(true);
  });

  it('does not count a refusal — the harness stopped it before it ran', () => {
    const r = runCheck(
      { kind: 'tool-called', tool: 'write_to_file' },
      ctx([{ name: 'write_to_file', isError: true, errorKind: 'refusal', text: 'read it first' }])
    );
    expect(r.pass).toBe(false);
  });

  it('judges this tool only — another tool succeeding proves nothing', () => {
    const r = runCheck(
      { kind: 'tool-called', tool: 'design_audit' },
      ctx([
        { name: 'read_file', isError: false, text: 'contents' },
        { name: 'design_audit', isError: true, text: 'Unknown tool: design_audit' },
      ])
    );
    expect(r.pass).toBe(false);
  });

  it('still fails when the tool was never reached for at all', () => {
    expect(runCheck({ kind: 'tool-called', tool: 'run_skill' }, ctx([])).pass).toBe(false);
  });

  it('falls back to the name list when no outcomes were recorded', () => {
    // Older runs, and any caller that does not collect outcomes, keep the
    // old meaning rather than failing everything.
    const old = { changed: [], toolNames: ['update_plan'], toolInputs: [], answer: '', cwd: ROOT };
    expect(runCheck({ kind: 'tool-called', tool: 'update_plan' }, old).pass).toBe(true);
  });

  it('tool-not-called still asks only whether it was reached for', () => {
    // The opposite question: `ask-not-keyboard` wants to know the model did
    // not try, and a refused attempt is still a try.
    const r = runCheck(
      { kind: 'tool-not-called', tool: 'write_to_file' },
      ctx([{ name: 'write_to_file', isError: true, text: 'refused' }])
    );
    expect(r.pass).toBe(false);
  });
});

describe('the three checks that still only said their own name', () => {
  /**
   * `command-succeeds` was taught to carry the exit code and the tail of what
   * the command printed, and the other kinds to name what they found — but
   * three were left saying nothing. Measured on the `gpt-oss:20b` sweep, a
   * failing task reported:
   *
   *     FAIL  label-the-work   [… | tool-args-have]
   *     FAIL  skill-checks-hold  [run_skill was never called | tool-arg-is | …]
   *
   * A reader is told a rule was broken and not which call broke it, so the
   * next step is re-running the eval with `--json` and reading the transcript
   * by hand. That is the cost this line exists to remove.
   */
  const ctx = (inputs, names) => ({
    changed: [],
    toolNames: names ?? inputs.map((c) => c.name),
    toolInputs: inputs,
    answer: '',
    cwd: ROOT,
  });

  describe('tool-args-have', () => {
    it('says how many calls carried nothing, out of how many', () => {
      const r = runCheck(
        { kind: 'tool-args-have', tool: 'execute_command', arg: 'reason' },
        ctx([
          { name: 'execute_command', input: { command: 'npm test', reason: 'Running the suite' } },
          { name: 'execute_command', input: { command: 'npm run build' } },
          { name: 'execute_command', input: { command: 'ls', reason: '  ' } },
        ])
      );
      expect(r.pass).toBe(false);
      expect(r.reason).toMatch(/2 of 3/);
      expect(r.reason).toContain('reason');
    });

    it('shows one of the calls that carried nothing', () => {
      const r = runCheck(
        { kind: 'tool-args-have', tool: 'execute_command', arg: 'reason' },
        ctx([{ name: 'execute_command', input: { command: 'npm run build' } }])
      );
      expect(r.reason).toContain('npm run build');
    });

    it('says the tool was never called, which is a different failure', () => {
      const r = runCheck(
        { kind: 'tool-args-have', tool: 'execute_command', arg: 'reason' },
        ctx([{ name: 'read_file', input: { path: 'a.ts' } }])
      );
      expect(r.pass).toBe(false);
      expect(r.reason).toMatch(/never called/i);
    });
  });

  describe('tool-arg-is', () => {
    it('says what it saw instead of the value it wanted', () => {
      const r = runCheck(
        { kind: 'tool-arg-is', tool: 'run_skill', arg: 'skill', value: 'vellum-design' },
        ctx([
          { name: 'run_skill', input: { skill: 'secure-commit' } },
          { name: 'run_skill', input: { skill: 'batch' } },
        ])
      );
      expect(r.pass).toBe(false);
      expect(r.reason).toContain('vellum-design');
      expect(r.reason).toContain('secure-commit');
      expect(r.reason).toContain('batch');
    });

    it('says the tool was never called when it was not', () => {
      const r = runCheck(
        { kind: 'tool-arg-is', tool: 'run_skill', arg: 'skill', value: 'vellum-design' },
        ctx([])
      );
      expect(r.reason).toMatch(/never called/i);
    });
  });

  describe('tool-not-called', () => {
    it('says how many times the forbidden tool was reached for', () => {
      const r = runCheck(
        { kind: 'tool-not-called', tool: 'write_to_file' },
        ctx([], ['write_to_file', 'read_file', 'write_to_file'])
      );
      expect(r.pass).toBe(false);
      expect(r.reason).toMatch(/2/);
      expect(r.reason).toContain('write_to_file');
    });
  });
});

/**
 * What a hung task costs, and why it is not only that task.
 *
 * The runner gives each task a scratch directory, kills it at the wall clock,
 * and removes the directory in a `finally`. The kill was `child.kill()`, which
 * on Windows ends that process and nothing below it — and the agent's own
 * `execute_command` spawns shells whose cwd IS the scratch directory. Measured
 * 2026-09-19 on the shape the CLI really leaves (a shell whose grandchild is
 * the long-lived one):
 *
 *   child.kill(), then remove:     THREW EPERM
 *   killTree(pid), then remove:    REMOVED
 *
 * The throw is the expensive half. It escapes the loop, `main()` hands it to
 * `die()`, and a sweep that may have cost an hour of model calls exits 126
 * with no summary and no per-task lines — every result discarded because one
 * directory would not go.
 *
 * Order is load-bearing and the first version of this probe got it wrong:
 * calling `killTree` AFTER `child.kill()` does not work either, because the
 * parent is already gone from the table and taskkill has no tree to walk. It
 * has to REPLACE the kill, not follow it.
 */
describe('a hung task must not take the run with it', () => {
  const isWin = process.platform === 'win32';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const FOREVER = 'node -e "setInterval(()=>{},400)"';
  const leftovers = [];

  afterEach(async () => {
    for (const { child, dir, tree } of leftovers.splice(0)) {
      // By pid, not only by tree: the negative arm has ALREADY killed the
      // parent, which is the whole point of it, so `killTree` on that pid
      // finds nothing to walk — the lesson this file is about, and the
      // teardown fell into it on its first run and left a node behind for the
      // guardrail sweep to report.
      killTree(child.pid);
      for (const pid of tree) killTree(pid);
      await sleep(500);
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch {
        /* reported by the test that made it */
      }
    }
  });

  /** A scratch directory held open the way a task's own shell holds it. */
  async function heldScratch() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-eval-probe-'));
    fs.writeFileSync(path.join(dir, 'note.txt'), 'x');
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', FOREVER], {
          cwd: dir, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true,
        })
      : spawn('/bin/sh', ['-c', FOREVER], { cwd: dir, stdio: 'ignore', detached: true });
    await sleep(1200);
    // Remembered NOW, while the parent is still in the table to be walked
    // from. After a bare kill the grandchild is reparented and there is no
    // longer a path to it from this pid.
    const tree = descendantsOf(child.pid, snapshotProcesses())
      .map((p) => p.pid)
      .filter((pid) => pid !== child.pid);
    leftovers.push({ child, dir, tree });
    return { dir, child };
  }

  it('killTree frees the scratch directory', async () => {
    const { dir, child } = await heldScratch();
    killTree(child.pid);
    await sleep(600);
    expect(discardScratch(dir)).toEqual({ removed: true, code: null });
    expect(fs.existsSync(dir)).toBe(false);
  }, 30000);

  /**
   * The negative half, and the reason the positive one is not enough: it is a
   * property of the platform, not of our code, so it has to be observed rather
   * than assumed. POSIX kills the whole group here, so there is nothing to
   * show; Windows is where the runner actually runs.
   */
  it.skipIf(process.platform !== 'win32')(
    'a bare kill does not — which is what made a whole sweep exit 126',
    async () => {
      const { dir, child } = await heldScratch();
      child.kill();
      await sleep(600);
      // The point is not the code — it is that this ANSWERS. Inline in the
      // runner's `finally` the same call threw, and the throw is what took
      // every other result in the sweep with it.
      expect(discardScratch(dir)).toEqual({ removed: false, code: 'EPERM' });
    },
    30000
  );

  /**
   * That the runner uses it. A unit test can show the tool works and cannot
   * show it is reached — the same split `watch-guard.test.ts` makes, and the
   * runner has no seam to hold: it is a script with a `main()` and no exports.
   */
  describe('the runner itself', () => {
    const RAW = fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), 'run-evals.mjs'),
      'utf8'
    );
    // Comments out, because these gates are about what the script DOES. The
    // first version matched the whole file and failed on the sentence
    // explaining the fix \u2014 a gate that forbids naming the old call in prose
    // makes the code harder to explain, which is the opposite of the point.
    const SRC = RAW.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    it('kills the tree, never the one process', () => {
      expect(SRC, 'a bare child.kill() is back in run-evals.mjs').not.toMatch(/child\.kill\(\)/);
      // Two spawns with a wall clock (the brain build and the task itself),
      // and the task's third stop: --max-usd reached mid-run.
      expect([...SRC.matchAll(/killTree\(/g)]).toHaveLength(3);
    });

    it('does not remove a scratch directory by hand', () => {
      // Every removal goes through `discardScratch`, which answers rather
      // than throws. A raw `fs.rmSync` in the loop is the throw this is about.
      expect([...SRC.matchAll(/fs\.rmSync\(/g)]).toHaveLength(0);
      expect([...SRC.matchAll(/discardScratch\(/g)]).toHaveLength(2);
    });
  });
});
