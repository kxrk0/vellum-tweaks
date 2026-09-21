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

/**
 * The other half of the same seam: what a broadcast CARRIES.
 *
 * `webContents.send(channel, ...args: any[])` types nothing, so main and the
 * preload each declare the payload separately and no compiler compares them.
 * Measured across the 55 channels the bridge listens to, exactly ONE of them
 * has a typed send at all (the Compactor's `broadcast<CompactProgress>`); the
 * rest pass `any` on one side and are read as a named DTO on the other.
 *
 * The check above passes a channel that is NAMED in main, which it says of
 * itself is weaker on purpose. `IPC.Rules.Changed` cleared it for months
 * while sending NOTHING: `broadcastChanged()` was
 * `webContents.send(IPC.Rules.Changed)` with no second argument, against a
 * bridge declaring `(rules: RuleEntry[])` and a `host.ts` mirror declaring it
 * again. `RulesTab` subscribes with `onChanged(setRules)` over a
 * `useState<RuleEntry[] | null>`, so every save, every delete and every
 * `.vellum/rules/` file the agent wrote set the list to `undefined` — and the
 * count line reads `rules !== null && rules.length`, which `undefined` passes
 * and then throws on. The Settings overlay fell to its ErrorBoundary.
 *
 * Counting arguments is deliberately all this does. A payload's SHAPE is two
 * anonymous literals in two files and comparing those means parsing types;
 * the count is decidable from the text, and it is the failure that actually
 * happened.
 */

/** Top-level argument strings of a call, given the index just past its `(`. */
function callArgs(code: string, from: number): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = from; i < code.length; i++) {
    const c = code[i]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (c === ')' && depth === 0) {
        out.push(cur);
        return out.map((a) => a.trim()).filter((a) => a.length > 0);
      }
      depth--;
    }
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  return [];
}

/**
 * How many payload arguments the preload's handler for each channel takes.
 *
 * Read off the parameter list rather than by matching it: a handler's payload
 * type can itself hold parentheses, and several signatures wrap onto a second
 * line, so a regex bounded by the next `)` saw half of them.
 */
function listenerArity(code: string): Map<string, number> {
  const out = new Map<string, number>();
  const on = /ipcRenderer\.on\(\s*IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = on.exec(code)) !== null) {
    const evt = code.lastIndexOf('Electron.IpcRendererEvent', m.index);
    if (evt === -1) continue;
    // Back up to the `(` that opens the parameter list holding it.
    let depth = 0;
    let open = -1;
    for (let i = evt; i >= 0; i--) {
      const c = code[i]!;
      if (c === ')') depth++;
      else if (c === '(') {
        if (depth === 0) {
          open = i;
          break;
        }
        depth--;
      }
    }
    if (open === -1) continue;
    const params = callArgs(code, open + 1);
    if (params.length === 0) continue;
    out.set(m[1] + '.' + m[2], params.length - 1);
  }
  return out;
}

/** Every (channel, payload-arg-count) main broadcasts, with where. */
function sendArity(code: string): Array<{ channel: string; args: number }> {
  const out: Array<{ channel: string; args: number }> = [];
  const call = /(?:webContents\.send|sendIfAlive|\bbroadcast)\s*(?:<[^>]*>)?\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = call.exec(code)) !== null) {
    const args = callArgs(code, m.index + m[0].length);
    // `sendIfAlive` puts the window first; everything else leads with the
    // channel. Found by looking rather than by the callee's name, so a
    // fourth helper needs no case of its own.
    const at = args.findIndex((a) => a.startsWith('IPC.'));
    if (at === -1) continue;
    const ch = /^IPC\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/.exec(args[at]!);
    if (!ch) continue;
    out.push({ channel: ch[1] + '.' + ch[2], args: args.length - at - 1 });
  }
  return out;
}

describe('a broadcast carries what the bridge says it carries', () => {
  const arity = listenerArity(preload);
  const sends = sendArity(mainCode).filter((s) => arity.has(s.channel));

  it('sends as many arguments as the handler reads', () => {
    const wrong = sends
      .filter((s) => s.args !== arity.get(s.channel))
      .map((s) => s.channel + ': bridge reads ' + arity.get(s.channel) + ', main sends ' + s.args)
      .sort();
    expect(
      [...new Set(wrong)],
      'the payload the renderer is promised never arrives:' + '\n' + wrong.join('\n')
    ).toEqual([]);
  });

  it('parsed enough of both sides to mean anything', () => {
    // A regex that stopped matching would pass the check above in silence,
    // which is the whole shape this file exists for.
    expect(arity.size).toBeGreaterThan(40);
    expect(sends.length).toBeGreaterThan(30);
    expect(sends.some((s) => s.args > 1)).toBe(true);
  });

  it('reads a send that carries nothing — the case it exists to catch', () => {
    // Counts cannot guard this one. After the fix no broadcast in main has a
    // bare payload, so a parser narrowed to "sends with an argument" would
    // keep every count above and go green on the next one. The mutation
    // sweep walked exactly that through the earlier version of this file.
    expect(sendArity('win.webContents.send(IPC.Rules.Changed);')).toEqual([
      { channel: 'Rules.Changed', args: 0 },
    ]);
  });

  it('finds the channel rather than assuming it is first', () => {
    // `sendIfAlive` leads with the window. Reading position 0 as the channel
    // would score every one of its twelve call sites as unparseable and drop
    // them from the comparison without saying so.
    expect(sendArity('sendIfAlive(this.win, IPC.DNA.Changed, dna);')).toEqual([
      { channel: 'DNA.Changed', args: 1 },
    ]);
  });
});
