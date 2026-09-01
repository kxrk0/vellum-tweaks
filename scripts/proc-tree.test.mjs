import { describe, it, expect } from 'vitest';
import { selectSurvivors, couldBeOurs, executableName } from './proc-tree.mjs';

/**
 * The sweep that decides what to kill, tested against written-down scenarios.
 *
 * It had no test until it killed a chat client's helper on a developer's
 * machine — twice, the second time after a fix that narrowed the wrong net.
 * Every case below is a shape that actually occurred or that the nets claim to
 * distinguish.
 */

const proc = (pid, ppid, command) => ({ pid, ppid, command });

function survivors({ table, baseline = [], seen = [], selfPid = 1 }) {
  return selectSurvivors({
    table,
    baseline: new Set(baseline),
    seen: new Map(seen),
    selfPid,
  }).map((p) => p.pid);
}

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
