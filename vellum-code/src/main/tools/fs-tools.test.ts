import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import type { ToolContext } from './types';
import type { WorkspaceService } from '../workspace/service';
import {
  createDirectoryTool,
  deleteFileTool,
  deleteDirectoryTool,
  getFileMetadataTool,
} from './fs-tools';

// ── Fixtures ──────────────────────────────────────────────────────────────────

let tmpRoot: string;

function makeWorkspace(overrides: Partial<WorkspaceService> = {}): WorkspaceService {
  return {
    getRoot: () => tmpRoot,
    resolvePath: (p: string) => (path.isAbsolute(p) ? p : path.join(tmpRoot, p)),
    readFile: (p: string) => fs.readFile(path.join(tmpRoot, p), 'utf-8'),
    writeFile: (p: string, c: string) => fs.writeFile(path.join(tmpRoot, p), c),
    searchFiles: async () => [],
    ...overrides,
  } as unknown as WorkspaceService;
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    workspace: makeWorkspace(),
    signal: new AbortController().signal,
    mainWindow: null,
    requestDiffApproval: vi.fn().mockResolvedValue({ decision: 'accept' }),
    terminal: { run: vi.fn() } as unknown as ToolContext['terminal'],
    ...overrides,
  } as unknown as ToolContext;
}

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vellum-fs-tools-'));
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

// ── createDirectoryTool ───────────────────────────────────────────────────────

describe('createDirectoryTool', () => {
  it('creates a new directory and returns confirmation message', async () => {
    const ctx = makeCtx();
    const result = await createDirectoryTool.execute({ path: 'new-dir' }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('Created directory');
    expect(result.content).toContain('new-dir');
    const stat = await fs.stat(path.join(tmpRoot, 'new-dir'));
    expect(stat.isDirectory()).toBe(true);
  });

  it('is idempotent — calling twice on the same path succeeds both times', async () => {
    const ctx = makeCtx();
    const first = await createDirectoryTool.execute({ path: 'idempotent-dir' }, ctx);
    const second = await createDirectoryTool.execute({ path: 'idempotent-dir' }, ctx);
    expect(first.isError).toBeFalsy();
    expect(second.isError).toBeFalsy();
  });

  it('returns isError when no workspace root is available', async () => {
    const ctx = makeCtx({
      workspace: makeWorkspace({ getRoot: () => null } as Partial<WorkspaceService>),
    });
    const result = await createDirectoryTool.execute({ path: 'any-dir' }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/no workspace folder open/i);
  });
});

// ── deleteFileTool ────────────────────────────────────────────────────────────

describe('deleteFileTool', () => {
  it('deletes an existing file when the user accepts the diff approval', async () => {
    const filePath = path.join(tmpRoot, 'target.txt');
    await fs.writeFile(filePath, 'hello');
    const ctx = makeCtx();
    const result = await deleteFileTool.execute({ path: 'target.txt' }, ctx);
    expect(result.isError).toBeFalsy();
    await expect(fs.access(filePath)).rejects.toThrow();
  });

  it('returns isError and leaves the file intact when user rejects', async () => {
    const filePath = path.join(tmpRoot, 'keep.txt');
    await fs.writeFile(filePath, 'keep me');
    const ctx = makeCtx({
      requestDiffApproval: vi.fn().mockResolvedValue({ decision: 'reject' }),
    });
    const result = await deleteFileTool.execute({ path: 'keep.txt' }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/rejected/i);
    // File must still exist.
    await expect(fs.access(filePath)).resolves.toBeUndefined();
  });

  it('returns a no-op message (not isError) when file does not exist', async () => {
    const ctx = makeCtx();
    const result = await deleteFileTool.execute({ path: 'ghost.txt' }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toMatch(/doesn't exist/i);
  });
});

// ── deleteDirectoryTool ───────────────────────────────────────────────────────

describe('deleteDirectoryTool', () => {
  it('returns isError when the path points to a file, not a directory', async () => {
    await fs.writeFile(path.join(tmpRoot, 'file.txt'), 'data');
    const ctx = makeCtx();
    const result = await deleteDirectoryTool.execute({ path: 'file.txt' }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/is not a directory/i);
  });
});

// ── getFileMetadataTool ───────────────────────────────────────────────────────

describe('getFileMetadataTool', () => {
  it('returns size and mtime info for an existing text file', async () => {
    const content = 'line one\nline two\n';
    await fs.writeFile(path.join(tmpRoot, 'meta.txt'), content, 'utf-8');
    const ctx = makeCtx();
    const result = await getFileMetadataTool.execute({ path: 'meta.txt' }, ctx);
    expect(result.isError).toBeFalsy();
    const meta = JSON.parse(result.content);
    expect(meta.size).toBeGreaterThan(0);
    expect(typeof meta.modified).toBe('string');
    // ISO-8601 timestamp check.
    expect(() => new Date(meta.modified)).not.toThrow();
    expect(meta.isDirectory).toBe(false);
    expect(meta.isBinary).toBe(false);
    expect(meta.lineCount).toBe(3); // split(/\r?\n/) on "line one\nline two\n" → ['line one','line two','']
  });
});
