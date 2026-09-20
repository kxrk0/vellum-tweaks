import { describe, it, expect } from 'vitest';
import { parseVscodeSnippets } from './vscode-snippets';

/**
 * Reading a `.vsix`'s snippets, which were accepted and then dropped.
 *
 * `VsixLoader` declares its scope as "STRICTLY themes, grammars, and
 * snippets", and `kinds` says in its own doc that it lists the contribution
 * kinds "actually found and registered". For snippets that was half true:
 * `vsix-loader.ts` pushes `snippets` onto `kinds` when the manifest declares
 * any, and nothing ever read the files. `SnippetStore.list()` — the one
 * reader, behind `/snippets-list` — walks the user and workspace directories
 * and nothing else. So a snippet-carrying extension installed, listed itself
 * as contributing snippets, and contributed none.
 *
 * The format is VSCode's, not ours, and it is loose in three ways that all
 * appear in real extensions: `body` and `description` are each a string OR
 * an array of lines, and `prefix` is a string OR several, because one
 * snippet may answer to more than one trigger.
 */
describe('parseVscodeSnippets', () => {
  const AT = { language: 'typescript', extensionId: 'acme.ts-pack' };

  it('reads the ordinary shape', () => {
    const out = parseVscodeSnippets(
      JSON.stringify({
        'For Loop': {
          prefix: 'forof',
          body: ['for (const ${1:item} of ${2:list}) {', '\t$0', '}'],
          description: 'Iterate with for…of',
        },
      }),
      AT
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      prefix: 'forof',
      description: 'Iterate with for…of',
      scope: ['typescript'],
      source: 'extension',
    });
    expect(out[0]!.body).toBe('for (const ${1:item} of ${2:list}) {\n\t$0\n}');
  });

  it('takes a body that is already one string', () => {
    const out = parseVscodeSnippets(
      JSON.stringify({ Log: { prefix: 'log', body: 'console.log($0)' } }),
      AT
    );
    expect(out[0]!.body).toBe('console.log($0)');
  });

  it('gives a snippet with several triggers one entry per trigger', () => {
    // VSCode allows an array here, and an extension that spells the same
    // snippet two ways means both to work.
    const out = parseVscodeSnippets(
      JSON.stringify({ Log: { prefix: ['log', 'cl'], body: 'console.log($0)' } }),
      AT
    );
    expect(out.map((e) => e.prefix).sort()).toEqual(['cl', 'log']);
    expect(new Set(out.map((e) => e.id)).size, 'two entries share an id').toBe(2);
  });

  it('joins a description given as lines', () => {
    const out = parseVscodeSnippets(
      JSON.stringify({ X: { prefix: 'x', body: 'x', description: ['two', 'lines'] } }),
      AT
    );
    expect(out[0]!.description).toBe('two lines');
  });

  it('falls back to the snippet NAME when there is no description', () => {
    // The name is the only human-readable thing left, and `/snippets-list`
    // prints "(no description)" otherwise for a snippet that has one.
    const out = parseVscodeSnippets(JSON.stringify({ 'For Loop': { prefix: 'f', body: 'x' } }), AT);
    expect(out[0]!.description).toBe('For Loop');
  });

  it('carries no scope when the extension declared no language', () => {
    // `contributes.snippets[].language` is optional — a global snippet file.
    const out = parseVscodeSnippets(
      JSON.stringify({ X: { prefix: 'x', body: 'x' } }),
      { extensionId: 'acme.ts-pack' }
    );
    expect(out[0]!.scope).toBeUndefined();
  });

  it('skips an entry with nothing to fire or nothing to insert', () => {
    const out = parseVscodeSnippets(
      JSON.stringify({
        NoPrefix: { body: 'x' },
        NoBody: { prefix: 'x' },
        Empty: {},
        Fine: { prefix: 'ok', body: 'ok' },
      }),
      AT
    );
    expect(out.map((e) => e.prefix)).toEqual(['ok']);
  });

  it('answers a file it cannot read with nothing, not an exception', () => {
    // These files come from a third party. A malformed one must cost that
    // extension its snippets and not the whole list.
    expect(parseVscodeSnippets('{ not json', AT)).toEqual([]);
    expect(parseVscodeSnippets('[]', AT)).toEqual([]);
    expect(parseVscodeSnippets('null', AT)).toEqual([]);
    expect(parseVscodeSnippets('', AT)).toEqual([]);
  });

  it('ignores comments and trailing commas, which VSCode allows', () => {
    // Snippet files are read by VSCode as JSONC, and real ones use both.
    const out = parseVscodeSnippets(
      `{
        // the loop everybody writes
        "For": { "prefix": "for", "body": "for(;;){}", },
      }`,
      AT
    );
    expect(out.map((e) => e.prefix)).toEqual(['for']);
  });

  it('gives every entry an id that names where it came from', () => {
    // The merge dedupes by id, so two extensions declaring `for` must not
    // collapse into one — and a reader should be able to see the source.
    const a = parseVscodeSnippets(JSON.stringify({ F: { prefix: 'for', body: 'a' } }), AT);
    const b = parseVscodeSnippets(JSON.stringify({ F: { prefix: 'for', body: 'b' } }), {
      language: 'typescript',
      extensionId: 'other.pack',
    });
    expect(a[0]!.id).not.toBe(b[0]!.id);
    expect(a[0]!.id).toContain('acme.ts-pack');
  });
});
