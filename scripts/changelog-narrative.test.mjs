import { describe, it, expect } from 'vitest';
import {
  buildRelease,
  buildFullList,
  parseCommit,
  groupByScope,
  asSentence,
  joinNames,
  spell,
} from './changelog-narrative.mjs';

/**
 * A release note is a thing somebody reads, not a transcript of the repository.
 *
 * The old generator grouped by conventional-commit TYPE and printed every
 * commit as a bullet — thirty lines of "Features / Fixes / Other" for a normal
 * release. Each line was fine; the subjects in this repo are written as
 * sentences. Thirty of them stacked up is a list nobody reads, and it buried
 * the two or three things the release was actually about.
 *
 * What this holds is the SHAPE — a lede, the busy areas as paragraphs, a
 * counted closing line, the full list under one heading — and the one rule
 * underneath it: every sentence shown is a commit subject this repository
 * already wrote. The generator chooses what leads and what gets counted. It
 * never writes a claim of its own.
 */
const commits = [
  'fix(agent): a tool call the provider threw away was reported as a finished turn',
  'fix(agent): the meter said "16% used, calm" at the moment the harness compacted',
  'feat(agent): a stuck turn spends its last pass on the account',
  'fix(tools): a SEARCH miss teaches its own fix instead of a count',
  'fix(tools): a whole-file write no longer destroys a concurrent edit',
  'perf(timeline): a getItemKey written inline repriced the whole conversation',
  'chore(deps): bump electron',
  'docs: fix a typo',
  'not a conventional commit at all',
];

describe('the release reads as prose, not as a list', () => {
  const { markdown } = buildRelease({ version: '0.4.3', date: '2026-09-18', commits });

  it('opens with a heading and then a sentence, not a bullet', () => {
    const lines = markdown.split('\n').filter(Boolean);
    expect(lines[0]).toBe('## v0.4.3 — 2026-09-18');
    expect(lines[1]).not.toMatch(/^[-*]/);
    expect(lines[1]).toMatch(/\.$/);
  });

  it('says how much changed and where, from facts alone', () => {
    // Six product commits; agent has three, tools two.
    expect(markdown).toContain('Six changes, most of them in agent and tools.');
  });

  it('gives each busy area a paragraph led by its name', () => {
    expect(markdown).toMatch(/\*\*Agent\.\*\* [A-Z]/);
    expect(markdown).toMatch(/\*\*Tools\.\*\* [A-Z]/);
  });

  it('never invents a sentence — every one is a commit subject', () => {
    const sentences = markdown
      .split('\n')
      .filter((l) => l.startsWith('**') && !l.startsWith('**Breaking'))
      .flatMap((l) => l.replace(/^\*\*[^*]+\*\*\s*/, '').split(/(?<=\.)\s+/));
    const subjects = commits.map((c) => parseCommit(c)).filter(Boolean).map((c) => c.subject);
    for (const sentence of sentences) {
      if (/^(One|Two|Three|Four) more change/.test(sentence)) continue;
      const bare = sentence.replace(/\.$/, '').toLowerCase();
      expect(
        subjects.some((s) => s.toLowerCase().replace(/\.$/, '') === bare),
        `invented: ${sentence}`
      ).toBe(true);
    }
  });

  it('counts an area with one commit instead of calling it a theme', () => {
    // `timeline` has a single commit; it belongs in the closing count.
    expect(markdown).not.toContain('**Timeline.**');
    expect(markdown).toMatch(/_One smaller change across timeline/);
  });

  it('counts housekeeping separately, and does not dress it up', () => {
    // chore + docs + the unparsed line = three.
    expect(markdown).toMatch(/three internal changes/);
  });

  it('joins the closing clauses with a semicolon, not a second "and"', () => {
    // "…across index, marginalia and updater and 15 internal changes" was the
    // shape that made this a rule.
    const closing = markdown.split('\n').find((l) => l.startsWith('_'));
    expect(closing).toBeDefined();
    expect(closing).not.toMatch(/ and [^,]*and /);
  });
});

describe('nothing is lost', () => {
  it('lists every product commit under one heading', () => {
    const full = buildFullList(commits);
    expect(full).toContain('### Everything in this release');
    for (const c of commits) {
      const parsed = parseCommit(c);
      if (!parsed || !['fix', 'feat', 'perf'].includes(parsed.type)) continue;
      expect(full).toContain(parsed.subject);
    }
  });

  it('leaves the list out when there is nothing to list', () => {
    expect(buildFullList(['chore: bump'])).toBe('');
  });
});

describe('the edges', () => {
  it('a housekeeping-only release says so rather than pretending', () => {
    const { markdown } = buildRelease({
      version: '0.4.4',
      date: '2026-09-19',
      commits: ['chore: bump deps', 'ci: cache node_modules'],
    });
    expect(markdown).toMatch(/Housekeeping: two internal changes/);
    expect(markdown).not.toContain('**');
  });

  it('a single change is singular throughout', () => {
    const { markdown } = buildRelease({
      version: '0.4.5',
      date: '2026-09-20',
      commits: ['fix(agent): one thing'],
    });
    // It names the area even with nothing recurring: a release of one fix still
    // has somewhere to point, and "One change." on its own says less than it
    // knows.
    expect(markdown).toContain('One change, in agent.');
    expect(markdown).not.toMatch(/changes/);
  });

  it('a breaking change is called out above the themes', () => {
    const { markdown } = buildRelease({
      version: '1.0.0',
      date: '2026-09-21',
      commits: ['feat(api)!: the v1 endpoints are gone', 'fix(api): a smaller thing'],
    });
    const breakingAt = markdown.indexOf('**Breaking:**');
    expect(breakingAt).toBeGreaterThan(-1);
    expect(breakingAt).toBeLessThan(markdown.indexOf('**Api.**'));
  });
});

describe('the small pieces', () => {
  it('parses scope, type and the breaking marker', () => {
    expect(parseCommit('feat(file ops)!: x')).toEqual({
      type: 'feat',
      scope: 'file ops',
      breaking: true,
      subject: 'x',
    });
    expect(parseCommit('nonsense')).toBeNull();
  });

  it('orders areas by how much happened in them', () => {
    const groups = groupByScope(
      commits.map(parseCommit).filter(Boolean).filter((c) => c.type !== 'chore')
    );
    expect(groups[0].scope).toBe('agent');
  });

  it('turns a subject into one sentence, not two', () => {
    expect(asSentence('a thing happened')).toBe('A thing happened.');
    expect(asSentence('already ended.')).toBe('Already ended.');
  });

  it('reads small numbers as words and large ones as digits', () => {
    expect(spell(1)).toBe('one');
    expect(spell(12)).toBe('twelve');
    expect(spell(73)).toBe('73');
  });

  it('lists names the way they are read aloud', () => {
    expect(joinNames(['a'])).toBe('a');
    expect(joinNames(['a', 'b'])).toBe('a and b');
    expect(joinNames(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
