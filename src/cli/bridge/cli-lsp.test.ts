import { describe, it, expect, afterEach } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { stripComments } from '../../shared/strip-comments';
import { createCliLsp, bindLsp, stopLsp, type LspHostLike } from './cli-lsp';

/**
 * The language server the CLI never built, end to end.
 *
 * A source gate in `cli-agent-deps.test.ts` holds that both CLI paths HAND an
 * `lsp` to their Agent; this one holds that what they hand over answers. The
 * distinction has bitten here before — `SpendManagerLike` declared a method
 * the class does not have, so a manager that was built, loaded and pointed at
 * real data printed "(spend manager unavailable)" on every readout.
 *
 * It spawns a real tsserver, which is why it closes it in `afterEach`.
 */

let host: LspHostLike | null = null;
const dirs: string[] = [];

afterEach(async () => {
  await stopLsp(host);
  host = null;
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
});

/** A throwaway TypeScript project tsserver will accept. */
async function project(fileName: string, source: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-cli-lsp-'));
  dirs.push(dir);
  await fs.writeFile(path.join(dir, fileName), source, 'utf8');
  await fs.writeFile(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
    'utf8'
  );
  return dir;
}

describe('the CLI language server', () => {
  it('loads the host the desktop uses, rather than a second one', async () => {
    host = await createCliLsp();
    expect(host, 'lsp/lsp-host.ts is not reachable from the CLI bundle').not.toBeNull();
    // The two members the tools call. A hand-written mirror that names a
    // method the class does not have compiles and answers undefined.
    expect(typeof host!.outline).toBe('function');
    expect(typeof host!.previewDiagnostics).toBe('function');
  });

  it('answers an outline once it is bound', async () => {
    const dir = await project(
      'shapes.ts',
      ['export interface Shape {', '  kind: string;', '}', '', 'export class Box {}', ''].join('\n')
    );
    host = await createCliLsp();
    // The call sites `void` this; a test that needs the server up awaits it,
    // which is why it returns the promise instead of only starting one.
    await bindLsp(host, dir);
    expect(host!.isRunning(), 'the server never came up').toBe(true);

    const symbols = await host!.outline(path.join(dir, 'shapes.ts'), 2);
    expect(symbols, 'the outline was null — the cut has no shape to offer').not.toBeNull();
    expect((symbols as Array<{ name: string }>).map((s) => s.name)).toContain('Box');
  }, 60_000);

  it('reports the errors an edit would introduce', async () => {
    // The other reader of `ctx.lsp`, and the sharper one on this host: the
    // desktop surfaces a type error through Monaco, the build watcher and the
    // diagnostics panel, and `vellum task` is one-shot.
    const dir = await project('count.ts', 'export const total: number = 1;\n');
    host = await createCliLsp();
    await bindLsp(host, dir);

    const diags = await host!.previewDiagnostics(
      path.join(dir, 'count.ts'),
      'export const total: number = 1;\n',
      'export const total: number = "one";\n'
    );
    expect(diags, 'null means nobody looked — the pre-flight is absent, not clean').not.toBeNull();
    expect((diags as Array<{ text: string }>).map((d) => d.text).join(' ')).toMatch(
      /not assignable/i
    );
  }, 60_000);

  it('rebinds to a new root, because a server answers for the project it started on', async () => {
    // `/workspace` moved the root, the memory store, the snapshots, the
    // recipes and the MCP config and left four subsystems reading the folder
    // the session began in. `LspHost.start` is the only setter for its root —
    // `restart()` restarts onto the OLD one — so this is stop-then-start.
    const first = await project('one.ts', 'export const one = 1;\n');
    const second = await project('two.ts', 'export function inTheOtherFolder(): void {}\n');

    host = await createCliLsp();
    await bindLsp(host, first);

    await bindLsp(host, second);
    expect(host!.isRunning()).toBe(true);
    const symbols = await host!.outline(path.join(second, 'two.ts'), 2);
    expect((symbols as Array<{ name: string }> | null)?.map((s) => s.name) ?? []).toContain(
      'inTheOtherFolder'
    );
  }, 90_000);

  it('binding to nothing stops the server instead of leaving it on the old root', async () => {
    const dir = await project('one.ts', 'export const one = 1;\n');
    host = await createCliLsp();
    await bindLsp(host, dir);
    expect(host!.isRunning()).toBe(true);

    await bindLsp(host, null);
    expect(host!.isRunning(), 'a bind to no root left a server running').toBe(false);
  }, 60_000);

  it('a bind superseded before it ran starts nothing at all', async () => {
    // Two overlapping calls used to interleave a stop and a start with no
    // defined winner. Issued back to back WITHOUT awaiting the first \u2014 which
    // is exactly how the constructor's bind meets a `/workspace` typed
    // immediately after it \u2014 the second is the one that decides.
    const first = await project('one.ts', 'export const one = 1;\n');
    const second = await project('two.ts', 'export function onlyInSecond(): void {}\n');
    host = await createCliLsp();

    const losing = bindLsp(host, first);
    const winning = bindLsp(host, second);
    await Promise.all([losing, winning]);

    const symbols = await host!.outline(path.join(second, 'two.ts'), 2);
    expect(
      (symbols as Array<{ name: string }> | null)?.map((s) => s.name) ?? [],
      'the server settled on the folder the session left'
    ).toContain('onlyInSecond');
  }, 90_000);

  it('a teardown during the boot leaves nothing running', async () => {
    // `stopLsp` is a bind to NOTHING for this: a bare `stop()` here would
    // stop a server that has not started and then watch the queued `start`
    // spawn one behind it \u2014 an orphan with piped streams, after the command
    // reported a clean exit.
    const dir = await project('one.ts', 'export const one = 1;\n');
    host = await createCliLsp();
    const booting = bindLsp(host, dir);
    await stopLsp(host);
    await booting;
    expect(host!.isRunning(), 'the boot outlived the teardown that superseded it').toBe(false);
  }, 60_000);

  it('is a no-op on a host that was never built', async () => {
    // `createCliLsp` answers null when the module cannot be loaded, and both
    // call sites pass that straight through to the teardown.
    await expect(stopLsp(null)).resolves.toBeUndefined();
    expect(() => bindLsp(null, '/nowhere')).not.toThrow();
  });
});

