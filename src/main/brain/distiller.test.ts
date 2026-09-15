import { describe, it, expect, vi } from 'vitest';
import { distill, parseDistillOutput, buildDistillPrompt, renderTargets, type DistillDeps } from './distiller';

const FILE = ['const a = 1;', 'export function resolvePath(p: string) {', '  return safe(p);', '}'];

function deps(reply: string, over: Partial<DistillDeps> = {}): DistillDeps {
  return {
    readFileLines: async () => null,
    callModel: async () => reply,
    model: 'gpt-oss:120b',
    family: 'generic',
    now: () => 7,
    ...over,
  };
}

const targets = [{ path: 'src/a.ts', lines: FILE }];

describe('parseDistillOutput', () => {
  it('reads a well-formed block', () => {
    const out = parseDistillOutput(
      'CLAIM: Paths go through resolvePath.\nFILE: src/a.ts\nLINE: 2\nQUOTE: export function resolvePath(p: string) {'
    );
    expect(out).toEqual([
      { claim: 'Paths go through resolvePath.', file: 'src/a.ts', line: 2, quote: 'export function resolvePath(p: string) {' },
    ]);
  });

  it('reads blocks a weak model fenced and ran together', () => {
    const out = parseDistillOutput(
      '```\nCLAIM: One.\nFILE: src/a.ts\nLINE: 1\nQUOTE: const a = 1;\nCLAIM: Two.\nFILE: src/a.ts\nLINE: 3\nQUOTE:   return safe(p);\n```'
    );
    expect(out).toHaveLength(2);
    expect(out[1]!.quote).toBe('  return safe(p);');
  });

  it('drops a block missing the anchor fields', () => {
    expect(parseDistillOutput('CLAIM: no anchor here.\n\nCLAIM: also none.')).toHaveLength(0);
  });

  it('strips quotes a model wrapped the path in', () => {
    const out = parseDistillOutput('CLAIM: x.\nFILE: `src/a.ts`\nLINE: 1\nQUOTE: const a = 1;');
    expect(out[0]!.file).toBe('src/a.ts');
  });
});

describe('distill — the anchor gate', () => {
  it('keeps a claim whose quote holds', async () => {
    const result = await distill(
      'seams',
      targets,
      deps('CLAIM: Paths go through resolvePath.\nFILE: src/a.ts\nLINE: 2\nQUOTE: export function resolvePath(p: string) {')
    );
    expect(result.kept).toBe(1);
    expect(result.doc.claims[0]!.anchor).toMatchObject({ path: 'src/a.ts', line: 2 });
    expect(result.doc.model).toBe('gpt-oss:120b');
  });

  it('drops an invented claim, and says the model could not anchor it', async () => {
    const result = await distill(
      'seams',
      targets,
      deps('CLAIM: Everything is validated by a middleware.\nFILE: src/a.ts\nLINE: 2\nQUOTE: export function validateEverything() {')
    );
    expect(result.offered).toBe(1);
    expect(result.kept).toBe(0);
    expect(result.doc.note).toContain('could not anchor');
  });

  it('drops a claim citing a line past the end of the file', async () => {
    const result = await distill('seams', targets, deps('CLAIM: x.\nFILE: src/a.ts\nLINE: 99\nQUOTE: whatever'));
    expect(result.kept).toBe(0);
  });

  it('reads a file the model cited but the caller did not hand it', async () => {
    const readFileLines = vi.fn(async () => ['other file line one']);
    const result = await distill(
      'seams',
      targets,
      deps('CLAIM: x.\nFILE: src/b.ts\nLINE: 1\nQUOTE: other file line one', { readFileLines })
    );
    expect(readFileLines).toHaveBeenCalledWith('src/b.ts');
    expect(result.kept).toBe(1);
  });

  it('reads each cited file once, however many claims point at it', async () => {
    const readFileLines = vi.fn(async () => ['x']);
    await distill(
      'seams',
      targets,
      deps(
        'CLAIM: one.\nFILE: src/b.ts\nLINE: 1\nQUOTE: x\n\nCLAIM: two.\nFILE: src/b.ts\nLINE: 1\nQUOTE: x',
        { readFileLines }
      )
    );
    expect(readFileLines).toHaveBeenCalledTimes(1);
  });

  it('collapses a model that repeated the same claim', async () => {
    const block = 'CLAIM: Same.\nFILE: src/a.ts\nLINE: 1\nQUOTE: const a = 1;';
    const result = await distill('seams', targets, deps(`${block}\n\n${block}\n\n${block}`));
    expect(result.offered).toBe(3);
    expect(result.kept).toBe(1);
  });

  it('never calls the model when there is nothing to read', async () => {
    const callModel = vi.fn(async () => '');
    const result = await distill('seams', [], deps('', { callModel }));
    expect(callModel).not.toHaveBeenCalled();
    expect(result.doc.note).toBe('no targets to read');
  });

  it('records an empty answer as the model finding nothing, not as a failure', async () => {
    const result = await distill('decisions', targets, deps('   '));
    expect(result.doc.note).toContain('found nothing');
  });
});

describe('prompt shape', () => {
  it('spells the line-number convention out for the open-weights tier', () => {
    expect(buildDistillPrompt('seams', 'generic')).toContain('The number is NOT part of the line');
  });

  it('stays terse for the Anthropic tier', () => {
    const anthropic = buildDistillPrompt('seams', 'anthropic');
    expect(anthropic.length).toBeLessThan(buildDistillPrompt('seams', 'generic').length);
    expect(anthropic).toContain('CLAIM:');
  });

  it('numbers the lines it hands over, and says how many it cut', () => {
    const rendered = renderTargets([{ path: 'a.ts', lines: Array.from({ length: 400 }, (_, i) => `line ${i}`) }]);
    expect(rendered).toContain('1\tline 0');
    expect(rendered).toContain('more lines not shown');
  });
});
