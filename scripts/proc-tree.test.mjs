import { describe, it, expect } from 'vitest';
import { selectSurvivors, descendantsOf, couldBeOurs, executableName } from './proc-tree.mjs';

/**
 * The sweep that decides what to kill, tested against written-down scenarios.
 *
 * It had no test until it killed a chat client's helper on a developer's
 * machine — twice, the second time after a fix that narrowed the wrong net.
 * Every case below is a shape that actually occurred or that the nets claim to
 * distinguish.
 */

const proc = (pid, ppid, command) => ({ pid, ppid, command });

function survivors({ table, baseline = [], seen = [], selfPid = 1, ownRoot }) {
  return selectSurvivors({
    table,
    baseline: new Set(baseline),
    seen: new Map(seen),
    selfPid,
    ownRoot,
  }).map((p) => p.pid);
}

/** A row as snapshotPosix builds it for a process parented to init. */
const reparented = (pid, command, cwd) => ({ pid, ppid: 1, command, cwd });

describe('selectSurvivors', () => {
  it('claims a sampled descendant that is still running', () => {
    const table = [proc(100, 1, 'node worker.js')];
    expect(survivors({ table, seen: [[100, 'node worker.js']] })).toEqual([100]);
  });

  it('does not claim a recycled pid whose command no longer matches', () => {
    // We sampled pid 100 as our worker; it died and the OS reissued the number.
    const table = [proc(100, 1, 'Spotify.exe')];
    expect(survivors({ table, seen: [[100, 'node worker.js']] })).toEqual([]);
  });

  it('claims an orphan by shape when it could be ours', () => {
    // New since we started, parent also new and now gone.
    const table = [proc(200, 999, 'node leaked.js')];
    expect(survivors({ table, baseline: [1] })).toEqual([200]);
  });

  it('leaves an orphan alone when it is not a plausible test executable', () => {
    const table = [proc(200, 999, 'DiscordSystemHelper.exe')];
    expect(survivors({ table, baseline: [1] })).toEqual([]);
  });

  it('spares a process whose parent predates the run', () => {
    const table = [proc(200, 50, 'node something.js')];
    expect(survivors({ table, baseline: [1, 50] })).toEqual([]);
  });

  it('adopts a plausible grandchild of a claimed process', () => {
    const table = [proc(100, 1, 'node worker.js'), proc(101, 100, 'node grandchild.js')];
    expect(survivors({ table, seen: [[100, 'node worker.js']] }).sort((a, b) => a - b)).toEqual([100, 101]);
  });

  /**
   * The exact failure: a sampled pid dies, Windows reissues the number to an
   * unrelated app, and every child of that app inherits the claim. Both the
   * seed restriction and the couldBeOurs filter have to hold for this to pass.
   */
  it('does not adopt a stranger through a recycled parent pid', () => {
    const table = [
      proc(6836, 1, 'Discord.exe'), // reused the number of a dead worker
      proc(17012, 6836, 'DiscordSystemHelper.exe'),
    ];
    expect(
      survivors({ table, baseline: [1], seen: [[6836, 'node worker.js']] })
    ).toEqual([]);
  });

  it('still adopts through a parent that is genuinely still ours', () => {
    const table = [
      proc(6836, 1, 'node worker.js'),
      proc(17012, 6836, 'conhost.exe'),
    ];
    expect(
      survivors({ table, baseline: [1], seen: [[6836, 'node worker.js']] }).sort((a, b) => a - b)
    ).toEqual([6836, 17012]);
  });

  it('never reports the sweeping process itself', () => {
    const table = [proc(42, 1, 'node run-tests.mjs')];
    expect(survivors({ table, seen: [[42, 'node run-tests.mjs']], selfPid: 42 })).toEqual([]);
  });
});

describe('couldBeOurs', () => {
  it('accepts what a Node test run spawns', () => {
    for (const c of ['node x.js', 'npm.cmd test', 'cmd.exe /c echo', 'conhost.exe 0x4', 'python3 y.py']) {
      expect(couldBeOurs(c), c).toBe(true);
    }
  });

  it('rejects unrelated desktop apps', () => {
    for (const c of ['DiscordSystemHelper.exe', 'Spotify.exe', 'chrome.exe', 'Code.exe']) {
      expect(couldBeOurs(c), c).toBe(false);
    }
  });

  it('reads the executable out of a quoted path', () => {
    expect(executableName('"C:\\\\Program Files\\\\nodejs\\\\node.exe" x.js')).toBe('node.exe');
    expect(executableName('C:\\\\Windows\\\\System32\\\\conhost.exe 0x4')).toBe('conhost.exe');
  });
});

/**
 * Net 4 — the Linux orphan.
 *
 * On Windows an orphan keeps its dead parent's pid, so net 2 finds it. Linux
 * hands it to init instead, and init is alive, so net 2 never fires: the
 * guardrail's own orphan fixture leaked a canary on the CI runner and the sweep
 * reported success. The cwd is what tells our leak from a stranger's.
 */
