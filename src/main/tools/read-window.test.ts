import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { readFileTool } from './file-ops';
import { listFilesTool } from './search';
import { WorkspaceService, subsequenceScore } from '../workspace/service';
import type { ToolContext } from './types';

/**
 * The read budget and the outline that pays for it.
 *
 * This harness sends roughly sixty input tokens for every one it generates,
 * and the largest single thing a model can put in its own context is a whole
 * file: `agent.ts` is 2,219 lines, about 17,500 tokens, more than twice an
 * average turn's entire input. `read_file` used to hand that over on request.
 * It now returns a window and describes the rest — the outline is what makes
 * that affordable rather than merely smaller, because a model that only knows
 * "1,700 more lines exist" cannot choose a range.
 */

function ctxFor(ws: WorkspaceService, lsp?: unknown): ToolContext {
  return {
    workspace: ws,
    signal: new AbortController().signal,
    mainWindow: null,
    ...(lsp ? { lsp } : {}),
  } as unknown as ToolContext;
}

const numbered = (n: number): string =>
  Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

describe('read_file window', () => {
  let dir: string;
  let ws: WorkspaceService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-read-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('returns a short file whole and says nothing about truncation', async () => {
    await fs.writeFile(path.join(dir, 'small.ts'), numbered(120));
    const r = await readFileTool.execute({ path: 'small.ts' }, ctxFor(ws));
    expect(r.content).toContain('line 120');
    expect(r.content).not.toContain('not shown');
  });

  it('a 500-line file is still returned whole — the common read is unchanged', async () => {
    await fs.writeFile(path.join(dir, 'exact.ts'), numbered(500));
    const r = await readFileTool.execute({ path: 'exact.ts' }, ctxFor(ws));
    expect(r.content).toContain('line 500');
    expect(r.content).not.toContain('not shown');
  });

  it('cuts a long file at 500 and names the exact resume point', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const r = await readFileTool.execute({ path: 'big.ts' }, ctxFor(ws));

    expect(r.content).toContain('line 500');
    expect(r.content).not.toContain('line 501\n');
    expect(r.content).toContain('showing lines 1-500 of 2000');
    expect(r.content).toContain('1500 line(s) below');
    // The resume instruction has to be exact — a model that has to compute it
    // gets it wrong and re-reads from 1.
    expect(r.content).toContain('start_line: 501');
  });

  it('an explicit range lifts the budget to 2000 — asking IS the model choosing', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(3000));
    const r = await readFileTool.execute(
      { path: 'big.ts', start_line: 1, end_line: 1800 },
      ctxFor(ws)
    );
    // The whole requested range came back — the budget did not clip it, and
    // no outline was paid for. That is what "asking IS the model choosing"
    // buys, and it is unchanged.
    expect(r.content).toContain('line 1800');
    expect(r.content).not.toContain('Outline');

    // It still states the extent. This line used to assert the opposite —
    // that a range read says nothing about the rest of the file — and that is
    // the defect: a numbered list ending at 1800 has no end-of-file marker, so
    // "the file ends here" and "my window ended here" looked identical, and
    // `write_to_file` then overwrote 1,200 lines the model had never seen.
    expect(r.content).toContain('showing lines 1-1800 of 3000');
    expect(r.content).toContain('1200 line(s) below');
  });

  it('an explicit range past 2000 lines is still capped', async () => {
    await fs.writeFile(path.join(dir, 'huge.ts'), numbered(4000));
    const r = await readFileTool.execute(
      { path: 'huge.ts', start_line: 1, end_line: 4000 },
      ctxFor(ws)
    );
    expect(r.content).toContain('showing lines 1-2000 of 4000');
    expect(r.content).toContain('start_line: 2001');
  });

  it('a mid-file range reports its own resume point, not the file start', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(4000));
    const r = await readFileTool.execute(
      { path: 'big.ts', start_line: 1000 },
      ctxFor(ws)
    );
    expect(r.content).toContain('showing lines 1000-2999 of 4000');
    expect(r.content).toContain('start_line: 3000');
  });

  it('appends the outline when a language server can supply one', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const lsp = {
      outline: vi.fn(async () => [
        { line: 12, name: 'AgentDeps', kind: 'interface', depth: 0 },
        { line: 195, name: 'Agent', kind: 'class', depth: 0 },
        { line: 536, name: 'runLoop', kind: 'method', depth: 1 },
      ]),
    };
    const r = await readFileTool.execute({ path: 'big.ts' }, ctxFor(ws, lsp));

    expect(r.content).toContain('Outline of the whole file (2000 lines)');
    expect(r.content).toContain('class Agent');
    // A symbol past the window is exactly the point of the outline.
    expect(r.content).toContain('method runLoop');
    expect(r.content).toContain('536');
  });

  it('does not ask for an outline when the whole file fit', async () => {
    await fs.writeFile(path.join(dir, 'small.ts'), numbered(50));
    const lsp = { outline: vi.fn(async () => [{ line: 1, name: 'x', kind: 'const', depth: 0 }]) };
    const r = await readFileTool.execute({ path: 'small.ts' }, ctxFor(ws, lsp));
    expect(lsp.outline).not.toHaveBeenCalled();
    expect(r.content).not.toContain('Outline');
  });

  it('truncates cleanly when no server can outline the file', async () => {
    await fs.writeFile(path.join(dir, 'big.py'), numbered(2000));
    const lsp = { outline: vi.fn(async () => null) };
    const r = await readFileTool.execute({ path: 'big.py' }, ctxFor(ws, lsp));
    expect(r.content).toContain('not shown');
    // No invented structure — an outline we did not get is not one we print.
    expect(r.content).not.toContain('Outline');
  });

  it('caps a very long outline instead of trading one dump for another', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const lsp = {
      outline: vi.fn(async () =>
        Array.from({ length: 200 }, (_, i) => ({
          line: i + 1, name: `sym${i}`, kind: 'function', depth: 0,
        }))
      ),
    };
    const r = await readFileTool.execute({ path: 'big.ts' }, ctxFor(ws, lsp));
    expect(r.content).toContain('(+140 more symbols)');
    expect(r.content).not.toContain('sym199');
  });
});

