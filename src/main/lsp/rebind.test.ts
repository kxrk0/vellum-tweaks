import { describe, it, expect } from 'vitest';
import { createRebinder, type Rebindable } from './rebind';

/**
 * What a rebind does to the host, in order.
 *
 * A final state cannot see a start that should never have happened, nor a
 * stop that landed in the middle of one — measured by mutation, every race
 * mutant survived a suite that only checked which root the server ended on.
 * So this asks the host directly: it is a recorder, not a server, and the
 * point is the SEQUENCE.
 */
function recorder(): { host: Rebindable; ops: string[]; gate(on: 'start' | 'stop'): () => void } {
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
  const host: Rebindable = {
    async start(root: string) {
      ops.push(`start:${root}`);
      await passThrough('start');
    },
    async stop() {
      ops.push('stop');
      await passThrough('stop');
    },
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

describe('createRebinder', () => {
  it('points a host that was never started at the root it is given', async () => {
    // The desktop failure: `initialRoot` is null whenever the last workspace
    // was a sandbox, unregistered, or gone, so nothing ever started — and
    // `restart()` comes back on the root it was already on, which was none.
    // Opening a folder from the welcome screen spawned no server at all.
    const r = recorder();
    await createRebinder(r.host)('/opened-from-the-welcome-screen');
    expect(r.ops).toEqual(['stop', 'start:/opened-from-the-welcome-screen']);
  });

  it('moves a running host to the new root', async () => {
    const r = recorder();
    const rebind = createRebinder(r.host);
    await rebind('/first');
    await rebind('/second');
    expect(r.ops).toEqual(['stop', 'start:/first', 'stop', 'start:/second']);
  });

  it('binding to nothing stops without starting anything', async () => {
    const r = recorder();
    const rebind = createRebinder(r.host);
    await rebind('/first');
    await rebind(null);
    expect(r.ops).toEqual(['stop', 'start:/first', 'stop']);
  });

  it('a superseded bind never touches the host at all', async () => {
    // Without the generation check the loser starts a server the winner is
    // about to kill: a process spawn and a project load, thrown away, in
    // front of the switch the user is waiting on.
    const r = recorder();
    const rebind = createRebinder(r.host);
    await Promise.all([rebind('/a'), rebind('/b')]);
    expect(r.ops).toEqual(['stop', 'start:/b']);
  });

  it('a bind arriving mid-start waits instead of cutting across it', async () => {
    // The failure serialisation exists for: `stop()` nulls the handle and
    // kills, and a `start()` still in flight then assigns a fresh child over
    // the top — two servers, and the one left standing is the old root's.
    const r = recorder();
    const rebind = createRebinder(r.host);
    const release = r.gate('start');
    const first = rebind('/a');
    await settle();
    expect(r.ops, 'the first bind is not in its start yet').toEqual(['stop', 'start:/a']);

    const second = rebind('/b');
    await settle();
    expect(r.ops, 'the second bind reached the host while the first was mid-start').toEqual([
      'stop',
      'start:/a',
    ]);

    release();
    await Promise.all([first, second]);
    expect(r.ops).toEqual(['stop', 'start:/a', 'stop', 'start:/b']);
  });

  it('a bind superseded DURING its own stop starts nothing either', async () => {
    // The second generation check, and the only window it covers: the queue
    // guarantees nothing ran before this bind, but a newer one can arrive
    // while it is still inside `stop()`.
    const r = recorder();
    const rebind = createRebinder(r.host);
    const release = r.gate('stop');
    const first = rebind('/a');
    await settle();
    expect(r.ops, 'the first bind is not inside its stop yet').toEqual(['stop']);

    const second = rebind('/b');
    release();
    await Promise.all([first, second]);
    expect(r.ops).toEqual(['stop', 'stop', 'start:/b']);
  });

  it('says which half failed, since it cannot say so by rejecting', async () => {
    // The call sites this replaced each ended in `.catch((err) =>
    // warnLspOnce(...))`. Swallowing inside the rebinder without a report
    // would delete the only record that a language server failed to come up
    // - and both readers answer null either way, which reads as "nobody
    // looked" rather than "it broke".
    const seen: Array<[string, string]> = [];
    const rebind = createRebinder(
      {
        start: async () => {
          throw new Error('tsserver not found');
        },
        stop: async () => {
          throw new Error('will not die');
        },
      },
      (stage, err) => seen.push([stage, (err as Error).message])
    );
    await rebind('/somewhere');
    expect(seen).toEqual([
      ['stop', 'will not die'],
      ['start', 'tsserver not found'],
    ]);
  });

  it('a reporter that throws does not take the switch with it', async () => {
    const ops: string[] = [];
    const rebind = createRebinder(
      {
        start: async (root) => {
          ops.push('start:' + root);
        },
        stop: async () => {
          throw new Error('will not die');
        },
      },
      () => {
        throw new Error('the logger is gone');
      }
    );
    await expect(rebind('/second')).resolves.toBeUndefined();
    expect(ops).toEqual(['start:/second']);
  });

  it('a host that cannot start does not fail the switch', async () => {
    // `TsServerHost.start` throws outright on a project with no reachable
    // TypeScript. A folder switch must not reject for it.
    const failing: Rebindable = {
      start: async () => {
        throw new Error('tsserver not found');
      },
      stop: async () => {},
    };
    await expect(createRebinder(failing)('/no-typescript')).resolves.toBeUndefined();
  });

  it('a host that cannot stop still gets its new root', async () => {
    const ops: string[] = [];
    const stubborn: Rebindable = {
      start: async (root) => {
        ops.push(`start:${root}`);
      },
      stop: async () => {
        ops.push('stop');
        throw new Error('will not die');
      },
    };
    await createRebinder(stubborn)('/second');
    expect(ops).toEqual(['stop', 'start:/second']);
  });
});
