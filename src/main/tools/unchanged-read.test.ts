import { describe, it, expect } from 'vitest';
import { unchangedReadNotice, MAX_ECHOES, type ReadEchoState } from './unchanged-read';

/**
 * A read that hands back bytes the model already holds.
 *
 * `read_file` is 55% of every tool-result character in this machine's archive
 * — 268,815 of 490,890 across 466 calls, by far the largest thing the harness
 * sends. Walking those reads pairwise, **seventeen asked for a range that had
 * already been read with no write to that path in between**, every one of them
 * inside a single `gpt-oss:120b` conversation: thirteen re-reads of one
 * 3,662-character `script.js`, from 1 to 20 steps apart. About 40 KB, ~10k
 * tokens, resent for nothing.
 *
 * What makes it decidable rather than a guess is that the harness already
 * knows every fact it needs. `hasBeenRead` is false once the Compactor calls
 * `forgetRead` on a pruned body — so a model that genuinely lost the content
 * gets it back, which is the whole reason this cannot simply refuse.
 *
 * Both exits are tested here because both are the difference between a fact
 * and a dead end: an explicit range always delivers, and after `MAX_ECHOES`
 * this stops talking and sends the file.
 */

const held = (over: Partial<ReadEchoState> = {}): ReadEchoState => ({
  hasBeenRead: true,
  changed: false,
  stale: false,
  seen: { from: 1, to: 500, total: 500 },
  explicitRange: false,
  echoes: 0,
  ...over,
});

describe('unchangedReadNotice', () => {
  it('answers a re-read of what the model already has', () => {
    const n = unchangedReadNotice('src/app.ts', 1, 500, held());
    expect(n).not.toBeNull();
    expect(n).toContain('src/app.ts');
    expect(n).toMatch(/unchanged/i);
  });

  it('names a way to get the text that actually works', () => {
    const n = unchangedReadNotice('src/app.ts', 1, 500, held())!;
    expect(n).toContain('start_line');
    // And it is true, not a promise about next time:
    expect(unchangedReadNotice('src/app.ts', 1, 500, held({ explicitRange: true }))).toBeNull();
  });

  it('sends the bytes when the Compactor forgot the read', () => {
    // The model no longer has the content. This is the case that makes a
    // refusal wrong, and it is the one signal that distinguishes them.
    expect(unchangedReadNotice('a.ts', 1, 500, held({ hasBeenRead: false }))).toBeNull();
  });

  it('sends the bytes when the file changed under the model', () => {
    expect(unchangedReadNotice('a.ts', 1, 500, held({ changed: true }))).toBeNull();
  });

  it('sends the bytes when the snapshot is stale', () => {
    // A snapshot restore marks every path stale: the bytes moved and nothing
    // here can claim they did not.
    expect(unchangedReadNotice('a.ts', 1, 500, held({ stale: true }))).toBeNull();
  });

  it('sends the bytes when the model asks for more than it was shown', () => {
    // Read 1-500 of 2000, now asking 500-1000: most of that is new.
    expect(
      unchangedReadNotice('a.ts', 500, 1000, held({ seen: { from: 1, to: 500, total: 2000 } }))
    ).toBeNull();
  });

  it('answers a narrower window inside what was already shown', () => {
    expect(
      unchangedReadNotice('a.ts', 10, 40, held({ seen: { from: 1, to: 500, total: 500 } }))
    ).not.toBeNull();
  });

  it('gives up rather than repeat itself past the cap', () => {
    // A model that did not act on three notices will not act on the fourth,
    // and a dead end costs more than the duplication it was saving.
    expect(unchangedReadNotice('a.ts', 1, 500, held({ echoes: MAX_ECHOES - 1 }))).not.toBeNull();
    expect(unchangedReadNotice('a.ts', 1, 500, held({ echoes: MAX_ECHOES }))).toBeNull();
  });

  it('keeps the cap small enough to be a safety net, not a policy', () => {
    expect(MAX_ECHOES).toBeGreaterThanOrEqual(1);
    expect(MAX_ECHOES).toBeLessThanOrEqual(5);
  });

  it('sends the bytes when nothing was ever read', () => {
    expect(unchangedReadNotice('a.ts', 1, 500, held({ seen: null }))).toBeNull();
  });

  it('says which window the model holds when it is only part of the file', () => {
    const n = unchangedReadNotice('a.ts', 1, 200, held({ seen: { from: 1, to: 200, total: 900 } }))!;
    expect(n).toContain('1-200');
    expect(n).toContain('900');
  });

  it('is far smaller than what it replaces, or it is not worth the round trip', () => {
    const n = unchangedReadNotice(
      'src/renderer/src/components/hub/HubRightRail.tsx',
      1,
      500,
      held()
    )!;
    expect(n.length).toBeLessThan(400);
  });
});
