import { describe, it, expect, vi } from 'vitest';
import { runTscTool, runEslintTool } from './run-tools';
import type { ToolContext } from './types';

function makeCtx(output: string, opts: { timedOut?: boolean } = {}): ToolContext {
  return {
    terminal: {
      run: vi.fn(async () => ({
        id: 't',
        code: opts.timedOut ? null : 0,
        output,
        timedOut: opts.timedOut ?? false,
      })),
    },
    workspace: { getRoot: vi.fn(() => '/repo') } as unknown as ToolContext['workspace'],
    signal: new AbortController().signal,
  } as unknown as ToolContext;
}

// ---------------------------------------------------------------------------
// runTscTool
// ---------------------------------------------------------------------------

describe('runTscTool', () => {
  it('parses canonical tsc error format into markdown bullets', async () => {
    const line = "src/foo.ts(10,5): error TS2304: Cannot find name 'x'.";
    const ctx = makeCtx(line);
    const result = await runTscTool.execute({}, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('**src/foo.ts**');
    expect(result.content).toContain('(10:5)');
    expect(result.content).toContain('`TS2304`');
    expect(result.content).toContain("Cannot find name 'x'.");
    expect(result.content).toContain('### TypeScript Errors (1)');
  });

  it('returns "No type errors found." when tsc output is empty', async () => {
    const ctx = makeCtx('');
    const result = await runTscTool.execute({}, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('No type errors found.');
  });

  it('returns tsc output verbatim when lines exist but none match the regex', async () => {
    const ctx = makeCtx('Building incremental compilations...\nDone in 1.2s');
    const result = await runTscTool.execute({}, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toMatch(/^tsc output \(no parseable errors\):/);
    expect(result.content).toContain('Building incremental compilations...');
  });

  it('applies path filter and excludes non-matching files', async () => {
    const lines = [
      "src/foo.ts(1,1): error TS2304: Missing foo.",
      "src/bar.ts(2,2): error TS2305: Missing bar.",
    ].join('\n');
    const ctx = makeCtx(lines);
    const result = await runTscTool.execute({ path: 'foo' }, ctx);
    expect(result.content).toContain('**src/foo.ts**');
    expect(result.content).not.toContain('**src/bar.ts**');
  });

  it('caps at 50 errors with "first 50" header when 60 errors provided', async () => {
    const lines = Array.from({ length: 60 }, (_, i) =>
      `src/file${i}.ts(${i + 1},1): error TS${2000 + i}: Error ${i}.`
    ).join('\n');
    const ctx = makeCtx(lines);
    const result = await runTscTool.execute({}, ctx);
    expect(result.content).toContain('### TypeScript Errors (first 50)');
    // 50 bullets: count occurrences of the bold-file pattern
    const matches = result.content.match(/\*\*src\/file\d+\.ts\*\*/g) ?? [];
    expect(matches).toHaveLength(50);
  });

  it('returns isError:true with timeout message when terminal.run returns timedOut:true', async () => {
    const ctx = makeCtx('', { timedOut: true });
    const result = await runTscTool.execute({}, ctx);
    expect(result.isError).toBe(true);
    expect(result.content).toContain('tsc timed out after 5 minutes');
  });
});

// ---------------------------------------------------------------------------
// runEslintTool
// ---------------------------------------------------------------------------

describe('runEslintTool', () => {
  it('parses ESLint JSON array and emits findings with file:line:col + severity + rule', async () => {
    const eslintJson = JSON.stringify([
      {
        filePath: '/repo/src/index.ts',
        messages: [
          { line: 3, column: 7, severity: 2, message: "Unexpected 'var'.", ruleId: 'no-var' },
          { line: 10, column: 1, severity: 1, message: 'Missing semicolon.', ruleId: 'semi' },
        ],
      },
    ]);
    const ctx = makeCtx(eslintJson);
    const result = await runEslintTool.execute({}, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('/repo/src/index.ts:3:7');
    expect(result.content).toContain('error');
    expect(result.content).toContain('no-var');
    expect(result.content).toContain('/repo/src/index.ts:10:1');
    expect(result.content).toContain('warn');
    expect(result.content).toContain('semi');
    expect(result.content).toContain('### ESLint Findings (2)');
  });

  it('returns "No lint findings." when JSON array is empty', async () => {
    const ctx = makeCtx('[]');
    const result = await runEslintTool.execute({}, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toBe('No lint findings.');
  });
});
