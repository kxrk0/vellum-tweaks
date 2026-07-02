import { describe, expect, it } from 'vitest';
import { partitionToolBatches } from './tool-batching';

type Call = { name: string; safe: boolean };
const c = (name: string, safe: boolean): Call => ({ name, safe });
const isSafe = (x: Call): boolean => x.safe;
const names = (b: { calls: Call[] }): string[] => b.calls.map((x) => x.name);

describe('partitionToolBatches', () => {
  it('returns an empty list for no calls', () => {
    expect(partitionToolBatches([], isSafe)).toEqual([]);
  });

  it('groups an all-safe turn into one parallel batch', () => {
    const batches = partitionToolBatches(
      [c('read_file', true), c('search_files', true), c('list_files', true)],
      isSafe
    );
    expect(batches).toHaveLength(1);
    expect(batches[0]!.parallel).toBe(true);
    expect(names(batches[0]!)).toEqual(['read_file', 'search_files', 'list_files']);
  });

  it('keeps an all-unsafe turn as one sequential batch', () => {
    const batches = partitionToolBatches(
      [c('write_to_file', false), c('execute_command', false)],
      isSafe
    );
    expect(batches).toHaveLength(1);
    expect(batches[0]!.parallel).toBe(false);
  });

  it('splits reads-then-write-then-reads at the write barrier, order preserved', () => {
    const batches = partitionToolBatches(
      [
        c('read_file:a', true),
        c('read_file:b', true),
        c('write_to_file', false),
        c('read_file:c', true),
        c('read_file:d', true),
      ],
      isSafe
    );
    expect(batches.map((b) => b.parallel)).toEqual([true, false, true]);
    expect(names(batches[0]!)).toEqual(['read_file:a', 'read_file:b']);
    expect(names(batches[1]!)).toEqual(['write_to_file']);
    expect(names(batches[2]!)).toEqual(['read_file:c', 'read_file:d']);
  });

  it('normalises a lone safe call to sequential (nothing to fan out)', () => {
    const batches = partitionToolBatches(
      [c('read_file', true), c('write_to_file', false)],
      isSafe
    );
    expect(batches.map((b) => b.parallel)).toEqual([false, false]);
  });

  it('flattened batches contain every call exactly once, in order', () => {
    const input = [
      c('a', true), c('b', false), c('c', true), c('d', true), c('e', false), c('f', false),
    ];
    const batches = partitionToolBatches(input, isSafe);
    expect(batches.flatMap((b) => b.calls)).toEqual(input);
  });
});
