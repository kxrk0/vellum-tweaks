/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { deleteLinesTool } from './delete-lines-tool';
import type { ToolContext } from './types';

let tmpFile: string;
let approval: 'apply' | 'reject' | 'edit' = 'apply';

function mkCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  const ctx: any = {
    workspace: {
      getRoot: () => path.dirname(tmpFile),
      resolvePath: (_p: string) => tmpFile,
      readFile: async () => fs.readFile(tmpFile, 'utf-8'),
    },
    signal: new AbortController().signal,
    terminal: { run: vi.fn() },
    requestDiffApproval: async () => ({ decision: approval as 'apply' }),
    fileStateTracker: {
      hasBeenRead: () => true,
      recordRead: vi.fn(),
    },
    ...overrides,
  };
  return ctx as ToolContext;
}

describe('delete_lines', () => {
  beforeEach(async () => {
    tmpFile = path.join(os.tmpdir(), `delete-lines-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
    await fs.writeFile(tmpFile, ['a', 'b', 'c', 'd', 'e'].join('\n'), 'utf-8');
    approval = 'apply';
  });

  afterEach(async () => {
    await fs.rm(tmpFile, { force: true });
  });

  it('removes a single line and writes the result', async () => {
    const r = await deleteLinesTool.execute(
      { path: 'x.txt', start_line: 2, end_line: 2 },
      mkCtx()
    );
    expect(r.isError).toBeFalsy();
    expect(r.content).toMatch(/Deleted 1 line/);
    const after = await fs.readFile(tmpFile, 'utf-8');
    expect(after).toBe(['a', 'c', 'd', 'e'].join('\n'));
  });

  it('removes a multi-line range', async () => {
    const r = await deleteLinesTool.execute(
      { path: 'x.txt', start_line: 2, end_line: 4 },
      mkCtx()
    );
    expect(r.isError).toBeFalsy();
    expect(r.content).toMatch(/Deleted 3 lines/);
    expect(await fs.readFile(tmpFile, 'utf-8')).toBe(['a', 'e'].join('\n'));
  });

  it('rejects start_line < 1', async () => {
    const r = await deleteLinesTool.execute(
      { path: 'x.txt', start_line: 0, end_line: 1 },
      mkCtx()
    );
    expect(r.isError).toBe(true);
  });

  it('rejects end_line < start_line', async () => {
    const r = await deleteLinesTool.execute(
      { path: 'x.txt', start_line: 3, end_line: 2 },
      mkCtx()
    );
    expect(r.isError).toBe(true);
  });

  it('rejects end_line beyond file length', async () => {
    const r = await deleteLinesTool.execute(
      { path: 'x.txt', start_line: 1, end_line: 99 },
      mkCtx()
    );
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/exceeds file length/);
  });

  it('refuses to edit when file has not been read', async () => {
    const ctx = mkCtx({
      fileStateTracker: {
        hasBeenRead: () => false,
        recordRead: vi.fn(),
      } as any,
    });
    const r = await deleteLinesTool.execute({ path: 'x.txt', start_line: 1, end_line: 1 }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/have not read/);
  });

  it('returns rejected when user denies the diff approval', async () => {
    approval = 'reject';
    const r = await deleteLinesTool.execute(
      { path: 'x.txt', start_line: 1, end_line: 1 },
      mkCtx()
    );
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/rejected/i);
    expect(await fs.readFile(tmpFile, 'utf-8')).toBe(['a', 'b', 'c', 'd', 'e'].join('\n'));
  });
});
