import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { replaceInFileTool, readEdits } from './file-ops';
import { FileStateTracker } from '../agent/file-state-tracker';
import type { ToolContext } from './types';

/**
 * The edit envelope is the thing that fails, not the matching.
 *
 * Measured on this machine's own transcripts: `replace_in_file` is the only
 * tool with a real fault rate — 81 calls, 9 faults — and not one of those nine
 * is "the SEARCH text was not in the file". Six are the model failing to emit
 * the envelope at all:
 *
 *   Missing the "=======" divider between the search text and the replacement.  ×5
 *   Missing the closing ">>>>>>> REPLACE" line.                                 ×1
 *
 * The diagnostic already quotes the canonical shape and the model still sends
 * the same broken block, because reproducing three exact marker lines is a
 * thing open-weight models are bad at. So the markers stop being the only way
 * in: `edits: [{search, replace}]` puts the structure in the tool arguments,
 * where the provider's own schema validation and `json-repair` already work.
 * The marker path stays for models that do emit it, and for archived
 * transcripts.
 */

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vellum-structured-edit-'));
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

function makeCtx(tracker: FileStateTracker): ToolContext {
  return {
    workspace: {
      getRoot: () => tmpRoot,
      resolvePath: (p: string) => (path.isAbsolute(p) ? p : path.join(tmpRoot, p)),
      resolveReadPath: (p: string) => (path.isAbsolute(p) ? p : path.join(tmpRoot, p)),
      readFile: (p: string) => fs.readFile(path.isAbsolute(p) ? p : path.join(tmpRoot, p), 'utf-8'),
      writeFile: (p: string, c: string) => fs.writeFile(path.isAbsolute(p) ? p : path.join(tmpRoot, p), c, 'utf-8'),
      searchFiles: async () => []
    },
    signal: new AbortController().signal,
    mainWindow: null,
    fileStateTracker: tracker,
    requestDiffApproval: vi.fn(async (payload: { proposed: string }) => ({
      id: 'd',
      decision: 'apply' as const,
      edited: payload.proposed
    })),
    terminal: { run: vi.fn(async () => ({ id: 't', code: 0, output: '' })) }
  } as unknown as ToolContext;
}

async function seed(name: string, content: string): Promise<ToolContext> {
  const file = path.join(tmpRoot, name);
  await fs.writeFile(file, content, 'utf-8');
  const tracker = new FileStateTracker();
  tracker.recordRead(file, content);
  return makeCtx(tracker);
}

describe('reading the edits argument', () => {
  it('takes a well-formed array', () => {
    expect(readEdits([{ search: 'a', replace: 'b' }])).toEqual({
      blocks: [{ search: 'a', replace: 'b' }]
    });
  });

  it('accepts an empty replacement, which is a deletion', () => {
    expect(readEdits([{ search: 'a', replace: '' }])).toEqual({
      blocks: [{ search: 'a', replace: '' }]
    });
  });

  it('parses an array the model stringified', () => {
    // A weak model asked for a nested structure often sends it as JSON text.
    expect(readEdits('[{"search":"a","replace":"b"}]')).toEqual({
      blocks: [{ search: 'a', replace: 'b' }]
    });
  });

  it('says which item is wrong rather than failing the whole call vaguely', () => {
    const out = readEdits([{ search: 'a', replace: 'b' }, { search: 'c' }]);
    expect(out).toHaveProperty('error');
    expect((out as { error: string }).error).toContain('edits[1]');
    expect((out as { error: string }).error).toContain('replace');
  });

  it('refuses an empty search, which would match everywhere', () => {
    const out = readEdits([{ search: '', replace: 'x' }]);
    expect((out as { error: string }).error).toContain('edits[0]');
  });

  it('is absent, not empty, when nothing was passed', () => {
    expect(readEdits(undefined)).toBeNull();
    expect(readEdits(null)).toBeNull();
  });

  it('refuses an empty array rather than reporting zero changes applied', () => {
    expect(readEdits([])).toHaveProperty('error');
  });
});

