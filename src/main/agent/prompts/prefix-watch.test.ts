import { describe, it, expect } from 'vitest';
import { hashParts, changedParts, describePrefixChange } from './prefix-watch';

/**
 * Making a prefix change say which part moved.
 *
 * From this machine's audit log: of the four conversations with three or more
 * requests and a recorded `systemSha256`, two had more distinct prefixes than
 * their model and mode changes explain. One ran 97 requests on a single model
 * and produced THREE prefixes — the second appearing seven minutes in, with no
 * gap and no switch.
 *
 * The log records the hash of the whole half, so the change was visible and
 * its cause was not, and the candidates — the DNA fingerprint read from disk
 * every turn, the taste file read every turn, the shell dialect that resolves
 * asynchronously and is omitted until it does — could not be told apart after
 * the fact. Each change re-reads about 6,600 tokens against a measured 77%
 * cache-read share.
 */

describe('hashParts', () => {
  it('gives each part its own short hash', () => {
    const h = hashParts({ dna: 'a', taste: 'b' });
    expect(h.dna).toHaveLength(12);
    expect(h.dna).not.toBe(h.taste);
  });

  it('is stable for the same content', () => {
    expect(hashParts({ x: 'same' }).x).toBe(hashParts({ x: 'same' }).x);
  });

  it('treats absent, null and empty as one state', () => {
    const h = hashParts({ a: undefined, b: null, c: '' });
    expect(h.a).toBe('-');
    expect(h.b).toBe('-');
    expect(h.c).toBe('-');
  });

  it('hashes a structured part by its content, not its identity', () => {
    const one = hashParts({ skills: [{ id: 'design' }] });
    const two = hashParts({ skills: [{ id: 'design' }] });
    expect(one.skills).toBe(two.skills);
  });
});

describe('changedParts', () => {
  it('names what moved and nothing else', () => {
    const prev = hashParts({ dna: 'a', taste: 'b', shell: 'bash' });
    const next = hashParts({ dna: 'a', taste: 'CHANGED', shell: 'bash' });
    expect(changedParts(prev, next)).toEqual(['taste']);
  });

  it('catches a part that appeared, which is how the shell dialect does it', () => {
    // `agentShellDialect()` answers null until it resolves, then answers. The
    // section is omitted and then present — a prefix change with no edit
    // anywhere.
    const prev = hashParts({ shell: undefined });
    const next = hashParts({ shell: 'bash' });
    expect(changedParts(prev, next)).toEqual(['shell']);
  });

  it('catches a part that went away', () => {
    expect(changedParts(hashParts({ brainMap: 'x' }), hashParts({ brainMap: undefined }))).toEqual([
      'brainMap',
    ]);
  });

  it('is empty when the prefix held, which is the normal turn', () => {
    const same = hashParts({ dna: 'a', taste: 'b' });
    expect(changedParts(same, hashParts({ dna: 'a', taste: 'b' }))).toEqual([]);
  });

  it('reports several in a stable order', () => {
    const prev = hashParts({ zeta: '1', alpha: '1' });
    const next = hashParts({ zeta: '2', alpha: '2' });
    expect(changedParts(prev, next)).toEqual(['alpha', 'zeta']);
  });
});

describe('describePrefixChange', () => {
  it('says nothing on the first turn, which has nothing to compare', () => {
    expect(describePrefixChange(null, hashParts({ dna: 'a' }))).toBeNull();
  });

  it('says nothing when the prefix held', () => {
    const h = hashParts({ dna: 'a' });
    expect(describePrefixChange(h, h)).toBeNull();
  });

  it('names the part and what it costs', () => {
    const line = describePrefixChange(hashParts({ dna: 'a' }), hashParts({ dna: 'b' }), 6600)!;
    expect(line).toContain('dna');
    expect(line).toContain('6,600');
    expect(line).toMatch(/cache for this session starts over/);
  });

  it('does not read as a failure — a user editing CLAUDE.md should change it', () => {
    const line = describePrefixChange(hashParts({ claudemd: 'a' }), hashParts({ claudemd: 'b' }))!;
    expect(line.toLowerCase()).not.toMatch(/error|fail|warn|bug/);
  });

  it('puts no content in the line, only names and hashes', () => {
    const secret = 'API_KEY=sk-live-should-never-appear';
    const line = describePrefixChange(
      hashParts({ claudemd: 'before' }),
      hashParts({ claudemd: secret })
    )!;
    expect(line).not.toContain('sk-live');
    expect(line).not.toContain('API_KEY');
  });
});