describe('subsequenceScore', () => {
  it('matches characters in order, anywhere', () => {
    expect(subsequenceScore('src/main/agent/compactor.ts', 'cmpct')).not.toBeNull();
  });

  it('refuses characters that are out of order', () => {
    expect(subsequenceScore('src/main/agent/compactor.ts', 'tcapmoc')).toBeNull();
  });

  it('a tight run scores better than a scattered one', () => {
    const tight = subsequenceScore('src/compactor.ts', 'compact')!;
    const scattered = subsequenceScore('src/c-o-m-p-a-c-t.ts', 'compact')!;
    expect(tight).toBeLessThan(scattered);
  });

  it('prefers a match in the basename over one in the directories', () => {
    // A model searching by name means the file, not the folders it sits in.
    const inName = subsequenceScore('src/other/compactor.ts', 'compactor')!;
    const inDir = subsequenceScore('src/compactor/index.ts', 'compactor')!;
    expect(inName).toBeLessThan(inDir);
  });

  it('an empty needle matches trivially', () => {
    expect(subsequenceScore('anything', '')).toBe(0);
  });
});

describe('list_files name search', () => {
  let dir: string;
  let ws: WorkspaceService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-list-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
    await fs.mkdir(path.join(dir, 'src', 'agent'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src', 'agent', 'compactor.ts'), 'x');
    await fs.writeFile(path.join(dir, 'src', 'agent', 'agent.ts'), 'x');
    await fs.writeFile(path.join(dir, 'readme.md'), 'x');
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('finds a file from anywhere by a fragment of its name', async () => {
    const r = await listFilesTool.execute({ name: 'compactor' }, ctxFor(ws));
    expect(r.content).toContain('src/agent/compactor.ts');
    expect(r.content).not.toContain('readme.md');
  });

  it('a name search ignores path and recursive', async () => {
    const r = await listFilesTool.execute(
      { name: 'compactor', path: 'readme.md', recursive: false },
      ctxFor(ws)
    );
    expect(r.content).toContain('src/agent/compactor.ts');
  });

  it('no match says what the matching rule is and where to go next', async () => {
    const r = await listFilesTool.execute({ name: 'zzzznothing' }, ctxFor(ws));
    expect(r.content).toContain('No file path matches');
    expect(r.content).toContain('search_code');
  });

  it('a blank name falls through to the ordinary directory listing', async () => {
    const r = await listFilesTool.execute({ name: '   ' }, ctxFor(ws));
    expect(r.content).toContain('readme.md');
  });
});

describe('list_files truncation is reported', () => {
  let dir: string;
  let ws: WorkspaceService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-list-cap-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('says the cap cut it short, and how to narrow', async () => {
    await Promise.all(
      Array.from({ length: 260 }, (_, i) => fs.writeFile(path.join(dir, `f${i}.ts`), 'x'))
    );
    const r = await listFilesTool.execute({}, ctxFor(ws));
    expect(r.content).toContain('PARTIAL');
    expect(r.content).toContain('name:');
  });

  it('a listing that fits carries no note', async () => {
    await fs.writeFile(path.join(dir, 'only.ts'), 'x');
    const r = await listFilesTool.execute({}, ctxFor(ws));
    expect(r.content).not.toContain('PARTIAL');
  });
});
