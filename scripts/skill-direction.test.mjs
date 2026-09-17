import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `design_direction` promises "a different direction on a second attempt".
 *
 * It did not deliver one. `pick` reduces the hash with `% len(options)`, and six
 * of the nine axes have four options, so those six were decided by the low two
 * bits alone — and in FNV-1a the low k bits are a self-contained state machine,
 * so two related strings walk them through a fixed permutation. For the retry
 * suffix the code used, that permutation was the identity.
 *
 * Measured across eight project names, `--avoid <id>` moved a mean of 2.5 axes
 * out of 9, always the same three (type strategy, layout, density). Layout
 * aside, everything that decides whether two pages look like the same page was
 * frozen — reported by a user as "you made the same site in different colours".
 *
 * This guards the OUTCOME rather than the hash: run the real script twice and
 * require a retry to move most of the structure. A future change to the mixing,
 * the axis lists or the option counts is free to do anything except bring back
 * a retry that barely retries.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(HERE, '../resources/skills/vellum-design/scripts/direction.py');

function python() {
  for (const exe of ['python', 'python3', 'py']) {
    const probe = spawnSync(exe, ['-c', 'print(1)'], { encoding: 'utf8' });
    if (probe.status === 0) return exe;
  }
  return null;
}

const PY = python();

function run(seed, avoid) {
  const r = spawnSync(PY, [SCRIPT, '--seed', seed, '--avoid', avoid ?? 'none'], {
    encoding: 'utf8',
    cwd: path.dirname(SCRIPT),
  });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
}

/** The nine axis lines, as `axis -> chosen value`. */
function axes(out) {
  const map = {};
  for (const m of out.matchAll(/^- \*\*(.+?)\*\* — (.+)$/gm)) map[m[1]] = m[2];
  return map;
}

const idOf = (out) => /^id: ([0-9a-f]{8})/m.exec(out)?.[1];

describe.skipIf(!PY || !existsSync(SCRIPT))('design_direction: a retry is a real retry', () => {
  const SEEDS = ['Nimbus', 'Acme', 'Ledger', 'Bookbindery', 'Kettle', 'Vellum'];

  it('is deterministic for a project — two screens of one product match', () => {
    expect(idOf(run('Nimbus'))).toBe(idOf(run('Nimbus')));
  });

  it('moves most of the structure when a direction is avoided', () => {
    let moved = 0;
    let total = 0;
    for (const seed of SEEDS) {
      const first = run(seed);
      const second = run(seed, idOf(first));
      const a = axes(first);
      const b = axes(second);
      const names = Object.keys(a);
      expect(names.length, 'the axis lines did not parse').toBe(9);
      moved += names.filter((n) => a[n] !== b[n]).length;
      total += names.length;
    }
    const ratio = moved / total;
    // Was 2.5/9 = 0.28 with the low-bit reduction; ~6.5/9 = 0.72 once the hash
    // is avalanched. Half is a floor a real retry clears and the bug cannot.
    expect(ratio, `only ${(ratio * 100).toFixed(0)}% of axes moved on a retry`).toBeGreaterThan(0.5);
  });

  it('leaves no axis structurally unable to move', () => {
    const stuck = new Set();
    let names = [];
    for (const seed of SEEDS) {
      const first = run(seed);
      const second = run(seed, idOf(first));
      const a = axes(first);
      const b = axes(second);
      names = Object.keys(a);
      for (const n of names) if (a[n] === b[n]) stuck.add(n);
    }
    // An axis that never moves across six different projects is frozen, not
    // unlucky — that is exactly the shape the bug had.
    const frozen = names.filter((n) => stuck.has(n) && SEEDS.every((seed) => {
      const first = run(seed);
      return axes(first)[n] === axes(run(seed, idOf(first)))[n];
    }));
    expect(frozen).toEqual([]);
  });
});
