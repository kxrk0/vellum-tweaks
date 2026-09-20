import { describe, it, expect } from 'vitest';
import { rewindTo, type RewindStore } from './rewind';
import type { RestoreOutcome } from '@shared/types';

const CLEAN: RestoreOutcome = {
  restored: 4,
  deleted: 1,
  missing: 0,
  skipped: 0,
  failed: 0,
};

function storeOver(
  entries: string[],
  opts: { listThrows?: string; restoreThrows?: string } = {}
): RewindStore {
  return {
    list: () => {
      if (opts.listThrows) throw new Error(opts.listThrows);
      return entries.map((id) => ({ id }));
    },
    restore: async () => {
      if (opts.restoreThrows) throw new Error(opts.restoreThrows);
      return CLEAN;
    },
  };
}

/**
 * `/rewind` answered four different situations with one sentence.
 *
 * The bridge returned `null` for "no store", "no chat", "no snapshot carries
 * that prefix" and for ANY throw, and the command printed
 * `no snapshot matches "<prefix>"` for all of them. The throw that matters is
 * the one a user is most likely to meet: a snapshot captured in another
 * folder. `SnapshotStore.restore` refuses that by name, with both roots in
 * the message — and the user was told their prefix was wrong when it was
 * right.
 *
 * It matters more now that the agent captures on its own, because rewinding
 * is an ordinary path rather than something only a user who had typed
 * `/snapshot` by hand could reach.
 */
describe('resolving a rewind', () => {
  it('restores the snapshot whose id starts with the prefix', async () => {
    const r = await rewindTo(storeOver(['aaa111', 'bbb222']), 'c1', 'bbb');
    expect(r).toEqual(CLEAN);
  });

  it('answers null — and only null — when nothing carries the prefix', async () => {
    expect(await rewindTo(storeOver(['aaa111']), 'c1', 'zzz')).toBeNull();
  });

  it('matches a PREFIX, not any part of an id', async () => {
    // Snapshot ids are uuids and the user types the head of one. A substring
    // match would hand them a different snapshot that happens to contain
    // those characters, and a rewind to the wrong turn is silent.
    expect(await rewindTo(storeOver(['aaa111']), 'c1', '111')).toBeNull();
  });

  it('a refused restore keeps its own words', async () => {
    const r = await rewindTo(
      storeOver(['aaa111'], { restoreThrows: 'captured in C:/other, not C:/here' }),
      'c1',
      'aaa'
    );
    expect(r).toEqual({ refused: 'captured in C:/other, not C:/here' });
  });

  it('so does a listing that throws', async () => {
    const r = await rewindTo(storeOver([], { listThrows: 'database is locked' }), 'c1', 'a');
    expect(r).toEqual({ refused: 'database is locked' });
  });

  it('no store is a refusal that names the fix, not a missing snapshot', async () => {
    const r = await rewindTo(null, 'c1', 'aaa');
    expect(r).toMatchObject({ refused: expect.stringContaining('vellum rebuild') });
  });

  it('and no open chat says so', async () => {
    const r = await rewindTo(storeOver(['aaa111']), null, 'aaa');
    expect(r).toMatchObject({ refused: expect.stringContaining('no chat') });
  });
});
