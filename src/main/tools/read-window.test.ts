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

/** Every gutter width the body actually carries, from the shipped text. */
const gutterWidths = (body: string): Set<number> => {
  const widths = new Set<number>();
  for (const row of body.split('\n')) {
    const m = /^(\s*\d+)\t/.exec(row);
    if (m) widths.add(m[1]!.length);
  }
  return widths;
};

/**
 * What the numbers cost.
 *
 * The gutter was `padStart(6)` plus a tab at four sites — seven characters a
 * line, whatever the file. Measured over every `read_file` result in this
 * machine's archive (85 results, 7,077 numbered lines, 2026-09-22): 49,539
 * characters, ~12,385 tokens, 18.6% of the read body, against 27,681 padded
 * to the widest number each block shows. No line in the archive ever needed
 * more than four digits, so two columns had never been used.
 *
 * `line-gutter.test.ts` holds the helper. This holds the thing that matters:
 * that the shipped read uses it. A mutation sweep is what asked for this —
 * every helper case died and both call-site reverts lived, because nothing
 * was looking at the output.
 */
describe('the line-number gutter spends nothing spare', () => {
  let dir: string;
  let ws: WorkspaceService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-gutter-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is as wide as the last line shown, and no wider', async () => {
    await fs.writeFile(path.join(dir, 'small.ts'), numbered(87), 'utf-8');
    const res = await readFileTool.execute({ path: 'small.ts' }, ctxFor(ws));
    expect(gutterWidths(res.content), 'the gutter is not the width of line 87').toEqual(
      new Set([2])
    );
  });

  it('grows with the file rather than being fixed', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(1200), 'utf-8');
    const res = await readFileTool.execute(
      { path: 'big.ts', start_line: 1100, end_line: 1200 },
      ctxFor(ws)
    );
    expect(gutterWidths(res.content)).toEqual(new Set([4]));
  });

  it('keeps the rows aligned, which is the only reason to pad at all', async () => {
    // Spanning a digit boundary is where alignment is visible: 99 and 100 in
    // one window must occupy the same column.
    await fs.writeFile(path.join(dir, 'span.ts'), numbered(120), 'utf-8');
    const res = await readFileTool.execute(
      { path: 'span.ts', start_line: 95, end_line: 105 },
      ctxFor(ws)
    );
    expect(gutterWidths(res.content)).toEqual(new Set([3]));
    expect(res.content).toContain(' 99\tline 99');
    expect(res.content).toContain('100\tline 100');
  });

  it('pads the outline to the FILE, since its entries range over all of it', async () => {
    // The outline is the other numbered block in the same message, and its
    // rows point anywhere in the file — so the column width is a property of
    // the file's last line, not of the widest symbol that happens to be
    // listed. A symbol on line 7 of a 900-line file still sits in the same
    // 3-wide column as one on line 880, which is what makes the block read as
    // one thing.
    await fs.writeFile(path.join(dir, 'wide.ts'), numbered(900), 'utf-8');
    const lsp = {
      outline: vi.fn(async () => [
        { line: 7, name: 'early', kind: 'const', depth: 0 },
        { line: 880, name: 'late', kind: 'function', depth: 0 },
      ]),
    };
    const res = await readFileTool.execute({ path: 'wide.ts' }, ctxFor(ws, lsp));
    expect(res.content).toContain('  7\t');
    expect(res.content).toContain('880\t');
    expect(res.content, 'the outline is wider than the file needs').not.toContain('     7\t');
  });
});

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

    expect(r.content).toContain('Outline of what you have NOT seen (file is 2000 lines)');
    // A symbol past the window is exactly the point of the outline.
    expect(r.content).toContain('method runLoop');
    expect(r.content).toContain('536');
  });

  it('spends no row on the window it just printed', async () => {
    // The tool has to HAND the selector its own window, and nothing was
    // asking: with the server answering in its own order, three of eight
    // real files in this repository filled all sixty rows with symbols at
    // line <= 500 — the lines the model had just been shown — under a
    // header that claimed to outline the whole file.
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const lsp = {
      outline: vi.fn(async () => [
        { line: 12, name: 'ImportedThing', kind: 'interface', depth: 0 },
        { line: 499, name: 'LastOneOnScreen', kind: 'const', depth: 0 },
        { line: 1400, name: 'OffScreen', kind: 'function', depth: 0 },
      ]),
    };
    const r = await readFileTool.execute({ path: 'big.ts' }, ctxFor(ws, lsp));

    expect(r.content).toContain('function OffScreen');
    expect(r.content).not.toContain('ImportedThing');
    expect(r.content).not.toContain('LastOneOnScreen');
  });

  it('excludes the window a MID-FILE read showed, not the file head', async () => {
    // `start_line: 1000` on a 4,000-line file leaves unseen lines on both
    // sides, and the selector is told the real span rather than assuming
    // every read starts at 1.
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(4000));
    const lsp = {
      outline: vi.fn(async () => [
        { line: 40, name: 'AboveIt', kind: 'function', depth: 0 },
        { line: 1500, name: 'OnScreen', kind: 'function', depth: 0 },
        { line: 3500, name: 'BelowIt', kind: 'function', depth: 0 },
      ]),
    };
    const r = await readFileTool.execute({ path: 'big.ts', start_line: 1000 }, ctxFor(ws, lsp));

    expect(r.content).toContain('function AboveIt');
    expect(r.content).toContain('function BelowIt');
    expect(r.content).not.toContain('function OnScreen');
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
        // Past the window, spread over the hidden 1,500 lines.
        Array.from({ length: 200 }, (_, i) => ({
          line: 501 + i * 7, name: `sym${i}`, kind: 'function', depth: 0,
        }))
      ),
    };
    const r = await readFileTool.execute({ path: 'big.ts' }, ctxFor(ws, lsp));
    expect(r.content).toContain('(+140 more symbols between these)');
    // Both ends of the hidden span are named; what goes is the middle.
    expect(r.content).toContain('sym0');
    expect(r.content).toContain('sym199');
    expect(r.content).not.toContain('sym1 ');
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

