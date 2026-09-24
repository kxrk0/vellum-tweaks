import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { replaceInFileTool, flatEdit } from './file-ops';
import { repairNearMissFields } from './validate-input';
import { ARG_ALIASES, canonicalToolName } from '../agent/tool-aliases';
import { FileStateTracker } from '../agent/file-state-tracker';
import type { ToolContext } from './types';

/**
 * A call written in another harness's dialect should land, not bounce.
 *
 * `TOOL_ALIASES` has mapped Claude Code's names — `Read`, `Write`, `Edit`,
 * `TodoWrite` — onto ours since a model reaching for `write_file` lost a whole
 * turn to "Unknown tool". Their ARGUMENTS were never mapped, and the near-miss
 * rule in `validate-input` only catches a name differing by a prefix: measured
 * against the eight real cases, it catches two. `file_path`, `todos`,
 * `old_string` and `new_string` all fell through, each one costing a full
 * round trip to re-send an argument the model had already written.
 */

const READ_SCHEMA = {
  type: 'object',
  properties: { path: { type: 'string' } },
  required: ['path']
};

describe('arguments written in another dialect', () => {
  it('reads file_path as path — Claude Code’s Read and Write', () => {
    expect(canonicalToolName('Read')).toBe('read_file');
    const out = repairNearMissFields(READ_SCHEMA, { file_path: 'src/a.ts' });
    expect(out.input).toEqual({ path: 'src/a.ts' });
  });

  it('reads todos as steps — Claude Code’s TodoWrite', () => {
    expect(canonicalToolName('TodoWrite')).toBe('update_plan');
    const schema = { type: 'object', properties: { steps: {} }, required: ['steps'] };
    const out = repairNearMissFields(schema, { todos: [{ title: 'a', status: 'pending' }] });
    expect(out.input['steps']).toEqual([{ title: 'a', status: 'pending' }]);
  });

  it('every alias points at a name some tool really uses', () => {
    // A map that drifts is worse than none: it would move a real argument onto
    // a field no schema has.
    const canonical = new Set(Object.values(ARG_ALIASES));
    for (const name of canonical) {
      expect(['path', 'steps', 'search', 'replace', 'command']).toContain(name);
    }
  });

  it('never moves an alias onto a field that arrived', () => {
    const out = repairNearMissFields(READ_SCHEMA, { path: 'real.ts', file_path: 'stray.ts' });
    expect(out.input['path']).toBe('real.ts');
    expect(out.renamed).toEqual([]);
  });
});

describe('the flat Edit shape', () => {
  it('builds one block from old_string / new_string', () => {
    expect(flatEdit({ old_string: 'a', new_string: 'b' })).toEqual({ search: 'a', replace: 'b' });
  });

  it('accepts an empty replacement, which deletes', () => {
    expect(flatEdit({ old_string: 'a', new_string: '' })).toEqual({ search: 'a', replace: '' });
  });

  it('refuses a half-written pair rather than guessing a deletion', () => {
    expect(flatEdit({ old_string: 'a' })).toBeNull();
    expect(flatEdit({ new_string: 'b' })).toBeNull();
    expect(flatEdit({})).toBeNull();
  });
});

describe('a Claude Code Edit call, end to end', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vellum-foreign-'));
  });
  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('lands', async () => {
    const file = path.join(tmpRoot, 'a.py');
    await fs.writeFile(file, 'print("old")\n', 'utf-8');
    const tracker = new FileStateTracker();
    tracker.recordRead(file, 'print("old")\n');
    const ctx = {
      workspace: {
        getRoot: () => tmpRoot,
        resolvePath: (p: string) => (path.isAbsolute(p) ? p : path.join(tmpRoot, p)),
        resolveReadPath: (p: string) => (path.isAbsolute(p) ? p : path.join(tmpRoot, p)),
        readFile: (p: string) => fs.readFile(p, 'utf-8'),
        writeFile: (p: string, c: string) => fs.writeFile(path.isAbsolute(p) ? p : path.join(tmpRoot, p), c, 'utf-8'),
        searchFiles: async () => []
      },
      signal: new AbortController().signal,
      fileStateTracker: tracker,
      requestDiffApproval: vi.fn(async (payload: { proposed: string }) => ({
        id: 'd',
        decision: 'apply' as const,
        edited: payload.proposed
      })),
      terminal: { run: vi.fn() }
    } as unknown as ToolContext;

    // What a model following Claude Code's Edit emits, after the argument
    // aliases have moved `file_path` to `path`.
    const result = await replaceInFileTool.execute(
      { path: 'a.py', old_string: 'print("old")', new_string: 'print("new")' },
      ctx
    );
    expect(result.isError).toBeUndefined();
    expect(await fs.readFile(file, 'utf-8')).toBe('print("new")\n');
  });
});
