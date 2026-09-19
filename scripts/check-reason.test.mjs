import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCheck, describeFailedChecks } from './eval-checks.mjs';

/**
 * A failed check has to say why.
 *
 * `command-succeeds` was `try { execSync(...); return true } catch { return
 * false }`, so a task that failed reported the KIND of check that failed and
 * nothing else: `FAIL multi-file-feature [command-succeeds, command-succeeds]`.
 * Three runs of the same four tasks were collected chasing a pass-rate drop
 * and not one of them said what `npm test` printed — the eval exists to end
 * arguments with measurements, and this is the measurement it was refusing to
 * take.
 *
 * The reason is the exit code and the tail of what the command actually said,
 * which is the same rule the harness applies to the model's own tool output.
 */

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-check-'));

describe('command-succeeds', () => {
  it('passes quietly', () => {
    const cwd = scratch();
    try {
      const r = runCheck({ kind: 'command-succeeds', command: 'node -e "process.exit(0)"' }, { cwd });
      expect(r.pass).toBe(true);
      expect(r.reason).toBeUndefined();
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('carries the exit code and what the command said', () => {
    const cwd = scratch();
    try {
      const r = runCheck(
        { kind: 'command-succeeds', command: 'node -e "console.error(\'boom: slugify is not a function\'); process.exit(3)"' },
        { cwd }
      );
      expect(r.pass).toBe(false);
      expect(r.reason).toContain('exit 3');
      expect(r.reason).toContain('slugify is not a function');
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps the TAIL of a long failure, where the error is', () => {
    const cwd = scratch();
    try {
      const r = runCheck(
        {
          kind: 'command-succeeds',
          command: `node -e "for(let i=0;i<400;i++)console.log('line '+i);console.error('THE ACTUAL ERROR');process.exit(1)"`,
        },
        { cwd }
      );
      expect(r.pass).toBe(false);
      expect(r.reason).toContain('THE ACTUAL ERROR');
      expect(r.reason).not.toContain('line 0\n');
      expect(r.reason.length).toBeLessThan(1200);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('says so when the command could not start at all', () => {
    const cwd = scratch();
    try {
      const r = runCheck(
        { kind: 'command-succeeds', command: 'vlm-no-such-binary-anywhere --x' },
        { cwd }
      );
      expect(r.pass).toBe(false);
      expect(r.reason.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('the other kinds', () => {
  it('still answer with a plain verdict', () => {
    const ctx = { changed: ['a.js'], toolNames: ['read_file'], toolInputs: [], answer: 'hi', cwd: '.' };
    expect(runCheck({ kind: 'tool-called', tool: 'read_file' }, ctx)).toEqual({ pass: true });
    expect(runCheck({ kind: 'tool-called', tool: 'write_to_file' }, ctx)).toEqual({ pass: false });
    expect(runCheck({ kind: 'answer-contains', value: 'HI' }, ctx)).toEqual({ pass: true });
  });
});

describe('the result line', () => {
  it('names what a pure check found, not just its kind', () => {
    const ctx = { changed: ['src/a.js'], toolNames: [], toolInputs: [], answer: '', cwd: '.' };
    expect(runCheck({ kind: 'no-writes' }, ctx).reason).toContain('src/a.js');
    expect(runCheck({ kind: 'answer-contains', value: 'slug' }, ctx).reason).toContain('slug');
  });

  it('names the kind when there is no reason to give', () => {
    expect(describeFailedChecks([{ kind: 'tool-called', pass: false }])).toBe('tool-called');
  });

  it('prefers the reason over the kind, because the kind is already known', () => {
    const line = describeFailedChecks([
      { kind: 'command-succeeds', pass: false, reason: 'exit 1: Cannot find module' },
    ]);
    expect(line).toContain('Cannot find module');
  });

  it('does not repeat one reason twice when two checks ran the same thing', () => {
    const line = describeFailedChecks([
      { kind: 'command-succeeds', pass: false, reason: 'exit 1: Cannot find module' },
      { kind: 'command-succeeds', pass: false, reason: 'exit 1: Cannot find module' },
    ]);
    expect(line.match(/Cannot find module/g)).toHaveLength(1);
  });
});

import { perTaskStability, describeStability } from './eval-checks.mjs';

const run = (id, passed, toolCalls) => ({ id, passed, toolCalls });

describe('perTaskStability', () => {
  it('names a task that did not settle', () => {
    const t = perTaskStability([
      run('a', true, 10),
      run('a', false, 37),
      run('a', true, 22),
    ]);
    expect(t[0].passed).toBe(2);
    expect(t[0].runs).toBe(3);
    expect(t[0].unstable).toBe(true);
    expect(t[0].spread).toBe(3.7);
  });

  it('does not call a task unstable for failing every time — that is a result', () => {
    const t = perTaskStability([run('a', false, 4), run('a', false, 5)]);
    expect(t[0].unstable).toBe(false);
  });

  it('says nothing about a task that ran once', () => {
    const t = perTaskStability([run('a', false, 4)]);
    expect(t[0].unstable).toBe(false);
  });

  it('keeps tasks apart', () => {
    const t = perTaskStability([run('a', true, 2), run('b', false, 9)]);
    expect(t.map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('describeStability', () => {
  it('is silent when every task settled', () => {
    expect(describeStability([run('a', true, 2), run('a', true, 3)])).toBe('');
  });

  it('warns that the total cannot be read as a change', () => {
    const out = describeStability([run('a', true, 10), run('a', false, 37)]);
    expect(out).toContain('a');
    expect(out).toContain('1/2 passed');
    expect(out).toMatch(/does not separate/);
  });
});

describe('the reason is readable, not just present', () => {
  it('strips the colour codes a child process wrote for a terminal', () => {
    const cwd = scratch();
    try {
      const r = runCheck(
        {
          kind: 'command-succeeds',
          command: `node -e "console.error('\u001b[31mred error\u001b[39m'); process.exit(1)"`,
        },
        { cwd }
      );
      expect(r.reason).toContain('red error');
      expect(r.reason).not.toContain('\u001b[');
      expect(r.reason).not.toContain('[31m');
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps the assertion and drops the stack frames under it', () => {
    // Node prints the message, then a dozen `    at …` frames, then its own
    // version footer. A blind tail keeps the footer and throws the message
    // away — which is what the first run with reasons actually printed.
    const cwd = scratch();
    try {
      const r = runCheck(
        {
          kind: 'command-succeeds',
          command: `node -e "const a=require('node:assert'); a.strictEqual('react--vue','react-vue')"`,
        },
        { cwd }
      );
      expect(r.reason).toContain('react--vue');
      expect(r.reason).not.toMatch(/\n\s+at /);
      expect(r.reason).not.toContain('Node.js v');
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('keeps the frames when they are all there is', () => {
    const cwd = scratch();
    try {
      const r = runCheck(
        { kind: 'command-succeeds', command: `node -e "process.stderr.write('    at only()\n'); process.exit(1)"` },
        { cwd }
      );
      expect(r.reason).toContain('at only()');
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});