describe('editing without the marker envelope', () => {
  it('applies a structured edit', async () => {
    const ctx = await seed('a.ts', 'const a = 1;\nconst b = 2;\n');
    const result = await replaceInFileTool.execute(
      { path: 'a.ts', edits: [{ search: 'const a = 1;', replace: 'const a = 42;' }] },
      ctx
    );
    expect(result.isError).toBeUndefined();
    expect(await fs.readFile(path.join(tmpRoot, 'a.ts'), 'utf-8')).toBe(
      'const a = 42;\nconst b = 2;\n'
    );
  });

  it('applies several in order, each against the result of the last', async () => {
    const ctx = await seed('a.ts', 'one\ntwo\nthree\n');
    const result = await replaceInFileTool.execute(
      {
        path: 'a.ts',
        edits: [
          { search: 'one', replace: 'ONE' },
          { search: 'three', replace: 'THREE' }
        ]
      },
      ctx
    );
    expect(result.isError).toBeUndefined();
    expect(await fs.readFile(path.join(tmpRoot, 'a.ts'), 'utf-8')).toBe('ONE\ntwo\nTHREE\n');
  });

  it('keeps the file’s own line endings', async () => {
    const ctx = await seed('crlf.ts', 'const a = 1;\r\nconst b = 2;\r\n');
    await replaceInFileTool.execute(
      { path: 'crlf.ts', edits: [{ search: 'const a = 1;\nconst b = 2;', replace: 'const c = 3;' }] },
      ctx
    );
    expect(await fs.readFile(path.join(tmpRoot, 'crlf.ts'), 'utf-8')).toBe('const c = 3;\r\n');
  });

  it('still reports a SEARCH that is not in the file', async () => {
    const ctx = await seed('a.ts', 'hello\n');
    const result = await replaceInFileTool.execute(
      { path: 'a.ts', edits: [{ search: 'goodbye', replace: 'x' }] },
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it('still refuses a file that was never read', async () => {
    await fs.writeFile(path.join(tmpRoot, 'b.ts'), 'hello\n', 'utf-8');
    const ctx = makeCtx(new FileStateTracker());
    const result = await replaceInFileTool.execute(
      { path: 'b.ts', edits: [{ search: 'hello', replace: 'ciao' }] },
      ctx
    );
    expect(result.errorKind).toBe('refusal');
    // The refusal hands the file back, and it must find the neighbourhood of
    // the structured search the same way it does for a marker diff.
    expect(result.content).toContain('hello');
  });
});

describe('the two ways in', () => {
  it('still accepts a marker diff', async () => {
    const ctx = await seed('a.ts', 'hello world\n');
    const result = await replaceInFileTool.execute(
      { path: 'a.ts', diff: '<<<<<<< SEARCH\nhello\n=======\nciao\n>>>>>>> REPLACE' },
      ctx
    );
    expect(result.isError).toBeUndefined();
    expect(await fs.readFile(path.join(tmpRoot, 'a.ts'), 'utf-8')).toBe('ciao world\n');
  });

  it('prefers edits when both are sent, and says so', async () => {
    const ctx = await seed('a.ts', 'hello world\n');
    const result = await replaceInFileTool.execute(
      {
        path: 'a.ts',
        edits: [{ search: 'hello', replace: 'ciao' }],
        diff: '<<<<<<< SEARCH\nworld\n=======\nmondo\n>>>>>>> REPLACE'
      },
      ctx
    );
    expect(await fs.readFile(path.join(tmpRoot, 'a.ts'), 'utf-8')).toBe('ciao world\n');
    expect(result.content).toMatch(/diff.*ignored|ignored.*diff/i);
  });

  it('names both ways when neither was sent', async () => {
    const ctx = await seed('a.ts', 'hello\n');
    const result = await replaceInFileTool.execute({ path: 'a.ts' }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content).toContain('edits');
    expect(result.content).toContain('diff');
  });
});

describe('what a successful edit tells the model', () => {
  // "Applied 1 block(s)" and nothing else sent the model back to read the
  // file it had just edited — 34 times in 73 eval runs (2026-09-25).
  it('shows the edited lines where they now sit, so there is nothing to go back and read', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `const v${i + 1} = ${i + 1};`);
    const ctx = await seed('nums.ts', lines.join('\n') + '\n');
    const r = await replaceInFileTool.execute(
      { path: 'nums.ts', edits: [{ search: 'const v15 = 15;', replace: 'const v15 = 150;' }] },
      ctx
    );
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('The file now reads, around your edit:');
    expect(r.content).toContain('15\tconst v15 = 150;');
    expect(r.content).toContain('13\tconst v13 = 13;');
    expect(r.content).not.toContain('const v20 = 20;');
  });
});
