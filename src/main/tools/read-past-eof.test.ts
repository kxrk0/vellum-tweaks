import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { readFileTool } from './file-ops';
import { FileStateTracker } from '../agent/file-state-tracker';
import type { ToolContext } from './types';

/**
 * A read that lands past the end of the file was a silent success.
 *
 * `start = max(1, start_line)` and `end = min(total, end_line)`, so
 * `start_line: 600` against a 300-line file sliced `lines.slice(599, 300)` —
 * an empty array — and reported `[showing lines 600-599 of 300]`. No error, no
 * content, and a range that counts backwards.
 *
 * It matters twice. The model is told nothing is there, which it will believe:
 * a resume line from an earlier read stops being valid the moment an edit
 * shortens the file, and this is exactly how that shows up. And the read is
 * RECORDED — `recordPartialRead(path, text, 600, 599, 300)` — so the write
 * gate has a range where the end precedes the start.
 */

let tmpRoot: string;
let tracker: FileStateTracker;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vellum-read-eof-'));
  tracker = new FileStateTracker();
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

function ctx(): ToolContext {
  return {
    workspace: {
      getRoot: () => tmpRoot,
      resolveReadPath: (p: string) => (path.isAbsolute(p) ? p : path.join(tmpRoot, p)),
      resolvePath: (p: string) => (path.isAbsolute(p) ? p : path.join(tmpRoot, p))
    },
    signal: new AbortController().signal,
    fileStateTracker: tracker,
    terminal: { run: vi.fn() }
  } as unknown as ToolContext;
}

async function seed(name: string, lineCount: number): Promise<void> {
  const body = Array.from({ length: lineCount }, (_, i) => `line ${i + 1}`).join('\n');
  await fs.writeFile(path.join(tmpRoot, name), body, 'utf-8');
}

describe('reading past the end of a file', () => {
  it('is an error that names the length, not an empty success', async () => {
    await seed('a.txt', 300);
    const result = await readFileTool.execute({ path: 'a.txt', start_line: 600 }, ctx());
    expect(result.isError).toBe(true);
    expect(result.content).toContain('300');
    // The number to use next, rather than a category of mistake.
    expect(result.content).toMatch(/start_line/);
  });

  it('does not record a read it never showed', async () => {
    await seed('a.txt', 300);
    await readFileTool.execute({ path: 'a.txt', start_line: 600 }, ctx());
    expect(tracker.hasBeenRead(path.join(tmpRoot, 'a.txt'))).toBe(false);
  });

  it('refuses a range that counts backwards', async () => {
    await seed('a.txt', 300);
    const result = await readFileTool.execute(
      { path: 'a.txt', start_line: 200, end_line: 100 },
      ctx()
    );
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/end_line/);
  });

  it('reads the last line, which is the boundary and not past it', async () => {
    await seed('a.txt', 300);
    const result = await readFileTool.execute({ path: 'a.txt', start_line: 300 }, ctx());
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('line 300');
  });

  it('still reads an empty file without calling it an error', async () => {
    await fs.writeFile(path.join(tmpRoot, 'empty.txt'), '', 'utf-8');
    const result = await readFileTool.execute({ path: 'empty.txt' }, ctx());
    expect(result.isError).toBeUndefined();
  });

  it('still reads a whole file with no range', async () => {
    await seed('a.txt', 10);
    const result = await readFileTool.execute({ path: 'a.txt' }, ctx());
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('line 1');
    expect(result.content).toContain('line 10');
  });
});
