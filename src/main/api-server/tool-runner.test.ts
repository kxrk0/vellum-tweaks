import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { buildHttpToolRunner } from './tool-runner';
import { WorkspaceService } from '../workspace/service';
import type { ToolContext } from '../tools/types';

/**
 * The HTTP tool surface, and the two ways it lied about itself.
 *
 * `buildHttpToolRunner` hands the registry's real tools a STUB ToolContext —
 * `terminal.run` and `requestDiffApproval` both throw, so a misclassified
 * tool fails loudly instead of shelling out from a network route. That part
 * works. What was never checked is the other direction: whether every tool
 * the allowlist NAMES can actually run against that stub.
 *
 * One cannot. `search_code` reads `ctx.semanticSearch`, the stub never
 * carried one, and `semantic-search.ts` answers an absent backend with
 * `unavailable('no-index')` — advice to open "Settings → Index", written for
 * a user sitting in front of the desktop app. Over HTTP there is no user and
 * no Settings panel, so `GET /v1/tools` advertised a tool whose only possible
 * reply was a pointer to a window the caller cannot open.
 *
 * The second is one layer out: `vellum serve` builds a WorkspaceService and a
 * GitService three lines above `new ApiServer({…})` and passes no
 * `toolRunner` at all, so every tool route on the CLI — the host that exists
 * to be reached over the network — answers 503. The same "one line from
 * working" shape as the CLI's CLAUDE.md cascade and its skill loader.
 */

const ws = (root: string): WorkspaceService => {
  const w = new WorkspaceService();
  w.setRoot(root);
  return w;
};

const git = {} as never;

/** A backend that answers, standing in for the vector store. */
const answering: NonNullable<ToolContext['semanticSearch']> = async () => ({
  mode: 'meaning',
  hits: [
    {
      path: 'src/auth/session.ts',
      startLine: 10,
      endLine: 14,
      kind: 'function',
      name: 'verifySession',
      content: 'export function verifySession() {}',
    },
  ],
  indexedChunks: 42,
});

describe('the HTTP tool surface offers only what it can run', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-http-tools-'));
    await fs.writeFile(path.join(dir, 'hello.txt'), 'line one\nline two\n', 'utf-8');
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('does not advertise search_code when nothing can answer it', () => {
    const runner = buildHttpToolRunner(ws(dir), git, null);
    expect([...runner.allowed].sort()).toEqual(['list_files', 'read_file', 'search_files']);
  });

  it('describes exactly what it allows', () => {
    const runner = buildHttpToolRunner(ws(dir), git, null);
    expect(runner.describe().map((t) => t.name)).toEqual([...runner.allowed].sort());
  });

  it('refuses search_code by name rather than sending the caller to a Settings panel', async () => {
    const runner = buildHttpToolRunner(ws(dir), git, null);
    await expect(runner.run('search_code', { query: 'where is login handled' })).rejects.toThrow(
      /allowlist/
    );
  });

  it('offers search_code, and it answers, once a backend is supplied', async () => {
    const runner = buildHttpToolRunner(ws(dir), git, null, answering);
    expect(runner.allowed.has('search_code')).toBe(true);
    expect(runner.describe().map((t) => t.name)).toContain('search_code');

    const out = await runner.run('search_code', { query: 'where is login handled' });
    expect(out.isError).toBeUndefined();
    expect(out.content).toContain('src/auth/session.ts:10-14');
    expect(out.content).not.toContain('Settings');
  });

  /**
   * The floor the change must not move: the three read tools run against a
   * context with no file-state tracker, no LSP and no terminal.
   */
  it('still reads a file through the stub context', async () => {
    const runner = buildHttpToolRunner(ws(dir), git, null);
    const out = await runner.run('read_file', { path: 'hello.txt' });
    expect(out.isError).toBeUndefined();
    expect(out.content).toContain('line two');
  });

  it('still refuses a tool outside the list', async () => {
    const runner = buildHttpToolRunner(ws(dir), git, null);
    await expect(runner.run('write_to_file', { path: 'x', content: 'y' })).rejects.toThrow(
      /allowlist/
    );
  });
});

describe('vellum serve', () => {
  /**
   * A source gate, because `serve.ts` reaches the main process through
   * `await import(urlFor(...))` by file URL — there is no seam a unit test
   * can hold. What is checkable is what the ApiServer is HANDED, and the
   * defect was a missing key in one object literal.
   */
  const objectAfter = (src: string, open: RegExp): string => {
    const m = open.exec(src);
    if (!m) throw new Error(`no match for ${open}`);
    let depth = 0;
    const start = src.indexOf('{', m.index + m[0].length - 1);
    for (let i = start; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error('unbalanced');
  };

  it('gives the API server a tool runner, or every tool route answers 503', () => {
    const src = readFileSync(
      path.join(__dirname, '..', '..', 'cli', 'sub-commands', 'serve.ts'),
      'utf-8'
    ).replace(/\r\n/g, '\n');
    const literal = objectAfter(src, /new\s+[\w.]*ApiServer\(\s*\{/);
    expect(literal.replace(/\/\/[^\n]*/g, ' ')).toMatch(/\btoolRunner\s*[,:}]/);
  });
});
