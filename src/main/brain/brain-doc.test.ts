import { describe, it, expect } from 'vitest';
import { parseBrainDoc, serializeBrainDoc, hashLine, type BrainDoc } from './brain-doc';
import { checkAnchor, refreshClaim, verifyClaim } from './anchors';

describe('brain document format', () => {
  it('round-trips a doc through serialize and parse', () => {
    const doc: BrainDoc = {
      section: 'seams',
      generatedAt: 1757894400000,
      model: 'gpt-oss:120b',
      claims: [
        {
          text: 'Every file tool funnels through resolvePath.',
          anchor: { path: 'src/main/workspace/service.ts', line: 196, hash: 'a1b2c3' },
          stale: false,
        },
        {
          text: 'ModeId is mirrored in three files.',
          anchor: { path: 'src/main/agent/modes.ts', line: 12, hash: '9f0e1d' },
          stale: true,
        },
      ],
    };
    const parsed = parseBrainDoc(serializeBrainDoc(doc), 'map');
    expect(parsed).toEqual(doc);
  });

  it('keeps an unanchored claim, for the sections no model wrote', () => {
    const doc: BrainDoc = {
      section: 'danger',
      generatedAt: 1,
      model: null,
      claims: [{ text: 'src/main/ipc/chat.ts — 47 commits/90d, 12 importers', anchor: null, stale: false }],
    };
    const parsed = parseBrainDoc(serializeBrainDoc(doc), 'map');
    expect(parsed.claims[0]!.anchor).toBeNull();
    expect(parsed.claims[0]!.text).toBe('src/main/ipc/chat.ts — 47 commits/90d, 12 importers');
  });

  it('records the note when a section was never distilled', () => {
    const doc: BrainDoc = { section: 'decisions', generatedAt: 1, model: null, claims: [], note: 'not distilled' };
    expect(parseBrainDoc(serializeBrainDoc(doc), 'map').note).toBe('not distilled');
  });

  it('survives malformed frontmatter without losing the claims under it', () => {
    const raw = '---\nsection: [unclosed\n---\n\n- a claim `a.ts:1` @abc123\n';
    const parsed = parseBrainDoc(raw, 'seams');
    expect(parsed.section).toBe('seams');
    expect(parsed.claims).toHaveLength(1);
  });

  it('reads a file written with CRLF endings', () => {
    const doc: BrainDoc = {
      section: 'seams',
      generatedAt: 1,
      model: null,
      claims: [{ text: 'a claim', anchor: { path: 'a.ts', line: 3, hash: 'abc123' }, stale: false }],
    };
    const crlf = serializeBrainDoc(doc).replace(/\n/g, '\r\n');
    expect(parseBrainDoc(crlf, 'map').claims).toEqual(doc.claims);
  });
});

describe('anchors', () => {
  const lines = ['const a = 1;', '  const b = 2;', 'const c = 3;'];
  const hashB = hashLine('const b = 2;');

  it('calls an unchanged line fresh', () => {
    expect(checkAnchor({ path: 'a.ts', line: 2, hash: hashB }, lines)).toEqual({ status: 'fresh', line: 2 });
  });

  it('re-finds a line that an insertion pushed down', () => {
    const shifted = ['// new', '// new', ...lines];
    expect(checkAnchor({ path: 'a.ts', line: 2, hash: hashB }, shifted)).toEqual({ status: 'moved', line: 4 });
  });

  it('calls a changed line stale, not missing', () => {
    const edited = ['const a = 1;', '  const b = 99;', 'const c = 3;'];
    expect(checkAnchor({ path: 'a.ts', line: 2, hash: hashB }, edited)).toEqual({ status: 'stale' });
  });

  it('calls a deleted file missing — a different fact from stale', () => {
    expect(checkAnchor({ path: 'a.ts', line: 2, hash: hashB }, null)).toEqual({ status: 'missing' });
  });

  it('clears the stale mark when the line comes back', () => {
    const claim = { text: 'x', anchor: { path: 'a.ts', line: 2, hash: hashB }, stale: true };
    expect(refreshClaim(claim, lines).stale).toBe(false);
  });

  it('re-anchors a moved claim in place', () => {
    const claim = { text: 'x', anchor: { path: 'a.ts', line: 2, hash: hashB }, stale: false };
    const moved = refreshClaim(claim, ['// new', ...lines]);
    expect(moved.anchor!.line).toBe(3);
    expect(moved.stale).toBe(false);
  });

  it('keeps a stale claim’s text so a refresh knows what to re-derive', () => {
    const claim = { text: 'the invariant', anchor: { path: 'a.ts', line: 2, hash: hashB }, stale: false };
    const gone = refreshClaim(claim, ['unrelated']);
    expect(gone.stale).toBe(true);
    expect(gone.text).toBe('the invariant');
  });
});

describe('verifyClaim — the write-time gate', () => {
  const lines = ['const a = 1;', 'export function resolvePath() {', '}'];

  it('accepts a quote that matches the cited line', () => {
    expect(verifyClaim('export function resolvePath() {', 'a.ts', 2, lines)).toEqual({
      path: 'a.ts',
      line: 2,
      hash: hashLine('export function resolvePath() {'),
    });
  });

  it('accepts a re-indented quote — the model still read the right line', () => {
    expect(verifyClaim('   export function resolvePath() {  ', 'a.ts', 2, lines)).not.toBeNull();
  });

  it('refuses an invented quote', () => {
    expect(verifyClaim('export function totallyMadeUp() {', 'a.ts', 2, lines)).toBeNull();
  });

  it('accepts a long verbatim fragment of the cited line — prose is quoted loosely', () => {
    const prose = ['Adding a new IPC channel requires a constant, a handler, a preload bridge and a host signature.'];
    const anchor = verifyClaim('a constant, a handler, a preload bridge', 'CLAUDE.md', 1, prose);
    expect(anchor).not.toBeNull();
  });

  it('refuses a fragment too short to prove anything', () => {
    const prose = ['Adding a new IPC channel requires four edits.'];
    expect(verifyClaim('a new IPC', 'CLAUDE.md', 1, prose)).toBeNull();
  });

  it('finds the line a few off from the number the model gave, and anchors there', () => {
    const prose = ['one', 'two', 'the rule that actually matters here is stated on this line', 'four'];
    const anchor = verifyClaim('the rule that actually matters here is stated', 'CLAUDE.md', 1, prose);
    expect(anchor).toEqual({ path: 'CLAUDE.md', line: 3, hash: hashLine(prose[2]!) });
  });

  it('will not wander further than a few lines for a match', () => {
    const prose = ['x', 'x', 'x', 'x', 'x', 'x', 'the phrase that is being looked for right here', 'y'];
    expect(verifyClaim('the phrase that is being looked for right here', 'CLAUDE.md', 1, prose)).toBeNull();
  });

  it('refuses a line past the end of the file', () => {
    expect(verifyClaim('anything', 'a.ts', 99, lines)).toBeNull();
  });

  it('refuses everything when the file does not exist', () => {
    expect(verifyClaim('const a = 1;', 'a.ts', 1, null)).toBeNull();
  });
});
