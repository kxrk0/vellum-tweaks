import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck } from './eval-checks.mjs';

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
    const { execSync } = require('node:child_process');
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
