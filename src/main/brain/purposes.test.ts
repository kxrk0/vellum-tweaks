import { describe, it, expect } from 'vitest';
import { buildPurposePrompt, parsePurposes, renderPurposeTargets } from './purposes';

describe('parsePurposes', () => {
  const known = ['src/main/providers', 'src/main/tools'];

  it('reads the shape a model echoes back from the input, without the colon', () => {
    const out = parsePurposes('DIR src/main/tools\nPURPOSE Implements the tools.', known);
    expect(out['src/main/tools']).toBe('Implements the tools.');
  });

  it('reads a well-formed block', () => {
    const out = parsePurposes(
      'DIR: src/main/providers\nPURPOSE: Talks to every model vendor and normalises their wire formats.',
      known
    );
    expect(out['src/main/providers']).toBe('Talks to every model vendor and normalises their wire formats.');
  });

  it('reads blocks a weak model fenced and ran together', () => {
    const out = parsePurposes(
      '```\nDIR: src/main/providers\nPURPOSE: One.\nDIR: src/main/tools\nPURPOSE: Two.\n```',
      known
    );
    expect(Object.keys(out).sort()).toEqual(['src/main/providers', 'src/main/tools']);
  });

  it('drops a directory nobody asked about — that one was invented', () => {
    const out = parsePurposes('DIR: src/made/up\nPURPOSE: Something plausible.', known);
    expect(out).toEqual({});
  });

  it('keeps the first answer when a model repeats itself', () => {
    const out = parsePurposes(
      'DIR: src/main/tools\nPURPOSE: First.\n\nDIR: src/main/tools\nPURPOSE: Second.',
      known
    );
    expect(out['src/main/tools']).toBe('First.');
  });

  it('cuts a purpose that turned into a paragraph', () => {
    const long = 'x'.repeat(300);
    const out = parsePurposes(`DIR: src/main/tools\nPURPOSE: ${long}`, known);
    expect(out['src/main/tools']!.length).toBeLessThanOrEqual(110);
    expect(out['src/main/tools']!.endsWith('…')).toBe(true);
  });

  it('returns nothing rather than guessing from an empty answer', () => {
    expect(parsePurposes('   ', known)).toEqual({});
  });
});

describe('renderPurposeTargets', () => {
  it('shows the directory, its entry and the head of that file', () => {
    const rendered = renderPurposeTargets([
      { dir: 'src/main/tools', entryPath: 'src/main/tools/types.ts', head: ['/** The Tool contract. */', 'export interface Tool {'], siblings: ['registry.ts', 'exec.ts'] },
    ]);
    expect(rendered).toContain('## src/main/tools');
    expect(rendered).toContain('entry: src/main/tools/types.ts');
    // The input must NOT wear the output's labels, or the model copies the
    // input and the parser throws the answer away.
    expect(rendered).not.toContain('DIR:');
    expect(rendered).toContain('The Tool contract');
    expect(rendered).toContain('registry.ts exec.ts');
  });

  it('does not hand over a whole file', () => {
    const head = Array.from({ length: 200 }, (_, i) => `line ${i}`);
    const rendered = renderPurposeTargets([{ dir: 'a', entryPath: 'a/b.ts', head, siblings: [] }]);
    expect(rendered).not.toContain('line 100');
  });
});

describe('buildPurposePrompt', () => {
  it('spells the shape out for the open-weights tier', () => {
    expect(buildPurposePrompt('generic')).toContain('exactly two lines');
  });

  it('stays terse for the Anthropic tier', () => {
    expect(buildPurposePrompt('anthropic').length).toBeLessThan(buildPurposePrompt('generic').length);
  });

  it('asks for the job, not the file names', () => {
    expect(buildPurposePrompt('generic')).toContain('what job it does');
  });
});
