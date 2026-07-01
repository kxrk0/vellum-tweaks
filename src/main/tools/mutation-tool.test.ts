import { describe, it, expect, vi } from 'vitest';
import { mutationTestTool } from './mutation-tool';
import type { ToolContext } from './types';

interface RunResult {
  code: number | null;
  timedOut?: boolean;
}

/**
 * Fake ToolContext. `codes` supplies the per-mutant `terminal.run` results in
 * order; once exhausted, defaults to a clean exit (code 0 → survivor) so a test
 * that under-specifies still has defined behaviour.
 */
function makeCtx(source: string, codes: RunResult[]) {
  const writeFile = vi.fn(async (_path: string, _content: string) => {});
  let i = 0;
  const run = vi.fn(async () => {
    const entry = codes[i++] ?? { code: 0 };
    return { id: 't', output: '', code: entry.code, timedOut: entry.timedOut ?? false };
  });
  const ctx = {
    terminal: { run },
    workspace: {
      getRoot: () => '/repo',
      readFile: vi.fn(async () => source),
      writeFile,
    },
    signal: new AbortController().signal,
  } as unknown as ToolContext;
  return { ctx, writeFile, run };
}

// `const x = true;` → `true → false` (1). `if (a < b) {}` → `< → <=` (1). 2 total.
const TWO_MUTANT_SRC = 'const x = true;\nif (a < b) {}\n';

describe('mutation_test_file', () => {
  it('counts a non-zero exit as a KILLED mutant (the tail-pipe regression)', async () => {
    // Both mutants: test suite fails (code 1) → both killed → score 100%.
    const { ctx } = makeCtx(TWO_MUTANT_SRC, [{ code: 1 }, { code: 1 }]);
    const result = await mutationTestTool.execute({ path: 'a.ts' }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('Mutation score: **100%**');
    expect(result.content).toContain('2 killed, 0 survived');
    expect(result.content).toContain('All tested mutants were killed.');
  });

  it('counts a clean exit (code 0) as a SURVIVING mutant and lists it', async () => {
    // First mutant survives (code 0), second killed (code 1) → score 50%.
    const { ctx } = makeCtx(TWO_MUTANT_SRC, [{ code: 0 }, { code: 1 }]);
    const result = await mutationTestTool.execute({ path: 'a.ts' }, ctx);
    expect(result.content).toContain('Mutation score: **50%**');
    expect(result.content).toContain('1 killed, 1 survived');
    expect(result.content).toContain('### Surviving Mutants');
    expect(result.content).toMatch(/survived/);
  });

  it('treats a timeout as a KILLED mutant even when code is 0', async () => {
    const { ctx } = makeCtx(TWO_MUTANT_SRC, [
      { code: 0, timedOut: true },
      { code: 0, timedOut: true },
    ]);
    const result = await mutationTestTool.execute({ path: 'a.ts' }, ctx);
    expect(result.content).toContain('2 killed, 0 survived');
  });

  it('does not pipe through a shell `tail` (exit code would be masked)', async () => {
    const { ctx, run } = makeCtx(TWO_MUTANT_SRC, [{ code: 1 }, { code: 1 }]);
    await mutationTestTool.execute({ path: 'a.ts' }, ctx);
    for (const call of run.mock.calls) {
      expect(call[0]).not.toContain('| tail');
      expect(call[0]).not.toContain('2>&1');
    }
  });

  it('always restores the original source as the final write', async () => {
    const { ctx, writeFile } = makeCtx(TWO_MUTANT_SRC, [{ code: 1 }, { code: 1 }]);
    await mutationTestTool.execute({ path: 'a.ts' }, ctx);
    const lastWrite = writeFile.mock.calls.at(-1);
    expect(lastWrite?.[1]).toBe(TWO_MUTANT_SRC);
  });

  it('reports "No mutable patterns" without running the suite when nothing matches', async () => {
    const { ctx, run } = makeCtx('const x = 1;\n', []);
    const result = await mutationTestTool.execute({ path: 'a.ts' }, ctx);
    expect(result.content).toContain('No mutable patterns found');
    expect(run).not.toHaveBeenCalled();
  });

  it('stops issuing test runs once the signal is aborted', async () => {
    const controller = new AbortController();
    const { ctx, run } = makeCtx(TWO_MUTANT_SRC, [{ code: 1 }, { code: 1 }]);
    (ctx as unknown as { signal: AbortSignal }).signal = controller.signal;
    controller.abort();
    await mutationTestTool.execute({ path: 'a.ts' }, ctx);
    expect(run).not.toHaveBeenCalled();
  });
});
