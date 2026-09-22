import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from './strip-comments';

const naive = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

describe('stripComments', () => {
  it('removes both kinds of comment', () => {
    const out = stripComments('const a = 1; // one\n/* two */ const b = 2;');
    expect(out).toContain('const a = 1;');
    expect(out).toContain('const b = 2;');
    expect(out).not.toContain('one');
    expect(out).not.toContain('two');
  });

  it('keeps code after a line comment that contains a block opener', () => {
    // The exact shape that cost 4,852 characters in `agent-bridge.ts`.
    // The trap needs a later `*/` to close the comment nobody opened, and a
    // real file always has one: the next JSDoc down. The span between them is
    // what vanishes — 4,852 characters, in the case this is taken from.
    const src = [
      '// recipes live at `.vellum/recipes/*.json`',
      'const deps = { claudemd };',
      '/** the next doc comment, several screens later */',
      'const after = 1;',
    ].join('\n');
    expect(stripComments(src)).toContain('claudemd');
    // And the version every gate used before this one did not.
    expect(naive(src)).not.toContain('claudemd');
  });

  it('keeps code after a string that contains a block opener', () => {
    const src = [
      "const glob = '**/*.ts';",
      'const deps = { rules };',
      '/** and the doc comment that closes what the glob opened */',
      'const after = 1;',
    ].join('\n');
    expect(stripComments(src)).toContain('rules');
    expect(naive(src)).not.toContain('rules');
  });

  it('keeps the string itself — a gate may legitimately match one', () => {
    expect(stripComments("const p = '.vellum/skills';")).toContain(".vellum/skills");
  });

  it('is not fooled by a quote inside a comment', () => {
    // A lone apostrophe in prose would open a string for a scanner that read
    // comments as code, and everything after it would be swallowed.
    const src = ["// don't read this as a string", 'const deps = { hooks };'].join('\n');
    expect(stripComments(src)).toContain('hooks');
  });

  it('is not fooled by an escaped quote inside a string', () => {
    const src = ["const s = 'it\\'s fine'; // note", 'const deps = { memory };'].join('\n');
    expect(stripComments(src)).toContain('memory');
  });

  it('tracks character classes, so a slash inside one does not end the regex', () => {
    // Without `[...]` tracking the regex looks like it ends at the slash in
    // the class, and what follows is read as code — here that swallows the
    // real comment marker and keeps the prose.
    // The class holds both a slash and a quote. Untracked, the regex is read
    // as ending at that slash, the quote then opens a string, and the `//`
    // after it is inside that string — so the prose survives into the gate's
    // input, which is the failure this whole module is about.
    const src = "const re = /[/']/; // a note about it\nconst deps = { a };";
    const out = stripComments(src);
    expect(out).not.toContain('a note about it');
    expect(out).toContain('{ a }');
  });

  it('carries a block comment across lines, and stops at its end', () => {
    const src = ['/* one', ' two */ const deps = { b };'].join('\n');
    const out = stripComments(src);
    expect(out).not.toContain('one');
    expect(out).not.toContain('two');
    expect(out).toContain('{ b }');
  });

  it('keeps what a multi-line template literal holds', () => {
    // Its contents are data, not code — a gate reading a prompt builder
    // should see the text it assembles.
    const src = ['const p = `line one', '// still inside the template', 'line three`;'].join('\n');
    const out = stripComments(src);
    expect(out).toContain('still inside the template');
    expect(out).toContain('line three');
  });

  it('leaves a comment marker inside a string alone', () => {
    const src = 'const u = "http://example.com/a"; const deps = { git };';
    expect(stripComments(src)).toContain('example.com/a');
    expect(stripComments(src)).toContain('git');
  });

  /**
   * The measurement that made this module worth writing, kept as a test so it
   * cannot quietly become false: the naive pair really does eat code out of
   * this repository, and this one does not.
   */
  it('recovers code the naive pair eats across the tree', () => {
    const root = join(process.cwd(), 'src');
    const files: string[] = [];
    (function walk(dir: string): void {
      for (const e of readdirSync(dir)) {
        const p = join(dir, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    })(root);

    const hurt = files.filter((f) => {
      const src = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
      const a = naive(src).replace(/\s+/g, ' ').length;
      const b = stripComments(src).replace(/\s+/g, ' ').length;
      return a < b - 40;
    });

    // Not an exact count — the tree moves. The property is that the failure
    // mode is real and widespread, and that this function is the one that
    // does not have it.
    expect(hurt.length, 'the naive stripper no longer eats anything').toBeGreaterThan(20);

    // No line comment survives a real file — the property three gates rest
    // on. A whole-file scanner without regex handling left TWELVE of them in
    // `agent-bridge.ts`, because `.replace(/[`*_>#-]+/g, '')` on line 867 put
    // a backtick in a character class and opened a template literal that
    // never closed.
    for (const rel of [
      ['cli', 'bridge', 'agent-bridge.ts'],
      ['cli', 'bridge', 'cli-slash-commands.ts'],
      ['cli', 'sub-commands', 'task.ts'],
      ['main', 'index.ts'],
    ]) {
      const text = stripComments(
        readFileSync(join(root, ...rel), 'utf8').replace(/\r\n/g, '\n')
      );
      // `//` can legitimately remain inside a kept string — a URL, a path.
      const leftovers = text
        .split('\n')
        .filter((l) => /(^|[^:'"`/])\/\/ [A-Z]/.test(l));
      expect(leftovers.slice(0, 3), `comments survived in ${rel.join('/')}`).toEqual([]);
    }

    // And specifically the file a wiring gate reads: its real code survives.
    //
    // The other half of this used to be here — `expect(naive(bridge)).not
    // .toContain('claudemd,')` — and it was an ANECDOTE about where the
    // comments happen to fall in one file, not a property. Adding a doc
    // comment above `agentDeps` moved the `*/` that closed the runaway and
    // the naive pair stopped eating that particular identifier, so a gate
    // about this function went red over an edit to an unrelated comment.
    // The contrast it was making is held twice above with input of its own
    // (both trap shapes, spelled out) and once tree-wide by `hurt.length`.
    const bridge = readFileSync(
      join(root, 'cli', 'bridge', 'agent-bridge.ts'),
      'utf8'
    ).replace(/\r\n/g, '\n');
    expect(stripComments(bridge)).toContain('claudemd,');
  });
});