/**
 * The two call sites, asked of the source.
 *
 * `bindLsp` and `stopLsp` can both be correct and reach nobody. A rebind that
 * is never issued leaves a server answering `No Project` for every file in
 * the new folder — the gap `/workspace` already had for the rules, the hooks,
 * the CLAUDE.md cascade and the project's skills — and a teardown that is
 * never called leaves a spawned tsserver with piped streams behind a command
 * that reported a clean exit.
 */
describe('where the CLI binds and unbinds it', () => {
  const src = (rel: string): string =>
    stripComments(
      readFileSync(path.join(process.cwd(), 'src', 'cli', rel), 'utf-8').replace(/\r\n/g, '\n')
    );

  it('the REPL rebinds on a workspace switch', () => {
    const bridge = src(path.join('bridge', 'agent-bridge.ts'));
    const at = bridge.indexOf('setWorkspaceRoot: (');
    expect(at, 'setWorkspaceRoot moved').toBeGreaterThan(-1);
    const body = bridge.slice(at, bridge.indexOf('\n    },', at));
    expect(/bindLsp\(/.test(body), 'a switch leaves the server on the old root').toBe(true);
  });

  it('both paths hand the server back on the way out', () => {
    for (const rel of [path.join('bridge', 'agent-bridge.ts'), path.join('sub-commands', 'task.ts')]) {
      expect(/stopLsp\(/.test(src(rel)), `${rel} never stops the language server`).toBe(true);
    }
  });
});

/**
 * What `bindLsp` does to the host, in order.
 *
 * The live tests above settle on the right ROOT under every ordering, which
 * is the property that matters and not the one that breaks: measured by
 * mutation, dropping the serialisation and both generation checks left every
 * one of them green. A final state cannot see a start that should never have
 * happened, nor a stop that landed in the middle of one.
 *
 * So this asks the host directly. It is a recorder, not a server — the point
 * is the SEQUENCE, and a real tsserver can only be observed after the fact.
 */
function recorder(): { host: LspHostLike; ops: string[]; gate(on: 'start' | 'stop'): () => void } {
  const ops: string[] = [];
  /** The next call of this method blocks until its release is called. */
  const held: { start: Promise<void> | null; stop: Promise<void> | null } = {
    start: null,
    stop: null,
  };
  const passThrough = async (on: 'start' | 'stop'): Promise<void> => {
    const pending = held[on];
    held[on] = null;
    if (pending) await pending;
  };
  const host: LspHostLike = {
    async start(root: string) {
      ops.push(`start:${root}`);
      await passThrough('start');
    },
    async stop() {
      ops.push('stop');
      await passThrough('stop');
    },
    isRunning: () => false,
    outline: async () => null,
    previewDiagnostics: async () => null,
  };
  return {
    host,
    ops,
    gate(on) {
      let release = (): void => {};
      held[on] = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => release();
    },
  };
}

/** Let every already-queued microtask run. */
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

describe('the order a bind imposes on the host', () => {
  it('a superseded bind never touches the host at all', async () => {
    // Without the generation check the loser starts a server the winner is
    // about to kill: a process spawn and a project load, thrown away, in
    // front of the switch the user is waiting on.
    const r = recorder();
    await Promise.all([bindLsp(r.host, '/a'), bindLsp(r.host, '/b')]);
    expect(r.ops).toEqual(['stop', 'start:/b']);
  });

  it('a bind arriving mid-start waits instead of cutting across it', async () => {
    // The failure serialisation exists for: `stop()` nulls the handle and
    // kills, and a `start()` still in flight then assigns a fresh child over
    // the top — two servers, and the one left standing is the old root's.
    const r = recorder();
    const release = r.gate('start');
    const first = bindLsp(r.host, '/a');
    await settle();
    expect(r.ops, 'the first bind is not in its start yet').toEqual(['stop', 'start:/a']);

    const second = bindLsp(r.host, '/b');
    await settle();
    expect(r.ops, 'the second bind reached the host while the first was mid-start').toEqual([
      'stop',
      'start:/a',
    ]);

    release();
    await Promise.all([first, second]);
    expect(r.ops).toEqual(['stop', 'start:/a', 'stop', 'start:/b']);
  });

  it('a bind superseded DURING its own stop starts nothing either', () => {
    // The second generation check, and the only window it covers: the queue
    // guarantees nothing ran before this bind, but a newer one can arrive
    // while it is still inside `stop()`. Without the check it goes on to
    // spawn a server for a root the next bind is about to replace.
    const r = recorder();
    const release = r.gate('stop');
    const first = bindLsp(r.host, '/a');
    return settle()
      .then(() => {
        expect(r.ops, 'the first bind is not inside its stop yet').toEqual(['stop']);
        const second = bindLsp(r.host, '/b');
        release();
        return Promise.all([first, second]);
      })
      .then(() => {
        expect(r.ops).toEqual(['stop', 'stop', 'start:/b']);
      });
  });

  it('the teardown queues behind a boot rather than racing it', async () => {
    const r = recorder();
    const release = r.gate('start');
    const booting = bindLsp(r.host, '/a');
    await settle();
    const closing = stopLsp(r.host);
    await settle();
    release();
    await Promise.all([booting, closing]);
    expect(r.ops[r.ops.length - 1], 'the exit left a start as the last thing it did').toBe('stop');
  });
});
