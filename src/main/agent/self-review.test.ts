import { describe, it, expect } from 'vitest';
import {
  buildSelfReviewPrompt,
  parseFindings,
  blockers,
  buildFixMessage,
  MAX_REVIEW_DIFF_CHARS,
  SELF_REVIEW_SYSTEM
} from './self-review';

describe('buildSelfReviewPrompt', () => {
  it('passes a small diff through untouched', () => {
    expect(buildSelfReviewPrompt('diff --git a/a b/a')).toContain('diff --git a/a b/a');
  });

  it('clips a huge diff and says so', () => {
    const out = buildSelfReviewPrompt('x'.repeat(MAX_REVIEW_DIFF_CHARS + 5000));
    expect(out.length).toBeLessThan(MAX_REVIEW_DIFF_CHARS + 200);
    expect(out).toContain('diff truncated');
  });
});

describe('SELF_REVIEW_SYSTEM', () => {
  it('rules out the noise classes that would fire on every turn', () => {
    expect(SELF_REVIEW_SYSTEM).toContain('Do NOT report');
    expect(SELF_REVIEW_SYSTEM).toContain('missing tests');
  });
});

describe('parseFindings', () => {
  it('reads the documented shape', () => {
    const out = parseFindings('{"findings":[{"severity":"blocker","file":"a.ts","line":3,"note":"await lost"}]}');
    expect(out).toEqual([{ severity: 'blocker', file: 'a.ts', line: 3, note: 'await lost' }]);
  });

  it('digs the JSON out of prose and fences', () => {
    const out = parseFindings('Sure!\n```json\n{"findings":[{"severity":"note","file":"b.ts","note":"stray log"}]}\n```');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ severity: 'note', file: 'b.ts' });
  });

  it('accepts a bare array', () => {
    expect(parseFindings('[{"severity":"blocker","file":"a.ts","note":"bad"}]')).toHaveLength(1);
  });

  it('defaults an unknown severity to note and drops noteless entries', () => {
    const out = parseFindings('{"findings":[{"severity":"critical","file":"a.ts","note":"x"},{"file":"b.ts"}]}');
    expect(out).toHaveLength(1);
    expect(out[0]!.severity).toBe('note');
  });

  it('ignores a non-positive or non-numeric line instead of emitting one', () => {
    const [a] = parseFindings('{"findings":[{"severity":"note","file":"a.ts","line":"12","note":"x"}]}');
    expect(a!.line).toBeUndefined();
    const [b] = parseFindings('{"findings":[{"severity":"note","file":"a.ts","line":0,"note":"x"}]}');
    expect(b!.line).toBeUndefined();
  });

  it('returns nothing for junk rather than throwing', () => {
    expect(parseFindings('')).toEqual([]);
    expect(parseFindings('the diff looks fine to me')).toEqual([]);
    expect(parseFindings('{"findings": "none"}')).toEqual([]);
  });
});

describe('buildFixMessage', () => {
  const result = {
    findings: [
      { severity: 'blocker' as const, file: 'src/a.ts', line: 12, note: 'error path swallowed' },
      { severity: 'note' as const, file: 'src/b.ts', note: 'debug log left behind' }
    ]
  };

  it('is empty when nothing blocks — the turn just ends', () => {
    expect(buildFixMessage({ findings: [{ severity: 'note', file: 'a.ts', note: 'x' }] })).toBe('');
    expect(buildFixMessage({ findings: [] })).toBe('');
  });

  it('lists blockers with their location and keeps notes advisory', () => {
    const msg = buildFixMessage(result);
    expect(msg).toContain('[self-review]');
    expect(msg).toContain('src/a.ts:12 — error path swallowed');
    expect(msg).toContain('Also noted');
    expect(msg).toContain('src/b.ts — debug log left behind');
  });

  it('lets the agent push back instead of forcing a change', () => {
    expect(buildFixMessage(result)).toContain('say why');
  });

  it('counts only blockers', () => {
    expect(blockers(result)).toHaveLength(1);
    expect(buildFixMessage(result)).toContain('found 1 problem ');
  });
});