describe('selectSurvivors — reparented to init (Linux)', () => {
  const ROOT = '/home/gh-runner/runner1/_work/vellum-tweaks/vellum-tweaks';

  it('claims an orphan working inside our own checkout', () => {
    expect(
      survivors({
        table: [reparented(900, 'node -e setInterval(...)', ROOT)],
        baseline: [1],
        ownRoot: ROOT,
      })
    ).toEqual([900]);
  });

  it('claims one in a subdirectory of the checkout', () => {
    expect(
      survivors({
        table: [reparented(900, 'node worker.js', `${ROOT}/src/main`)],
        baseline: [1],
        ownRoot: ROOT,
      })
    ).toEqual([900]);
  });

  it('SPARES the other runner on the same box', () => {
    // Two runners share this host. Claiming by `ppid === 1` alone would kill a
    // neighbour's vitest mid-run — the same trade net 2 already refused.
    expect(
      survivors({
        table: [reparented(900, 'node vitest.mjs', '/home/gh-runner/runner2/_work/vellum-tweaks/vellum-tweaks')],
        baseline: [1],
        ownRoot: ROOT,
      })
    ).toEqual([]);
  });

  it('spares a system daemon that merely looks plausible', () => {
    expect(
      survivors({ table: [reparented(900, 'node /usr/lib/some-daemon.js', '/')], baseline: [1], ownRoot: ROOT })
    ).toEqual([]);
  });

  it('spares a process that predates the run even inside our checkout', () => {
    expect(
      survivors({ table: [reparented(900, 'node -e ...', ROOT)], baseline: [1, 900], ownRoot: ROOT })
    ).toEqual([]);
  });

  it('claims nothing when the cwd could not be read', () => {
    // Another user's process, or one that exited between ps and readlink.
    expect(
      survivors({ table: [{ pid: 900, ppid: 1, command: 'node -e ...', cwd: null }], baseline: [1], ownRoot: ROOT })
    ).toEqual([]);
  });

  it('is inert on Windows, where ownRoot is not passed', () => {
    expect(survivors({ table: [reparented(900, 'node -e ...', ROOT)], baseline: [1] })).toEqual([]);
  });

  it('does not match a sibling directory with the same prefix', () => {
    expect(
      survivors({ table: [reparented(900, 'node -e ...', `${ROOT}-other`)], baseline: [1], ownRoot: ROOT })
    ).toEqual([]);
  });
});

/**
 * The Windows recycled-ppid trap.
 *
 * ParentProcessId is never cleared when a parent dies, and Windows reissues
 * pids freely. So a vitest worker that receives the pid a long-dead process
 * once had inherits that process's orphans in the table — and net 1 treats a
 * sampled descendant as knowledge, not as a guess, so it kills them unfiltered.
 * Measured on this machine: `npm run test:web` reported and killed
 * `Lightshot.exe`, the user's screenshot tool (2026-09-17). The same sweep had
 * already killed a chat client's helper twice through the other two nets.
 *
 * A creation time settles it: a child is started BY its parent and cannot
 * predate it.
 */
describe('descendantsOf — a parent cannot be younger than its child', () => {
  const at = (pid, ppid, command, startedAt) => ({ pid, ppid, command, startedAt });

  it('does not adopt an orphan whose parent pid was reissued to a worker', () => {
    const table = [
      at(500, 10, 'node vitest.mjs', 1_000_000),
      // The worker got pid 15484 well after Lightshot started under the
      // ORIGINAL 15484, which died long ago.
      at(15484, 500, 'node worker.js', 1_000_500),
      at(16020, 15484, 'C:\...\Lightshot.exe', 900_000),
    ];
    expect(descendantsOf(500, table).map((p) => p.pid)).toEqual([500, 15484]);
  });

  it('still adopts a real child, which starts after its parent', () => {
    const table = [
      at(500, 10, 'node vitest.mjs', 1_000_000),
      at(15484, 500, 'node worker.js', 1_000_500),
      at(16020, 15484, 'node leaked-server.js', 1_001_000),
    ];
    expect(descendantsOf(500, table).map((p) => p.pid)).toEqual([500, 15484, 16020]);
  });

  it('adopts a child born in the same millisecond as its parent', () => {
    const table = [at(500, 10, 'node a.js', 42), at(501, 500, 'node b.js', 42)];
    expect(descendantsOf(500, table).map((p) => p.pid)).toEqual([500, 501]);
  });

  it('keeps the old behaviour when no creation time is known (POSIX)', () => {
    // POSIX reparents an orphan to init, so a reissued pid never inherits a
    // dead process's children and no discriminator is needed there.
    const table = [proc(500, 10, 'node a.js'), proc(501, 500, 'node b.js')];
    expect(descendantsOf(500, table).map((p) => p.pid)).toEqual([500, 501]);
  });
});

describe('selectSurvivors — net 3 inherits the same rule', () => {
  it('does not adopt an older bystander through a recycled parent pid', () => {
    const table = [
      { pid: 500, ppid: 10, command: 'node worker.js', startedAt: 1_000_000 },
      { pid: 700, ppid: 500, command: 'node someone-elses-daemon.js', startedAt: 900_000 },
    ];
    expect(survivors({ table, seen: [[500, 'node worker.js']] })).toEqual([500]);
  });

  it('still adopts a genuine grandchild', () => {
    const table = [
      { pid: 500, ppid: 10, command: 'node worker.js', startedAt: 1_000_000 },
      { pid: 700, ppid: 500, command: 'node leaked.js', startedAt: 1_000_100 },
    ];
    expect(survivors({ table, seen: [[500, 'node worker.js']] }).sort()).toEqual([500, 700]);
  });
});
