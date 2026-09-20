import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { searchFilesTool } from './search';
import { WorkspaceService } from '../workspace/service';
import type { ToolContext } from './types';

/**
 * search_files was documented as a regex search and implemented as a literal
 * one: the tool never passed `regex: true`, so `escapeRegex` turned the
 * model's pattern into the characters of that pattern. The no-match message
 * then advised escaping — the exact opposite of the fix. These tests pin the
 * contract the description promises.
 */

/**
 * `semanticSearch` is what `search_code` runs on, and it is the signal for
 * whether that tool exists in this session at all: `agent.ts` assembles it
 * from a vector store, the CLI has never had one, and the HTTP runner drops
 * `search_code` from its allowlist without it.
 */
function ctxFor(ws: WorkspaceService, opts: { semantic?: boolean } = {}): ToolContext {
  return {
    workspace: ws,
    signal: new AbortController().signal,
    mainWindow: null,
    semanticSearch: opts.semantic ? async () => [] : undefined,
  } as unknown as ToolContext;
}

describe('search_files regex semantics', () => {
  let dir: string;
  let ws: WorkspaceService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-search-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('treats the pattern as a regex, not as literal characters', async () => {
    await fs.writeFile(path.join(dir, 'a.ts'), 'export function verifySession() {}\n');

    const result = await searchFilesTool.execute({ pattern: 'verify\\w+\\(' }, ctxFor(ws));

    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('a.ts:1');
    expect(result.content).toContain('verifySession');
  });

  it('an alternation matches either branch', async () => {
    await fs.writeFile(path.join(dir, 'a.ts'), 'const alpha = 1;\n');
    await fs.writeFile(path.join(dir, 'b.ts'), 'const beta = 2;\n');

    const result = await searchFilesTool.execute({ pattern: 'alpha|beta' }, ctxFor(ws));
    expect(result.content).toContain('a.ts');
    expect(result.content).toContain('b.ts');
  });

  it('an escaped metacharacter still matches literally', async () => {
    await fs.writeFile(path.join(dir, 'a.ts'), 'call(arg)\n');
    const result = await searchFilesTool.execute({ pattern: 'call\\(arg\\)' }, ctxFor(ws));
    expect(result.content).toContain('a.ts:1');
  });

  it('reports an invalid regex as an error naming the pattern', async () => {
    await fs.writeFile(path.join(dir, 'a.ts'), 'x\n');
    const result = await searchFilesTool.execute({ pattern: 'foo(' }, ctxFor(ws));
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/invalid regular expression/i);
  });

  it('the no-match message no longer tells the model to escape more', async () => {
    await fs.writeFile(path.join(dir, 'a.ts'), 'nothing here\n');
    const result = await searchFilesTool.execute(
      { pattern: 'zzz_absent' },
      ctxFor(ws, { semantic: true }),
    );
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('No matches');
    expect(result.content).toContain('search_code');
  });

  /**
   * And it does not send the model to a tool this session does not have.
   *
   * `search_code` was removed from the CLI precisely because the prompt
   * families named it as the exit from a failed `search_files` and the model
   * took it and lost a turn — three such failures across 27 runs, 8% of all
   * tool calls, by that exclusion's own comment. The prompts were fixed and
   * the tool's own no-match message went on naming it, which is the same exit
   * by a shorter route: it is read at exactly the moment the model is
   * deciding what to do next.
   */
  it('names search_code only where search_code can run', async () => {
    await fs.writeFile(path.join(dir, 'a.ts'), 'nothing here\n');
    const result = await searchFilesTool.execute({ pattern: 'zzz_absent' }, ctxFor(ws));

    expect(result.content).toContain('No matches');
    expect(result.content, 'sends the model to a tool that is not there').not.toContain(
      'search_code',
    );
    // It still says what to do next, or the dead end is worse than the advice.
    expect(result.content).toContain('list_files');
    expect(result.content).toMatch(/shorter|fragment/i);
  });

  it('honours the glob filter', async () => {
    await fs.writeFile(path.join(dir, 'a.ts'), 'needle\n');
    await fs.writeFile(path.join(dir, 'b.md'), 'needle\n');

    const result = await searchFilesTool.execute(
      { pattern: 'needle', glob: '**/*.ts' },
      ctxFor(ws)
    );
    expect(result.content).toContain('a.ts');
    expect(result.content).not.toContain('b.md');
  });
});

describe('search_files truncation is reported', () => {
  it('says the match cap stopped it, so the count is not mistaken for the total', async () => {
    // A stub workspace is the honest way to test this: the cap is 200 and
    // writing 200 real matches to disk tests the filesystem, not the contract.
    const ws = {
      searchFilesDetailed: vi.fn(async () => ({
        matches: [{ path: 'a.ts', line: 1, col: 1, preview: 'hit', before: [], after: [] }],
        hitMatchCap: true,
        filesSkipped: 0,
        filesEligible: 10,
      })),
      getRoot: () => '/repo',
    } as unknown as WorkspaceService;

    const result = await searchFilesTool.execute({ pattern: 'hit' }, ctxFor(ws));
    expect(result.content).toContain('PARTIAL RESULT');
    expect(result.content).toContain('cap');
  });

  it('says how many files went unsearched', async () => {
    const ws = {
      searchFilesDetailed: vi.fn(async () => ({
        matches: [{ path: 'a.ts', line: 1, col: 1, preview: 'hit', before: [], after: [] }],
        hitMatchCap: false,
        filesSkipped: 4200,
        filesEligible: 5000,
      })),
      getRoot: () => '/repo',
    } as unknown as WorkspaceService;

    const result = await searchFilesTool.execute({ pattern: 'hit' }, ctxFor(ws));
    expect(result.content).toContain('PARTIAL RESULT');
    expect(result.content).toContain('4200');
  });

  it('a complete result carries no truncation note', async () => {
    const ws = {
      searchFilesDetailed: vi.fn(async () => ({
        matches: [{ path: 'a.ts', line: 1, col: 1, preview: 'hit', before: [], after: [] }],
        hitMatchCap: false,
        filesSkipped: 0,
        filesEligible: 10,
      })),
      getRoot: () => '/repo',
    } as unknown as WorkspaceService;

    const result = await searchFilesTool.execute({ pattern: 'hit' }, ctxFor(ws));
    expect(result.content).not.toContain('PARTIAL RESULT');
    expect(result.content).toBe('a.ts:1: hit');
  });
});

describe('search_files glob depth', () => {
  let dir: string;
  let ws: WorkspaceService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-glob-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('**/*.ts also matches a file at the repo root', async () => {
    // minimatch reads a leading **/ as "at least one directory deep", and
    // **/*.ts is the example in this tool's own schema — so the documented
    // pattern used to skip every top-level file without saying so.
    await fs.writeFile(path.join(dir, 'root.ts'), 'needle\n');
    await fs.mkdir(path.join(dir, 'src'));
    await fs.writeFile(path.join(dir, 'src', 'deep.ts'), 'needle\n');

    const result = await searchFilesTool.execute(
      { pattern: 'needle', glob: '**/*.ts' },
      ctxFor(ws)
    );
    expect(result.content).toContain('root.ts');
    expect(result.content).toContain('deep.ts');
  });

  it('a glob that should not match still does not', async () => {
    await fs.writeFile(path.join(dir, 'a.md'), 'needle\n');
    const result = await searchFilesTool.execute(
      { pattern: 'needle', glob: '**/*.ts' },
      ctxFor(ws)
    );
    expect(result.content).toContain('No matches');
  });
});
