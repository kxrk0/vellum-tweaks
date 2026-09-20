import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import type { SnippetEntry } from '@shared/types';
import { readExtensionSnippets, mergeSnippets } from './extension-snippets';

/**
 * The other half: finding the files, and deciding who wins.
 *
 * `parseVscodeSnippets` turns one file into entries. This walks the installed
 * extensions for the files a manifest declares, and merges the result with
 * what the user and the workspace wrote.
 */

function ext(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    rootDir: '/ext/acme.ts-pack',
    enabled: true,
    kinds: ['snippets'],
    manifest: {
      publisher: 'acme',
      name: 'ts-pack',
      contributes: { snippets: [{ language: 'typescript', path: './snips/ts.json' }] },
    },
    ...over,
  };
}

const ONE_SNIPPET = JSON.stringify({ For: { prefix: 'forof', body: 'for(){}' } });

describe('readExtensionSnippets', () => {
  it('reads the file a manifest points at, relative to the extension', async () => {
    const readFile = vi.fn(async () => ONE_SNIPPET);
    const out = await readExtensionSnippets([ext()], readFile);
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile.mock.calls[0]![0]).toMatch(/acme\.ts-pack[/\\]snips[/\\]ts\.json$/);
    expect(out.map((e) => e.prefix)).toEqual(['forof']);
  });

  it('skips an extension the user has disabled', async () => {
    // A disabled extension contributes nothing else either; snippets are not
    // the exception.
    const readFile = vi.fn(async () => ONE_SNIPPET);
    expect(await readExtensionSnippets([ext({ enabled: false })], readFile)).toEqual([]);
    expect(readFile).not.toHaveBeenCalled();
  });

  it('carries on when one file cannot be read', async () => {
    // These are third-party files. One bad path must cost that file and not
    // the whole list.
    const readFile = vi.fn(async (p: string) => {
      if (p.includes('gone')) throw new Error('ENOENT');
      return ONE_SNIPPET;
    });
    const broken = ext({
      rootDir: '/ext/broken.pack',
      manifest: {
        publisher: 'broken',
        name: 'pack',
        contributes: { snippets: [{ path: './gone.json' }] },
      },
    });
    const out = await readExtensionSnippets([broken, ext()], readFile);
    expect(out.map((e) => e.prefix)).toEqual(['forof']);
  });

  it('refuses a path that climbs out of the extension', async () => {
    // `path` comes from a third-party manifest, so it is untrusted input the
    // same way a registry version is — `safeArtifactBase` exists next door
    // for that exact reason.
    const readFile = vi.fn(async () => ONE_SNIPPET);
    const hostile = ext({
      manifest: {
        publisher: 'acme',
        name: 'ts-pack',
        contributes: { snippets: [{ path: '../../../../etc/passwd' }] },
      },
    });
    expect(await readExtensionSnippets([hostile], readFile)).toEqual([]);
    expect(readFile).not.toHaveBeenCalled();
  });

  it('ignores an extension that declares no snippets', async () => {
    const readFile = vi.fn(async () => ONE_SNIPPET);
    const themeOnly = ext({
      kinds: ['themes'],
      manifest: { publisher: 'a', name: 'b', contributes: { themes: [{ path: './t.json' }] } },
    });
    expect(await readExtensionSnippets([themeOnly], readFile)).toEqual([]);
  });
});

describe('mergeSnippets', () => {
  const mine: SnippetEntry = {
    id: 'user:forof',
    prefix: 'forof',
    description: 'mine',
    body: 'mine',
    source: 'user',
    scope: ['typescript'],
  };
  const theirs: SnippetEntry = {
    id: 'ext:acme.ts-pack:typescript:forof',
    prefix: 'forof',
    description: 'theirs',
    body: 'theirs',
    source: 'extension',
    scope: ['typescript'],
  };

  it('keeps both when nothing collides', () => {
    const other = { ...theirs, id: 'ext:x:typescript:log', prefix: 'log' };
    expect(mergeSnippets([mine], [other]).map((e) => e.prefix).sort()).toEqual(['forof', 'log']);
  });

  it('lets what the user wrote win the same trigger', () => {
    // A third party must not shadow the user's own snippet, and the two are
    // indistinguishable at the keyboard — same prefix, same language.
    const merged = mergeSnippets([mine], [theirs]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.source).toBe('user');
  });

  it('treats a different language as a different trigger', () => {
    const inPython = { ...theirs, id: 'ext:a:python:forof', scope: ['python'] };
    expect(mergeSnippets([mine], [inPython])).toHaveLength(2);
  });

  it('treats an unscoped extension snippet as its own trigger', () => {
    const global = { ...theirs, id: 'ext:a:*:forof', scope: undefined };
    expect(mergeSnippets([mine], [global])).toHaveLength(2);
  });

  it('keeps the order of what came first', () => {
    const merged = mergeSnippets([mine], [{ ...theirs, id: 'ext:x:ts:log', prefix: 'log' }]);
    expect(merged[0]!.source).toBe('user');
  });
});

/**
 * The wiring, which is the whole of the defect.
 *
 * Both modules above are pure, so every case in them passes on a build where
 * nothing reads an extension's snippets — which is the state this shipped in
 * for as long as `.vsix` support existed.
 */
describe('extension snippets reach the list', () => {
  const ipc = stripComments(
    readFileSync(join(process.cwd(), 'src', 'main', 'ipc', 'snippets.ts'), 'utf-8')
  );
  const main = stripComments(
    readFileSync(join(process.cwd(), 'src', 'main', 'index.ts'), 'utf-8')
  );

  it('the handler merges them into every answer it gives', () => {
    expect(ipc).toContain('readExtensionSnippets(');
    expect(ipc).toContain('mergeSnippets(');
    // Naming the merge is not using it: a List handler that went back to
    // `store.list()` leaves `listAll` defined and unreachable, which is the
    // shape of every disconnected wire in this codebase.
    expect(ipc, 'the List handler no longer goes through the merge').toContain(
      'IPC.Snippets.List, () => listAll()'
    );
    // Save and delete broadcast the NEW list; reading it from the store
    // alone would drop every extension snippet the moment one is saved.
    expect(ipc, 'a broadcast still reads the store directly').not.toMatch(
      /const updated = await store\.list\(\)/
    );
  });

  it('main hands the handler the installed extensions', () => {
    expect(main).toContain('registerSnippetHandlers(snippetStore, getWindow(), () => vsixLoader.list())');
  });

  it('registers after the loader exists', () => {
    // A getter closing over a `const` declared later throws on first call,
    // and the first call is a user typing /snippets-list.
    const loader = main.indexOf('const vsixLoader = new VsixLoader()');
    const register = main.indexOf('registerSnippetHandlers(');
    expect(loader).toBeGreaterThan(-1);
    expect(register).toBeGreaterThan(loader);
  });
});
