import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * The half of the IPC contract nothing compared.
 *
 * Three things guard this boundary and none of them was this one.
 * `check:contract` compares the preload bridge against the renderer's
 * hand-written `host.ts` mirror. `ipc-wiring.test.ts` asks whether every
 * bridged method has a CALLER on screen, and keeps `KNOWN_DOORLESS` for the
 * ones that deliberately do not. Neither asks whether the channel a bridge
 * method invokes is one main actually handles.
 *
 * That failure is not quiet. `invoke-retry` retries `No handler registered
 * for` while the renderer is younger than ten seconds — because 57 of the 57
 * handler groups register AFTER the window opens — and then rethrows, on the
 * stated grounds that a channel with no handler AT ALL is a real defect. This
 * is the test that says so before a user meets it.
 *
 * Both lists are read off the source, so a channel built at runtime from a
 * variable is outside this — stated rather than pretended away, and the
 * counts below are the guard on the guard.
 */

const SRC = path.join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.ts') && !e.name.includes('.test.')) out.push(p);
  }
  return out;
}

/** `IPC.Foo.Bar` passed as the first argument of a given call. */
function channelsPassedTo(code: string, callee: string): Set<string> {
  const out = new Set<string>();
  const needle = callee + '(';
  let at = code.indexOf(needle);
  while (at !== -1) {
    const tail = code.slice(at + needle.length, at + needle.length + 80);
    const m = /^\s*IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/.exec(tail);
    if (m) out.add(`${m[1]}.${m[2]}`);
    at = code.indexOf(needle, at + 1);
  }
  return out;
}

const preload = stripComments(
  fs.readFileSync(path.join(SRC, 'preload', 'index.ts'), 'utf-8')
);
const mainCode = walk(path.join(SRC, 'main'))
  .map((f) => stripComments(fs.readFileSync(f, 'utf-8')))
  .join('\n');

const invoked = channelsPassedTo(preload, 'ipcRenderer.invoke');
const listened = channelsPassedTo(preload, 'ipcRenderer.on');
const handled = new Set([
  ...channelsPassedTo(mainCode, 'ipcMain.handle'),
  ...channelsPassedTo(mainCode, 'ipcMain.on'),
]);

describe('every channel the bridge invokes is one main answers', () => {
  it('has a handler for each one', () => {
    const missing = [...invoked].filter((c) => !handled.has(c)).sort();
    expect(
      missing,
      `the bridge invokes these and nothing handles them:\n${missing.join('\n')}`
    ).toEqual([]);
  });

  it('and a producer for each one it listens to', () => {
    // Weaker on purpose: main broadcasts through several helpers
    // (`sendIfAlive`, `webContents.send`, per-subsystem wrappers), so the
    // check is that the channel is NAMED in main at all. That is enough for
    // the shape it exists for — `WatcherToast` had a channel, a bridge, a
    // `host.ts` mirror and a mounted toast, and nothing in main ever
    // constructed the watcher that would send on it.
    const orphans = [...listened].filter((c) => !mainCode.includes(`IPC.${c}`)).sort();
    expect(
      orphans,
      `the bridge listens to these and main never names them:\n${orphans.join('\n')}`
    ).toEqual([]);
  });

  it('parsed enough of both sides to mean anything', () => {
    // The guard on the guard, the way `ipc-wiring.test.ts` keeps one: a
    // regex that stopped matching would pass both checks above in silence.
    expect(invoked.size).toBeGreaterThan(250);
    expect(listened.size).toBeGreaterThan(40);
    expect(handled.size).toBeGreaterThan(250);
  });
});
