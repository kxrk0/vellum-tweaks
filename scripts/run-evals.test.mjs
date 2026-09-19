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