/**
 * `symbol` is a range the model names instead of counting. The lookup itself
 * is `symbol-range.test.ts`; this holds the tool: that the named block is
 * what comes back, that it counts as a read of those lines, and that each way
 * of not finding it says what to do next.
 */
describe('read_file reads one symbol by name', () => {
  let dir: string;
  let ws: WorkspaceService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-symbol-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const lsp = {
    outline: vi.fn(async () => [
      { line: 10, name: 'Store', kind: 'class', depth: 0, endLine: 900 },
      { line: 20, name: 'load', kind: 'method', depth: 1, endLine: 34 },
      { line: 1200, name: 'load', kind: 'function', depth: 0, endLine: 1210 },
    ]),
  };

  it('returns exactly the lines of the symbol, under its name', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const r = await readFileTool.execute({ path: 'big.ts', symbol: 'Store.load' }, ctxFor(ws, lsp));
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('Store.load (method), lines 20-34:');
    expect(r.content).toContain('20\tline 20');
    expect(r.content).toContain('34\tline 34');
    expect(r.content).not.toContain('line 35\n');
    expect(r.content).not.toContain('\tline 19\n');
    expect(r.content).toContain('showing lines 20-34 of 2000');
  });

  it('records the read, so the lines it showed can be edited', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const recordPartialRead = vi.fn();
    const ctx = {
      ...ctxFor(ws, lsp),
      fileStateTracker: {
        hasChangedSince: () => false,
        hasBeenRead: () => false,
        isStale: () => false,
        seenExtent: () => null,
        echoCount: () => 0,
        noteEcho: () => undefined,
        recordPartialRead,
      },
    } as unknown as ToolContext;
    await readFileTool.execute({ path: 'big.ts', symbol: 'Store.load' }, ctx);
    expect(recordPartialRead).toHaveBeenCalledWith(expect.any(String), expect.any(String), 20, 34, 2000);
  });

  it('asks which one when the bare name is shared', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const r = await readFileTool.execute({ path: 'big.ts', symbol: 'load' }, ctxFor(ws, lsp));
    expect(r.isError).toBe(true);
    expect(r.content).toContain('Store.load (line 20), load (line 1200)');
  });

  it('lists what the file has when the name is not there', async () => {
    await fs.writeFile(path.join(dir, 'big.ts'), numbered(2000));
    const r = await readFileTool.execute({ path: 'big.ts', symbol: 'save' }, ctxFor(ws, lsp));
    expect(r.isError).toBe(true);
    expect(r.content).toContain('No symbol "save"');
    expect(r.content).toContain('Store (class, line 10)');
  });

  it('points at search_files when no server can outline the file', async () => {
    await fs.writeFile(path.join(dir, 'big.py'), numbered(200));
    const r = await readFileTool.execute(
      { path: 'big.py', symbol: 'parse' },
      ctxFor(ws, { outline: vi.fn(async () => null) })
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain('search_files');
  });
});
